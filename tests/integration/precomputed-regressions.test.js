/**
 * @jest-environment node
 */
const path = require('path');
const { setupBrowser, setupPage } = require('./test-utils');

const TEST_TIMEOUT = 60000;

describe('Precomputed inheritance regressions', () => {
  let browser;
  let indexPath;

  beforeAll(async () => {
    indexPath = path.resolve(__dirname, '../../index.html');

    browser = await setupBrowser();
  }, TEST_TIMEOUT);

  afterAll(async () => {
    if (browser) await browser.close();
  }, TEST_TIMEOUT);

  test('computeInheritance passes on black only where it is proven', async () => {
    const page = await setupPage(browser);
    await page.goto(`file://${indexPath}?debug=dims:40x40&pixelratio=1&grid=1&c=-0.75&z=1`, {
      waitUntil: 'domcontentloaded'
    });

    const result = await page.evaluate(() => {
      // Pretend that every pixel of the parent is black, even outside the set
      const grid = window.explorer.grid;
      const parent = grid.views[0];
      parent.nn = new Array(grid.config.dimsArea).fill(-10);
      parent.convergedData = new Map(parent.nn.map((_, i) => [i, { z: [0, 0], p: 2 }]));
      const child = { size: parent.size, re: parent.re, im: parent.im };
      const { cIndices } = grid.computeInheritance(parent, child);

      let outside = 0;
      for (const index of cIndices) {
        const c = parent.currentc(index);
        let zr = 0, zi = 0;
        for (let i = 0; i < 10000; i++) {
          [zr, zi] = [zr * zr - zi * zi + c[0], 2 * zr * zi + c[4]];
          if (zr * zr + zi * zi > 4) { outside++; break; }
        }
      }
      return { inherited: cIndices.length, outside };
    });

    expect(result.inherited).toBeGreaterThan(50);
    expect(result.outside).toBe(0);
    await page.close();
  }, TEST_TIMEOUT);

  test('computeInheritance lines up views that are closer than double precision', async () => {
    const page = await setupPage(browser);
    await page.goto(`file://${indexPath}?debug=dims:40x40&pixelratio=1&grid=1`, {
      waitUntil: 'domcontentloaded'
    });

    const iters = await page.evaluate(() => {
      // Parent colored 5 on the left half and 9 on the right half, at 1e-20 size.
      // The child is centered a quarter of the way in from the left.
      const { config } = window.explorer;
      const w = config.dimsWidth;
      const parent = { k: 0, size: 1e-20, re: toQD(-0.75), im: toQD(0.1) };
      parent.nn = Array.from({ length: config.dimsArea }, (_, i) => i % w < w / 2 ? 5 : 9);
      const child = { k: 1, size: 2e-21, re: toQDAdd(parent.re, toQD(-2.5e-21)), im: parent.im };
      const { dIndices, ranges } = window.explorer.grid.computeInheritance(parent, child);
      return { count: dIndices.length, area: config.dimsArea, first: ranges[0], n: ranges.length };
    });

    expect(iters).toEqual({ count: iters.area, area: iters.area, first: 5, n: 5 });
    await page.close();
  }, TEST_TIMEOUT);

  test('CpuBoard flushes precomputed at the correct iteration', async () => {
    const page = await setupPage(browser);

    await page.goto(`file://${indexPath}?debug=w`, { waitUntil: 'domcontentloaded' });

    const result = await page.evaluate(() => {
      const config = {
        dimsWidth: 1,
        dimsHeight: 1,
        dimsArea: 1,
        aspectRatio: 1,
        exponent: 2
      };
      const inheritedData = { diverged: [{ index: 0, iter: 1 }], converged: [] };
      const board = new CpuBoard(0, 1, 0, 0, config, 1, inheritedData);
      board.iterate(1);
      return board.changeList.map(change => change.iter);
    });

    expect(result).toEqual([1]);

    await page.close();
  }, TEST_TIMEOUT);

  test('GpuBoard reports precomputed pixels even when all pixels are inherited', async () => {
    const page = await setupPage(browser);

    await page.goto(`file://${indexPath}?debug=w`, { waitUntil: 'domcontentloaded' });

    const result = await page.evaluate(async () => {
      const config = {
        dimsWidth: 1,
        dimsHeight: 1,
        dimsArea: 1,
        aspectRatio: 1,
        exponent: 2
      };
      const inheritedData = { diverged: [{ index: 0, iter: 7 }], converged: [] };
      const board = new GpuBoard(0, 1, 0, 0, config, 1, inheritedData);
      board.activeCount = 0;
      await board.compute(1);
      return {
        changeIters: board.changeList.map(change => change.iter),
        nn0: board.nn[0]
      };
    });

    expect(result.changeIters).toEqual([7]);
    expect(result.nn0).toBe(7);

    await page.close();
  }, TEST_TIMEOUT);

  async function getInheritedLogCount(page, boardType, className) {
    const logs = [];
    page.on('console', msg => logs.push(msg.text()));

    await page.goto(
      `file://${indexPath}?debug=dims:20x20,inherit&pixelratio=1&grid=1&board=${boardType}&inherit=1&c=-0.5+0i&z=2`,
      { waitUntil: 'domcontentloaded' }
    );

    await page.waitForFunction(() => {
      const view = window.explorer?.grid?.views?.[0];
      return view && view.unfinished() === 0;
    }, { timeout: 30000 });

    await page.evaluate(() => {
      const grid = window.explorer.grid;
      const parent = grid.views[0];
      const size = parent.size / grid.config.zoomfactor;
      grid.makeView(1, size, parent.re, parent.im, true);
      grid.startViewComputation(1);
    });

    const deadline = Date.now() + 30000;
    let line = null;
    while (Date.now() < deadline) {
      line = logs.find(msg => msg.includes(`Board 1 (${className})`) && msg.includes('received'));
      if (line) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!line) {
      throw new Error(`No inheritance log found for ${className}`);
    }
    const match = line.match(/received (\d+)/);
    return match ? parseInt(match[1], 10) : 0;
  }

  test('GpuZhuoranBoard applies inherited precomputed points', async () => {
    const page = await setupPage(browser);
    const inheritedCount = await getInheritedLogCount(page, 'gpuz', 'GpuZhuoranBoard');
    expect(inheritedCount).toBeGreaterThan(0);
    await page.close();
  }, TEST_TIMEOUT);

  test('GpuAdaptiveBoard applies inherited precomputed points', async () => {
    const page = await setupPage(browser);
    const inheritedCount = await getInheritedLogCount(page, 'gpua', 'GpuAdaptiveBoard');
    expect(inheritedCount).toBeGreaterThan(0);
    await page.close();
  }, TEST_TIMEOUT);
});
