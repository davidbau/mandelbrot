/**
 * Unit tests for the proofs that a pixel is inside the set (see "isAttracting").
 */
const path = require('path');
const { setupBrowser, setupPage, closeBrowser } = require('../integration/test-utils');

const TIMEOUT = 60000;

describe('Attracting cycles', () => {
  let browser, page;
  beforeAll(async () => {
    browser = await setupBrowser();
    page = await setupPage(browser);
    await page.goto(`file://${path.join(__dirname, '../../index.html')}`);
  }, TIMEOUT);
  afterAll(async () => { await closeBrowser(browser); }, TIMEOUT);

  const cycleNear = (...args) =>
    page.evaluate(args => hasAttractingCycle(...args), args);

  test('finds the period-2 cycle of c = -1.1 from a nearby point', async () => {
    // The cycle is the pair of roots of z^2 + z + c + 1
    const z = (-1 + Math.sqrt(1 - 4 * (-1.1 + 1))) / 2;
    expect(await cycleNear(z + 0.01, 0.01, -1.1, 0, 2, 2)).toBe(true);
    expect(await cycleNear(z + 0.01, 0.01, -1.1, 0, 4, 2)).toBe(true);  // twice around
  }, TIMEOUT);

  test('rejects cycles that repel', async () => {
    // Every c has fixed points. For c outside the main cardioid both repel.
    const z = (1 - Math.sqrt(1 - 4 * -1.1)) / 2;
    expect(await cycleNear(z, 0, -1.1, 0, 1, 2)).toBe(false);
    expect(await cycleNear(0.5, 0.1, 0.26, 0, 1, 2)).toBe(false);  // c is outside the set
  }, TIMEOUT);

  test('works for a higher exponent', async () => {
    expect(await cycleNear(0.1, 0, 0.1, 0.1, 1, 3)).toBe(true);
    expect(await cycleNear(0.5, 0.5, 0.6, 0.6, 1, 3)).toBe(false);
  }, TIMEOUT);

  test('a return passes only if the bend of the orbit is small enough', async () => {
    const test = (...args) => page.evaluate(args => isAttracting(...args), args);
    expect(await test(1e-3, 0.5, 0, 1, 0)).toBe(true);
    expect(await test(1e-3, 0.5, 0, 1000, 0)).toBe(false);
    expect(await test(0, 1.01, 0, 0, 0)).toBe(false);
  }, TIMEOUT);

  test('refineCycle reaches the cycle in quad-double precision', async () => {
    const error = await page.evaluate(() => {
      const c = toQDc([-1.1, 0]);
      const { z } = refineCycle(toQDc([0.1, 0.01]), c, 2, 2);
      const again = goAroundCycle(z, c, 2, 2).z;
      return Math.abs(qdToNumber(toQDSub(again.slice(0, 4), z.slice(0, 4))));
    });
    expect(error).toBeLessThan(1e-17);
  }, TIMEOUT);

  test('interior distance is right where the boundary is known', async () => {
    const measure = (...args) => page.evaluate(args => interiorDistance(...args), args);
    // The period-2 component is a disk of radius 1/4 around -1
    const middle = await measure([0.05, 0], [-1, 0], 2, 2);
    expect(middle.distance).toBeCloseTo(1 / 16, 8);
    // Four times the shortest period gives the same answer
    const longer = await measure([0.05, 0], [-1, 0], 8, 2);
    expect(longer.period).toBe(2);
    expect(longer.distance).toBeCloseTo(1 / 16, 8);
    expect(await measure([0.5, 0], [0.26, 0], 1, 2)).toBeNull();
  }, TIMEOUT);

  test('interior distance never reaches the boundary', async () => {
    // The main component for each exponent is bounded by z - z^n with |n z^(n-1)| = 1
    const worst = await page.evaluate(() => {
      let worst = 0;
      for (const n of [2, 3, 4, 5]) {
        const rim = Math.pow(1 / n, 1 / (n - 1));
        const cOf = (r, t) => [r * Math.cos(t) - r ** n * Math.cos(n * t),
                               r * Math.sin(t) - r ** n * Math.sin(n * t)];
        const boundary = [];
        for (let t = 0; t < 6.2832; t += 0.001) boundary.push(cOf(rim, t));
        for (let r = 0.05; r < 1; r += 0.09) {
          for (let t = 0.1; t < 6.2; t += 0.3) {
            const c = cOf(rim * r, t);
            const z = [rim * r * Math.cos(t), rim * r * Math.sin(t)];
            const { distance } = interiorDistance(z, c, 1, n);
            const actual = Math.min(...boundary.map(b => Math.hypot(b[0] - c[0], b[1] - c[1])));
            worst = Math.max(worst, distance / actual);
          }
        }
      }
      return worst;
    });
    expect(worst).toBeGreaterThan(0.2);
    expect(worst).toBeLessThan(1);
  }, TIMEOUT);

  test('quad-double and float64 give the same interior distance', async () => {
    const [shallow, deep] = await page.evaluate(() => [
      interiorDistance([0.05, 0], [-1.05, 0.1], 2, 2),
      interiorDistance(toQDc([0.05, 0]), toQDc([-1.05, 0.1]), 2, 2)
    ].map(r => r.distance));
    expect(deep).toBeCloseTo(shallow, 10);
  }, TIMEOUT);
});
