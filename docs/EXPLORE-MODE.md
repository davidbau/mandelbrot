# Explore Mode

Explore mode fills the screen with one view that you drag and zoom freely. It is an alternative to click-to-zoom, which keeps a path of views that you can revisit, bookmark and turn into a movie.

## Using It

| To | Do |
|----|----|
| Enter | **Alt-Enter** (**Cmd-Enter** on a Mac) or just **Enter**, the full-screen icon, the link in the help text, or `?explore=1` |
| Move | Drag, or the arrow keys |
| Zoom | Click or tap (up to 4×, toward that point), scroll, pinch, or **I** / **O** or **+** / **-** |
| Zoom out to the whole set, and back | **M** |
| See the center, the iterations and how much is finished, or copy a link | Point at the zoom in the corner, or tap it |
| Change colors | **T** (Shift-**T** for reverse) |
| See the point under the mouse, its orbit, and maps of where you are | Press **Alt**, **Cmd** or **Ctrl** alone, or **C** |
| Leave | **Esc**, **Enter** or the × (on touch screens, anywhere near it) |

It starts at the most zoomed-in visible view, and when you leave, the grid shows at most four views: one as large as the whole set, where you ended, and two between them, in equal steps on a logarithmic scale. At 1e30 these are 1x, 1e10, 1e20 and 1e30. The back button returns to the views you had before. While you explore, the URL follows, so you can bookmark or share it.

It needs WebGPU with `OffscreenCanvas`, and says so if the browser does not have them. It stops zooming in when a pixel is 1e-290 wide, like the regular views, because the sizes of views are float64.

**M** starts a movie: a smooth zoom from where you are out to the whole set. **M** again turns around. Dragging or zooming stops it at any place. When you leave during the movie, the grid shows the path to where it started.

## Structure

- **`ExploreMode`** (page): elements, input, the URL, and messages to the worker.
- **`ExploreCamera`** (page): the visible region. The center is a quad-double, or a longer sum of float64 numbers for pixels below about 1e-45, see `coordinateFor()`.
- **`ExploreColors`** (page): turns a histogram into a table of colors.
- **`ExploreInfo`** (page): the zoom in the corner, and the panel with more about the place. Iterations shows the smallest count among the unfinished pixels on the screen. Once all pixels finish, the panel shows the deepest iteration reached.
- **`ExplorePoint`** (page): what the point under the mouse does, and the maps, see below.
- **`ExploreRenderer`** (worker): computes tiles with WebGPU and draws them on the canvas.
- **`ExploreFutures`** (worker): predicts where the user will look, from the last minute.
- **`ExploreGrid`** (worker): where tiles are, exactly, at any depth.
- **`ExploreTile`** and **`ExploreLayer`** (worker): how far an area is, and how soon more of it will be known. Layers are areas of any size, for maps and the movie.
- **`StatePages`** (worker): memory for the pixels that are not finished yet.

The renderer has a worker of its own, so a deep reference orbit never delays the mouse. The page tells it where the camera is, once per frame.

## Tiles

The picture is made of *tiles* of 128 × 128 smooth iteration counts. They are on levels: the pixels of each level are half as wide as those of the one before. Each point of the screen shows the value from the level that suits the camera best among those that know it, so there is nearly always something to draw.

**Tiles are kept** for as long as you stay in explore mode, while there is room: for 8 times as many pixels as the screen has, at least 64 MB, and at most 384 MB or what the GPU allows. At most half of it is for what you may look at next. The rest keeps places where you were, so going back there needs no computing. When room is needed, the tiles that are least needed go first, and among those the ones that were not needed for the longest time. A change of the window's size clears them.

**Values are used on other levels too.** Every point of a level is also a point of the next one. So a quarter of the pixels of a new tile are known if the tile above it is finished, and a finished tile fills a quarter of the one above it. Nothing is guessed from neighbors.

### How Exact Is a Value?

Near the boundary of the set, counts are chaotic: a shift by a thousandth of a pixel can change them by thousands. So comparing them with exact iteration says little. A better question is how far away the nearest point is for which the count is exactly right. We measured this at eight places, with pixels down to 1e-76. It was at most 0.0015 of a pixel in ordinary deep views, and less than 0.0005 in tiny copies of the set and at their edges.

