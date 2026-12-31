/**
 * When the GPU fails, the explorer must stop using it and finish on the CPU.
 */
const path = require('path');
const { setupBrowser, setupPage, isBrowserStack } = require('./test-utils');
const { settleViews, compareWithTruth } = require('../utils/truth');

const TIMEOUT = 60000;
const INDEX = `file://${path.resolve(__dirname, '../../index.html')}`;

(isBrowserStack() ? describe.skip : describe)('GPU failure', () => {
  let browser;
  beforeAll(async () => { browser = await setupBrowser(); }, TIMEOUT);
  afterAll(async () => { if (browser) await browser.close(); }, TIMEOUT);

  const failures = {
    'loses its context': board => {
      const run = board.doGpuIterations;
      board.doGpuIterations = function (n) {
        if (this.it > 100) this.gl.getExtension('WEBGL_lose_context').loseContext();
        run.call(this, n);
      };
    },
    // Seen on macOS after a GPU reset
    'silently ignores commands': board => {
      board.doGpuIterations = function (n) { this.it += n; };
      board.runReductionPasses = () => {};
    }
  };

  test.each(Object.keys(failures))('the CPU finishes a view when WebGL %s', async (name) => {
    const page = await setupPage(browser);
    await page.goto(`${INDEX}?debug=w,nogpu&grid=6&pixelratio=1&z=1&c=-0.6%2B0.3i&board=gl`);
    await page.waitForFunction(() => window.explorer?.grid?.views?.length > 0);
    await page.evaluate(source => {
      const breakBoard = (0, eval)(`(${source})`);
      const add = FractalWorker.prototype.replaceLostBoard;
      window.replaced = 0;
      FractalWorker.prototype.replaceLostBoard = function (board) {
        window.replaced++;
        return add.call(this, board);
      };
      const run = GlBoard.prototype.runBatch;
      GlBoard.prototype.runBatch = function (n) {
        if (!this.broken) { this.broken = true; breakBoard(this); }
        return run.call(this, Math.min(n, 60));  // Fail in the middle of the view
      };
    }, failures[name].toString());
    // A new view, because the first may be finished already
    const box = await page.evaluate(() => {
      const r = window.explorer.grid.canvas(0).getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    });
    await page.mouse.click(box.x, box.y);
    await page.waitForFunction(() => window.explorer.grid.views.length > 1);
    await settleViews(page, 2);
    expect(await page.evaluate(() => window.replaced)).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.explorer.grid.views[1].boardType)).toBe('CpuBoard');
    const counts = await compareWithTruth(page, 1);
    expect(counts.unfinished).toBe(0);
    expect(counts.falseBlack).toBe(0);
    await page.close();
  }, TIMEOUT);
});
