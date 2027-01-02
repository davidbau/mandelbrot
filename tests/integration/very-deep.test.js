/**
 * Integration tests for views deeper than quad-doubles can describe: both modes must show
 * the same pixels as iteration in exact arithmetic.
 */
const { TEST_TIMEOUT, setupBrowser, setupPage, closeBrowser } = require('./test-utils');

// A point on the boundary whose orbit ends in a cycle, so its surroundings look alike at any
// depth and need few iterations. Cut off after some digits, it can be used for any of them.
const BOUNDARY = {
  re: '-0.77661059259970185656403950255299474932817032143986600096924365785204686090459' +
    '87087869614280320504142913293744385181191871713086676213649222522743166627219099' +
    '56102192384247141961376173662251349650949064716330864678100744709875665644526498' +
    '3237348114769587849363429595360430698257987637989',
  im: '0.134608961675028166056737270233057809541187496220403617339979232755439969261824' +
    '34686374673753720867571346542156176411558667716488800448659989231766107654124716' +
    '65957254547656437166294650322153138263014932943834549306648786205329836392513593' +
    '309204091729193444399806460589188944478163945916'
};
// The center of a copy of the set, of which the large part is 1e-75 wide
const COPY = {
  re: '-0.77661059259970185656403950255299474932120776142584665884280381861818335838864' +
    '6838212',
  im: '0.134608961675028166056737270233057809543335288292975520200756987311118635164638' +
    '505578'
};
// A point on the edge of this copy
const COPY_EDGE = {
  re: '-0.77661059259970185656403950255299474932120776142584665884280381861818335838841' +
    '8402319',
  im: '0.134608961675028166056737270233057809543335288292975520200756987311118635164866' +
    '941470'
};
const WIDTH = 200, HEIGHT = 140;

const toFixed = (text, bits) => {
  const [whole, fraction] = text.replace('-', '').split('.');
  const n = (BigInt(whole + fraction) << bits) / 10n ** BigInt(fraction.length);
  return text.startsWith('-') ? -n : n;
};

// The iteration at which the pixel at x, y from the center escapes, or 0 if it does not
function exactCount({ re, im }, pixel, x, y, limit) {
  const bits = BigInt(Math.ceil(-Math.log2(pixel)) + 90);
  const unit = BigInt(Math.round(pixel * 2 ** (Number(bits) - 500) * 2 ** 500));
  const cr = toFixed(re, bits) + BigInt(Math.round(x * 2)) * unit / 2n;
  const ci = toFixed(im, bits) + BigInt(Math.round(y * 2)) * unit / 2n;
  let r = cr, i = ci;
  for (let n = 1; n < limit; n++) {
    const r2 = r * r, i2 = i * i;
    if (r2 + i2 > 4n << (2n * bits)) return n;
    i = (2n * r * i >> bits) + ci;
    r = (r2 - i2 >> bits) + cr;
  }
  return 0;
}

// A double as a fixed-point number, also if it is tiny
const toBig = (x, bits) => {
  if (x === 0) return 0n;
  if (Math.abs(x) < 2 ** -500) return toBig(x * 2 ** 500, bits - 500n);
  const exponent = Math.floor(Math.log2(Math.abs(x))) - 52;
  const shift = bits + BigInt(exponent), n = BigInt(x * 2 ** -exponent);
  return shift >= 0n ? n << shift : n >> -shift;
};

// Follows a point exactly until |z| > 32. Returns null if that takes too long, and else its
// smooth count, and how much that changes per pixel
function exactEscape(cr, ci, bits, pixel, limit) {
  // In two parts, because 2^bits may be too large for a double. Tiny numbers must stay exact:
  // in a copy of the set, orbits come very near 0.
  const half = bits / 2n, low = 2 ** -Number(half), high = 2 ** -Number(bits - half);
  const toNumber = x => {
    const top = Number(x >> half);
    return Math.abs(top) > 2 ** 60 ? top * high : Number(x) * low * high;
  };
  let r = cr, i = ci;
  let dr = 1, di = 0, exponent = 0;  // dz/dc is (dr, di) * 2^exponent
  for (let n = 1; n < limit; n++) {
    const x = toNumber(r), y = toNumber(i), size = Math.hypot(x, y);
    if (size > 32) {
      const change = 2 ** (Math.log2(Math.hypot(dr, di)) + exponent + Math.log2(pixel));
      return { count: n - Math.log2(Math.log2(size)),
        change: change / (size * Math.log(size) * Math.LN2) };
    }
    [dr, di] = [2 * (x * dr - y * di) + 2 ** -exponent, 2 * (x * di + y * dr)];
    if (Math.hypot(dr, di) > 2 ** 200) {
      [dr, di] = [dr * 2 ** -200, di * 2 ** -200];
      exponent += 200;
    }
    [r, i] = [(r * r - i * i >> bits) + cr, (2n * r * i >> bits) + ci];
  }
  return null;
}

