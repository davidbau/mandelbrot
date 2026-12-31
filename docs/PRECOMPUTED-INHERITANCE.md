# Precomputed Inheritance

One of the most significant optimizations in the explorer is **Precomputed Inheritance**. When zooming in, the new "child" view often overlaps significantly with the "parent" view. Instead of re-calculating every pixel from scratch, the explorer reuses what the parent view shows wherever that is safe.

This document explains the logic, safety checks, and data structures involved in this optimization.

## The Core Concept

When a user zooms in, the new viewport is a subset of the previous viewport (scaled up).

1.  **Mapping**: For each child pixel, find the nearest parent pixel.
2.  **Colors**: Copy the iteration of a parent pixel whose neighborhood is uniform.
3.  **Black**: Fill disks that are proven to lie inside the set.
4.  **Pre-filling**: Send these "precomputed points" to the board, which skips them.

The `Inheritance` class in `index.html` does this on the main thread.

## Board Support

All board types support precomputed inheritance:

| Board | Type | Precision |
|-------|------|-----------|
| CpuBoard | CPU direct | float64 |
| QDCpuBoard | CPU direct | quad-double |
| DDZhuoranBoard | CPU perturbation | double-double |
| QDZhuoranBoard | CPU perturbation | quad-double |
| GpuBoard | GPU direct | float32 |
| GpuZhuoranBoard | GPU perturbation | double-double |
| GpuAdaptiveBoard | GPU perturbation | quad-double |

## 1. Coordinate Mapping

A child pixel `(x, y)` lies at `(left + x * scale, top + y * scale)` in units of
parent pixels, where `scale` is the ratio of the view sizes. `left` and `top` depend on
the difference between the two centers. That difference is computed in quad-double
precision and only then rounded, because past a zoom of about 1e13 the centers are
equal in double precision.

## 2. What Can Be Inherited

### Colors: a uniform 3x3 neighborhood

A parent pixel passes on its iteration only if its 8 neighbors escaped at exactly
the same iteration. In principle a thin filament could pass between the pixels, but
iterations change quickly near a filament. In tens of millions of samples at 300
random places near the boundary this rule made no errors, and wider neighborhoods only
inherited less. Colors are not inherited when zooming by more than 8x.

### Black: disks proven to be inside

A black neighborhood proves nothing about the gaps between its pixels. Near a pinch
point of the set, a coarse view can look solid black where a finer view has colored
channels. So black is not copied from pixels at all.

Instead, `interiorDistance()` starts from a black pixel's known cycle and computes a
radius within which every point is inside the set:

1.  Newton's method moves `z` exactly onto the attracting cycle of the child's `c`.
2.  The cycle is reduced to its shortest period.
3.  The cycle's multiplier maps the component of the set around `c` onto the unit
    disk. Its derivative with respect to `c` gives the conformal radius of the
    component, and by the Koebe 1/4 theorem the boundary is at least a quarter of that
    radius away.

`findInterior()` tries a coarse grid of child pixels, then finer grids between the disks
found so far, for at most 40 ms. Typically this covers over 90% of the black pixels.
Black pixels that are not covered are computed as usual.

## 3. Data Storage: PrecomputedPoints

Inherited data is not immediately written to the result grid. Instead, it is packaged into a `PrecomputedPoints` object passed to the compute worker. This class is highly optimized for memory and performance.

### Sparse Storage with TypedArrays

We do not store a full grid. Instead, we use **TypedArrays** to store only the known values:

*   `dIndices: Uint32Array` - Pixel indices for diverged points
*   `cIndices: Uint32Array` - Pixel indices for converged points
*   `cP: Uint32Array` - Length of the cycle for converged points
*   `cZ: Float64Array` - A point on the cycle, for drawing orbits
*   `rangeMap: Map<iter, {dStart, dCount, cStart, cCount}>` - Index ranges by iteration

### PrecomputedPoints API

```javascript
class PrecomputedPoints {
  constructor(inheritedData)     // Build from {diverged, converged} arrays

  isPrecomputed(index)           // Check if pixel was inherited
  getPrecomputedCount()          // Total inherited pixel count
  getPendingCount()              // Pixels not yet flushed
  getPendingIterations(maxIter?) // Get iterations with pending data

  extractAtIteration(iter)       // Extract and remove data for exact iteration
  extractBelowIteration(iter)    // Extract and remove data below iteration

  flushAtIteration(iter, board)  // Inject pending data into board's changeList
}
```

### The "Flush" Mechanism

To maintain correct progress bars and histograms, we don't mark all precomputed points as "done" instantly. Instead, we simulate their discovery.

The `PrecomputedPoints` class organizes data into a `rangeMap` keyed by iteration count. As the compute engine progresses through iterations (1, 2, ... N), it calls `flushAtIteration(N)`.