That distance stays the same when a value is passed down to a finer level, but in pixels it doubles with each level. After nine levels, a thousandth of a pixel is half a pixel. So each tile computes its first pixel again. This is enough: points that are passed down more than 6 levels would be 128 pixels apart, and those are just the first pixels of the tiles. All others stay within 64 times the distance, so about a tenth of a pixel at most in what we measured.

### What to Compute Next

The goal is to have as many right pixels as possible on the screen at any moment from now on, for someone who goes on like in the last minute. There is no limit to the iterations. Instead, more of them compete with other tiles for the time of the GPU:

1. **Futures.** `ExploreFutures` keeps the camera of the last minute. It replays parts of it from where the camera is now, for nine times from now up to 32 seconds ahead. Someone who lingered will probably go on to linger, and someone who zoomed in will be deeper soon, at the point under the mouse. What is needed later counts less. At first nothing is known, so it assumes that you most likely stay, with a little of each other move.
2. **Need.** `findNeeds()` adds up over these futures how much of the screen each tile would cover, and how much sharper it would make it. It considers the sharpest level and three coarser ones, with pixels 4, 16 and 64 times as wide, which cover much area for little work.
3. **Rate.** A tile's own history tells how many pixels the next steps will finish. This gets less the longer the rest of them take.
4. **Priority** is need times rate, for the time it takes on the GPU. Each batch computes the tiles with the highest one together.

So while you move a lot, the GPU works on tiles around and below the screen. While you linger in a place that needs many iterations, staying becomes likely, and the screen gets that part of the time before anything else. After a million iterations, pixels that are not known yet are shown in black, but they go on for as long as you stay. They use a quarter of the time of the GPU, and only a twentieth when no more of them get finished.

A click zooms in 4 times, which ends exactly on a level again. After scrolling or pinching, the zoom is usually between two levels, and then a click goes to the one that is 2 to 4 times deeper. On a level, each pixel of a tile is one of the screen. Between levels, tiles can have up to 4 times as many pixels as the screen, or twice as many on a fine one.

At a new place, the level with pixels 4 times as wide comes first, until there is something to see.

### How Well It Works

We simulated someone who explores, and compared the screen at each moment with the finished picture of that place. This is the part of the pixels that were right, on average, with layers as before and with tiles:

| Width of a pixel | 1e-20 | 1e-76 | 2e-13 |
|---|---|---|---|
| Zooming in, with pauses | 22 → 40% | 22 → 47% | 28 → 57% |
| Zooming in steadily | 15 → 54% | 16 → 69% | 23 → 74% |
| Resting after that | 26 → 84% | 43 → 93% | 51 → 96% |
| Zooming out | 28 → 52% | 27 → 58% | 34 → 59% |
| Dragging | 16 → 45% | 16 → 64% | 24 → 71% |
| Resting after that | 17 → 97% | 17 → 97% | 25 → 94% |

While the screen is not finished, other tiles get only the part of each batch that fits how likely you are to move. At first they filled up every batch. Then the last pixels of the screen, which need many steps one after the other, had to wait for them.

## Best Guesses

Pixels that no tile knows yet get a guess: black, or the color of the number of iterations they did, as if they escaped right now. The shader adds up how much a small change of z grows along each orbit. Near an attracting cycle changes shrink, and outside the set they grow. In deep places all orbits grow at first, so a pixel counts as black until the growth is more than 0.5 times the doublings from the size of the view to the size of the set.

In a comparison with the final picture, at seven places from 300 to 1.8e20, this was right for 96% of the unknown pixels on average, and for 87% in the worst case. Letting the neighbors of a pixel vote did not make it better. Always guessing black, or always a color, can be wrong for all of them. While less than a tenth of a tile is known, it makes no guesses.

## The Point Under the Mouse

Pressing Alt, Cmd or Ctrl alone shows it, and hides it again. `LoneKey` ignores the key when it is part of a shortcut, or held with a click. In the grid, the same keys hide the yellow boxes and orbits.

`PointOrbit` follows the point on the page, in fixed point with `BigOrbit`, for 5 ms per frame. So what it says does not depend on float32 or on how far the picture is. It calls a point inside only with the same certificate as the boards, and never gives up. A second one follows at 16 steps per frame and draws the yellow dots. When there is a cycle of up to 20,000 points, it is drawn in red.

