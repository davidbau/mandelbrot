/**
 * Unit tests for the camera and the colors of explore mode. They run the code from
 * index.html in Node.
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const part = pattern => source.match(pattern)[0];
const math = source.match(/^<script id="mathCode">([\s\S]*?)<\/script>/m)[1];
const { ExploreCamera, ExploreColors, MIN_PIXEL, toQDSub, qdToNumber } = new Function(`
  ${math}
  ${part(/^class ExploreCamera[\s\S]*?^\}/m)}
  ${part(/^class ExploreColors[\s\S]*?^\}/m)}
  return { ExploreCamera, ExploreColors, MIN_PIXEL, toQDSub, qdToNumber };`)();

const difference = (a, b) => qdToNumber(toQDSub(a, b));

describe('ExploreCamera', () => {
  // Where a point of the screen is, relative to a fixed point, in quad-double
  const place = (camera, right, origin) =>
    difference(camera.re, origin) + right * camera.pixel;

  test('zooming keeps the point under the pointer in place', () => {
    const camera = new ExploreCamera(-0.75, 0.1, 1e-20, 1);
    const origin = camera.re;
    const before = place(camera, 300, origin);
    camera.zoom(7, 300, -200);
    expect(camera.pixel).toBeCloseTo(1e-20 / 7, 30);
    expect(place(camera, 300, origin) / before).toBeCloseTo(1, 10);
  });

  test('panning there and back is exact far below double precision', () => {
    const camera = new ExploreCamera(-0.75, 0.1, 1e-28, 1);
    const { re, im } = camera;
    for (let i = 0; i < 100; i++) camera.pan(3, -5);
    expect(difference(camera.re, re) / 3e-26).toBeCloseTo(1, 10);
    for (let i = 0; i < 100; i++) camera.pan(-3, 5);
    expect(Math.abs(difference(camera.re, re))).toBeLessThan(1e-38);
    expect(Math.abs(difference(camera.im, im))).toBeLessThan(1e-38);
  });

  test('a smooth zoom ends at the full factor, for any frame rate', () => {
    for (const ms of [4, 16, 100]) {
      const camera = new ExploreCamera(0, 0, 1e-3, 1);
      camera.zoomSmoothly(8, 100, 0);
      let frames = 0;
      while (camera.advance(ms)) frames++;
      expect(frames).toBeGreaterThan(1);
      expect(camera.pixel * 8 / 1e-3).toBeCloseTo(1, 10);
    }
  });

  test('a click goes to the deepest level of tiles within its factor', () => {
    const { levelWithin } = ExploreCamera;
    for (const level0 of [0.003, 7e-200]) {
      expect(levelWithin(level0, 4, level0) / level0).toBeCloseTo(1 / 4, 12);
      // Rounding errors of earlier zooms do not matter
      expect(levelWithin(level0 * (1 + 1e-10), 4, level0) / level0).toBeCloseTo(1 / 4, 12);
      for (const zoom of [0.01, 0.9, 1.1, 1.9, 3, 1e6]) {
        const before = level0 / zoom, after = levelWithin(before, 4, level0);
        const halvings = Math.log2(level0 / after);
        expect(halvings).toBeCloseTo(Math.round(halvings), 9);
        expect(before / after).toBeGreaterThan(2);
        expect(before / after).toBeLessThanOrEqual(4 * (1 + 1e-5));
      }
    }
  });

  test('zoom stops at both limits', () => {
    const camera = new ExploreCamera(0, 0, 1e-289, 0.01);
    camera.zoom(1e6, 100, 100);
    expect(camera.pixel).toBe(MIN_PIXEL);
    const { re } = camera;
    camera.zoom(2, 100, 100);
    expect(camera.re).toEqual(re);  // It does not drift at the limit
    camera.zoom(1e-300, 0, 0);
    expect(camera.pixel).toBe(0.01);
  });

  test('while it zooms out, it looks further ahead the faster it goes', () => {
    const margin = factor => {  // Of a pinch that zooms by this factor in each frame
      const camera = new ExploreCamera(0, 0, 1e-9, 1);
      for (let i = 0; i < 20; i++) {
        camera.zoom(factor, 0, 0);
        camera.measureSpeed(16);
      }
      return camera.ahead(100, [0, 0]).pixel / camera.pixel;
    };
    expect(margin(1)).toBe(1);
    expect(margin(1.05)).toBe(1);  // It zooms in
    expect(margin(0.99)).toBeGreaterThan(1.1);
    expect(margin(0.96)).toBeGreaterThan(margin(0.99));
    expect(margin(0.5)).toBeCloseTo(4, 5);
  });

  test('a glide slows down and stops', () => {
    const camera = new ExploreCamera(0, 0, 1, 1);
    camera.glide(2, 0);
    let frames = 0;
    while (camera.advance(16) && frames < 1000) frames++;
    expect(frames).toBeLessThan(200);
    expect(qdToNumber(camera.re)).toBeGreaterThan(300);
    expect(qdToNumber(camera.im)).toBe(0);
  });
});

describe('ExploreColors', () => {
  const theme = (i, fraction) => [Math.round(255 * fraction), 0, 0, 255];
  const histogram = entries => {
    const counts = new Uint32Array(ExploreColors.COUNT);
    for (const [i, count] of entries) counts[i] = count;
    return counts;
  };
  const red = (colors, i) => colors[i * 4];

  test('the first histogram applies at once', () => {
    const colors = new ExploreColors();
    expect(colors.advance(16, theme, 1)).toBeNull();
    colors.setHistogram(histogram([[100, 1], [200, 3]]));
    const table = colors.advance(16, theme, 1);
    expect([99, 100, 199, 200].map(i => red(table, i))).toEqual([0, 64, 64, 255]);
  });

  test('later histograms change the colors gradually, and then it is quiet', () => {
    const colors = new ExploreColors();
    colors.setHistogram(histogram([[100, 1]]));
    colors.advance(16, theme, 1);
    colors.setHistogram(histogram([[300, 1]]));
    const steps = [];
    for (let table; (table = colors.advance(16, theme, 1)); ) steps.push(red(table, 200));
    expect(steps.length).toBeGreaterThan(20);
    expect(steps.every((x, i) => i === 0 || x <= steps[i - 1])).toBe(true);
    expect(steps[0]).toBeGreaterThan(200);
    expect(steps[steps.length - 1]).toBe(0);
    expect(colors.advance(16, theme, 1)).toBeNull();
  });

  test('a new theme applies at once, and an all black view keeps the colors', () => {
    const colors = new ExploreColors();
    colors.setHistogram(histogram([[100, 1]]));
    while (colors.advance(100, theme, 1));
    colors.setHistogram(histogram([]));
    expect(colors.advance(16, theme, 1)).toBeNull();
    expect(red(colors.advance(16, () => [7, 7, 7, 255], 1), 0)).toBe(7);
  });
});

describe('The speed of the zoom-out movie', () => {
  const ExploreTour = new Function(
    `${part(/^class ExploreTour[\s\S]*?^\}/m)}\n return ExploreTour;`)();

  // Prepare with frames that take msEach(k) for frame k, and return the tour when it starts
  const prepare = (needs, msEach) => {
    const tour = new ExploreTour({ pixel: 1 }, { pixel: 2 ** (needs.length - 1) }, null);
    tour.needs = needs;
    let next = msEach(0);
    for (let time = 0; !tour.prepare(100); time += 100) {
      for (; time >= next && tour.ready < needs.length; next += msEach(tour.ready)) tour.ready++;
    }
    return tour;
  };
  const needs = Array.from({ length: 60 }, (_, k) => k < 30 ? 300000 : 1000);

  test('is full, after a short time, when frames are quick', () => {
    const tour = prepare(needs, () => 300);
    expect(tour.cruise).toBe(ExploreTour.FASTEST);
    expect(tour.elapsed).toBeLessThan(5000);
  });

  test('lets every frame be ready in time when the deep ones are slow', () => {
    const msEach = k => k < 30 ? 9000 : 100;
    const tour = prepare(needs, msEach);
    expect(tour.elapsed).toBeLessThanOrEqual(ExploreTour.PREPARE_MS + 100);
    expect(tour.cruise).toBeLessThan(ExploreTour.FASTEST);
    let time = 0;
    for (let k = tour.ready; k < needs.length; k++) {
      time += msEach(k) / 1000;
      if (tour.cruise > ExploreTour.SLOWEST) expect((k - 1) / tour.cruise).toBeGreaterThan(time);
    }
  });
});

const explore = new Function(`
  ${math}
  ${part(/^class ExploreFutures[\s\S]*?^\}/m)}
  ${part(/^class ExploreGrid[\s\S]*?^\}/m)}
  ${part(/^class ExploreArea[\s\S]*?^\}/m)}
  ${part(/^class ExploreTile[\s\S]*?^\}/m)}
  ${part(/^class ExploreLayer[\s\S]*?^\}/m)}
  return { ExploreFutures, ExploreGrid, ExploreTile, ExploreLayer };`)();

describe('A frame of the zoom-out movie', () => {
  const { ExploreLayer } = explore;
  const SIZE = 100;

  // Returns the iterations after which the layer settles. left(n) is the part of its pixels
  // that is unknown after n iterations.
  const settlesAt = left => {
    const layer = new ExploreLayer(null, { pixel: 1, re: [0], im: [0] }, SIZE, SIZE);
    for (let n = 100; n < 1e6; n += 100) {
      layer.iterations = n;
      layer.unfinished = left(n) * SIZE * SIZE;
      if (layer.settles()) return n;
    }
    return null;
  };

  test('waits for the first escapes of a deep place, instead of taking all of it as inside', () => {
    const FIRST_ESCAPE = 20000;
    expect(settlesAt(n => n < FIRST_ESCAPE ? 1 : 0.3)).toBeGreaterThan(FIRST_ESCAPE);
    expect(settlesAt(() => 1)).toBeNull();
  });

  test('settles at once when hardly any pixels are left', () => {
    expect(settlesAt(n => n < 700 ? 0.5 : 0.0005)).toBe(700);
  });

  test('settles when more iterations hardly change it', () => {
    expect(settlesAt(n => n < 1000 ? 1 : 0.3)).toBeLessThan(5000);
  });
});

describe('Predicting where the user will look', () => {
  const { ExploreFutures } = explore;
  const SCREEN = { width: 1000, height: 600 };
  const sum = (futures, part) => futures.reduce((total, f) => total + part(f), 0);

  // A minute in which camera(t) is where the user looks, t in seconds
  const after = (camera, focus = [0, 0], moving = true) => {
    const futures = new ExploreFutures();
    for (let t = 0; t <= 60; t += 0.1) futures.record(t * 1000, camera(t), focus, moving);
    return futures;
  };
  const at = (pixel, re = 0, im = 0) => ({ pixel, re: [re, 0, 0, 0], im: [im, 0, 0, 0] });

  test('nothing is known: the user most likely stays, and the weights add up to 1', () => {
    const futures = new ExploreFutures().predict(0, [0, 0], false, SCREEN);
    expect(sum(futures, f => f.weight)).toBeCloseTo(1);
    expect(futures[0]).toMatchObject({ size: 1, right: 0, up: 0 });
    expect(futures[0].weight).toBeGreaterThan(0.95);
    expect(futures.length).toBeGreaterThan(5);
  });

  test('who zooms in steadily will be deeper soon, at the point under the pointer now', () => {
    const futures = after(t => at(2 ** -t)).predict(60000, [200, -100], true, SCREEN);
    expect(sum(futures, f => f.weight)).toBeCloseTo(1);
    const oneSecond = futures.find(f => Math.abs(f.size - 0.5) < 1e-6);
    expect(oneSecond.right).toBeCloseTo(100);  // (200, -100) stays where it is
    expect(oneSecond.up).toBeCloseTo(-50);
    expect(sum(futures, f => f.size < 0.9 ? f.weight : 0)).toBeGreaterThan(0.3);
    expect(sum(futures, f => f.size > 1.1 ? f.weight : 0)).toBeLessThan(0.01);
  });

  test('who pans will go on in that direction', () => {
    const futures = after(t => at(0.01, t)).predict(60000, [0, 0], true, SCREEN);
    expect(futures.some(f => Math.abs(f.right - 100) < 1e-6 && f.size === 1)).toBe(true);
    expect(sum(futures, f => f.right > 0 ? f.weight : 0)).toBeGreaterThan(0.3);
  });

  test('a move after a pause is expected again, and less so the longer the user lingers', () => {
    // At rest, apart from a zoom by 2 at some times
    const futures = new ExploreFutures();
    const stays = [];
    for (let t = 0; t <= 100; t += 0.1) {
      const zooms = Math.min(4, Math.floor(t / 3));
      futures.record(t * 1000, at(2 ** -zooms), [0, 0], false);
      if ([12, 30, 100].some(time => Math.abs(t - time) < 0.01)) {
        stays.push(futures.predict(t * 1000, [0, 0], false, SCREEN)[0].weight);
      }
    }
    expect(stays[0]).toBeLessThan(0.95);
    expect(stays[1]).toBeGreaterThan(stays[0]);
    expect(stays[2]).toBeGreaterThan(0.99);
  });
});

describe('Tiles', () => {
  const { ExploreGrid, ExploreTile } = explore;
  const DEEP = { re: [-0.75, 1e-20, 0, 0], im: [0.1, 0, 0, 0], pixel: 1e-24 };

  // The first pixel of a tile, as an exact place
  const corner = (grid, tile) => grid.placeOfTile(tile);

  test('contain the points of their parents, at every depth and place', () => {
    const grid = new ExploreGrid(DEEP);
    grid.origin = [12345678901234567890n << 1293n, -98765432109876543210n << 1290n];
    for (const level of [-40, -1, 0, 1, 17, 800]) {
      for (const [column, row] of [[0, 0], [5, -3], [-8, 7]]) {
        const tile = { level, column, row };
        grid.childrenOf(tile).forEach((child, quarter) => {
          expect(grid.parentOf(child)).toEqual({ ...tile, quarter });
          // A quarter is half a tile to the right or down
          const half = (1n << grid.shiftAt(level)) / 2n;
          const [x, y] = corner(grid, tile);
          expect(corner(grid, child)).toEqual(
            [x + BigInt(quarter & 1) * half, y + BigInt(quarter >> 1) * half]);
        });
      }
    }
  });

  test('stay where they are when the origin moves', () => {
    const grid = new ExploreGrid(DEEP);
    const near = new ExploreTile({ level: 3, column: 4, row: -5 });
    const coarse = new ExploreTile({ level: -20, column: 0, row: 0 });
    const far = new ExploreTile({ level: 40, column: 1, row: 1 });
    const before = [near, coarse].map(tile => corner(grid, tile));
    const place = grid.placeOf({ ...DEEP, re: [-0.75, 1e-20 + 3e-19, 0, 0] });
    expect(grid.moveOrigin(place, [near, coarse, far])).toEqual([near, coarse]);
    expect([near, coarse].map(tile => corner(grid, tile))).toEqual(before);
  });

  test('have keys of their own', () => {
    const keys = [];
    for (const level of [-30, 0, 1000]) {
      for (const column of [-500000, -1, 0, 500000]) {
        for (const row of [-500000, 0, 1]) keys.push(ExploreGrid.keyOf({ level, column, row }));
      }
    }
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys.every(Number.isSafeInteger)).toBe(true);
  });

  test('have no point on the real axis, where points would take forever', () => {
    const grid = new ExploreGrid({ re: [-0.5, 0, 0, 0], im: [0, 0, 0, 0], pixel: 0.01 });
    for (const level of [0, 1, 2, 9]) {
      const [, y] = grid.positionAt(level, grid.placeOf({ re: [0, 0, 0, 0], im: [0, 0, 0, 0] }));
      expect(Math.abs(y - Math.round(y))).toBeGreaterThan(0.3);
    }
  });

  test('the slower pixels finish, the less a step is worth', () => {
    const tile = new ExploreTile({ level: 0, column: 0, row: 0 });
    const fresh = tile.rate(100);
    tile.record(90, tile.total, 90, 90);
    expect(tile.rate(100)).toBeGreaterThan(fresh);  // Soon the first ones will finish
    tile.record(30, tile.total / 10, 120, 120);
    tile.record(200, tile.total / 20, 320, 320);
    const half = tile.rate(100);
    tile.record(1000, tile.total / 20, 1320, 1320);
    expect(half).toBeLessThan(fresh);
    expect(tile.rate(100)).toBeLessThan(half / 10);
  });
});

describe('The end of the reference orbit', () => {
  const { ExploreOrbit, OrbitReturns } = new Function(`
    ${math}
    ${part(/^class OrbitReturns[\s\S]*?^\}/m)}
    ${part(/^const BigReferenceOrbitMixin[\s\S]*?^\};/m)}
    ${part(/^class ExploreOrbit[\s\S]*?^\}/m)}
    return { ExploreOrbit, OrbitReturns };`)();
  const LEAST_JUMP = ExploreOrbit.LEAST_JUMP;
  const fill = (re, im, radius = 0) => {
    ExploreOrbit.MAX_POINTS = LEAST_JUMP + 5000;  // To save time
    const orbit = new ExploreOrbit(2, [re, 0, 0, 0], [im, 0, 0, 0], 1e-20);
    orbit.setRadius(radius);
    orbit.extend(1e9, Infinity);
    return orbit;
  };

  test('is where the orbit comes back, as near as the orbits of the view are spread out', () => {
    const orbit = fill(-1, 0, 1e-17);  // 0, -1, 0, -1...
    expect(orbit.returns.period).toBe(2);
    expect(orbit.refIterations).toBe(OrbitReturns.LEAST);
    expect(orbit.jump).toEqual({ to: 0, delta: [0, 0] });
    expect(orbit.returns.isInCopy()).toBe(false);

    // Near -1, the orbit comes back less exactly. A smaller view needs it to be nearer.
    const near = fill(-1.1, 0, 1e-3);
    const first = near.refIterations;
    near.setRadius(1e-17);
    expect(near.canGrow()).toBe(true);
    near.extend(1e9, Infinity);
    expect(near.refIterations).toBeGreaterThan(first);
    expect((near.refIterations - near.jump.to) % 2).toBe(0);
    expect(Math.hypot(...near.jump.delta)).toBeLessThan(1e-16);
    near.setRadius(1);  // A larger one can use the same orbit
    expect(near.canGrow()).toBe(false);
  });

  test('leads back to the nearest point, when the orbit does not come back', () => {
    const { jump, refIterations: last, bigRefOrbit: o } = fill(-1.9, 0);  // Chaotic
    expect(last).toBe(ExploreOrbit.MAX_POINTS);
    const distance = i => Math.hypot(...[0, 1].map(at => o[last][at] - o[i][at]));
    let least = Infinity;
    for (let i = 1; i <= last - LEAST_JUMP; i++) least = Math.min(least, distance(i));
    expect(Math.abs(distance(jump.to) - least)).toBeLessThan(1e-15);
    expect(Math.hypot(...jump.delta)).toBeCloseTo(least, 12);
  });

  test('is not a jump when the orbit escapes', () => {
    const orbit = fill(0.3, 0);
    expect(orbit.refOrbitEscaped).toBe(true);
    expect(orbit.jump).toBeNull();
    expect(orbit.canGrow()).toBe(false);
  });
});

describe('PointOrbit', () => {
  const PointOrbit = new Function(`
    ${math}
    ${part(/^class PointOrbit[\s\S]*?^\}/m)}
    return PointOrbit;`)();
  const follow = (re, im, exponent = 2, steps = 200000) => {
    const orbit = new PointOrbit([re, 0, 0, 0, im, 0, 0, 0], exponent);
    while (!orbit.done && steps-- > 0) orbit.stepAndJudge();
    return orbit;
  };

  test('counts the iterations until it escapes', () => {
    for (const [re, im, exponent] of [[1, 1, 2], [0.3, 0.02, 2], [0.7, 0.7, 3], [3, 0, 2]]) {
      let r = re, j = im, count = 1;
      while (r * r + j * j <= 4) {
        let [pr, pj] = [r, j];
        for (let n = 1; n < exponent; n++) [pr, pj] = [pr * r - pj * j, pr * j + pj * r];
        [r, j] = [pr + re, pj + im];
        count++;
      }
      const orbit = follow(re, im, exponent);
      expect(orbit.escaped).toBe(true);
      expect(orbit.iterations).toBe(count);
    }
  });

  test('finds the shortest period of a point inside', () => {
    for (const [re, im, period] of [[-0.1, 0.1, 1], [-1.05, 0.05, 2], [-0.12, 0.75, 3],
      [-1.31, 0, 4], [-1.7549, 0, 3], [0.282, 0.53, 4]]) {
      const orbit = follow(re, im);
      expect(orbit.inside).toBe(true);
      expect(orbit.cycle.period).toBe(period);
    }
  });

  test('takes no point as inside without a proof', () => {
    // Just outside 1/4 it takes pi / sqrt(1e-9) iterations to escape, and looks like a cycle
    expect(follow(0.25 + 1e-9, 0).iterations / (Math.PI / Math.sqrt(1e-9))).toBeCloseTo(1, 2);
    expect(follow(-2, 0).done).toBe(false);
  });
});
