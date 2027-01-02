/**
 * Unit tests for SkipTable (bilinear approximation). They run the class from index.html in
 * Node, and compare each block with exact iteration.
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const [classCode] = source.match(/^class SkipTable \{[\s\S]*?^\}/m);
const [anchorCode] = source.match(/^class AnchorTable [\s\S]*?^\}/m);
const [prefixCode] = source.match(/^class PrefixTable [\s\S]*?^\}/m);
const [polynomialCode] = source.match(/^class PolynomialTable [\s\S]*?^\}/m);
const { SkipTable, AnchorTable, PrefixTable, PolynomialTable } = new Function(
  `${classCode}; ${anchorCode}; ${prefixCode};
  ${polynomialCode}; return { SkipTable, AnchorTable, PrefixTable, PolynomialTable };`)();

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

// A block as { a, b, a2, radius }, where the radius is for pixels with |dc| <= dcMax
function readBlock(table, index, dcMax) {
  const at = index * SkipTable.FIELDS;
  const [ar, ai, br, bi, ae, be, logR, logS, a2r, a2i, a2e] = table.data.slice(at, at + 12);
  return {
    index, a: [ar * 2 ** ae, ai * 2 ** ae], b: [br * 2 ** be, bi * 2 ** be],
    a2: [a2r * 2 ** a2e, a2i * 2 ** a2e], radius: 2 ** logR * (1 - dcMax / 2 ** logS)
  };
}

// All blocks as { start, length, a, b, radius }, using the index formula of the shader
function blocksOf(table, dcMax) {
  const popcount = n => n.toString(2).replace(/0/g, '').length;
  const trailingZeros = n => 31 - Math.clz32(n & -n);
  const blocks = [];
  for (let end = 1; end * 8 <= table.points; end++) {
    for (let level = 0; level <= trailingZeros(end); level++) {
      const index = 2 * end - popcount(end) - 1 - (trailingZeros(end) - level);
      blocks.push({ start: 1 + (end - 2 ** level) * 8, length: 8 * 2 ** level,
        ...readBlock(table, index, dcMax) });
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
    const table = new SkipTable(exponent);
    for (const [re, im] of points.slice(1)) table.addPoint(re, im);
    const blocks = blocksOf(table, dcMax);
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
    const table = new SkipTable(2);
    for (const [re, im] of referenceOrbit([-0.743643887037158, 0.131825904205312], 2, 1100).slice(1)) {
      table.addPoint(re, im);
    }
    const longest = blocksOf(table, 1e-20).filter(b => b.radius > 1e-20).map(b => b.length);
    expect(Math.max(...longest)).toBeGreaterThanOrEqual(256);
  });

  test('numbers beyond the range of a float32 keep their exponent', () => {
    const table = new SkipTable(2);
    for (let i = 0; i < 128; i++) table.addPoint(-1.9, 0);  // A = 3.8^128, about 1e74
    const block = blocksOf(table, 1e-90).find(b => b.length === 128);
    expect(Math.hypot(...block.a) / 3.8 ** 128).toBeCloseTo(1, 5);
    expect(block.radius).toBeGreaterThan(0);
  });
});

test('AnchorTable: blocks reach from one point near 0 to the next, and agree with iteration', () => {
  // In a tiny copy of the set, where the orbit comes near 0 every 238 iterations
  const points = referenceOrbit([-0.5535239138955289, 0.5527672900484531], 2, 2400);
  const dcMax = 1e-20;
  const table = new AnchorTable(2);
  for (const [re, im] of points.slice(1)) table.addPoint(re, im);
  expect(table.blocks).toBeGreaterThan(5);
  expect(table.starts.length).toBe(table.blocks);

  const dc = [dcMax * 0.6, -dcMax * 0.7];
  table.starts.forEach((start, block) => {
    const length = table.lengths[block];
    expect(Math.hypot(...points[start + length])).toBeLessThan(AnchorTable.NEAR_ZERO);
    if (block > 0) expect(length).toBe(237);
    const { a, b, radius } = readBlock(table, block, dcMax);
    const first = [radius * 0.7, radius * 0.7];
    let dz = first;
    for (let i = start; i < start + length; i++) dz = exactStep(points[i], dz, dc, 2);
    const skipped = [
      a[0] * first[0] - a[1] * first[1] + b[0] * dc[0] - b[1] * dc[1],
      a[0] * first[1] + a[1] * first[0] + b[0] * dc[1] + b[1] * dc[0]];
    const error = Math.hypot(skipped[0] - dz[0], skipped[1] - dz[1]);
    expect(error / Math.hypot(...dz)).toBeLessThan(length * 2 ** -23);
  });
});

test('PrefixTable: blocks of every length agree with iteration, and end where none is usable', () => {
  const points = referenceOrbit([-0.743643887037158, 0.131825904205312], 2, 1100);
  const table = new PrefixTable(2);
  const fill = dcLeast => {
    table.dcLeast = dcLeast;
    while (table.points < 1000 && !table.isFull()) table.addPoint(...points[table.points + 1]);
    return table.blocks;
  };
  const few = fill(1e-12), more = fill(1e-20);
  expect(few).toBeGreaterThan(30);
  expect(more).toBeGreaterThan(few);
  const dcMax = 1e-21, dc = [dcMax * 0.6, -dcMax * 0.7];
  let dz = dc, smallest = Infinity;  // Where a pixel is after a rebase and one step
  for (let length = 1; length <= more; length++) {
    dz = exactStep(points[length], dz, dc, 2);
    const { a, b, radius } = readBlock(table, length - 1, dcMax);
    expect(radius).toBeLessThanOrEqual(smallest);
    smallest = radius;
    if (radius < dcMax) continue;
    const skipped = [
      a[0] * dc[0] - a[1] * dc[1] + b[0] * dc[0] - b[1] * dc[1],
      a[0] * dc[1] + a[1] * dc[0] + b[0] * dc[1] + b[1] * dc[0]];
    const error = Math.hypot(skipped[0] - dz[0], skipped[1] - dz[1]);
    expect(error / Math.hypot(...dz)).toBeLessThan(length * 2 ** -23);
  }
});

describe('PolynomialTable', () => {
  const times = (p, q) => [p[0] * q[0] - p[1] * q[1], p[0] * q[1] + p[1] * q[0]];

  test.each([
    ['seahorse', [-0.743643887037158, 0.131825904205312], 2],
    ['minibrot', [-1.768778833, 0.001738996], 2],
    ['cubic', [0.4, 0.5], 3],
    ['power 5', [0.55, 0.35], 5]
  ])('%s: blocks agree with exact iteration, and miss no rebase', (name, c, exponent) => {
    const points = referenceOrbit(c, exponent, 1100).filter(([r, i]) => Math.hypot(r, i) < 2);
    const linear = new SkipTable(exponent), table = new PolynomialTable(exponent);
    for (const [re, im] of points.slice(1)) {
      linear.addPoint(re, im);
      table.addPoint(re, im);
    }
    expect(table.blocks).toBe(linear.blocks);
    let usable = 0, largest = 0, worst = 0, wide = 0;
    for (const { index, start, length, a, b } of blocksOf(linear, 0)) {
      const row = table.data.slice(
        index * PolynomialTable.FIELDS, (index + 1) * PolynomialTable.FIELDS);
      const reach = 2 ** row[22];
      if (reach < 1e-30) continue;
      usable++;
      if (row[23] >= -6) wide++;
      largest = Math.max(largest, reach / Math.hypot(...points[start]));
      for (const angle of [0, 1, 2, 3, 4, 5]) {
        const u = [0.99 * Math.cos(angle), 0.99 * Math.sin(angle)];
        const first = u.map(x => x * reach);
        let dz = first, limit = true;
        for (let i = start; i < start + length; i++) {
          if (Math.hypot(...dz) > Math.hypot(...points[i]) / 2) limit = false;
          dz = exactStep(points[i], dz, [0, 0], exponent);
        }
        expect(limit).toBe(true);
        if (Math.hypot(...dz) < 1e-100) continue;  // Doubles end soon after
        let value = [0, 0];
        for (let k = 11; k > 0; k--) {
          value = times([value[0] + row[2 * k - 2], value[1] + row[2 * k - 1]], u);
        }
        const jumped = times(times(a, first), [1 + value[0], value[1]]);
        const error = Math.hypot(jumped[0] - dz[0], jumped[1] - dz[1]);
        expect(error / Math.hypot(...dz)).toBeLessThan(2 ** -22);

        // With the largest dc for which the GPU uses the block, at dz of different sizes
        for (const part of [0.9, 2 ** -3, 2 ** -8]) {
          const start_dz = first.map(x => x * part), v = u.map(x => x * part);
          const ratio = 2 ** Math.min(-4, row[23]);
          const size = ratio * Math.hypot(...times(a, start_dz)) / Math.hypot(...b);
          const dc = [size * Math.cos(angle * 2 + 1), size * Math.sin(angle * 2 + 1)];
          let exact = start_dz;
          for (let i = start; i < start + length; i++) {
            exact = exactStep(points[i], exact, dc, exponent);
          }
          let sum = [0, 0];
          for (let k = 11; k > 0; k--) {
            sum = times([sum[0] + row[2 * k - 2], sum[1] + row[2 * k - 1]], v);
          }
          const own = times(times(a, start_dz), [1 + sum[0], sum[1]]);
          const q = times(times(b, dc), [a[0], -a[1]]).map(x => x / Math.hypot(...a) ** 2 / reach);
          let mixed = [0, 0], at = 24;
          for (let j = 1, qj = [1, 0]; j <= 3; j++, qj = times(qj, q)) {
            for (let i = j === 1 ? 1 : 0; i + j <= 7; i++, at += 2) {
              let term = times([row[at], row[at + 1]], qj);
              for (let k = 0; k < i; k++) term = times(term, v);
              mixed = [mixed[0] + term[0], mixed[1] + term[1]];
            }
          }
          const shift = times(times(b, dc), [1 + mixed[0], mixed[1]]);
          const off = Math.hypot(own[0] + shift[0] - exact[0], own[1] + shift[1] - exact[1]);
          worst = Math.max(worst, off / Math.hypot(...exact));
        }
      }
    }
    expect(worst).toBeLessThan(2 ** -21);
    expect(wide / usable).toBeGreaterThan(0.5);  // dc may be 1/64 of dz in most blocks
    expect(usable).toBeGreaterThan(20);
    expect(largest).toBeGreaterThan(0.01);  // Much more than the 1e-7 of linear blocks
  });
});
