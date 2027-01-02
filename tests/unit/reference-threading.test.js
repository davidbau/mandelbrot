/**
 * Unit tests for ReferenceOrbitThreading. They run the class from index.html in Node,
 * without a browser, and compare it with a brute-force search.
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const [classCode] = source.match(/^class ReferenceOrbitThreading \{[\s\S]*?^\}/m);
const ReferenceOrbitThreading = new Function(`${classCode}; return ReferenceOrbitThreading;`)();
const { WINDOW } = ReferenceOrbitThreading;

function orbit(cr, ci, length) {
  const points = [[0, 0]];
  while (points.length < length) {
    const [r, i] = points[points.length - 1];
    points.push([r * r - i * i + cr, 2 * r * i + ci]);
  }
  return points;
}

function build(points, epsilon) {
  const threading = new ReferenceOrbitThreading(epsilon,
    (i, j) => [points[i][0] - points[j][0], points[i][1] - points[j][1]]);
  for (const [re, im] of points) threading.addPoint(re, im);
  return threading;
}

// The first later point within epsilon, at most WINDOW + 1 steps away
function bruteForce(points, epsilon) {
  return points.map(([re, im], i) => {
    for (let j = i + 1; j < points.length && j <= i + WINDOW; j++) {
      if (Math.abs(points[j][0] - re) <= epsilon && Math.abs(points[j][1] - im) <= epsilon) {
        return j;
      }
    }
    return -1;
  });
}

describe('ReferenceOrbitThreading', () => {
  test.each([
    ['chaotic orbit', -1.9, 0, 1e-3],
    ['chaotic orbit, few links', -1.9, 0, 1e-6],
    ['chaotic orbit, wide reach', -1.9, 0, 0.1],
    ['slow spiral', -0.75, 0.0005, 1e-4],
    ['period 3', -0.1226, 0.7449, 1e-5]
  ])('%s has the same links as a brute-force search', (name, cr, ci, epsilon) => {
    const points = orbit(cr, ci, 6000);
    const threading = build(points, epsilon);
    const expected = bruteForce(points, epsilon);
    expect(Array.from(threading.next.subarray(0, points.length))).toEqual(expected);
    expect(expected.some(j => j >= 0)).toBe(true);
    expected.forEach((j, i) => {
      if (j < 0) return;
      expect(threading.delta[i * 2]).toBe(points[i][0] - points[j][0]);
      expect(threading.delta[i * 2 + 1]).toBe(points[i][1] - points[j][1]);
    });
  });

  test('uses the exact difference when points are equal as doubles', () => {
    const points = [[0.5, 0], [0.5, 0], [0.5, 0]];
    const offset = [0, 3e-25, 1e-26];  // Beyond the precision of a double
    const threading = new ReferenceOrbitThreading(1e-25, (i, j) => [offset[i] - offset[j], 0]);
    for (const [re, im] of points) threading.addPoint(re, im);
    expect(Array.from(threading.next.subarray(0, 3))).toEqual([2, -1, -1]);
    expect(threading.delta[0]).toBe(-1e-26);
  });

  test('an upload starts early enough to include links found since the last one', () => {
    const points = orbit(-1.9, 0, 6000);
    const threading = new ReferenceOrbitThreading(1e-4,
      (i, j) => [points[i][0] - points[j][0], points[i][1] - points[j][1]]);
    const uploaded = new Int32Array(points.length);
    let last = -1;
    points.forEach(([re, im], i) => {
      threading.addPoint(re, im);
      if (i % 700 !== 699 && i !== points.length - 1) return;
      for (let j = ReferenceOrbitThreading.uploadStart(last); j <= i; j++) {
        uploaded[j] = threading.next[j];
      }
      last = i;
    });
    expect(Array.from(uploaded)).toEqual(
      Array.from(threading.next.subarray(0, points.length)));
  });

  test('does not compare points that only look the same as doubles', () => {
    // An orbit that lingers near one place, with steps of 100 times the distance that is near.
    // Every 50th point comes back to the one before.
    const epsilon = 2 ** -200, cell = 2 ** -199;
    const at = i => 200 * (i % 50);  // In half cells
    let compared = 0;
    const threading = new ReferenceOrbitThreading(epsilon, (i, j) => {
      compared++;
      return [(at(i) - at(j)) * cell / 2, 0];
    });
    for (let i = 0; i < 3000; i++) threading.addPoint(0.5, 0.25, at(i), -7);
    expect([...threading.next.slice(0, 2950)]).toEqual(Array.from({ length: 2950 }, (_, i) => i + 50));
    expect(compared).toBeLessThan(2 * 3000);  // It was about 50 for each point
  });
});
