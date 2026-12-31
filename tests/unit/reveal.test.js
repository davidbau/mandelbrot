/**
 * Unit tests for Reveal, which draws results in the order of their iterations.
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');

describe('Reveal', () => {
  let Reveal, now, frame, drawn, view, reveal;

  beforeEach(() => {
    now = 0;
    frame = null;
    drawn = [];
    Reveal = new Function('performance', 'requestAnimationFrame', 'cancelAnimationFrame',
      source.match(/^class Reveal \{[\s\S]*?^\}/m)[0] + '; return Reveal;')(
      { now: () => now }, callback => { frame = callback; return 1; }, () => { frame = null; });
    view = {
      config: { revealMs: 300, dimsArea: 100 },
      nn: [],
      grid: { drawRevealed: (v, changes, more) => drawn.push({ now, changes, more }) }
    };
    reveal = new Reveal(view);
  });

  const nextFrame = () => { now += 16; const f = frame; frame = null; f(); };
  const run = () => { while (frame) nextFrame(); };
  const change = (iter, count) => ({ iter, nn: Array(count).fill(0), vv: [] });
  const iterations = () => drawn.flatMap(({ changes }) => changes.map(c => c.iter));

  test('draws in order, over several frames, and all by the deadline', () => {
    reveal.add(Array.from({ length: 50 }, (_, i) => change(i + 1, 2)));
    run();
    expect(iterations()).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    expect(drawn.length).toBeGreaterThan(8);
    expect(drawn[drawn.length - 1].now).toBeLessThanOrEqual(300 + 16);
    expect(drawn.map(({ more }) => more)).toEqual(drawn.map((_, i) => i < drawn.length - 1));
  });

  test('the first pixels appear in the first frame', () => {
    reveal.add([change(1, 90), change(2, 10)]);
    nextFrame();
    expect(iterations()).toEqual([1]);
  });

  test('results that arrive while drawing are sorted into those that wait', () => {
    reveal.add([change(1, 30), change(2, 30), change(5, 30)]);
    nextFrame();
    reveal.add([change(3, 5), change(4, 5), change(6, 5)]);
    run();
    expect(iterations()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  test('the pace follows iterations, not pixels', () => {
    const times = count => {
      drawn = [];
      reveal = new Reveal(view);
      const start = now;
      reveal.add(Array.from({ length: 900 }, (_, i) => change(i + 100, count(i))));
      run();
      return drawn.map(({ now, changes }) => [Math.round(now - start), changes.length]);
    };
    expect(times(i => i % 7 ? 1 : 500)).toEqual(times(() => 1));
  });

  test('once the interval is known, slow regular results are drawn without a pause', () => {
    // Every 600 ms, results for half as many iterations again
    let iter = 100;
    for (let batch = 0; batch < 8; batch++) {
      const end = Math.ceil(iter * 1.5);
      reveal.add(Array.from({ length: end - iter }, (_, i) => change(iter + i, 1)));
      iter = end;
      for (const until = now + 600; now < until;) frame ? nextFrame() : now += 16;
    }
    run();
    const times = drawn.map(d => d.now).filter(t => t > 1200);
    expect(Math.max(...times.slice(1).map((t, i) => t - times[i]))).toBeLessThanOrEqual(48);
    expect(iterations()).toHaveLength(iter - 100);
  });

  test('with a time of 0, draws at once', () => {
    view.config.revealMs = 0;
    reveal.add([change(1, 1), change(2, 1)]);
    expect(iterations()).toEqual([1, 2]);
    expect(frame).toBe(null);
  });

  test('restart draws all known pixels once, from the first iteration', () => {
    view.nn = [5, 0, -7, 2, 5];
    reveal.add([change(9, 1)]);
    reveal.restart();
    run();
    expect(drawn.flatMap(({ changes }) => changes)).toMatchObject([
      { iter: 2, nn: [3], vv: [] }, { iter: 5, nn: [0, 4], vv: [] }, { iter: 7, nn: [], vv: [2] }]);
  });
});
