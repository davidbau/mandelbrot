# Computation Architecture

How work is distributed across threads and GPUs, and how results flow back to create the final image.

## The Three-Tier Pipeline

The application uses a three-tier pipeline to keep the UI responsive while performing heavy calculations.

```
┌──────────────────────────────────────────────────────────────────────┐
│                             MAIN THREAD                              │
│                                                                      │
│  ┌───────────┐  ┌───────────┐  ┌─────────────┐  ┌─────────────────┐  │
│  │   Grid    │  │ Scheduler │  │    View     │  │     Canvas      │  │
│  │ (manages  │─►│ (assigns  │  │  (pixels,   │─►│    (display)    │  │
│  │  views)   │  │  work)    │  │  histogram) │  │                 │  │
│  └───────────┘  └─────┬─────┘  └──────▲──────┘  └─────────────────┘  │
│                       │               │                              │
└───────────────────────┼───────────────┼──────────────────────────────┘
                        │               │
     createBoard        │               │  changeList
     {k, size, re, im}  │               │  {nn, vv}
                        ▼               │
┌──────────────────────────────────────────────────────────────────────┐
│                            WEB WORKERS                               │
│                                                                      │
│  ┌────────────────────────────────────────────────────────────────┐  │
│  │                           Board                                │  │
│  │                                                                │  │
│  │  Arrays:  nn (iterations)  pp (periods)  zz (current z)        │  │
│  │           cc (c values)    bb (checkpoints)                    │  │
│  │                                                                │  │
│  │  Perturbation (deep zoom):  dc, dz, refIter, refOrbit          │  │
│  └────────────────────────────────────────────────────────────────┘  │
│                     │                                                │
│       GPU available │                                                │
│                     ▼                                                │
│  ┌────────────────────────────────────────────────────────────────┐  │
│  │                        GpuBoard                                │  │
│  │                                                                │  │
│  │  Buffers:  iterations (read/write)    staging (for readback)   │  │
│  │            zValues, cValues           uniforms (params)        │  │
│  └────────────────────────┬───────────────────────────────────────┘  │
│                           │                                          │
└───────────────────────────┼──────────────────────────────────────────┘
                            │
       dispatch + readback  │
                            ▼
┌──────────────────────────────────────────────────────────────────────┐
│                           GPU SHADER                                 │
│                                                                      │
│  @compute @workgroup_size(64)                                        │
│  fn main(index):                                                     │
│      if iterations[index] != 0: return     // skip finished          │
│      z = zValues[index]                                              │
│      for batch_size iterations:                                      │
│          z = z^2 + c                                                 │
│          if |z| > 2: iterations[index] = i; return                   │
│      zValues[index] = z                    // continue next batch    │
│                                                                      │
└──────────────────────────────────────────────────────────────────────┘
```

A 'workgroup' is a batch of threads (64 in this case) that execute in parallel on the GPU. The workgroup size is a key parameter for tuning GPU performance, and 64 is a common, effective choice.

**Data flow summary:**
- **Main → Worker:** `createBoard` message with coordinates and size.
- **Worker → GPU:** Buffer writes (initial `z` and `c` values) and compute shader dispatches.
- **GPU → Worker:** Buffer readbacks with computed iteration counts.
- **Worker → Main:** `changeList` messages with batches of newly finished pixels.

## Sparse, Infinite Computation

The explorer computes "infinitely," refining the image as long as you watch. This is made practical by **sparse computation**. After the first pass, most pixels are already "finished" (diverged or converged). The computation engine then focuses only on the remaining "unknown" pixels. Without sparsity, computing one million iterations for a one-megapixel image would require 10^12 operations. With sparsity, if 90% of pixels are done by iteration 1000, the next million iterations cost only 10^11 operations for the remaining 100,000 active pixels.

## Board Lifecycle

A "Board" is the computational unit for a single zoom level. It lives in a Web Worker and owns all the data and logic for its view.

### Creation
When you click to zoom, the `Scheduler` picks a worker and sends a `createBoard` message. The worker then instantiates the appropriate Board type based on pixel size (smaller = deeper zoom).

#### Board Selection by Backend

The application uses a three-tier fallback: WebGPU → WebGL2 → CPU. Board selection depends on both zoom depth and available backend.

**WebGPU Boards** (preferred, requires modern GPU):

| Pixel Size | Zoom Level | Board | Precision |
|------------|------------|-------|-----------|
| > 1e-5 | < ~10³ | `GpuBoard` | float32 (~7 digits) direct iteration |
| 1e-15 to 1e-5 | ~10³ to ~10¹⁵ | `GpuZhuoranBoard` | float32 perturbation + DDReferenceOrbitMixin |
| < 1e-15 | > ~10¹⁵ | `GpuAdaptiveBoard` | float32 perturbation + BigReferenceOrbitMixin + adaptive scaling |

**WebGL2 Boards** (fallback when WebGPU unavailable):

