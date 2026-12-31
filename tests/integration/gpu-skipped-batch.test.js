/**
 * When the GPU is busy, a batch can be skipped (see docs/gpu-batch-locking.md).
 * That must not lose results or shift the iterations that they are reported at.
 */
const path = require('path');
const { setupBrowser, setupPage, isBrowserStack } = require('./test-utils');

const TIMEOUT = 60000;
const INDEX = `file://${path.resolve(__dirname, '../../index.html')}`;

(isBrowserStack() ? describe.skip : describe)('Skipped GPU batches', () => {
  let browser, page;
  const violations = [];

  beforeAll(async () => {
    browser = await setupBrowser();
    page = await setupPage(browser);
    page.on('console', message => {
      if (message.text().includes('INVARIANT')) violations.push(message.text());
    });
    await page.goto(`${INDEX}?debug=w`);  // Board classes on the main thread
    await page.waitForFunction(() => typeof GpuBoard !== 'undefined');
  }, TIMEOUT);
  afterAll(async () => { if (browser) await browser.close(); }, TIMEOUT);

  // Compute 5000 iterations, holding the lock during the given batches.
  const compute = (boardName, skips) => page.evaluate(async ({ boardName, skips }) => {
    const BoardClass = { GpuBoard, GpuZhuoranBoard, GpuAdaptiveBoard }[boardName];
    const config = {
      dimsWidth: 40, dimsHeight: 40, dimsArea: 1600, aspectRatio: 1, exponent: 2
    };
    const board = new BoardClass(0, 0.1, toQD(-0.125), toQD(0.6495), config, 1, null);
    await board.ensureGPUReady();
    const setLock = value =>
      board.device.queue.writeBuffer(board.buffers.lock, 0, new Uint32Array([value]));
    for (let batch = 1; batch <= 50 + skips.length; batch++) {
      if (skips.includes(batch)) setLock(1);
      await board.compute(100);
      if (skips.includes(batch)) setLock(0);
    }
    await board.flushPendingResults();
    return { nn: Array.from(board.nn), it: board.it, un: board.un,
             skipped: board.batchCollisionCount };
  }, { boardName, skips });

  test.each(['GpuBoard', 'GpuZhuoranBoard', 'GpuAdaptiveBoard'])(
    '%s gives the same results with and without skips', async (boardName) => {
      const normal = await compute(boardName, []);
      const withSkips = await compute(boardName, [3, 4, 9]);
      expect(normal.skipped).toBe(0);
      expect(withSkips.skipped).toBe(3);
      expect(withSkips.nn).toEqual(normal.nn);
      expect(withSkips.it).toBe(normal.it);
      expect(withSkips.un).toBe(normal.un);
      expect(violations).toEqual([]);
    }, TIMEOUT);
});
