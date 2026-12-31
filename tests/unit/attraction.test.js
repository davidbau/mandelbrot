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
});