## 4. CPU Board Integration

For CPU boards (`CpuBoard`, `QDCpuBoard`, `DDZhuoranBoard`, `QDZhuoranBoard`), the pattern is:

**Constructor:**
```javascript
constructor(k, size, re, im, config, id, inheritedData = null) {
  super(k, size, re, im, config, id, inheritedData);
  // ...
  // Skip precomputed pixels when building active list
  if (!this.precomputed || !this.precomputed.isPrecomputed(index)) {
    this.activeList.push(index);
  }
}
```

**iterate():**
```javascript
iterate(targetIters) {
  for (let batch = 0; batch < targetIters && this.un > 0; batch++) {
    // ... compute pixels ...

    // Flush precomputed points at this iteration
    if (this.precomputed) {
      this.precomputed.flushAtIteration(this.it, this);
    }

    this.it++;
    this.queueChanges(changes);
  }
}
```

## 5. GPU Board Integration

For GPU boards (`GpuBoard`, `GpuZhuoranBoard`, `GpuAdaptiveBoard`), the flow is more complex:

### Buffer Initialization
```javascript
// Skip precomputed pixels when populating GPU buffer
const precomputedCount = this.precomputed?.getPrecomputedCount() || 0;
const activePixelCount = dimsArea - precomputedCount;
const bufferSize = Math.max(BYTES_PER_PIXEL, activePixelCount * BYTES_PER_PIXEL);

for (let i = 0; i < dimsArea; i++) {
  if (this.precomputed?.isPrecomputed(i)) continue;
  // Add to GPU buffer...
}
```

### Visual Continuity (Merge Strategy)

GPU boards compute in batches (e.g., 1000 iterations at a time). If we simply flushed precomputed points at their exact iterations (e.g., 50, 150), but the GPU reported results at iteration 1000, the histogram would show "stripes" of different colors.

To prevent this, GPU boards use a **Merge Strategy**:
1.  Collect all GPU results for a batch
2.  Identify the *minimum* iteration returned by the GPU (`minGpuIter`)
3.  Extract all precomputed points with `iter < minGpuIter`
4.  Report precomputed points *as if* they completed at `minGpuIter`

This ensures that precomputed pixels and GPU-computed pixels share the same "fractional iteration" in the histogram, blending seamlessly without visual artifacts.

### Edge Cases

**All pixels precomputed (no GPU work):**
When `activePixelCount === 0`, the GPU has nothing to compute. The board immediately flushes all precomputed points at their actual iterations.

**Deep interior (slow GPU progress):**
In deep interior regions, GPU may run many iterations before any pixel finishes. Precomputed points wait until the first GPU result, then are flushed together.

**Precomputed at high iterations:**
After GPU finishes all work but precomputed points remain at high iterations, they are flushed at their actual iterations.

## 6. Invariants

The implementation maintains these invariants:

1. **Monotonic iteration reporting**: Pixels are reported in non-decreasing iteration order
2. **Each pixel reported exactly once**: Every pixel index appears in exactly one changeList entry
3. **Consistent histogram**: At each iteration, all reported pixels share the same fracK value (no stripes)
4. **Accurate progress tracking**: `un` correctly reflects remaining work including pending precomputed

## 7. Debug Features

### URL Parameters

- `?inherit=1` (default): Enable inheritance
- `?inherit=0`: Disable inheritance for A/B comparison
- `?debug=inherit`: Enable debug logging and pink flash visualization

### Pink Flash Visualization

When `debug=inherit` is set, inherited pixels are briefly drawn in pink/magenta before computation begins:
- **Hot pink (#ff69b4)**: Diverged pixels
- **Magenta (#ff00ff)**: Converged pixels

This helps visualize which pixels are being inherited from the parent view.

## 8. Performance

How much is inherited depends on the view: from everything inside a large component
to very little in a chaotic region. Results are packed into typed arrays, whose buffers
are transferred to the worker without copying.

### Microbenchmark Helper

`tests/debug-inheritance-timing.js` measures `computeInheritance` via `page.evaluate`
for a couple of fixed points. Edit the script if you need different inputs.

### Memory Efficiency

The sparse TypedArray format is efficient:
- Only inherited pixels are stored (not full arrays)
- TypedArrays reduce GC pressure vs objects
- At 5x zoom with 70% inheritance: ~70% reduction in compute work

## Summary

| Step | Action |
| :--- | :--- |
| **Grid** | `Inheritance` finds uniform colors and proven black disks |
| **Worker** | Receives arrays, initializes `PrecomputedPoints` with TypedArrays |
| **Compute** | Runs normally (GPU/CPU), skipping precomputed pixels |
| **Flush** | At iteration `N`, `PrecomputedPoints` injects known results |
| **Result** | User sees a mix of computed and inherited pixels, seamless and fast |
