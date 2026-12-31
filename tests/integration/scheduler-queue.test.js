/**
 * Integration tests for the order in which the scheduler computes the views of a long path.
 */
const { TEST_TIMEOUT, setupBrowser, setupPage, closeBrowser } = require('./test-utils');

describe('Scheduler queue', () => {
  let browser, page;

  beforeAll(async () => { browser = await setupBrowser(); }, TEST_TIMEOUT);
  afterAll(async () => { await closeBrowser(browser); }, TEST_TIMEOUT);
  beforeEach(async () => {
    page = await setupPage(browser, {}, TEST_TIMEOUT);
    await page.setViewportSize({ width: 400, height: 300 });
    await page.goto(`file://${process.cwd()}/index.html?pixelratio=1&c=-0.5+0i`);
    await page.waitForFunction(() => window.explorer?.grid?.views?.[0]?.un === 0);
  }, TEST_TIMEOUT);
  afterEach(async () => { await page.close(); }, TEST_TIMEOUT);

  test('boards wait for room, the most zoomed-in one goes first, and all finish', async () => {
    const started = await page.evaluate(async () => {
      const { grid } = explorer, { scheduler } = grid;
      const started = [];
      const startBoard = scheduler.startBoard;
      scheduler.startBoard = function (k, ...board) {
        started.push(k);
        startBoard.call(this, k, ...board);
      };
      Scheduler.MAX_PIXELS = 0;  // No room yet
      const size = grid.views[0].size;
      const at = [[-0.7463, 0, 0, 0], [0.1102, 0, 0, 0]];
      grid.updateLayout({ hidden: [], sizes: [1, 2, 3, 4].map(i => [size / 5 ** i, ...at]) });
      while (grid.currentUpdateProcess) await new Promise(resolve => setTimeout(resolve, 20));
      if (started.length > 0) throw new Error('A board did not wait');
      Scheduler.MAX_PIXELS = 1;  // One at a time
      scheduler.startWaiting();
      return started;
    });
    expect(started).toEqual([3]);
    await page.waitForFunction(() => explorer.grid.views.every(view => view.unfinished() === 0));
    expect(await page.evaluate(() => explorer.grid.scheduler.waiting.size)).toBe(0);
  }, TEST_TIMEOUT);

  test('the last few pixels of a view rest while another view has more to do', async () => {
    const paused = await page.evaluate(() => {
      const { grid } = explorer, { scheduler } = grid;
      const area = grid.views[0].nn.length;
      const views = grid.views;
      const pausedWith = (...left) => {
        grid.views = left.map((un, k) => ({ k, un, nn: { length: area } }));
        scheduler.updateResting();
        return scheduler.paused;
      };
      const result = [pausedWith(1, area), pausedWith(1, 0), pausedWith(1, 1)];
      grid.views = views;
      return result;
    });
    expect(paused).toEqual([[0], [], []]);
  }, TEST_TIMEOUT);
});
