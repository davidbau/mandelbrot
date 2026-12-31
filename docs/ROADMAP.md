# Roadmap: Correct, Fast, and Pleasant to Explore

Goals agreed after a code review on 2026-12-31. Each step lands as at least one
commit, and each commit message records what was measured. All steps are implemented.

## Phase 1: Correct

A pixel should be black only when it is proven to be inside the set.

1. **Truth test.** Compare the explorer in a real browser against brute-force
   iteration at known hard spots, with inheritance on and off.
2. **Certified black.** "Stopped moving" used to mean "moved less than a tenth of
   a pixel", which slow escapers also satisfy. Treat that as a candidate, and
   paint black only after showing that an attracting cycle exists.
3. **Interior distance.** Inherit black from a coarser view only within a proven
   distance from the boundary, instead of trusting a 3x3 neighborhood.
4. **Safer color inheritance.** Line up deep views with quad-double subtraction,
   and map each child pixel to the nearest parent pixel. The first plan also asked
   for a 5x5 uniform neighborhood, but measurement showed that 3x3 is enough: no
   errors in tens of millions of samples at 300 random places near the boundary.
5. **Earlier precision handoff.** Switch from float32 iteration to perturbation
   before float32 rounding shows, at a measured threshold.
6. **Skipped batches.** A GPU batch that is skipped must not advance the
   iteration count. Also fix the broken error for an unknown `board=`.

## Phase 2: Fast

7. **Finish the interior early.** From the cycle of a pixel proven to be inside,
   Newton's method finds the cycles of its neighbors, so slow pixels near the edge
   do not need to iterate until they settle.
8. **Bilinear approximation.** Skip many perturbation iterations at once in the
   GPU perturbation boards.
9. **Typed arrays.** Send results from worker to page in typed arrays that move without
   being copied. Measurement showed that nearly all of the cost was in black pixels,
   each sent as an object, so other per-pixel arrays stay as they are.

## Phase 3: Pleasant

10. **Explore mode.** A full-screen mode with drag to pan and wheel or pinch to
    zoom. It is an alternative to click-to-zoom, not a replacement. Enter it with
    the Enter key, the full-screen icon, a link in the help text, or a URL argument. Colors adapt smoothly
    as the visible extent changes, as they do in movies.
11. **Animated zoom.** Clicking animates the chosen region into its new view.
12. **Band-free color.** Existing palettes stay as they are. Smooth coloring is
    opt-in for click-to-zoom views.

## After these steps

13. **Beautiful incremental drawing.** Watching a view fill in is part of the pleasure
    of the explorer. Pixels appear in the order of their iterations, at a pace that
    changes smoothly and hides when batches arrive. The GPU keeps its large batches,
    because one iteration per batch would be about 30 times slower.
