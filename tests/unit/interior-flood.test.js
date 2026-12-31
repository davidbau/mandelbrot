/**
 * Unit tests for InteriorFlood, which spreads black from a proven pixel to its neighbors.
 */
const path = require('path');
const { setupBrowser, setupPage, closeBrowser } = require('../integration/test-utils');

const TIMEOUT = 60000;

describe('InteriorFlood', () => {
  let browser, page;
  beforeAll(async () => {
    browser = await setupBrowser();
    page = await setupPage(browser);
    await page.goto(`file://${path.join(__dirname, '../../index.html')}?debug=w`);
  }, TIMEOUT);
  afterAll(async () => { await closeBrowser(browser); }, TIMEOUT);

  // Spread from the center pixel only. Returns the pixels as offsets from the center.
  const spreadFromCenter = (options) => page.evaluate(({ re, size, z, p, exponent }) => {
    const n = 40;
    const config = { dimsWidth: n, dimsHeight: n, dimsArea: n * n, aspectRatio: 1, exponent };
    const board = new CpuBoard(0, size, toQD(re), toQD(0), config, 1, null);
    board.nn[n * n / 2 + n / 2] = -1;
    const flood = new InteriorFlood(board);
    flood.addSeeds([{ index: n * n / 2 + n / 2, z, p }]);
    return flood.spread(5000).map(({ index, p }) => ({
      x: (index % n - n / 2) * size / n, y: (n / 2 - Math.floor(index / n)) * size / n, p
    }));
  }, options);

  test('fills the period-2 disk and never leaves the set', async () => {
    const found = await spreadFromCenter({ re: -1, size: 0.7, z: [0.01, 0], p: 2, exponent: 2 });
    const inDisk = ({ x, y }) => Math.hypot(x, y) < 0.25;
    const inCardioid = ({ x, y }) => {  // c = x - 1 + iy
      const q = (x - 1.25) ** 2 + y * y;
      return q * (q + x - 1.25) < y * y / 4;
    };
    expect(found.filter(c => !inDisk(c) && !inCardioid(c))).toEqual([]);
    const spacing = 0.7 / 40;
    let expected = 0;
    for (let x = -20; x < 20; x++) {
      for (let y = -19; y <= 20; y++) {
        if (Math.hypot(x, y) * spacing < 0.24) expected++;
      }
    }
    // All of the disk except the center itself
    expect(found.filter(c => Math.hypot(c.x, c.y) < 0.24).length).toBe(expected - 1);
  }, TIMEOUT);

  test('reports the shortest period when the seed has a multiple of it', async () => {
    const found = await spreadFromCenter({ re: -1, size: 0.3, z: [0.01, 0], p: 6, exponent: 2 });
    expect(found.length).toBeGreaterThan(1000);
    expect(new Set(found.map(c => c.p))).toEqual(new Set([2]));
  }, TIMEOUT);

  test('works for a higher exponent', async () => {
    // z^3 + c has an attracting fixed point z when |3 z^2| < 1, so c = z - z^3 with
    // |z| < 3^-0.5. On the real axis that is |c| < 0.3849.
    const found = await spreadFromCenter({ re: 0, size: 1, z: [0, 0], p: 1, exponent: 3 });
    const onAxis = found.filter(c => c.y === 0).map(c => Math.abs(c.x));
    expect(Math.max(...onAxis)).toBeCloseTo(0.375, 10);
  }, TIMEOUT);

  test('gives the same black pixels as plain computation in a deep minibrot', async () => {
    // Real period-12 minibrot, pixels of 1e-14, which need a quad-double cycle
    const result = await page.evaluate(() => {
      const n = 40;
      const config = { dimsWidth: n, dimsHeight: n, dimsArea: n * n, aspectRatio: 1, exponent: 2 };
      const make = () => new QDZhuoranBoard(
        // Half a pixel off the real axis, where pixels are handled separately
        0, 7e-13, decimalToQD('-1.999999117587260825033350728580647136085801336'), toQD(7e-13 / n / 2), config, 1, null);
      const plain = make();
      while (plain.un > 0 && plain.it < 200000) plain.iterate(1000);
      const flooded = make();
      let spread = 0;
      while (flooded.un > 0 && flooded.it < 200000) {
        flooded.iterate(10);
        const before = flooded.un;
        flooded.floodInterior(1000);
        spread += before - flooded.un;
      }
      return { spread, un: flooded.un,
               plain: Array.from(plain.nn, Math.sign), flooded: Array.from(flooded.nn, Math.sign) };
    });
    expect(result.un).toBe(0);
    expect(result.spread).toBeGreaterThan(0);
    // Plain computation may leave a few very slow pixels, which never escape
    expect(result.flooded).toEqual(result.plain.map(sign => sign || -1));
  }, TIMEOUT);
});
