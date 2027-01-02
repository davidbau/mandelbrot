Interactive Mandelbrot Explorer
===============================

[<img src="media/mandelbrot.png">](http://davidbau.com/mandelbrot/)

[Javascript Mandelbrot explorer.](https://mandelbrot.page/)
Click to zoom.
Click yellow zoom number to enlarge.

[The page](http://davidbau.com/mandelbrot/)
shows more fractal detail over time by refining
iterations infinitely as you explore.

Yellow dots show orbits. Red dots show limit cycles.
The popup shows details at a point.

Written by David Bau as a Javascript example in 2009; updated in 2020
to handle high device pixel ratios, show orbits, and calculate
periodicity. Updated again in 2024 to add double-double (DD) precision for zooms to 10^30.
Updated in 2025 to add GPU support and quad-double (QD) precision for zooms beyond 10^60.
Updated in 2027 to zoom to 10^290, with BigInt reference orbits.

This project is an experiment in
[vibe coding](https://davidbau.com/archives/2025/12/16/vibe_coding.html), using
LLM agents to build complexity beyond what a single human coder has time to understand.
The 2022 version was the last written without AI assistance; since then, the codebase
has grown from 779 to over 12,000 lines with the help of Claude.

URL parameter options: use `?grid=3` to select 3-column view,
                   `c=-0.14-0.65i` to set center,
               and `z=5.0` to set zoom level.
See [docs/URL-PARAMETERS.md](docs/URL-PARAMETERS.md) for the full list.

Implementation notes.  To minimize computation, the code identifies both
points that diverge and points that converge.  The algorithm can
identiify convergence to periodic cylces of arbitrarily long length.
Does a sparse computation, iterating only points that have not yet
diverged or converged to a cycle, and continues computation to an
infinite number of iterations to render crisp fractals over time.

## Documentation

- [Design](https://mandelbrot.page/design/) - Diagrams of the threads, GPU pipelines, data and mathematics
- [Architecture](docs/ARCHITECTURE.md) - How the code is organized
- [Algorithms](docs/ALGORITHMS.md) - Perturbation theory, cycle detection, double-double (DD) precision
- [Math](docs/MATH.md) - Deep dive into the double-double (DD) arithmetic
- [Quad-Double Precision](docs/QD-PRECISION.md) - Ultra-deep zoom with quad-double (QD, 62 digits)
- [Computation](docs/COMPUTATION.md) - Workers, GPU acceleration, scheduling
- [GPU Shaders](docs/GPU-SHADERS.md) - In-depth explanation of the WebGPU shader implementation
- [Colors](docs/COLORS.md) - Histogram-based coloring, HCL color space
- [Explore Mode](docs/EXPLORE-MODE.md) - Full-screen drag and pinch, smooth colors
- [Movies](docs/MOVIES.md) - Smooth zoom animations, video encoding
- [URL Parameters](docs/URL-PARAMETERS.md) - Full list of URL options
- [Development](docs/DEVELOPMENT.md) - Build setup, testing, contributing
- [Changelog](docs/CHANGELOG.md) - History from 2009 to present

[David Bau](http://davidbau.com/archives/2009/09/27/mandelbrot.html)
