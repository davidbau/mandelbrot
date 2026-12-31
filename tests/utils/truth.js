/**
 * Compare every finished pixel in the explorer against brute-force iteration.
 *
 * Brute force means plain float64 iteration, with no convergence heuristics: a
 * pixel is "inside" only if its orbit stays bounded for `maxIter` iterations or
 * repeats exactly. That is trustworthy while pixels are much larger than 1e-15.
 */

// Wait until every view is finished, or has stopped finding new pixels.
async function settleViews(page, viewCount, { quietMs = 2500, limitMs = 20000 } = {}) {
  await page.evaluate(({ viewCount, quietMs, limitMs }) => new Promise(resolve => {
    const start = performance.now();
    let lastUnfinished = '';
    let lastChange = start;
    const timer = setInterval(() => {
      const views = window.explorer?.grid?.views || [];
      const now = performance.now();
      const unfinished = views.map(v => v.un).join();
      if (unfinished !== lastUnfinished) {
        lastUnfinished = unfinished;
        lastChange = now;
      }
      const allDone = views.length >= viewCount && views.every(v => v.unfinished() === 0);
      if (allDone || now - lastChange > quietMs || now - start > limitMs) {
        clearInterval(timer);
        resolve();
      }
    }, 20);
  }), { viewCount, quietMs, limitMs });
}

// Count disagreements with brute force in view k.
async function compareWithTruth(page, k, maxIter = 40000) {
  return page.evaluate(({ k, maxIter }) => {
    const escapeIteration = (cr, ci) => {
      let zr = cr, zi = ci, savedR = zr, savedI = zi, nextSave = 64;
      for (let i = 1; i < maxIter; i++) {
        const rr = zr * zr, ii = zi * zi;
        if (rr + ii > 4) return i;
        zi = 2 * zr * zi + ci;
        zr = rr - ii + cr;
        if (zr === savedR && zi === savedI) return 0;
        if (i === nextSave) { savedR = zr; savedI = zi; nextSave *= 2; }
      }
      return 0;
    };
    const view = window.explorer.grid.views[k];
    const { dimsWidth, dimsHeight, aspectRatio } = view.config;
    const re = qdToNumber(view.re), im = qdToNumber(view.im);
    const counts = {
      board: view.boardType, unfinished: 0,
      black: 0, falseBlack: 0,
      colored: 0, falseColor: 0, wrongIteration: 0
    };
    for (let j = 0; j < view.nn.length; j++) {
      const n = view.nn[j];
      if (n === 0) { counts.unfinished++; continue; }
      const x = j % dimsWidth, y = Math.floor(j / dimsWidth);
      const truth = escapeIteration(
        re + (x / dimsWidth - 0.5) * view.size,
        im + (0.5 - y / dimsHeight) * view.size / aspectRatio);
      if (n < 0) {
        counts.black++;
        if (truth) counts.falseBlack++;
      } else {
        counts.colored++;
        if (!truth) counts.falseColor++;
        else if (truth !== n) counts.wrongIteration++;
      }
    }
    return counts;
  }, { k, maxIter });
}

module.exports = { settleViews, compareWithTruth };
