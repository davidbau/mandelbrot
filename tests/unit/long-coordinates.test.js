/**
 * Unit tests for coordinates of more than four doubles. They run the code from index.html
 * in Node.
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const math = source.match(/^<script id="mathCode">([\s\S]*?)<\/script>/m)[1];
const { coordinateFor, toQDAdd, toQDSub, toQDMul, toQDScale, qdToNumber, qdCompare,
  decimalToQD, qdToDecimalString, parseComplexToQD, shortestCycle, realPart, imaginaryPart } =
  new Function(`${math}
  return { coordinateFor, toQDAdd, toQDSub, toQDMul, toQDScale, qdToNumber, qdCompare,
    decimalToQD, qdToDecimalString, parseComplexToQD, shortestCycle, realPart, imaginaryPart };`)();

describe('Coordinates of very deep views', () => {
  test('are quad-doubles where those are enough, and longer below', () => {
    expect(coordinateFor(1e-3, -0.5)).toEqual([-0.5, 0, 0, 0]);
    expect(coordinateFor(1e-44, [0.1, 1e-18, 0, 0])).toEqual([0.1, 1e-18, 0, 0]);
    expect(coordinateFor(1e-60, 0.1).length).toBe(5);
    expect(coordinateFor(1e-280, 0.1).length).toBeGreaterThan(18);
    expect(coordinateFor(1e-10, coordinateFor(1e-280, 0.1)).length).toBe(4);
  });

  test('keep a step of a pixel exactly', () => {
    for (const pixel of [1e-50, 1e-61, 1e-100, 1e-200, 1e-290]) {
      const x = coordinateFor(pixel, [0.1, 3e-18, -2e-35, 1e-52]);
      const moved = toQDAdd(x, 3 * pixel);
      expect(moved.length).toBe(x.length);
      expect(qdToNumber(toQDSub(moved, x)) / pixel).toBeCloseTo(3, 10);
      expect(qdCompare(moved, x)).toBe(1);
      expect(qdToNumber(toQDSub(toQDAdd(moved, -3 * pixel), x)) / pixel).toBeCloseTo(0, 10);
    }
  });

  test('multiply and scale', () => {
    const x = toQDAdd(coordinateFor(1e-150, 3), 1e-140);
    const square = toQDSub(toQDMul(x, x), 9);
    expect(qdToNumber(square) / 6e-140).toBeCloseTo(1, 10);
    expect(qdToNumber(toQDSub(toQDScale(x, 2), 6)) / 2e-140).toBeCloseTo(1, 10);
  });

  test('can be read and written in decimal', () => {
    const digits = '1234567890'.repeat(15);
    for (const sign of ['', '-']) {
      const text = `${sign}0.${digits}7`;
      const x = decimalToQD(text);
      expect(x.length).toBeGreaterThan(8);
      expect(qdToDecimalString(x, 151)).toBe(text);
      expect(qdToDecimalString(x, 10)).toBe(`${sign}0.123456789`);
    }
    const { re, im } = parseComplexToQD(`-0.${digits}1+0.${digits}2i`);
    expect(qdToDecimalString(re, 151)).toBe(`-0.${digits}1`);
    expect(qdToDecimalString(im, 151)).toBe(`0.${digits}2`);
  });

  test('find cycles', () => {
    const c = [...coordinateFor(1e-100, -1), ...coordinateFor(1e-100, 1e-90)];
    const cycle = shortestCycle([0.01, 0, 0, 0, 0.01, 0, 0, 0], c, 4, 2);
    expect(cycle.period).toBe(2);
    expect(realPart(cycle.z).length).toBe(c.length / 2);
    expect(imaginaryPart(cycle.z).length).toBe(c.length / 2);
  });
});
