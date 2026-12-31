/**
 * Unit tests for BatchLimit, which keeps GPU batches short. They run the class from
 * index.html in Node, with a simulated GPU.
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const [classCode] = source.match(/^class BatchLimit \{[\s\S]*?^\}/m);
const BatchLimit = new Function(`${classCode}; return BatchLimit;`)();

// Run batches of up to the given size and return the time of each, in ms
function run(limit, msPerIteration, batches, wanted = 100000) {
  const times = [];
  for (let i = 0; i < batches; i++) {
    const iterations = Math.min(wanted, limit.iterations);
    times.push(iterations * msPerIteration);
    limit.record(iterations, times[i]);
  }
  return times;
}

describe('BatchLimit', () => {
  test('reaches full batches in a few steps on a quick GPU', () => {
    const limit = new BatchLimit();
    run(limit, 1e-5, 4);
    expect(limit.iterations).toBeGreaterThan(100000);
  });

  test.each([1e-3, 1e-2, 0.03])('never runs long at %d ms per iteration', (ms) => {
    const times = run(new BatchLimit(), ms, 50);
    expect(Math.max(...times)).toBeLessThanOrEqual(BatchLimit.TARGET_MS);
    expect(times[49]).toBeGreaterThan(BatchLimit.TARGET_MS / 4);  // but uses the time
  });

  test('recovers after one batch when iterations become slower', () => {
    const limit = new BatchLimit();
    run(limit, 1e-3, 20);
    const times = run(limit, 0.01, 5);
    expect(times[1]).toBeLessThanOrEqual(BatchLimit.TARGET_MS);
  });

  test('small batches do not raise the limit', () => {
    const limit = new BatchLimit();
    run(limit, 1e-5, 20, 100);
    expect(limit.iterations).toBe(BatchLimit.FIRST);
  });
});
