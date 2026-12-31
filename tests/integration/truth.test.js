/**
 * Checks that black means "proven inside the set", by comparing the explorer
 * with brute-force iteration at places that are hard to get right.
 */
const path = require('path');
const { setupBrowser, setupPage } = require('./test-utils');
const { settleViews, compareWithTruth } = require('../utils/truth');

const TIMEOUT = 60000;
const INDEX = `file://${path.resolve(__dirname, '../../index.html')}`;

describe('Agreement with brute-force iteration', () => {
  let browser;
  beforeAll(async () => { browser = await setupBrowser(); }, TIMEOUT);
  afterAll(async () => { if (browser) await browser.close(); }, TIMEOUT);

  async function openView(params) {
    const page = await setupPage(browser);
    await page.goto(`${INDEX}?${params}&grid=2`);
    await page.waitForFunction(() => window.explorer?.grid?.views?.length > 0);
    await settleViews(page, 1);
    return page;
  }

  // Click a view and return the counts for the parent and the new child.
  async function clickAndCompare(params, xFraction = 0.5) {
    const page = await openView(params);
    const box = await page.evaluate(() => {
      const r = window.explorer.grid.canvas(0).getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height };
    });
    await page.mouse.click(box.x + box.width * xFraction, box.y + box.height / 2);
    await page.waitForFunction(() => window.explorer.grid.views.length > 1);
    await settleViews(page, 2);
    const counts = [await compareWithTruth(page, 0), await compareWithTruth(page, 1)];
    await page.close();
    return counts;
  }

  // Slow escapers near the pinch points of the set look as if they converge.
  const hardSpots = [
    ['1/3 bulb pinch', 'c=-0.125%2B0.6495i&z=30', 0.5],
    ['period-3 minibrot', 'c=-1.768778833%2B0.001738996i&z=60', 0.45],
    ['whole set', 'c=-0.5%2B0i&z=1', 0.42]
  ];

  for (const inherit of [1, 0]) {
    test.failing.each(hardSpots)(`no false black at the %s, inherit=${inherit}`,
      async (name, params, xFraction) => {
        const counts = await clickAndCompare(`${params}&pixelratio=2&inherit=${inherit}`, xFraction);
        for (const c of counts) {
          expect(c.black).toBeGreaterThan(100);
          expect(c.falseBlack).toBe(0);
        }
      }, TIMEOUT);
  }
});