| Pixel Size | Zoom Level | Board | Precision |
|------------|------------|-------|-----------|
| > 1e-5 | < ~10³ | `GlBoard` | float32 (~7 digits) direct iteration |
| 1e-30 to 1e-5 | ~10³ to ~10³⁰ | `GlZhuoranBoard` | float32 perturbation + DDReferenceOrbitMixin |
| < 1e-30 | > ~10³⁰ | `GlAdaptiveBoard` | float32 perturbation + QDReferenceOrbitMixin + adaptive scaling |

WebGL2 boards use a ping-pong framebuffer architecture with fragment shaders instead of compute shaders. See [WEBGL-SHADERS.md](WEBGL-SHADERS.md) for details.

**CPU Boards** (fallback when no GPU available):

| Pixel Size | Zoom Level | Board | Precision |
|------------|------------|-------|-----------|
| > 1e-15 | < ~10¹⁵ | `CpuBoard` | float64 (~15 digits) direct iteration |
| 1e-30 to 1e-15 | ~10¹⁵ to ~10³⁰ | `DDZhuoranBoard` | float64 perturbation + DDReferenceOrbitMixin |
| < 1e-30 | > ~10³⁰ | `QDZhuoranBoard` | float64 perturbation + QDReferenceOrbitMixin |

The GPU thresholds are lower than CPU because `float32` has ~7 decimal digits vs `float64`'s ~15 digits. At deep zooms (> 10³⁰), `GpuAdaptiveBoard` and `GlAdaptiveBoard` use adaptive per-pixel scaling to correctly detect escape even when the scale exponent exceeds float32's range.

## Data Structures
Each Board maintains several `TypedArray`s for performance. These map directly to GPU buffers and are much faster to iterate than standard JavaScript objects.

| Array | Type    | Purpose                                                     |
|-------|---------|-------------------------------------------------------------|
| `nn`  | Int32   | Iteration count. 0=unknown, >0=diverged, <0=converged.        |
| `pp`  | Int32   | Period of convergence (for `nn < 0` pixels).                |
| `cc`  | Float64 | The complex value `c` for each pixel.                       |
| `zz`  | Float64 | The current `z` value for each pixel.                       |

The `pp` array lives only in the worker. When a pixel's convergence is reported to the main thread, its period is sent as part of the `changeList` and stored in the `View`'s `convergedData` map.

### Perturbation Arrays (Deep Zoom)

| Array | Type | Purpose |
|-------|------|---------|
| `dc` | Float64 | Delta c from reference point |
| `dz` | Float64 | Current perturbation delta |
| `refIter` | Int32 | Which reference iteration each pixel follows |
| `refOrbit` | Float64×4 or Float64×8 | DD or QD precision reference orbit values |

### Compaction

As pixels finish, boards "compact" to only track active pixels:

```javascript
compact() {
  // When more than half are done, rebuild active list
  if (this.un < this.pixelIndexes.length / 2) {
    this.pixelIndexes = this.pixelIndexes.filter(i => this.nn[i] === 0);
  }
}
```

This keeps memory usage reasonable and iteration loops tight.

## Worker Pool and Load Balancing

The `Scheduler` maintains a pool of Web Workers to compute multiple zoom levels in parallel. The pool size matches CPU core count (up to 8) to maximize throughput without oversubscription:

```javascript
class Scheduler {
  constructor() {
    this.numWorkers = Math.min(navigator.hardwareConcurrency || 4, 8);
    this.workers = [];
    this.workerBoards = new Map(); // worker -> Set of board keys
  }
}
```

### Dynamic Load Balancing

Every 5 seconds, the Scheduler checks for load imbalance. If one worker's load exceeds twice the lowest worker's load, a board is transferred to balance the work:

```javascript
checkAndBalance() {
  const workerLoads = this.workers.map((_, i) => this.getWorkerLoad(i));
  const lowEffort = Math.min(...workerLoads);

  // Find overloaded workers and transfer their second-heaviest board
  for (let [workerIndex, load] of sortedByLoad) {
    if (load > 2 * lowEffort && hasTransferableBoards(workerIndex)) {
      this.requestTransfers([secondHeaviestBoard]);
    }
  }
}
```

**Board effort** is calculated as `unfinishedPixels × effortPerPixel`, where the effort multiplier varies by board type (e.g., QD boards have higher effort than simple CPU boards).

**Transfer mechanism:** When a board is transferred, the source worker serializes the board's complete state—pixel arrays, reference orbits, checkpoint data—and sends it to the destination worker, which reconstructs the board using `Board.fromSerialized()`. GPU boards cannot be transferred since their state lives on the GPU.

This rebalancing ensures that deep-zoom views (which take longer to compute) don't monopolize a single worker while others sit idle.

## GPU Computation Strategy

### Dynamic Batch Size Tuning
The number of iterations per GPU batch follows from measured time. `BatchSizer` aims for about 100 ms: a batch that took longer makes the next one smaller, and one that took much less makes it 2 or 4 times larger. The first batch, which has all pixels, has at most 2000 iterations.

