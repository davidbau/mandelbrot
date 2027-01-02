/**
 * Integration tests for explore mode: entering and leaving it, and whether its pixels
 * are right.
 */
const { TEST_TIMEOUT, setupBrowser, setupPage, closeBrowser } = require('./test-utils');

describe('Explore mode', () => {
  let browser, page;

  beforeAll(async () => { browser = await setupBrowser(); }, TEST_TIMEOUT);
  afterAll(async () => { await closeBrowser(browser); }, TEST_TIMEOUT);
  beforeEach(async () => {
    page = await setupPage(browser, {}, TEST_TIMEOUT);
    await page.setViewportSize({ width: 160, height: 120 });
  }, TEST_TIMEOUT);
  afterEach(async () => { await page.close(); }, TEST_TIMEOUT);

  async function open(query) {
    await page.goto(`file://${process.cwd()}/index.html?pixelratio=1&${query}`);
    await page.waitForFunction(() => window.explorer?.grid?.views?.[0]);
  }
  const active = () => page.evaluate(() => explorer.exploreMode.active);
  // A few pixels may never be done. After a million iterations they are shown in black.
  const finished = () => page.waitForFunction(() => {
    const { progress, moving } = explorer.exploreMode;
    return moving === false && progress?.full && (progress.done || progress.iterations > 1e6);
  }, null, { timeout: 30000 });
  const hasWebGPU = () => page.evaluate(async () => !!(await navigator.gpu?.requestAdapter()));

  test('Enter, the help link and the URL argument start it, and Escape ends it', async () => {
    await open('c=-0.5+0i');
    expect(await active()).toBe(false);
    for (const key of ['Enter', 'Alt+Enter', 'Meta+Enter']) {
      await page.keyboard.press(key);
      expect(await active()).toBe(true);
      await page.keyboard.press('Escape');
      expect(await active()).toBe(false);
    }
    // Holding the key down does not leave it again
    await page.keyboard.down('Enter');
    await page.keyboard.down('Enter');
    expect(await active()).toBe(true);
    await page.keyboard.up('Enter');
    await page.keyboard.press('Enter');
    expect(await active()).toBe(false);
    expect(await page.$('#explore')).toBeNull();

    await page.evaluate(() => document.querySelector('.exploremode').click());
    expect(await active()).toBe(true);
    await page.click('#explore .closebox');
    expect(await active()).toBe(false);

    await open('explore=1&c=-0.5+0i');
    expect(await active()).toBe(true);
  }, TEST_TIMEOUT);

  test('the full-screen icon starts it at the most zoomed-in view', async () => {
    await open('c=-0.5+0i');
    const smallest = [0.01, [-0.7463, 0, 0, 0], [0.1102, 0, 0, 0]];
    await page.evaluate(smallest => explorer.grid.updateLayout({ hidden: [], sizes: [
      explorer.grid.views[0].sizesQD, smallest, [0.2, [-0.6, 0, 0, 0], [0.4, 0, 0, 0]]
    ] }), smallest);
    await page.waitForFunction(() => explorer.grid.views.length === 3 &&
      explorer.grid.views.every(view => view) && !explorer.grid.currentUpdateProcess);
    await page.evaluate(() => document.getElementById('fullscreen-button').click());
    if (!await page.evaluate(() => !!navigator.gpu)) return;
    expect(await active()).toBe(true);
    const region = await page.evaluate(() => explorer.exploreMode.region);
    expect(region).toEqual(smallest);
  }, TEST_TIMEOUT);

  test('the page tells how to start it, until the first click', async () => {
    await open('lang=en&c=-0.5+0i');
    if (!await page.evaluate(() => !!navigator.gpu)) return;
    expect(await page.textContent('.toast')).toBe('Tap ⛶ to explore fullscreen');
    await page.waitForTimeout(2500);  // Longer than other messages
    expect(await page.$('.toast')).not.toBeNull();
    await page.mouse.click(5, 5);
    expect(await page.$('.toast')).toBeNull();

    await open('c=-0.5+0i');
    await page.click('.toast');
    expect(await active()).toBe(true);
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => explorer.grid.views.length)).toBe(1);  // It did not zoom

    await open('lang=fr&c=-0.5+0i');
    expect(await page.textContent('.toast')).toMatch(/Touchez ⛶/);
    await page.keyboard.press('Enter');
    expect(await active()).toBe(true);
    expect(await page.$('.toast')).toBeNull();
    await open('explore=1&c=-0.5+0i');
    expect(await page.$('.toast')).toBeNull();
  }, TEST_TIMEOUT);

  describe('M zooms out to the whole set', () => {
    // A movie takes about 20 s, and more while other pages use the GPU
    const openQuick = async () => {
      await open('explore=1&c=-0.7463+0.1102i&z=300');
      await page.evaluate(() => { ExploreTour.FASTEST = 1.5; });  // To save time
    };
    const tour = () => page.evaluate(() => {
      const { tour, camera } = explorer.exploreMode;
      return tour && { position: tour.position, length: tour.length, cruise: tour.cruise,
        re: camera.re[0], im: camera.im[0], pixel: camera.pixel };
    });
    const at = (part) => page.waitForFunction(part => {
      const { tour } = explorer.exploreMode;
      return Math.abs(tour.position - part * tour.length) < 0.01;
    }, part, { timeout: 40000 });

    test('at a speed that never rises, and M again returns to the same place', async () => {
      await openQuick();
      if (!await hasWebGPU()) return;
      await finished();
      const start = await page.evaluate(() => explorer.exploreMode.camera.position());
      await page.evaluate(() => {
        window.fastest = 0;
        const watch = () => {
          const { tour } = explorer.exploreMode;
          if (tour) window.fastest = Math.max(window.fastest, tour.speed - (tour.cruise ?? 0));
          requestAnimationFrame(watch);
        };
        watch();
      });
      await page.keyboard.press('m');
      expect(await page.textContent('.explore-hint')).not.toBe('');
      await at(1);
      const whole = await tour();
      expect(whole.length).toBeCloseTo(Math.log2(300), 1);
      expect(whole.re).toBeCloseTo(-0.5, 2);
      expect(whole.im).toBeCloseTo(0, 2);
      expect(await page.evaluate(() => window.fastest)).toBeLessThan(1e-6);

      await page.keyboard.press('m');
      await at(0);
      const back = await tour();
      expect(Math.abs(back.re - start.re[0])).toBeLessThan(start.pixel);
      expect(back.pixel / start.pixel).toBeCloseTo(1, 1);
      await page.keyboard.press('Escape');
      expect(await page.evaluate(() => explorer.grid.views.length)).toBe(1);  // It did not move
    }, 2 * TEST_TIMEOUT);

    test('the picture at the end is right', async () => {
      await openQuick();
      if (!await hasWebGPU()) return;
      await finished();
      await page.keyboard.press('m');
      await at(1);
      await finished();
      expect((await compareWithSimpleIteration()).falseBlack).toBe(0);
    }, 2 * TEST_TIMEOUT);

    test('M cancels the preparation, and a drag stops the movie', async () => {
      await openQuick();
      if (!await hasWebGPU()) return;
      await finished();
      await page.evaluate(() => { ExploreTour.prototype.prepare = () => false; });  // Never ready
      await page.keyboard.press('m');
      expect(await tour()).not.toBeNull();
      await page.keyboard.press('m');
      expect(await tour()).toBeNull();

      await openQuick();
      await finished();
      await page.keyboard.press('m');
      await page.waitForFunction(() => explorer.exploreMode.tour.position > 1);
      await page.mouse.move(80, 60);
      await page.mouse.down();
      await page.mouse.move(70, 60);
      await page.waitForTimeout(100);
      await page.mouse.up();
      expect(await tour()).toBeNull();
      await finished();
      expect((await compareWithSimpleIteration()).falseBlack).toBe(0);
    }, 2 * TEST_TIMEOUT);

    test('leaving on the way shows the path to where it started', async () => {
      await openQuick();
      if (!await hasWebGPU()) return;
      await finished();
      await page.keyboard.press('i');  // Move, so that leaving makes a path
      await page.waitForFunction(() => explorer.exploreMode.moving);
      await finished();
      await page.keyboard.press('m');
      await page.waitForFunction(() => explorer.exploreMode.tour.position > 2);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => !explorer.grid.currentUpdateProcess);
      expect(await page.evaluate(() => explorer.grid.views.at(-1).zoomFactor)).toBeCloseTo(600, -1);
    }, 2 * TEST_TIMEOUT);
  });

  test('guesses well which unknown pixels will be black', async () => {
    await page.setViewportSize({ width: 300, height: 200 });
    await open('explore=1&z=5e3&c=-0.68024272111883353%2B0.29713449425261371i');
    if (!await hasWebGPU()) return;
    const result = await page.evaluate(async () => {
      const mode = explorer.exploreMode;
      const read = () => new Promise(resolve => {
        mode.onlayer = resolve;
        mode.worker.postMessage({ type: 'readLayer' });
      });
      await new Promise(resolve => {
        const wait = () => mode.progress?.full && mode.progress.iterations > 1500 ?
          resolve() : setTimeout(wait, 5);
        wait();
      });
      const { values, width, height, pixel, re, im } = await read();
      let unknown = 0, right = 0, black = 0;
      for (let i = 0; i < values.length; i += 7) {
        if (values[i] >= -1) continue;
        const cr = re[0] + (i % width + 0.5 - width / 2) * pixel;
        const ci = im[0] + (height / 2 - Math.floor(i / width) - 0.5) * pixel;
        let r = 0, j = 0, n = 0;
        while (n < 50000 && r * r + j * j < 4) {
          [r, j] = [r * r - j * j + cr, 2 * r * j + ci];
          n++;
        }
        const guess = values[i] < -3000;  // HINT_BASE
        unknown++;
        black += n === 50000;
        right += guess === (n === 50000);
      }
      return { unknown, right: right / unknown, black: black / unknown };
    });
    if (result.unknown < 100) return;  // The GPU was too quick
    expect(result.right).toBeGreaterThan(0.8);
  }, TEST_TIMEOUT);

  // A tiny copy of the set at 1e20, where detail appears only after 100000 iterations. The
  // orbit almost repeats every 238 iterations all that time, but is not caught in a cycle.
  test('shows a deep place with very long orbits, correctly and without staying black', async () => {
    await page.setViewportSize({ width: 300, height: 200 });
    await open('explore=1&z=1.83e20&c=-0.5535239138955288977061%2B0.55276729004845306581494i');
    if (!await hasWebGPU()) return;
    await page.waitForFunction(() => {
      const { progress } = explorer.exploreMode;
      return progress?.full && progress.iterations > 250000;
    }, null, { timeout: 60000 });
    // Computed with 120 digits: [x, y, smooth count]. Many others are so chaotic that a shift
    // by a thousandth of a pixel changes their count a lot.
    const exact = [[256, 48, 163327.3], [10, 76, 116169.8], [81, 42, 185418.6],
      [64, 105, 191054.9]];
    const values = await page.evaluate(async points => {
      const mode = explorer.exploreMode;
      const layer = await new Promise(resolve => {
        mode.onlayer = resolve;
        mode.worker.postMessage({ type: 'readLayer' });
      });
      return points.map(([x, y]) => layer.values[y * layer.width + x]);
    }, exact);
    exact.forEach(([, , count], i) =>
      expect(Math.abs(values[i] / count - 1)).toBeLessThan(0.005));
  }, TEST_TIMEOUT);

  // At -3/4 + hi, points escape after about pi / h iterations. Here that is 180,000. It is
  // so only within about h^2, and the set is on both sides. The reference orbit may have only 131,071 points here, so that this takes less time
  // than with the usual million.
  test('colors pixels that escape after more iterations than the reference orbit has', async () => {
    await page.setViewportSize({ width: 100, height: 60 });
    await open('z=3e11&c=-0.75%2B0.0000175i');
    if (!await hasWebGPU()) return;
    await page.evaluate(() => {
      const script = document.getElementById('exploreWorkerCode');
      const code = script.textContent.replace(
        'MAX_POINTS = (1 << 20) - 1', 'MAX_POINTS = (1 << 17) - 1');
      if (code === script.textContent) throw new Error('MAX_POINTS not found');
      script.textContent = code;
    });
    await page.keyboard.press('Enter');
    await finished();
    const points = await page.evaluate(async () => {
      const mode = explorer.exploreMode;
      const { values, width, height, pixel, re, im } = await new Promise(resolve => {
        mode.onlayer = resolve;
        mode.worker.postMessage({ type: 'readLayer' });
      });
      return Array.from({ length: 20 }, (_, k) => {
        const i = Math.floor((k + 0.5) * values.length / 20);
        const cr = re[0] + (i % width + 0.5 - width / 2) * pixel;
        const ci = im[0] + (height / 2 - Math.floor(i / width) - 0.5) * pixel;
        let r = 0, j = 0, n = 0;
        while (n < 400000 && r * r + j * j <= 4) {
          [r, j] = [r * r - j * j + cr, 2 * r * j + ci];
          n++;
        }
        return [n, values[i]];
      });
    });
    const late = points.filter(([n]) => n > 135000 && n < 250000);
    expect(late.length).toBeGreaterThan(15);
    for (const [n, value] of late) expect(Math.abs(value / n - 1)).toBeLessThan(0.001);
  }, TEST_TIMEOUT);

  test('pressing only Alt, Cmd or Ctrl shows the point under the mouse, and maps', async () => {
    await page.setViewportSize({ width: 600, height: 400 });
    const shown = () => page.evaluate(() => explorer.exploreMode.pointInfo.isOpen());
    await open('explore=1&lang=en&c=-1+0i&z=1e4');
    expect(await shown()).toBe(false);
    for (const key of ['Alt', 'Meta', 'Control', 'c']) {
      await page.keyboard.press(key);
      expect(await shown()).toBe(true);
      await page.keyboard.press(key);
      expect(await shown()).toBe(false);
    }
    for (const keys of ['Alt+ArrowUp', 'Meta+Shift', 'Control+j']) {
      await page.keyboard.press(keys);
      expect(await shown()).toBe(false);
    }
    await page.keyboard.down('Alt');
    await page.mouse.wheel(0, 1);
    await page.keyboard.up('Alt');
    expect(await shown()).toBe(false);

    if (!await hasWebGPU()) return;
    await open('explore=1&lang=en&c=-1.0001+0i&z=1e4');
    await finished();
    await page.mouse.move(300, 200);
    await page.keyboard.press('Alt');
    await page.waitForFunction(() => /period 2$/.test(
      document.querySelector('.explore-tip').textContent));
    expect(await page.textContent('.explore-tip')).toMatch(/^c=\u22121\.0001\d*[+\u2212]0/);
    await page.waitForFunction(() => explorer.exploreMode.pointInfo.maps.every(map => map.values));
    expect(await page.evaluate(() => explorer.exploreMode.pointInfo.maps.length)).toBe(3);
    const maps = await page.evaluate(() => explorer.exploreMode.pointInfo.maps.map(map => {
      const { data } = map.picture.getContext('2d').getImageData(0, 0, map.width, map.height);
      // Compare with simple iteration, away from the edges of the black part
      let wrong = 0;
      for (let y = 5; y < map.height; y += 10) {
        for (let x = 5; x < map.width; x += 10) {
          const cr = map.camera.re[0] + (x + 0.5 - map.width / 2) * map.camera.pixel;
          const ci = map.camera.im[0] + (map.height / 2 - y - 0.5) * map.camera.pixel;
          let r = 0, j = 0, n = 0;
          while (n < 20000 && r * r + j * j < 4) [r, j, n] = [r * r - j * j + cr, 2 * r * j + ci, n + 1];
          const at = (y * map.width + x) * 4;
          const black = data[at] + data[at + 1] + data[at + 2] === 0;
          wrong += black !== (n === 20000);
        }
      }
      return { wrong, circle: map.mark.className === 'circle', pixel: map.camera.pixel };
    }));
    expect(maps.map(({ wrong }) => wrong)).toEqual([0, 0, 0]);
    expect(maps.map(({ circle }) => circle)).toEqual([false, false, false]);
    for (const i of [1, 2]) {  // Three equal steps to 1e4
      expect(Math.log10(maps[i - 1].pixel / maps[i].pixel)).toBeCloseTo(4 / 3, 1);
    }

    // Nearer to the whole set, one map with a rectangle is enough
    await open('explore=1&c=-1+0i&z=10');
    await page.keyboard.press('Alt');
    await page.waitForFunction(() => explorer.exploreMode.pointInfo.maps[0].values);
    const box = async selector => page.locator(selector).first().boundingBox();
    const map = await box('.explore-map'), mark = await box('.explore-map div');
    expect(map.width / mark.width).toBeCloseTo(10, 0);
    expect(await page.evaluate(() => explorer.exploreMode.pointInfo.maps.map(
      map => map.element.hidden))).toEqual([false, true, true]);
  }, TEST_TIMEOUT);

  test('the same keys hide the yellow boxes and orbits of the grid', async () => {
    await open('c=-0.5+0i');
    const opacity = () => page.evaluate(() => new Promise(resolve => setTimeout(() =>
      resolve(getComputedStyle(document.querySelector('.overlay')).opacity), 400)));
    await page.setViewportSize({ width: 600, height: 500 });
    await page.hover('#grid canvas', { force: true });
    expect(await opacity()).toBe('0.8');
    await page.keyboard.press('Alt');
    expect(await opacity()).toBe('0');
    await page.keyboard.press('Meta');
    expect(await opacity()).toBe('0.8');
  }, TEST_TIMEOUT);

  test('leaves the GPU idle most of the time once few pixels are left, and in a hidden tab', async () => {
    await page.setViewportSize({ width: 300, height: 200 });
    await open('explore=1&c=-0.7463+0.1102i&z=300');  // A few pixels here are never done
    if (!await hasWebGPU()) return;
    await finished();
    await page.evaluate(() => {
      window.batches = 0;
      const { onmessage } = explorer.exploreMode.worker;
      explorer.exploreMode.worker.onmessage = e => {
        if (e.data.type === 'progress') window.batches++;
        onmessage(e);
      };
    });
    const count = async () => {
      await page.evaluate(() => { window.batches = 0; });
      await page.waitForTimeout(2000);
      return page.evaluate(() => window.batches);
    };
    await page.waitForTimeout(3000);  // For the tiles around the screen
    const batches = await count();
    expect(batches).toBeGreaterThan(0);
    expect(batches).toBeLessThan(40);  // One per frame would be 120
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForTimeout(500);
    expect(await count()).toBe(0);
  }, TEST_TIMEOUT);

  test('a click zooms in 4 times at that point, a drag or a long press does not', async () => {
    await open('explore=1&c=-0.7463+0.1102i&z=20');
    if (!await hasWebGPU()) return;
    await finished();
    // The point c that is shown at (x, y)
    const at = (x, y) => page.evaluate(([x, y]) => {
      const { camera, ratio } = explorer.exploreMode;
      return { pixel: camera.pixel,
        re: camera.re[0] + (x - innerWidth / 2) * ratio * camera.pixel,
        im: camera.im[0] - (y - innerHeight / 2) * ratio * camera.pixel };
    }, [x, y]);
    const rested = () => page.waitForFunction(() => explorer.exploreMode.camera.zoomLeft === 0);
    const start = await at(120, 30);
    const expectZoom = async factor => {
      await rested();
      const now = await at(120, 30);
      expect(start.pixel / now.pixel).toBeCloseTo(factor, 5);
      expect(Math.abs(now.re - start.re)).toBeLessThan(start.pixel / 100);
      expect(Math.abs(now.im - start.im)).toBeLessThan(start.pixel / 100);
    };
    await page.mouse.click(120, 30);
    await expectZoom(4);
    await page.mouse.dblclick(120, 30);
    await expectZoom(64);
    await page.mouse.move(120, 30);
    await page.mouse.down();
    await page.waitForTimeout(500);
    await page.mouse.up();
    await expectZoom(64);
    await page.mouse.down();
    await page.mouse.move(90, 30, { steps: 5 });
    await page.waitForTimeout(100);
    await page.mouse.up();
    await rested();
    expect(start.pixel / (await at(90, 30)).pixel).toBeCloseTo(64, 5);
    // From between two levels, it goes to the next but one
    await page.mouse.wheel(0, -100);
    await page.waitForFunction(() => explorer.exploreMode.camera.zoomLeft !== 0);
    await rested();
    const between = Math.log2(start.pixel / (await at(90, 30)).pixel);
    expect(Math.abs(between - Math.round(between))).toBeGreaterThan(0.01);
    await page.mouse.click(90, 30);
    await rested();
    expect(Math.log2(start.pixel / (await at(90, 30)).pixel))
      .toBeCloseTo(Math.floor(between) + 2, 5);
  }, TEST_TIMEOUT);

  test('on a touch screen, the hint names the x, and a touch near it leaves', async () => {
    const context = await page.context().browser().newContext({
      viewport: { width: 390, height: 700 }, hasTouch: true, isMobile: true });
    const mousePage = page;
    page = await context.newPage();
    try {
      await open('explore=1&lang=en&c=-0.5+0i');
      expect(await page.textContent('.explore-hint')).toMatch(/× to leave/);
      await page.touchscreen.tap(330, 60);  // Too far away
      expect(await active()).toBe(true);
      const box = await page.locator('#explore .closebox').boundingBox();
      expect(box.width).toBeLessThan(20);
      await page.touchscreen.tap(390 - 40, 40);
      expect(await active()).toBe(false);
    } finally {
      await context.close();
      page = mousePage;
    }
    await open('explore=1&lang=en&c=-0.5+0i');
    expect(await page.textContent('.explore-hint')).toMatch(/Esc to leave/);
    await page.mouse.click(160 - 40, 40);  // With a mouse, only the x itself counts
    expect(await active()).toBe(true);
  }, TEST_TIMEOUT);

  test('pointing at the zoom shows more about the place, and copies its URL', async () => {
    await page.setViewportSize({ width: 600, height: 400 });  // Larger than the panel
    await open('explore=1&lang=en&c=0.5+0.5i&z=20');
    const shown = () => page.isVisible('.explore-info');
    const text = name => page.textContent(`.info-${name}`);
    expect(await shown()).toBe(false);
    await page.hover('.explore-zoom');
    expect(await shown()).toBe(true);
    await page.hover('.explore-info button');  // It stays open on the way there
    expect(await shown()).toBe(true);

    if (await hasWebGPU()) {
      await finished();
      expect(await text('center')).toMatch(/^0\.5\d*\n\+0\.5\d*i$/);
      expect(await text('finished')).toBe('100%');  // All pixels here escape soon
      const iterations = Number((await text('iterations')).replace(/,/g, ''));
      expect(iterations).toBeGreaterThan(3);
      expect(iterations).toBeLessThan(20000);  // Not just the limit

      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard',
          { value: { writeText: async text => { window.copied = text; } } });
      });
      await page.click('.explore-info button');
      expect(await page.innerText('.explore-info button')).toBe('Copied');
      const { searchParams } = new URL(await page.evaluate(() => window.copied));
      expect(searchParams.get('explore')).toBe('1');
      expect(searchParams.get('c')).toMatch(/^0\.5\d*\+0\.5\d*i$/);
      expect(Number(searchParams.get('z'))).toBeCloseTo(20, 1);
    }
    await page.mouse.move(80, 20);
    expect(await shown()).toBe(false);
  }, TEST_TIMEOUT);

  test('iterations follow the current layer even when the preview got further', async () => {
    await open('explore=1&lang=en');
    const counts = await page.evaluate(() => {
      const info = explorer.exploreMode.info;
      function report(full, iterations, deepest, unfinished) {
        info.setProgress({ full, iterations, deepest, unfinished, total: 100 });
        const count = info.panel.querySelector('.info-iterations');
        return [count.textContent, getComputedStyle(count).opacity];
      }
      return [
        report(false, 9000, 12000, 1),
        report(true, 40, 500, 60),
        report(true, 80, 600, 60),
        report(true, 1048575, 700, 0),
        report(true, 3000000, 3000000, 1)
      ];
    });
    // The count of the preview is gray
    expect(counts).toEqual([['9,000', '0.5'], ['40', '1'], ['80', '1'], ['700', '1'],
      ['3,000,000', '1']]);
  }, TEST_TIMEOUT);

  test('the iterations in the panel tick up while the picture gets finished', async () => {
    await page.setViewportSize({ width: 300, height: 200 });
    await page.addInitScript(() => {
      window.shown = [];
      new MutationObserver(() => {
        const text = document.querySelector('.info-iterations')?.textContent;
        const progress = window.explorer?.exploreMode.progress;
        if (text && progress?.unfinished) {
          window.shown.push([parseInt(text.replace(/,/g, '')), progress.iterations]);
        }
      }).observe(document, { childList: true, characterData: true, subtree: true });
    });
    await open('explore=1&lang=en&z=5e3&c=-0.68024272111883353%2B0.29713449425261371i');
    if (!await hasWebGPU()) return;
    await page.waitForFunction(() => explorer.exploreMode.progress?.full);
    await page.waitForTimeout(500);
    const shown = await page.evaluate(() => window.shown);
    const counts = shown.map(([count]) => count);
    expect(new Set(counts).size).toBeGreaterThan(3);
    expect(counts).toEqual(shown.map(([, iterations]) => iterations));
  }, TEST_TIMEOUT);

  test('it says so when WebGPU is not available', async () => {
    await page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'gpu', { get: () => undefined });
    });
    await open('explore=1&lang=en');
    expect(await page.textContent('.explore-hint')).toMatch(/needs WebGPU/);
    await page.keyboard.press('Escape');
    expect(await active()).toBe(false);
  }, TEST_TIMEOUT);

  // Iterates the points of the layer in the simplest way: in doubles, without a reference
  const compareWithSimpleIteration = () => page.evaluate(() => new Promise(resolve => {
    const mode = explorer.exploreMode;
    mode.onlayer = ({ width, height, pixel, re, im, values }) => {
      const result = { falseBlack: 0, unknown: 0, inside: 0, short: 0, close: 0 };
      values.forEach((value, i) => {
        const cr = re[0] + (i % width + 0.5 - width / 2) * pixel;
        const ci = im[0] + (height / 2 - Math.floor(i / width) - 0.5) * pixel;
        let r = cr, j = ci, iterations = 1;
        while (iterations < 20000 && r * r + j * j <= 1024) {
          [r, j] = [r * r - j * j + cr, 2 * r * j + ci];
          iterations++;
        }
        const escaped = r * r + j * j > 1024;
        if (value === 0 || value < -1) result.unknown++;  // Below -1 is a hint
        if (value === -1) result.inside++;
        if (escaped && value === -1) result.falseBlack++;
        // Long orbits near the boundary depend on the last bits of a float32
        if (value > 0 && iterations < 50) {
          const exact = iterations - Math.log2(Math.log2(Math.hypot(r, j)));
          result.short++;
          if (Math.abs(Math.max(exact, 0.01) - value) < 0.05) result.close++;
        }
      });
      resolve(result);
    };
    mode.worker.postMessage({ type: 'readLayer' });
  }));

  test('pixels match simple iteration, also after dragging', async () => {
    await open('explore=1&c=-0.7463+0.1102i&z=20');
    if (!await hasWebGPU()) return;
    await finished();
    for (const drag of [null, [37, 21], [-90, 5]]) {
      if (drag) {
        await page.mouse.move(80, 60);
        await page.mouse.down();
        await page.mouse.move(80 + drag[0] / 2, 60 + drag[1] / 2);
        await page.mouse.move(80 + drag[0], 60 + drag[1]);
        await page.waitForTimeout(100);  // Hold still, so that it does not glide
        await page.mouse.up();
        await page.waitForFunction(() => explorer.exploreMode.moving);
        await page.waitForFunction(() => explorer.exploreMode.moving === false);
        await page.waitForTimeout(300);  // For the first progress of the new picture
        await finished();
      }
      const result = await compareWithSimpleIteration();
      expect(result.falseBlack).toBe(0);
      expect(result.unknown).toBe(0);
      expect(result.inside).toBeGreaterThan(100);
      expect(result.short).toBeGreaterThan(1000);
      expect(result.close / result.short).toBeGreaterThan(0.99);
    }
  }, TEST_TIMEOUT);

  test('zooming back shows the kept picture, and values passed between levels are right', async () => {
    await open('explore=1&c=-0.7463+0.1102i&z=20');
    if (!await hasWebGPU()) return;
    await finished();
    const zoom = async key => {
      await page.keyboard.press(key);
      await page.waitForFunction(() => explorer.exploreMode.moving);
      await page.waitForFunction(() => explorer.exploreMode.moving === false);
      await page.waitForTimeout(300);  // For the first progress of the new picture
    };
    for (const key of ['i', 'i', 'i', 'o', 'o', 'o']) {
      await zoom(key);
      if (key === 'o') {  // Already there, apart from pixels that are never done
        const { unfinished, total } = await page.evaluate(() => explorer.exploreMode.progress);
        expect(unfinished / total).toBeLessThan(0.01);
      }
      await finished();
      const result = await compareWithSimpleIteration();
      expect(result.falseBlack).toBe(0);
      expect(result.unknown).toBeLessThan(20);  // At the boundary, a few take millions
      if (result.short > 0) expect(result.close / result.short).toBeGreaterThan(0.99);
    }
  }, TEST_TIMEOUT);

  test('pixels are right after the window changes its size during a batch', async () => {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await open('explore=1&c=-0.7463+0.1102i&z=20');
    if (!await hasWebGPU()) return;
    for (let k = 1; k <= 12; k++) {
      await page.setViewportSize({ width: 160 + 10 * k, height: 120 });
      await page.waitForTimeout(20 + 7 * k);  // At different moments of a batch
    }
    await page.waitForTimeout(300);
    await finished();
    const result = await compareWithSimpleIteration();
    expect(errors).toEqual([]);
    expect(result.falseBlack).toBe(0);
    expect(result.unknown).toBeLessThan(20);
    expect(result.short).toBeGreaterThan(1000);
    expect(result.close / result.short).toBeGreaterThan(0.99);
  }, TEST_TIMEOUT);

  test('the picture of the last view stays in place on entering and on leaving', async () => {
    await open('c=-0.7463+0.1102i&z=100');
    if (!await hasWebGPU()) return;
    await page.waitForFunction(() => explorer.grid.views.every(view => view?.un === 0));
    // Compares two pictures as 16 x 16 pixels: the mean difference of their colors
    await page.evaluate(() => {
      const small = image => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 16;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0, 16, 16);
        return ctx.getImageData(0, 0, 16, 16).data;
      };
      window.difference = (a, b) => {
        const [x, y] = [small(a), small(b)];
        return x.reduce((sum, value, i) => sum + Math.abs(value - y[i]), 0) / x.length;
      };
    });
    const entering = await page.evaluate(() => {
      const last = explorer.grid.canvas(explorer.grid.views.length - 1);
      explorer.exploreMode.start();
      const { cover } = explorer.exploreMode;
      const blank = document.createElement('canvas');
      return { shown: cover.isConnected, same: difference(cover, last),
        blank: difference(cover, blank) };
    });
    expect(entering.shown).toBe(true);
    expect(entering.same).toBeLessThan(1);
    expect(entering.blank).toBeGreaterThan(20);
    await finished();
    await page.waitForFunction(() => !explorer.exploreMode.cover.isConnected);

    await page.mouse.move(80, 60);
    await page.mouse.wheel(0, -200);
    await page.waitForFunction(() => explorer.exploreMode.moved);
    await finished();
    await page.evaluate(() => explorer.exploreMode.stop());
    const path = await page.evaluate(() => [...document.querySelectorAll('#grid > div')]
      .map(({ style }) => style.backgroundImage.slice(0, 20)));
    expect(path.pop()).toMatch(/^url\("data:image/);
    expect(path.every(image => image === '')).toBe(true);
    await page.waitForFunction(() => !explorer.grid.currentUpdateProcess &&
      explorer.grid.views.every(view => view?.un === 0));
    const off = await page.evaluate(async () => {
      const last = explorer.grid.canvas(explorer.grid.views.length - 1);
      const image = new Image();
      image.src = last.parentElement.style.backgroundImage.slice(5, -2);
      await image.decode();
      return difference(image, last);
    });
    expect(off).toBeLessThan(25);  // The colors depend a little on the other views
  }, TEST_TIMEOUT);

  test('the wheel zooms, the URL follows, and leaving makes a path of views to that place', async () => {
    await open('explore=1&c=-0.7463+0.1102i&z=100');
    if (!await hasWebGPU()) return;
    await finished();
    await page.mouse.move(80, 60);
    for (let i = 0; i < 5; i++) await page.mouse.wheel(0, -200);
    await page.waitForFunction(() => /z=7[.0-9]*e2/.test(location.search));  // 100 * e^2
    expect(page.url()).toMatch(/explore=1/);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !explorer.grid.currentUpdateProcess &&
      explorer.grid.views.length === 4 && explorer.grid.views.every(view => view?.un === 0));
    const path = () => page.evaluate(() =>
      explorer.grid.views.map(({ zoomFactor, re, im }) => [zoomFactor, re[0], im[0]]));
    const views = await path();
    expect(views[0][0]).toBeCloseTo(1, 6);
    expect(views[3][0]).toBeGreaterThan(700);
    for (let i = 1; i < 4; i++) {
      expect(views[i][0] / views[i - 1][0]).toBeCloseTo(Math.cbrt(views[3][0]), 6);
      expect(views[i].slice(1)).toEqual(views[0].slice(1));
    }
    // The URL leads to the same path
    await page.reload();
    await page.waitForFunction(() => window.explorer?.grid?.views?.length === 4 &&
      explorer.grid.views.every(view => view));
    const reloaded = await path();
    reloaded.forEach((view, i) => expect(view[0] / views[i][0]).toBeCloseTo(1, 2));
    expect(page.url()).not.toMatch(/explore/);
  }, TEST_TIMEOUT);
});
