/**
 * Unit tests for SkipTable (bilinear approximation). They run the class from index.html in
 * Node, and compare each block with exact iteration.
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const [classCode] = source.match(/^class SkipTable \{[\s\S]*?^\}/m);
const [anchorCode] = source.match(/^class AnchorTable [\s\S]*?^\}/m);
const { SkipTable, AnchorTable } = new Function(
  `${classCode}; ${anchorCode}; return { SkipTable, AnchorTable };`)();

const power = ([r, i], n) => {
  let p = [1, 0];
  for (let k = 0; k < n; k++) p = [p[0] * r - p[1] * i, p[0] * i + p[1] * r];
  return p;
};

function referenceOrbit(c, exponent, length) {
  const points = [[0, 0]];
  while (points.length < length) {
    const [r, i] = power(points[points.length - 1], exponent);
    points.push([r + c[0], i + c[1]]);
  }
  return points;
}

// dz' = (Z + dz)^n - Z^n + dc, expanded so that nothing cancels
function exactStep(Z, dz, dc, exponent) {
  let sum = [0, 0], w = [Z[0] + dz[0], Z[1] + dz[1]];
  for (let k = 0; k < exponent; k++) {
    const a = power(w, k), b = power(Z, exponent - 1 - k);
    sum = [sum[0] + a[0] * b[0] - a[1] * b[1], sum[1] + a[0] * b[1] + a[1] * b[0]];
  }
  return [dz[0] * sum[0] - dz[1] * sum[1] + dc[0], dz[0] * sum[1] + dz[1] * sum[0] + dc[1]];
}

// All blocks as { start, length, a, b, radius }, using the index formula of the shader
function blocksOf(table) {
  const popcount = n => n.toString(2).replace(/0/g, '').length;
  const trailingZeros = n => 31 - Math.clz32(n & -n);
  const blocks = [];
  for (let end = 1; end * 8 <= table.points; end++) {
    for (let level = 0; level <= trailingZeros(end); level++) {
      const index = 2 * end - popcount(end) - 1 - (trailingZeros(end) - level);
      const at = index * SkipTable.FIELDS;
      const [ar, ai, br, bi, ae, be, logR, a2e, a2r, a2i] = table.data.slice(at, at + 10);
      blocks.push({
        index, start: 1 + (end - 2 ** level) * 8, length: 8 * 2 ** level,
        a: [ar * 2 ** ae, ai * 2 ** ae], b: [br * 2 ** be, bi * 2 ** be],
        a2: [a2r * 2 ** a2e, a2i * 2 ** a2e], radius: 2 ** logR
      });
    }
  }
  return blocks;
}

describe('SkipTable', () => {
  test.each([
    ['seahorse', [-0.743643887037158, 0.131825904205312], 2, 1e-20],
    ['minibrot', [-1.768778833, 0.001738996], 2, 1e-12],
    ['cubic', [0.4, 0.5], 3, 1e-15],
    ['power 5', [0.55, 0.35], 5, 1e-15]
  ])('%s: every block agrees with exact iteration', (name, c, exponent, dcMax) => {
    const points = referenceOrbit(c, exponent, 1100)
      .filter(([r, i]) => Math.hypot(r, i) < 2);
    const table = new SkipTable(exponent, dcMax);
    for (const [re, im] of points.slice(1)) table.addPoint(re, im);
    const blocks = blocksOf(table);
    expect(blocks.map(b => b.index).sort((a, b) => a - b))
      .toEqual(Array.from({ length: table.blocks }, (_, i) => i));
    const usable = blocks.filter(b => b.radius > 1e-300);
    expect(usable.length).toBeGreaterThan(10);

    const dc = [dcMax * 0.6, -dcMax * 0.7];
    for (const { start, length, a, b, a2, radius } of usable) {
      const first = [radius * 0.7, radius * 0.7];
      let dz = first, largest = 0;
      for (let i = start; i < start + length; i++) {
        const z = [points[i][0] + dz[0], points[i][1] + dz[1]];
        // Nothing that the skip would miss: no escape, and no rebasing
        expect(Math.hypot(...z)).toBeLessThan(2);
        expect(Math.hypot(...z)).toBeGreaterThan(4 * Math.hypot(...dz));
        dz = exactStep(points[i], dz, dc, exponent);
      }
      const skipped = [
        a[0] * first[0] - a[1] * first[1] + b[0] * dc[0] - b[1] * dc[1],
        a[0] * first[1] + a[1] * first[0] + b[0] * dc[1] + b[1] * dc[0]];
      // Each term may be off by about one float32 rounding per iteration
      // The second derivative with respect to dz, for the attraction certificate
      let der = [1, 0], curv = [0, 0];
      const times = (p, q) => [p[0] * q[0] - p[1] * q[1], p[0] * q[1] + p[1] * q[0]];
      for (let i = start; i < start + length; i++) {
        const f1 = power(points[i], exponent - 1).map(v => v * exponent);
        const f2 = power(points[i], exponent - 2).map(v => v * exponent * (exponent - 1));
        const bend = times(f2, times(der, der)), old = times(f1, curv);
        curv = [bend[0] + old[0], bend[1] + old[1]];
        der = times(f1, der);
      }
      expect(Math.hypot(a2[0] - curv[0], a2[1] - curv[1]) / Math.hypot(...curv)).toBeLessThan(1e-4);
      const scale = Math.hypot(...a) * radius + Math.hypot(...b) * dcMax;
      const error = Math.hypot(skipped[0] - dz[0], skipped[1] - dz[1]);
      expect(error / scale).toBeLessThan(length * 2 ** -23);
    }
  });

  test('blocks cover long stretches of a deep view', () => {
    const table = new SkipTable(2, 1e-20);
    for (const [re, im] of referenceOrbit([-0.743643887037158, 0.131825904205312], 2, 1100).slice(1)) {
      table.addPoint(re, im);
    }
    const longest = blocksOf(table).filter(b => b.radius > 1e-20).map(b => b.length);
    expect(Math.max(...longest)).toBeGreaterThanOrEqual(256);
  });

  test('numbers beyond the range of a float32 keep their exponent', () => {
    const table = new SkipTable(2, 1e-90);
    for (let i = 0; i < 128; i++) table.addPoint(-1.9, 0);  // A = 3.8^128, about 1e74
    const block = blocksOf(table).find(b => b.length === 128);
    expect(Math.hypot(...block.a) / 3.8 ** 128).toBeCloseTo(1, 5);
    expect(block.radius).toBeGreaterThan(0);
  });
});

test('AnchorTable: blocks reach from one point near 0 to the next, and agree with iteration', () => {
  // In a tiny copy of the set, where the orbit comes near 0 every 238 iterations
  const points = referenceOrbit([-0.5535239138955289, 0.5527672900484531], 2, 2400);
  const dcMax = 1e-20;
  const table = new AnchorTable(2, dcMax);
  for (const [re, im] of points.slice(1)) table.addPoint(re, im);
  expect(table.blocks).toBeGreaterThan(5);
  expect(table.starts.length).toBe(table.blocks);

  const dc = [dcMax * 0.6, -dcMax * 0.7];
  table.starts.forEach((start, block) => {
    const length = table.lengths[block];
    expect(Math.hypot(...points[start + length])).toBeLessThan(AnchorTable.NEAR_ZERO);
    if (block > 0) expect(length).toBe(237);
    const [ar, ai, br, bi, ae, be, logR] =
      table.data.slice(block * SkipTable.FIELDS, (block + 1) * SkipTable.FIELDS);
    const first = [2 ** logR * 0.7, 2 ** logR * 0.7];
    let dz = first;
    for (let i = start; i < start + length; i++) dz = exactStep(points[i], dz, dc, 2);
    const skipped = [
      (ar * first[0] - ai * first[1]) * 2 ** ae + (br * dc[0] - bi * dc[1]) * 2 ** be,
      (ar * first[1] + ai * first[0]) * 2 ** ae + (br * dc[1] + bi * dc[0]) * 2 ** be];
    const error = Math.hypot(skipped[0] - dz[0], skipped[1] - dz[1]);
    expect(error / Math.hypot(...dz)).toBeLessThan(length * 2 ** -23);
  });
});