This adapts to the speed of the GPU, and to the number of pixels that are left. The GPU must never have a lot of work waiting: macOS resets a GPU that seems to hang, which breaks other programs too. WebGPU boards have at most two batches in flight. WebGL boards wait for each batch, because WebGL accepts any amount of work without telling.

If the GPU fails anyway, the worker continues the view on the CPU, with the results found so far.

### Drawing in Order

A picture should fill in from the pixels that escape early to those that escape late. Running one iteration per batch would give this order, but at 1e20 it takes about 30 times as long, because every batch has a fixed cost.

Results carry their iteration numbers, so large batches do not lose the order. `Reveal` keeps new results in a sorted queue, and draws a few more in each animation frame. It does not slow down the computation.

The pace hides when batches arrive. Each doubling of the iterations takes about the same time, however many pixels it has, and the speed changes gradually. The queue is meant to last `reveal` ms (300 by default) after the latest results arrived, or longer if results have been arriving more slowly than that.

A few slow pixels can be reported after others with more iterations. They are drawn when they arrive.

### Change Lists and View Updates

To minimize data transfer, workers send a `changeList` containing only the pixels that finished in the last batch. The format groups pixels by iteration:

```javascript
changeList: [
  {
    iter: 1000,              // Iteration count when these pixels finished
    nn: [index1, index2],    // Pixel indices that diverged
    vv: [                    // Pixels that converged
      { index: i1, z: [...], p: period1 },  // z in board's native format
      { index: i2, z: [...], p: period2 }
    ]
  },
  { iter: 1001, nn: [...], vv: [...] }
]
```

To send it, `packResults` turns this into a few typed arrays, which move to the page without being copied. The page keeps the arrays with `z` and the period in a `CycleStore`.

The `z` value is sent in the board's native format to minimize bandwidth:
- **CpuBoard, GpuBoard**: float64 pair `[re, im]`
- **PerturbationBoard, GpuZhuoranBoard, DDZhuoranBoard**: DDc format `[re_hi, re_lo, im_hi, im_lo]`
- **QDCpuBoard, GpuAdaptiveBoard, QDZhuoranBoard**: QDc format `[re0..re3, im0..im3]`

On the main thread, `View.handleUpdates` normalizes all formats to QDc using `toQDc()` before storing in `convergedData`, so `currentz()` always returns 8-element QDc format.

On the main thread, `updateViewFromWorkerResult` applies these sparse changes:

```javascript
updateFromWorkerResult(data) {
  for (const { nn, vv, iter } of data.changeList) {
    // Mark diverged pixels with positive iteration count
    for (const index of nn) {
      this.nn[index] = iter;
    }
    // Mark converged pixels with negative iteration count
    for (const { index, z, p } of vv) {
      this.nn[index] = -iter;
      this.convergedData.set(index, { z, p });
    }
    this.updateHistogram(data.un, data.di, iter);
  }
}
```

The View's `nn` array uses sign to distinguish pixel states: `nn[i] > 0` means diverged, `nn[i] < 0` means converged, `nn[i] === 0` means still computing.

## The DD/QD Precision Compositing Problem
A subtle but critical challenge arises when drawing a new, high-zoom view on top of its parent. At a zoom of 10^25, the child view's center might differ from the parent's by only 10^-20. Standard `Float64` precision is only ~10^-15. Subtracting the two centers to find the offset would result in zero—an effect called **catastrophic cancellation**.

It's like trying to measure the thickness of a single sheet of paper by subtracting the height of a 1000-page book from the height of a 1001-page book. If your ruler's markings are wider than the paper's thickness, the measured difference is zero.

The solution is to perform the coordinate mapping calculations in DD or QD precision. Even though the final result is a screen-space pixel coordinate, the intermediate steps must preserve the tiny differences.

```javascript
calculateParentMapping() {
  // All subtractions and scaling are done with DD/QD precision functions
  // until the final conversion to screen coordinates.
  AqdAdd(temp, 0, childCenterR_dd, childCenterR_dd_err,
                 -parentCenterR_dd, -parentCenterR_dd_err);
  const offset_dd = [temp[0], temp[1]];
  const sx = (offset_dd[0] / parentSize) * dimsWidth;
  // ...
}
```
By using DD or QD precision math for the intermediate subtractions, we avoid catastrophic cancellation and ensure the child view is positioned with sub-pixel accuracy.

## Next Steps

- [ALGORITHMS.md](ALGORITHMS.md): The mathematical algorithms inside the boards.
- [ARCHITECTURE.md](ARCHITECTURE.md): The overall application structure.
- [GPU-SHADERS.md](GPU-SHADERS.md): WebGPU compute shader implementation.
- [WEBGL-SHADERS.md](WEBGL-SHADERS.md): WebGL2 fragment shader implementation.
- [PRECOMPUTED-INHERITANCE.md](PRECOMPUTED-INHERITANCE.md): How zoomed views inherit precomputed results.