describe('Very deep views', () => {
  let browser, page;

  beforeAll(async () => { browser = await setupBrowser(); }, TEST_TIMEOUT);
  afterAll(async () => { await closeBrowser(browser); }, TEST_TIMEOUT);
  beforeEach(async () => {
    page = await setupPage(browser, {}, TEST_TIMEOUT);
    await page.setViewportSize({ width: WIDTH, height: HEIGHT });
  }, TEST_TIMEOUT);
  afterEach(async () => { await page.close(); }, TEST_TIMEOUT);

  const open = async ({ re, im }, pixel, query) => {
    const size = pixel * WIDTH;
    await page.goto(`file://${process.cwd()}/index.html?pixelratio=1&s=${size}` +
      `&c=${encodeURIComponent(`${re}+${im}i`)}&${query}`);
  };
  const hasWebGPU = () => page.evaluate(async () => !!(await navigator.gpu?.requestAdapter()));

  // Most pixels must have the exact count. Some differ, because float32 rounding changes
  // orbits that stay near the boundary for long. No pixel may be black by mistake.
  function expectExact(place, { values, width, height, pixel }, limit, part) {
    let right = 0, escaped = 0, inside = 0;
    for (let i = 11; i < values.length; i += Math.floor(values.length / 200)) {
      const value = Math.round(values[i]);
      if (values[i] === 0) continue;  // Not known yet
      if (value >= limit) continue;                          // Exact iteration would be slow
      const count = exactCount(place, pixel, i % width - width / 2,
        height / 2 - Math.floor(i / width), limit);
      if (value < 0) {
        expect(count).toBe(0);
        inside++;
      } else {
        escaped++;
        if (Math.abs(value - count) <= 1) right++;
      }
    }
    expect(escaped).toBeGreaterThan(60);
    expect(right / escaped).toBeGreaterThan(part);
    return inside;
  }

  // Near the boundary, a tiny shift changes counts a lot, so comparing counts says little.
  // Instead, each pixel must have exactly the count of some point within a small part of a
  // pixel. Where counts change by more than 1 over that distance, all of them are near.
  const MOST_SHIFT = 0.005;
  function expectRight({ values, width, height, pixel, re, im }, limit) {
    const bits = BigInt(Math.ceil(-Math.log2(pixel)) + 90);
    const sum = parts => parts.reduce((all, x) => all + toBig(x, bits), 0n);
    const centerRe = sum(re), centerIm = sum(im);
    let escaped = 0, inside = 0;
    const shifts = [];
    for (let i = 11; i < values.length; i += Math.floor(values.length / 200)) {
      const value = values[i];
      if (value === 0 || value < -1 || value >= limit) continue;  // Not known yet, or slow
      const exact = exactEscape(
        centerRe + toBig((i % width + 0.5 - width / 2) * pixel, bits),
        centerIm + toBig((height / 2 - Math.floor(i / width) - 0.5) * pixel, bits),
        bits, pixel, limit);
      if (value === -1) {
        expect(exact).toBeNull();
        inside++;
      } else {
        escaped++;
        expect(exact).not.toBeNull();
        const rounding = value * 2 ** -23;  // Of a float32
        const difference = Math.max(0, Math.abs(value - exact.count) - rounding);
        shifts.push(Math.min(1, difference) / exact.change);
      }
    }
    expect(escaped).toBeGreaterThan(60);
    expect(Math.max(...shifts)).toBeLessThan(MOST_SHIFT);
    return inside;
  }

  const readBoard = () => page.evaluate(() => {
    const view = explorer.grid.views[0];
    const { dimsWidth, dimsHeight } = view.config;
    return { values: [...view.nn], width: dimsWidth, height: dimsHeight,
      pixel: view.size / dimsWidth, type: view.boardType };
  });
  const boardIsDone = part => page.waitForFunction(part => {
    const view = window.explorer?.grid?.views?.[0];
    return view?.un <= part * view?.nn.length;
  }, part, { timeout: 30000 });

  // Waits until few enough pixels are not known
  const readLayer = async part => {
    await page.waitForFunction(part => {
      const { progress, moving } = explorer.exploreMode;
      return moving === false && progress?.full && progress.unfinished <= part * progress.total;
    }, part, { timeout: 30000 });
    return page.evaluate(() => new Promise(resolve => {
      const mode = explorer.exploreMode;
      mode.onlayer = layer => resolve({ ...layer, values: [...layer.values] });
      mode.worker.postMessage({ type: 'readLayer' });
    }));
  };

  test.each([1e-76, 1e-200, 1e-280])('explore mode is right at pixels of %p', async pixel => {
    await open(BOUNDARY, pixel, 'explore=1');
    if (!await hasWebGPU()) return;
    const layer = await readLayer(0.02);
    expect(layer.pixel / pixel).toBeLessThan(2);  // The region fits in the window
    expectRight(layer, 50000);
  }, TEST_TIMEOUT);

  // The first view has the whole copy, and the second is at its edge, 100 times deeper
  test.each([['center', COPY, 9e-78], ['edge', COPY_EDGE, 5.432539353432523e-80]])(
    'explore mode proves that a tiny copy of the set is black, at its %s', async (_, place, pixel) => {
      await open(place, pixel, 'explore=1');
      if (!await hasWebGPU()) return;
      // Nearly all of them. About 2% and 30% are black
      const layer = await readLayer(0.002);
      expect(expectRight(layer, 300000)).toBeGreaterThan(2);
    }, TEST_TIMEOUT);

  test.each([1e-76, 1e-200, 1e-280])('click mode is right at pixels of %p', async pixel => {
    await open(BOUNDARY, pixel, 'grid=1');
    if (!await hasWebGPU()) return;
    await boardIsDone(0.02);
    const board = await readBoard();
    expect(board.type).toBe('GpuAdaptiveBoard');
    expectExact(BOUNDARY, board, 50000, 0.8);
  }, TEST_TIMEOUT);

  test.each([['center', COPY, 9e-78], ['edge', COPY_EDGE, 5.432539353432523e-80]])(
    'click mode proves that a tiny copy of the set is black, at its %s', async (_, place, pixel) => {
      await open(place, pixel, 'grid=1');
      if (!await hasWebGPU()) return;
      await boardIsDone(0.01);
      expect(expectExact(place, await readBoard(), 300000, 0.4)).toBeGreaterThan(2);
    }, TEST_TIMEOUT);

  // At the center dz is exactly 0, which must not skip the iteration where the orbit escapes
  test('the center pixel is done when the reference orbit escapes', async () => {
    await open({ re: '-0.776610592599701856564039502552994749321207761425846658842803818618183358388418392210355',
      im: '0.134608961675028166056737270233057809543335288292975520200756987311118635164866951579644' }, 5.432539353432523e-83, 'grid=1&debug=w,n');
    if (!await hasWebGPU()) return;
    const result = await page.evaluate(async () => {
      const { config, grid } = explorer, { re, im } = grid.views[0];
      const board = new GpuAdaptiveBoard(0, 5.432539353432523e-83 * 300, re, im, { ...config, exponent: 2,
        dimsWidth: 300, dimsHeight: 300, dimsArea: 90000, aspectRatio: 1 }, 'a');
      await board.ensureGPUReady();
      for (let i = 0; i < 1000 && board.un > 0; i++) {
        await board.iterate(Math.min(board.batchSizer.next(2000), board.maxBatchIters));
      }
      const escape = board.bigRefOrbit.findIndex(([x, y]) => Math.hypot(x, y) > 2);
      return { un: board.un, center: board.nn[150 * 300 + 150], escape };
    });
    expect(result.un).toBe(0);
    expect(result.escape).toBeGreaterThan(100000);
    expect(Math.abs(result.center - result.escape)).toBeLessThanOrEqual(1);
  }, TEST_TIMEOUT);

  // The board gets its GPU state back, and finds the end of the reference orbit again
  test('a board in a tiny copy can move to another worker', async () => {
    await open(COPY, 9e-78, 'grid=1&debug=w,n');
    if (!await hasWebGPU()) return;
    const { middle, board } = await page.evaluate(async ({ re, im }) => {
      const c = parseComplexToQD(`${re}+${im}i`);
      const [dimsWidth, dimsHeight] = [60, 40];
      const config = { ...explorer.config, exponent: 2,
        dimsWidth, dimsHeight, dimsArea: dimsWidth * dimsHeight, aspectRatio: 1.5 };
      const run = async (board, until) => {
        await board.ensureGPUReady();
        for (let i = 0; i < 2000 && !until(board); i++) await board.iterate();
      };
      const first = new GpuAdaptiveBoard(0, 9e-78 * 200, c.re, c.im, config, 'a');
      await run(first, board => board.it > 5000);
      const board = Board.fromSerialized(await first.serialize());
      await run(board, board => board.un < 20);
      return { middle: { un: first.un, loop: first.refOrbitLoop.enabled },
        board: { values: [...board.nn], width: dimsWidth, height: dimsHeight,
          pixel: board.pixelSize, un: board.un } };
    }, COPY);
    expect(middle).toEqual({ un: 2400, loop: true });  // Nothing is finished so early
    expect(board.un).toBeLessThan(20);
    expect(expectExact(COPY, board, 100000, 0.4)).toBeGreaterThan(2);
  }, TEST_TIMEOUT);

  test('without a GPU, the CPU computes them exactly', async () => {
    await open(BOUNDARY, 1e-100, 'grid=1&debug=nogpu,dims:30x20');
    await boardIsDone(0);
    const board = await readBoard();
    expect(board.type).toBe('BigZhuoranBoard');
    expectExact(BOUNDARY, board, 50000, 0.999);
  }, TEST_TIMEOUT);

  test('a click zooms in to the right place, and the URL keeps it', async () => {
    await open(BOUNDARY, 1e-120, 'grid=2&debug=dims:30x20');
    await boardIsDone(0.05);
    const centers = () => page.evaluate(() => explorer.grid.views.map(({ re, im, size }) =>
      [qdToDecimalString(re, 125), qdToDecimalString(im, 125), size]));
    await page.evaluate(() => explorer.zoomManager.cellclick(0, 30 * 5 + 21));
    await page.waitForFunction(() => explorer.grid.views.length === 2 && explorer.grid.views[1] &&
      !explorer.grid.currentUpdateProcess);
    const [right, up] = await page.evaluate(() => {
      const [a, b] = explorer.grid.views;
      return [qdToNumber(toQDSub(b.re, a.re)) / a.size, qdToNumber(toQDSub(b.im, a.im)) / a.size];
    });
    expect(right).toBeCloseTo(0.2, 6);
    expect(up).toBeCloseTo(0.25 * 20 / 30, 2);

    const before = await centers();
    await page.evaluate(() => explorer.urlHandler.updateurl());
    await page.reload();
    await page.waitForFunction(() => window.explorer?.grid?.views?.[1]);
    const after = await centers();
    after.forEach(([re, im, size], i) => {
      expect(re.slice(0, 120)).toBe(before[i][0].slice(0, 120));
      expect(im.slice(0, 120)).toBe(before[i][1].slice(0, 120));
      expect(size / before[i][2]).toBeCloseTo(1, 1);  // It has few digits in the URL
    });
  }, TEST_TIMEOUT);

  test('the wheel zooms far beyond quad-double, and the region survives leaving', async () => {
    await open(BOUNDARY, 1e-57, 'explore=1');
    if (!await hasWebGPU()) return;
    await page.waitForFunction(() => explorer.exploreMode.moving === false);
    const zoomed = await page.evaluate(() => {
      const { camera } = explorer.exploreMode;
      for (let i = 0; i < 40; i++) camera.zoom(10, 30, -20);
      explorer.exploreMode.moved = true;
      return { pixel: camera.pixel, re: qdToDecimalString(camera.re, 99) };
    });
    expect(zoomed.pixel).toBeLessThan(2e-97);
    await page.keyboard.press('Escape');
    const sizes = await page.evaluate(() => new Promise(resolve => {
      const wait = () => {
        const view = explorer.grid.views[3];  // The whole set, two between, and this one
        if (view && !explorer.exploreMode.active) resolve(qdToDecimalString(view.re, 99));
        else setTimeout(wait, 20);
      };
      wait();
    }));
    expect(sizes.slice(0, 90)).toBe(zoomed.re.slice(0, 90));
  }, TEST_TIMEOUT);
});