Most of an orbit is off the screen when it is zoomed in. So there are up to three maps, of the whole set and in equal steps from there to the screen. They have the same zooms as the views in the grid after you leave. A rectangle on each map marks the next one, or the screen. It is a circle when the rectangle would be less than 1/50 of the map.

The worker computes the maps in turns with the tiles, and sends the iteration counts. The page colors them, with fractions of their own. A map is computed again when the camera rests and is zoomed by more than 2 or moved by 0.3 of the map.

## The Zoom Out

The path of the movie is known in advance, so the renderer computes *frames* ahead of the camera: layers with pixels 1.5 times as wide as those of the screen, one for each doubling of the size. They all use the reference orbit of the deepest place. The zoom keeps one point fixed on the screen, so each frame lies inside the next one, and the frames ahead always cover the edges.

- **How long frames take** is estimated from the reference orbit, when the first frame is ready. Pixels of a view differ only after the difference between two orbits has grown from the size of the view to the size of the set, and the derivative of the reference orbit tells after how many iterations that is. It is most for the deepest frames.
- **Before it starts**, it computes frames for up to a minute, until every other frame can be ready in time at full speed.
- **The speed** is chosen then, at most 0.25 doublings per second, to give time to look around. It gets lower when fewer than three frames are ahead, but never higher, even though the last frames are quick to compute.
- **A frame is ready** when less than 0.1% of its pixels are left, when twice as many iterations change less than that, or 6 seconds after a tenth of them is known. The pixels that are left get a guess, as above. In a deep place, none escape for thousands of iterations, so this counts only once some are known. A frame that has no picture after 40 seconds is given up.
- **Frames fade into each other** at their edges, and before a finer one is dropped. Otherwise they look like rectangles, because the inner ones are sharper.

Frames are kept until the next movie, so the way back needs no computing.

## Computing a Pixel

The shader combines the methods of the boards (see [Algorithms](ALGORITHMS.md)): perturbation with a reference orbit in fixed point (`BigOrbit`), rebasing, skipping iterations with `SkipTable`, and the attraction certificate for black pixels. Two things are simpler. There are no links between nearby reference points: a pixel is compared exactly with its checkpoint only when it is at the same reference point as then, and otherwise by `z`, with the rounding error of a float32. And short cycles are found by not skipping for 64 iterations after a checkpoint.

Skipping has three parts (`ExploreTables`), which work for pixels at any distance from the reference point:

- **`PrefixTable`** has blocks of every length from the start of the reference orbit, where pixels are after every rebase. One of them replaces about ten aligned blocks.
- **`SkipTable`** has aligned blocks of 8, 16, 32... iterations elsewhere.
- **`PolynomialTable`** is for when `dz` is not tiny any more. A linear block needs `|dz|` below about 2^-24 of `|Z|`. From there a pixel used to take hundreds of single steps until it escaped, which was nearly all of the work in deep views. But a block of iterations is still a polynomial of `dz`, and with the terms up to `dz^12` it is accurate to a good part of `|Z|`. The blocks have a radius within which `dz` provably stays below half of `|Z|` at every iteration, so a jump never misses a rebase or an escape. The derivatives for the certificate are those of the polynomial. With them, most deep views are finished in half the time or less, counted from opening them. The polynomials also have mixed terms, with powers of both `dz` and `dc`. Without them, they could be used only where `dc` is 2^24 times smaller than `dz`, which is rare with pixels above 1e-17. With 17 such terms, `dc` may be up to 1/4 as large, and each block stores the limit up to which it is accurate. They take nearly half of the time for the table, so they are left out for pixels below 1e-18. Above pixels of 5e-10 polynomials help little, and where much of the picture is black they cost more than they save, so the shader for those does without them.

