/**
 * Unit tests for the typed arrays that carry results from worker to page. They run the
 * code from index.html in Node.
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const part = pattern => source.match(pattern)[0];
const { smoothFraction, packResults, packedBuffers, unpackChanges, CycleStore } = new Function(`
  ${part(/^function packResults[\s\S]*?^\}/m)}
  ${part(/^function smoothFraction[\s\S]*?^\}/m)}
  ${part(/^function packedBuffers[\s\S]*?^\}/m)}
  ${part(/^function unpackChanges[\s\S]*?^\}/m)}
  ${part(/^function toQDc[\s\S]*?^\}/m)}
  ${part(/^function realPart.*$/m)}
  ${part(/^function imaginaryPart.*$/m)}
  ${part(/^function lengthen[\s\S]*?^\}/m)}
  ${part(/^class CycleStore[\s\S]*?^\}/m)}
  return { smoothFraction, packResults, packedBuffers, unpackChanges, CycleStore };`)();

const changeList = [
  { iter: 5, nn: [3, 1], vv: [] },
  { iter: 5e9, nn: [], vv: [{ index: 7, z: [0.5, -1], p: 3 }, { index: 2, z: [0, 1], p: 6 }] },
  { iter: 6e9, nn: [4], vv: [{ index: 0, z: [2, 3], p: 1 }] }
];

describe('Packed results', () => {
  test('unpack to the same pixels per iteration', () => {
    const changes = unpackChanges(packResults(changeList));
    expect(changes.map(({ iter, nn, vv }) => [iter, [...nn], [...vv]])).toEqual([
      [5, [3, 1], []], [5e9, [], [7, 2]], [6e9, [4], [0]]
    ]);
  });

  test('an empty list works', () => {
    expect(unpackChanges(packResults([]))).toEqual([]);
  });

  test('every array can be transferred', () => {
    const packed = packResults(changeList);
    const copy = structuredClone(packed, { transfer: packedBuffers(packed) });
    expect([...copy.inside]).toEqual([7, 2, 0]);
    expect(packed.inside.length).toBe(0);  // It moved
  });

  test('the store finds cycles that arrived in different messages', () => {
    const store = new CycleStore(10);
    store.add(packResults(changeList));
    store.add(packResults([{ iter: 9, nn: [8], vv: [] }]));
    store.add(packResults([{ iter: 9, nn: [], vv: [{ index: 9, z: [1, 2, 3, 4], p: 12 }] }]));
    expect(store.get(7)).toEqual({ z: [0.5, -1], p: 3 });
    expect(store.get(2)).toEqual({ z: [0, 1], p: 6 });
    expect(store.get(0)).toEqual({ z: [2, 3], p: 1 });
    expect(store.get(9)).toEqual({ z: [1, 2, 3, 4], p: 12 });
    expect(store.get(8)).toBeUndefined();
    expect(store.maxPeriod()).toBe(12);
  });

  test('mixed precisions in one message use the highest', () => {
    const store = new CycleStore(3);
    store.add(packResults([{ iter: 1, nn: [], vv: [
      { index: 0, z: [1, 2], p: 1 }, { index: 1, z: [1, 1e-20, 2, 1e-21], p: 1 }] }]));
    expect(store.get(0).z).toEqual([1, 0, 0, 0, 2, 0, 0, 0]);
    expect(store.get(1).z).toEqual([1, 1e-20, 0, 0, 2, 1e-21, 0, 0]);
  });
});

describe('Smooth colors', () => {
  test('fractions stay with their pixels', () => {
    const fractions = new Float32Array([0, -0.25, 0, -0.5, -0.75, 0, 0, 0]);
    const packed = packResults(changeList, fractions);
    expect([...packed.escaped]).toEqual([3, 1, 4]);
    expect([...packed.fractions]).toEqual([-0.5, -0.25, -0.75]);
    expect(packResults(changeList).fractions.length).toBe(0);
  });

  // Walk along a line of points c, and add the fraction to the iteration count
  for (const exponent of [2, 3, 5]) {
    test(`the count is continuous across bands for exponent ${exponent}`, () => {
      const counts = [], iterations = new Set();
      for (let i = 0; i <= 20000; i++) {
        const cr = 1 + i * 5e-5, ci = 0.6;  // All of these escape
        let zr = cr, zi = ci, iter = 1;
        for (; zr * zr + zi * zi <= 4 && iter < 1000; iter++) {
          let pr = zr, pi = zi;
          for (let k = 1; k < exponent; k++) [pr, pi] = [pr * zr - pi * zi, pr * zi + pi * zr];
          [zr, zi] = [pr + cr, pi + ci];
        }
        iterations.add(iter);
        counts.push(iter + smoothFraction(zr, zi, cr, ci, exponent));
      }
      expect(iterations.size).toBeGreaterThan(1);
      const jumps = counts.slice(1).map((x, i) => Math.abs(x - counts[i]));
      expect(Math.max(...jumps)).toBeLessThan(0.02);
    });
  }
});
