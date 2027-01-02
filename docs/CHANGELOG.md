# Changelog

## Origins: September 27, 2009

I [posted the original version](http://davidbau.com/archives/2009/09/27/mandelbrot.html)
in September 2009. It came with some nostalgia: in the pre-XGA graphics days,
you could not render a very good-looking Mandelbrot set on a computer screen, so
I used to write programs that rendered on laser printers. Clusters of word
processing computers in a school's English building basement would chug away
through the night, iterating polynomials to generate fractal images.

The first 2009 JavaScript version used colored **table cells** as pixels - each `<td>`
element with class "c" was a tiny colored square, assembled into a 180×180 grid
(32,400 table cells!). You can still see this version at
[mandelbrot.page/version-2009.html](https://mandelbrot.page/version-2009.html).

A canvas-based version followed shortly after, taking advantage of HTML5 canvas
support in Chrome and Safari. This version is preserved at
[davidbau.com/mandelbrot/new.html](https://davidbau.com/mandelbrot/new.html).
The canvas approach was more efficient and allowed dynamic sizing based on
window dimensions.

The core algorithm was already interesting: rather than stopping at a fixed
iteration count, the code identified both divergent points (escaping to infinity)
and convergent points (settling into periodic cycles). This allowed the fractal
to refine indefinitely as you watched.

Key features from 2009:
- Table-cell rendering (oldversion.html) and canvas rendering (new.html)
- Click to zoom
- Cycle detection for convergent points
- Sparse computation (skip finished pixels)
- Adaptive iteration refinement

## October 2020: GitHub and Major Refresh

The project moved to GitHub in October 2020, starting fresh with a modernized codebase.
You can see the state of the code at that time at
[mandelbrot.page/version-2020.html](https://mandelbrot.page/version-2020.html).

New features in the 2020 version:

- **High DPI support**: Proper handling of Retina and high-resolution displays
- **Orbit visualization**: Yellow dots showing the iteration path for each point
- **Periodicity display**: Red dots marking limit cycles
- **Hover details**: Popup showing coordinates and iteration info
- **Mobile support**: Touch-friendly interaction

## 2022: Keyboard Controls

Added keyboard shortcuts for power users. This was the last version developed
without LLM assistance. You can see the state of the code at
[mandelbrot.page/version-2022.html](https://mandelbrot.page/version-2022.html).

- `T` to cycle color themes
- `I` to zoom in
- `U` to highlight unfinished pixels
- `H`/`G` to shrink/grow windows
- `R` to restore hidden views
- And many more...

## 2024: Deep Zoom and Movies

The biggest technical leap, enabling exploration beyond 10^30 magnification.
In 2024 I began coding with Claude as a chatbot, copying code back and forth.
Features that would have taken weeks to research and implement came together
in days.

### DD Precision (Double-Double)

Implemented DD precision arithmetic for coordinates, enabling
zoom depths far beyond standard 64-bit float limits. Each number is stored as
the unevaluated sum of two doubles, providing about 31 decimal digits of precision.

### Perturbation Theory

Added perturbation-based computation: compute one reference orbit at high
precision, then calculate each pixel as a small perturbation from that reference.
This technique was pioneered by K.I. Martin in [SuperFractalThing](https://fractalwiki.org/wiki/SuperFractalThing)
(2013) and dramatically speeds up deep zoom rendering.

### Movie Mode

Added video preview capability:
- Press `M` to create a smooth zoom animation
- Catmull-Rom spline interpolation for smooth camera paths
- Logarithmic zoom interpolation for natural zoom speed

### Web Workers

Moved computation to background Web Workers for responsive UI during long
calculations. Multiple workers enable parallel computation across CPU cores.

### Additional 2024 Features

- Higher exponents (z^3, z^4, etc.) for Multibrot sets
- Multiple color themes (warm, neon, ice blue, tie-dye, grayscale)
- User-adjustable subpixel resolution
- URL parameters for sharing specific locations and settings
- Basic fullscreen mode

## 2025: Claude Code and WebGPU

In November 2025 the project adopted a novel workflow using Claude Code, where
Claude (an AI from Anthropic) works as an autonomous agent that directly edits
files, runs tests, and commits code to the repository. This changed the workflow
entirely - instead of copying snippets back and forth, Claude works in the
codebase alongside me. Claude also drafted this documentation.

The result: WebGPU support with massive parallelism, plus significant UI enhancements.

### GPU Computation

- **GpuBoard**: WebGPU compute shaders for shallow zooms (pixel size > 10^-7)
- **GpuZhuoranBoard**: GPU perturbation with DD-precision reference orbits for
  deep zooms up to 10^30
- **GpuAdaptiveBoard**: GPU perturbation with QD-precision reference for ultra-deep
  zooms beyond 10^30. Standard GPU perturbation fails at extreme depths because
  float32 can't represent both tiny pixel deltas (~10^-40) and escape magnitudes (~2)
  with a single global scale. GpuAdaptiveBoard solves this by giving each pixel its
  own scale exponent that adjusts dynamically as the delta grows during iteration.
  See [ADAPTIVE-SCALING.md](ADAPTIVE-SCALING.md) for the full design.

### Zhuoran's Rebasing

To support GPU at higher zoom depths, implemented the rebasing technique
[proposed by Zhuoran](https://fractalforums.org/fractal-mathematics-and-new-theories/28/another-solution-to-perturbation-glitches/4360)
on fractalforums.org in December 2021. When pixel orbits approach critical points,
they "rebase" to restart from the reference, avoiding the numerical glitches that
plague traditional perturbation methods. This eliminated visual artifacts at
extreme zoom depths.

### QD Precision (Quad-Double, 60+ Digits)

Extended precision from ~31 decimal digits (DD, double-double) to ~62 decimal digits
(QD, quad-double, using four doubles). This enables zoom depths beyond 10^60:
- **QDZhuoranBoard**: CPU perturbation with QD-precision reference orbits
- Seamless transition from DD to QD precision at z > 10^30

### Performance Optimizations

- Persistent staging buffers (avoid allocation overhead)
- Conditional buffer readbacks (only read expensive data when needed)
- Incremental reference orbit uploads
- Optimized shader memory access patterns

### UI Enhancements

- Aspect ratio support (16:9 and other ratios)
- Enhanced fullscreen mode with viewport-adaptive layout
- Internationalization (11 languages)
- Browser history support (back/forward navigation)

### Movie Export

Added MP4 video export to the movie mode introduced in 2024:
- WebCodecs-based H.264 encoding for high-quality output
- MP4 export using [mp4-muxer](https://github.com/Vanilagy/mp4-muxer) library
- Custom minification script that analyzes our specific usage patterns to strip
  unused code paths from mp4-muxer, achieving size reductions beyond what standard
  tree-shaking compilers can accomplish

### Bug Fixes and Refinements

- Float32 precision handling for deep zoom cycle detection
- Fibonacci checkpoint intervals (faster period detection)
- Unified state management with Redux-style patterns
- Comprehensive test suite with Jest and Puppeteer

## 2026: Correct, Fast and Smooth

A review found that zoomed views could show black pixels that should be colored. The
causes were guesses, made when reusing results of a coarser view and when detecting cycles.

- **Black is proven.** A pixel turns black only when its orbit is shown to be attracted to
  a cycle, or when it lies in a disk around a known interior point that is provably inside.
- **Faster deep zooms.** The GPU skips many iterations at once (bilinear approximation),
  reference orbits are computed 3 to 14 times faster, and proven black spreads to its
  neighbors.
- **Safe on the GPU.** The WebGL boards could queue so much work that macOS reset the GPU.
  Batches are now sized by measured time, and after a failure the CPU continues.
- **Explore mode.** A full-screen view to drag and pinch, with colors that flow as the
  visible region changes. Press Alt-Enter (Cmd-Enter on a Mac) or click the full-screen icon. It starts at the
  most zoomed-in view. When you leave, the grid shows where you ended, the whole set, and up to two views between them.
- **Zoom-out movie.** In explore mode, **M** zooms out smoothly to the whole set, and back.
- **Deep places with long orbits.** Explore mode shows a coarse picture within seconds where the screen stayed black, and needs far fewer steps in tiny copies of the set.
- **Steady edges.** Zooming out in explore mode no longer makes the edges flicker, because it computes a margin.
- **About this place.** In explore mode, point at the zoom in the corner, or tap it, to see the center, the iterations and how much is finished, and to copy a link.
- **Better guesses while you wait.** In explore mode, pixels that are not known yet are black or colored depending on whether their orbits contract.
- **Faster explore mode in grainy places.** The GPU computes only a list of the pixels that are left, instead of waiting for slow pixels all over the picture.
- **The point under the mouse.** In explore mode, press Alt, Cmd or Ctrl alone to see what the point under the mouse does, its orbit, and maps of where you are. In the grid, this hides the yellow boxes and orbits.
- **No limit of a million iterations.** In explore mode the picture gets better for as long as you stay. Pixels that need more iterations than the reference orbit has go back to an earlier point of it that is almost the same.
- **Tiny copies of the set at any depth.** In both modes they are complete within about two seconds, with black pixels that are proven, where many were unfinished after ten. The reference orbit ends after one period, and blocks, checkpoints and pixels all keep in step with that period.
- **Faster deep views in explore mode.** Most of them, and tiny copies of the set, are finished in half the time or less. Pixels skip iterations with polynomials of degree 12 where linear blocks are not accurate any more, and with blocks of any length after each rebase. Both ideas are from [mandelbrot-js](https://github.com/tiberiu02/mandelbrot-js).
- **Faster start of deep views in the grid.** Links between nearby points of the reference orbit are found up to 60 times faster, because the search no longer confuses points that are equal as doubles.
- **Unfinished center pixel.** In some deep views the pixel at the exact center skipped past its own escape and never finished.
- **Long paths of large views.** They are computed a few at a time, the most zoomed-in first,
  because each can need 900 MB on the GPU. That memory is released as soon as a view is done.
- **Smooth colors** without bands, with the **S** key.
- **Pixels appear in the order of their iterations.** **P** replays it, **[** and **]** change the speed.
- A zoomed view grows out of the part that was clicked.

Compared with the version before (`af077ef`), on an Apple GPU:

| Time from click until 99.9% of the new view is computed | Before | After |
|---|---|---|
| Whole set | 209 ms | 87 ms |
| Spirals, 200x | 188 ms | 87 ms |
| 1e10 | 243 ms | 114 ms |
| 1e20 | 374 ms | 147 ms |
| 1e27 | 505 ms | 174 ms |
| Edge of the 1/3 bulb, 30x | 199 ms | 173 ms |

| 330,000 pixels in 12 views, compared with exact iteration | Before | After |
|---|---|---|
| Black, but escapes | 64 | 0 |
| Never finished | 229 | 9 |
| Colored, with an inexact iteration count | 33,899 | 23,102 |

In a large window (1470 x 830 on a Retina display, 5 million pixels), a click from the
whole set shows 95% of the pixels in about 0.9 s, 1.5 to 2.1 s before. The JavaScript objects
of a page with four such views take at most about 0.5 GB, more than 1.2 GB before. Chrome allows
4 GB for a page and its workers together, and closes the page beyond that.

**January 2027: depth.** Both modes now go down to pixels of 1e-290. Before, explore mode stopped at 1e-30, and the grid was limited to the 62 digits of quad-doubles.

- The reference orbit of deep views is computed in fixed point with BigInt, which is 4 times as fast as our quad-doubles and as precise as the pixels need.
- Coordinates have as many float64 numbers as the zoom needs.
- `GpuAdaptiveBoard` has exponents for its derivatives and checkpoints as well, and it compares an orbit with its checkpoint relative to the size of `dz`. In two deep copies of the set, 98% of the pixels are done 2 and 5 times as fast.
- Without WebGPU, `BigZhuoranBoard` computes views below 1e-58 on the CPU.

**January 2027: tiles.** Explore mode computes tiles instead of whole pictures, and keeps them, so going back to a place needs no computing. What it computes ahead depends on what you did in the last minute: zoom and drag a lot, and it prepares for that; linger, and the screen gets nearly all of the time. There still is no limit to the iterations. In simulated use at three deep places, 40 to 97% of the pixels were right at any moment, 15 to 51% before. Opening a deep place and only waiting takes 15 to 50% longer. Keeping tiles and working ahead are ideas from [mandelbrot-js](https://github.com/tiberiu02/mandelbrot-js) by Tiberiu Musat. See [Explore Mode](EXPLORE-MODE.md#tiles).

**January 2027: fewer steps.** Deep views in explore mode are finished 3.3 to 4 times as fast, views of tiny copies of the set 1.1 to 2.5 times, and shallow ones up to twice. Time until 99.5% of a screen of 2400 x 1600 pixels is right, from when the view opens, on an Apple GPU:

| Pixel | Before | After |
|---|---|---|
| 2e-13 | 1.29 s | 0.34 s |
| 1e-20 | 1.58 s | 0.41 s |
| 1e-76 | 1.39 s | 0.38 s |
| 1e-280 | 1.54 s | 0.47 s |
| 5e-78, a copy of the set | 0.52 s | 0.43 s |
| 7e-26, the edge of a copy | 1.78 s | 0.70 s |
| 1e-9, the edge of a copy, 75% black | 3.01 s | 2.54 s |

- Pixels that will escape no longer look for a cycle in vain. That took most of the steps.
- Jumps with polynomials have a term for `dz * dc`, so they also work with pixels of 1e-12 to 1e-17.
- The last pixels of the screen do not wait for the tiles around it.

**January 2027: no black screen between the modes.** On entering explore mode, the picture of the last view stays until there is a better one. On leaving, the last view shows the picture from explore mode until its own pixels are computed, which takes 1 to 2 seconds for deep places.

**January 2027: medium depths.** With pixels of about 1e-10 to 1e-12, explore mode finishes 1.5 to 2.6 times as fast (0.59 to 0.22 s in one view, 1.03 to 0.66 s in another). Jumps with polynomials now have 17 terms with powers of both `dz` and `dc`, so they also work where `dc` is not tiny compared with `dz`.

Known limits: explore mode needs WebGPU. It was not tested on real touch screens or in Safari.

## Technical Milestones

| Year | Milestone |
|------|-----------|
| 2009 | Table-cell and canvas rendering, cycle detection |
| 2020 | High DPI, orbit visualization |
| 2022 | Keyboard controls |
| 2024 | Double-double (DD) precision (~31 digits), perturbation, movie preview, web workers |
| 2025 | WebGPU acceleration, quad-double (QD) precision (~62 digits), MP4 export, i18n, fullscreen |
| 2026 | Proven black pixels, bilinear approximation, explore mode, smooth colors |
| 2027 | BigInt reference orbits, pixels down to 1e-290 |

## The Philosophy

Through all these changes, the core philosophy remains: a single HTML file that
you can save, share, and explore without dependencies. The mathematics of the
Mandelbrot set are timeless; the viewer should be too.

## References

- [Original blog post](http://davidbau.com/archives/2009/09/27/mandelbrot.html)
- [Live explorer](https://mandelbrot.page/)
- [GitHub repository](https://github.com/davidbau/mandelbrot)
- [Deep zoom theory](https://mathr.co.uk/blog/2021-05-14_deep_zoom_theory_and_practice.html) - Claude Heiland-Allen
- [Zhuoran's rebasing](https://fractalforums.org/fractal-mathematics-and-new-theories/28/another-solution-to-perturbation-glitches/4360) - The original forum post
- [Canvas element history](https://en.wikipedia.org/wiki/Canvas_element)