The idea of the first and the last, and the way to bound the error, are from [mandelbrot-js](https://github.com/tiberiu02/mandelbrot-js) by Tiberiu Musat.

A pixel looks for short cycles only if small changes of `z` did not double between the last two checkpoints, because near an attracting cycle they shrink. This does not change what counts as a proof. Before, they could grow 16 times. In some deep views that made nearly all pixels look for a cycle in vain, in single steps, and took three quarters of the time. And the next checkpoint waits for the end of a block. Without these two rules, a deep pixel took 64 single steps after each checkpoint, and then many short blocks around it.

There are three variants of the shader. Below pixels of 1e-30, `dz` and `dc` do not fit in a float32, so each has an exponent of its own, and so do points of the reference orbit that are very near 0. The exponent of `dz` is in the higher 12 bits of `ref_iter`. This arithmetic is in `WGSL_SCALED`, which `GpuAdaptiveBoard` also uses. It takes up to 40% longer, so ordinary views do without. Forced on those, it gives equally accurate pictures.

Everything but the tiles on the screen stops at a million iterations. The GPU rests while the browser tab is hidden.

The reference orbit does stop at a million points, to limit memory. A pixel at its last point goes back to the earlier point that is nearest to it, and adds the difference between the two to its `dz`. That changes nothing about the orbit of the pixel, apart from rounding. In a copy of the set the reference orbit repeats, so the difference is almost 0. Elsewhere, `dz` is usually large by then. The boards do the same, but search only the last 12,000 points.

Usually the reference orbit ends much earlier. As soon as it comes back to an earlier point, nearer than the orbits of the view are spread out there, it ends, and pixels go back to that point (`OrbitReturns`). That is as accurate, because the difference is no larger than `dz` is anyway. In a copy of the set this is often after one period. Near a repelling cycle it must also be so long that the orbits of the view are not close together any more, because until then long skips are possible. Then thousands of points are enough instead of a million, and pixels that return to their checkpoint are at the same reference point as before.

The boards also give up on pixels whose orbits have looked neutral for a million iterations, and make them black. Explore mode does not, because such a pixel can still escape.

An orbit near the boundary of the set can come back to its checkpoint thousands of times without being caught in a cycle. Once the period is known, the shader skips from one return to the next, and gets the derivatives for the certificate from the blocks of the `SkipTable`.

In a tiny copy of the set, the orbit comes very near 0 once per period. No skip can contain that point, and the aligned blocks of the `SkipTable` need about 16 steps for the rest of the period. `AnchorTable` has blocks that fit exactly between these points, so a period takes two steps. In a copy at 1e20 this made the deepest pictures about five times as fast.

To prove that a copy is black, three more things are needed (`OrbitReturns.isInCopy()`):

- **The exact distance to the checkpoint.** At most points of the period, the whole copy is far smaller than the rounding error of `z`. So the distance is that between the two `dz`, which is possible because pixels are in step with the reference orbit.
- **Derivatives with exponents.** At a depth of 1e100, those of the block for a period are about 1e50, and the second ones are larger. Without exponents, pixels could not skip during a proof.
- **Checkpoints where the reference orbit is near 0.** Elsewhere, a return to the checkpoint is in the middle of a block, so each period would need about 50 smaller blocks.

Copies that fill the screen were 20 to 45% unfinished after 10 seconds. Now they are done in less than 2, at any depth down to 1e-249, and so are views of their edges. Their colors are more accurate too, because rounding errors do not add up along a long reference orbit.

The GPU gets one batch at a time. A batch is a number of *steps* for each pixel, and skipping counts as one step, however many iterations it covers. So pixels get ahead of each other, and wait at the end of the reference orbit until it is longer.

It aims for 8 ms while the camera moves, 30 ms at rest, and 150 ms when a picture takes longer than a second or a movie is prepared. Every batch has some fixed cost, which is large while other pages use the GPU, so batches also have a least number of steps. With fewer, they would get almost nothing done.

The GPU runs threads in groups that take as long as their slowest pixel. In grainy places slow pixels are everywhere. So only unfinished pixels have a state, in pages of 256, and they are packed into fewer pages as others finish. One batch can contain hundreds of tiles with few pixels left.

## Colors Without Bands

A pixel is followed until |z| > 32, and then gets the fractional iteration at which |z| passed 2:

```
count = iterations - log(log2 |z|) / log(exponent)
```

The themes are the same as elsewhere, and accept fractional counts. They also need the fraction of pixels that escaped earlier, which depends on what is visible:

1. The GPU counts the visible pixels per color, for a table of 4096 colors on a logarithmic scale of iterations.
2. The page turns the counts into fractions, and moves the current fractions toward them over about a quarter of a second.
3. It evaluates the theme for each color, and sends the table to the GPU.

So the colors flow as the visible region changes. This costs about 2.5 ms per frame on the page while colors change, and nothing after that.
