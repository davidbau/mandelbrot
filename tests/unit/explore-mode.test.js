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

describe('A frame of the zoom-out movie', () => {
  const ExploreLayer = new Function(
    `${part(/^class ExploreLayer[\s\S]*?^\}/m)}\n return ExploreLayer;`)();
  const SIZE = 100;

  // Returns the iterations after which the layer settles. left(n) is the part of its pixels
  // that is unknown after n iterations.
  const settlesAt = left => {
    const layer = new ExploreLayer(null);
    layer.start(1, 2, { pixel: 1, re: [0], im: [0] }, 2 * SIZE, 2 * SIZE);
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

describe('The layers of explore mode', () => {
  const { ExploreRenderer, ExploreLayer } = new Function(`
    ${math}
    ${part(/^class ExploreLayer[\s\S]*?^\}/m)}
    ${part(/^class ExploreRenderer[\s\S]*?^\}/m)}
    return { ExploreRenderer, ExploreLayer };`)();

  // Layers around the same center, computed in this order. zoomOut is relative to a screen
  // of 300 x 200 pixels.
  const rendererWith = layers => {
    const renderer = Object.create(ExploreRenderer.prototype);
    Object.assign(renderer, { canvas: { width: 300, height: 200 }, tour: [],
      tourReady: 0, picture: { layer: null }, margin: { layer: null } });
    renderer.layers = layers.map(({ stride, zoomOut }, i) => {
      const layer = new ExploreLayer(null);
      layer.start(i + 1, stride, cameraAt(zoomOut), 300, 200);
      layer.done = true;
      return layer;
    });
    return renderer;
  };
  test('margins get a start, then a small part of the time, and then all of it', () => {
    const renderer = rendererWith([{ stride: 6, zoomOut: 1 }, { stride: 1, zoomOut: 1 },
      { stride: 12, zoomOut: 4 }]);
    const [preview, full, margin] = renderer.layers;
    for (const layer of renderer.layers) layer.done = false;
    const turn = (layer, pictureMs, marginMs) => {
      renderer.picture = { layer, spentMs: pictureMs };
      renderer.margin = { layer: margin, spentMs: marginMs };
      return renderer.isMarginsTurn();
    };
    expect(turn(preview, 500, 0)).toBe(false);  // First something to look at
    expect(turn(full, 0, 0)).toBe(true);
    expect(turn(full, 1000, 400)).toBe(false);
    expect(turn(full, 60000, 2900)).toBe(true);
    expect(turn(full, 60000, 3100)).toBe(false);
    expect(turn(null, 1000, 5000)).toBe(true);
    full.iterations = 2e6;  // What is left of the picture can wait
    expect(turn(full, 60000, 3100)).toBe(true);
    renderer.margin.layer = null;
    expect(renderer.isMarginsTurn()).toBe(false);
  });

  const cameraAt = zoomOut => ({ re: [0, 0, 0, 0], im: [0, 0, 0, 0], pixel: 1e-6 * zoomOut });

  test('while it zooms out, the one that fills the screen is kept and drawn', () => {
    const renderer = rendererWith([{ stride: 3, zoomOut: 4 }, { stride: 1, zoomOut: 1 },
      { stride: 2, zoomOut: 1.2 }, { stride: 2, zoomOut: 1.3 }]);
    const [margin, full, older, newer] = renderer.layers;
    const camera = renderer.camera = cameraAt(2);
    expect(renderer.layers.filter(layer => layer.covers(camera, renderer.canvas)))
      .toEqual([margin]);
    expect(renderer.leastUseful()).toBe(older);
    expect(renderer.layersToDraw(camera)).toContain(margin);
    expect(renderer.background(cameraAt(1))).toBe(full);
    expect(renderer.background(cameraAt(1.25))).toBe(newer);
    expect(renderer.background(cameraAt(5))).toBeUndefined();
  });
});
