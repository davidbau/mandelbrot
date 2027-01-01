/**
 * Unit tests for tests/utils/coverage.js, which adds up the counts of a script from the
 * page, the workers and unit tests.
 */
const fs = require('fs');
const path = require('path');
const { splitIntoScripts } = require('../utils/coverage');

const html = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const script = id => html.match(new RegExp(`^<script id="${id}"[^>]*>([\\s\\S]*?)</script>`, 'm'))[1];
const math = script('mathCode');

const count = (startOffset, endOffset, count) =>
  ({ functionName: '', isBlockCoverage: true, ranges: [{ startOffset, endOffset, count }] });
const textOf = ({ source }, { ranges: [r] }) => source.slice(r.startOffset, r.endOffset);

describe('splitIntoScripts', () => {
  const worker = `// A worker\n${script('workerCode')}// Math\n${math}`;
  const start = worker.indexOf('function toQDAdd(');
  const end = worker.indexOf('\n}', start) + 2;
  const parts = splitIntoScripts(worker, [count(start, end, 7)]);
  const part = parts.find(({ id }) => id === 'mathCode');

  test('finds each script in the code of a worker', () => {
    expect(parts.map(({ id }) => id).sort()).toEqual(['mathCode', 'workerCode']);
    expect(part.source).toBe(math);
  });

  test('moves positions to those in the script', () => {
    const [ran, ...others] = part.functions.filter(f => f.ranges[0].count === 7);
    expect(others).toEqual([]);
    expect(textOf(part, ran)).toBe(worker.slice(start, end));
  });

  test('adds the functions that never ran, and only those', () => {
    const texts = part.functions.filter(f => f.ranges[0].count === 0).map(f => textOf(part, f));
    expect(texts.some(text => text.startsWith('function toQDMul('))).toBe(true);
    expect(texts.some(text => text.startsWith('function toQDAdd('))).toBe(false);
  });

  test('ignores code that is not in index.html', () => {
    expect(splitIntoScripts('function other() {}', [count(0, 19, 1)])).toEqual([]);
  });
});
