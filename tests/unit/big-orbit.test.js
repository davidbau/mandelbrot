/**
 * Unit tests for fixed-point numbers and orbits. They run the code from index.html in Node.
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const math = source.match(/^<script id="mathCode">([\s\S]*?)<\/script>/m)[1];
const { doubleToBig, bigToDouble, doublesToBig, bigToDoubles, bitsFor, BigOrbit,
  toQDAdd, toQDSub, toQDMul, qdToNumber } = new Function(`${math}
  return { doubleToBig, bigToDouble, doublesToBig, bigToDoubles, bitsFor, BigOrbit,
    toQDAdd, toQDSub, toQDMul, qdToNumber };`)();

describe('Fixed-point numbers', () => {
  test('hold any double that is large enough exactly', () => {
    for (const x of [0, 1, -1, 0.1, -3.999, 2 ** -52, 1e-60, -1.2345e-200, 1e-290, 123456789.25]) {
      expect(bigToDouble(doubleToBig(x, 1100), 1100)).toBe(x);
    }
    expect(doubleToBig(1e-100, 256)).toBe(0n);
  });

  test('hold sums of doubles', () => {
    const sum = [0.1, 1e-18, -3e-36, 1e-54, 2e-71];
    const big = doublesToBig(sum, 400);
    const back = bigToDoubles(big, 400, 5);
    expect(doublesToBig(back, 400)).toBe(big);
    expect(back[0]).toBe(0.1);
  });

  test('have 64 bits more than the pixels need', () => {
    expect(bitsFor(1e-3)).toBe(256);
    for (const pixel of [1e-40, 1e-60, 1e-100, 1e-250]) {
      expect(bitsFor(pixel)).toBeGreaterThanOrEqual(64 - Math.log2(pixel));
      expect(bitsFor(pixel)).toBeLessThan(200 - Math.log2(pixel) + 64);
    }
  });
});

describe('BigOrbit', () => {
  test('agrees with quad-double arithmetic', () => {
    for (const exponent of [2, 3, 5]) {
      let re = [-0.1, 1e-18, 2e-36, 0], im = [0.3, -1e-19, 1e-37, 0];
      const c = [re, im];
      const orbit = new BigOrbit(re, im, exponent, 256);
      for (let i = 0; i < 500; i++) {
        orbit.step();
        let [pr, pi] = [re, im];
        for (let n = 1; n < exponent; n++) {
          [pr, pi] = [toQDSub(toQDMul(pr, re), toQDMul(pi, im)),
            toQDAdd(toQDMul(pr, im), toQDMul(pi, re))];
        }
        [re, im] = [toQDAdd(pr, c[0]), toQDAdd(pi, c[1])];
      }
      const difference = (a, b) => Math.abs(qdToNumber(toQDSub(a, b)));
      expect(difference(bigToDoubles(orbit.re, 256, 4), re)).toBeLessThan(1e-60);
      expect(difference(bigToDoubles(orbit.im, 256, 4), im)).toBeLessThan(1e-60);
    }
  });
});
