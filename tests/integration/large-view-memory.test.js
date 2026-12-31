/**
 * Chrome limits a page and all its workers to 4 GB of JavaScript objects together, so what
 * is kept for each pixel must stay outside of that, in typed arrays. This opens a view
 * as large as a browser window on a Retina display, and counts what is in use.
 */
const path = require('path');
const { setupBrowser, closeBrowser } = require('./test-utils');

const TIMEOUT = 60000;
const INDEX = path.resolve(__dirname, '../../index.html');

describe('Memory of a large view', () => {
  let browser;
  beforeAll(async () => { browser = await setupBrowser(); }, TIMEOUT);
  afterAll(async () => { await closeBrowser(browser); }, TIMEOUT);

  // Without a GPU, for example after it failed, views are computed by the CPU boards
  test.each(['auto', 'cpu', 'ddz'])('5 million pixels take few JavaScript objects, board=%s', async board => {
    const page = await browser.newPage({
      viewport: { width: 1470, height: 830 }, deviceScaleFactor: 2
    });
    const session = await page.context().newCDPSession(page);
    const workers = [];
    const answers = new Map();
    session.on('Target.attachedToTarget', ({ sessionId }) => workers.push(sessionId));
    session.on('Target.receivedMessageFromTarget', ({ message }) => {
      const { id, result } = JSON.parse(message);
      if (id) answers.get(id)(result);  // Events have no id
    });
    const askWorker = (sessionId, method) => new Promise(resolve => {
      const id = answers.size + 1;
      answers.set(id, resolve);
      session.send('Target.sendMessageToTarget',
        { sessionId, message: JSON.stringify({ id, method }) });
    });
    await session.send('Target.setAutoAttach',
      { autoAttach: true, waitForDebuggerOnStart: false, flatten: false });

    await page.goto(`file://${INDEX}?a=43:27&grid=1${board === 'auto' ? '' : '&board=' + board}`);
    await page.waitForFunction(() => {
      const view = window.explorer?.grid?.views[0];
      return view && view.un < 0.5 * view.nn.length;
    }, null, { timeout: 40000 });
    expect(await page.evaluate(() => explorer.config.dimsArea)).toBeGreaterThan(4e6);
    await page.evaluate(() => explorer.grid.scheduler.pauseComputation(true));
    await page.waitForTimeout(500);

    let used = 0;
    for (const ask of [method => session.send(method),
      ...workers.map(id => method => askWorker(id, method))]) {
      await ask('HeapProfiler.collectGarbage');
      used += (await ask('Runtime.getHeapUsage')).usedSize;
    }
    expect(workers.length).toBeGreaterThan(0);
    expect(used / 1e6).toBeLessThan(30);
    await page.close();
  }, TIMEOUT);
});
