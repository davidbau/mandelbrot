/**
 * Unit tests for BatchSizer, which chooses the size of GPU batches. They run the class from
 * index.html in Node, with a simulated GPU.
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const [classCode] = source.match(/^class BatchSizer \{[\s\S]*?^\}/m);
const BatchSizer = new Function(`${classCode}; return BatchSizer;`)();

// Run batches of up to the given size and return the time of each, in ms
function run(limit, msPerIteration, batches, overhead = 0) {
  const times = [];
  for (let i = 0; i < batches; i++) {
    const iterations = Math.min(100000, limit.next(1e9));
    times.push(overhead + iterations * msPerIteration);
    limit.record(iterations, times[i]);
  }
  return times;
}

describe('BatchSizer', () => {
  test('reaches full batches in a few steps on a quick GPU', () => {
    const limit = new BatchSizer();
    run(limit, 1e-5, 4);
    expect(limit.iterations).toBeGreaterThan(100000);
  });

  test.each([1e-3, 1e-2, 0.03])('never runs long at %d ms per iteration', (ms) => {
    const times = run(new BatchSizer(), ms, 50);
    expect(Math.max(...times)).toBeLessThanOrEqual(BatchSizer.TARGET_MS);
    expect(times[49]).toBeGreaterThan(BatchSizer.TARGET_MS / 4);  // but uses the time
  });

  test('recovers after one batch when iterations become slower', () => {
    const limit = new BatchSizer();
    run(limit, 1e-3, 20);
    const times = run(limit, 0.01, 5);
    expect(times[1]).toBeLessThanOrEqual(BatchSizer.TARGET_MS);
  });

  test('round trips to the GPU do not keep batches small', () => {
    const limit = new BatchSizer();
    limit.record(224, 15);
    run(limit, 1e-4, 6, 12);
    expect(limit.iterations).toBeGreaterThan(50000);
  });

  test('the first batch follows the estimate, but is never large', () => {
    expect(new BatchSizer().next(224)).toBe(224);
    expect(new BatchSizer().next(1e6)).toBe(BatchSizer.FIRST);
  });
});
