/**
 * Unit tests for the loop that runs the boards of a worker. They run the FractalWorker
 * class from index.html in Node, with simple fake boards.
 */
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../index.html'), 'utf8');
const part = pattern => source.match(pattern)[0];
const FractalWorker = new Function(`
  const FLOOD_TIME_LIMIT = 8;
  const packedBuffers = () => [], packResults = changes => changes;
  ${part(/^class FractalWorker[\s\S]*?^\}/m)}
  return FractalWorker;`)();

class FakeBoard {
  constructor(k, id, batches) {
    Object.assign(this, { k, id, batches, un: 1, di: 0, ch: 0, it: 1, effort: 1, lastTime: 0,
      updateSize: 0, stillRunning: 0, changeList: [], config: { dimsArea: 1 } });
    this.running = 0;
    this.mostRunning = 0;
  }
  unfinished() { return this.un; }
  nextBatchSize(estimate) { return estimate; }
  floodInterior() {}
  compact() {}
  release() { this.released = true; }
  async serialize() {
    await new Promise(resolve => setTimeout(resolve, 5));
    return { k: this.k, id: this.id };
  }
  async iterate() {
    this.mostRunning = Math.max(this.mostRunning, ++this.running);
    await new Promise(resolve => setTimeout(resolve, 5));
    this.running--;
    if (--this.batches <= 0) this.un = 0;
  }
}

describe('Worker loop', () => {
  let worker, sent;

  beforeEach(() => {
    worker = new FractalWorker(0, 'test');
    sent = [];
    worker.sendToScheduler = message => sent.push(message);
  });
  afterEach(() => {
    worker.scheduleChannel.port1.close();
  });

  const finished = id => sent.some(({ type, data }) =>
    type === 'iterations' && data.id === id && data.un === 0);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  test('a board that finishes after it was replaced does not remove the new one', async () => {
    worker.boards.set(0, new FakeBoard(0, 'old', 1));
    worker.iterateBoards();                            // Waits for the last batch of old
    worker.boards.set(0, new FakeBoard(0, 'new', 3));  // The layout changed
    await wait(100);
    expect(finished('new')).toBe(true);
  });

  test('a board that is transferred after it was replaced does not remove the new one', async () => {
    worker.boards.set(0, new FakeBoard(0, 'old', 100));
    const transfer = worker.handleMessage('requestTransfer', { boardKeys: [0] });
    worker.boards.set(0, new FakeBoard(0, 'new', 3));
    await transfer;
    await wait(100);
    expect(finished('new')).toBe(true);
  });

  test('boards that finished, moved away or were removed are released', async () => {
    const boards = [new FakeBoard(0, 'done', 2), new FakeBoard(1, 'moved', 100),
      new FakeBoard(2, 'removed', 100)];
    boards.forEach(board => worker.boards.set(board.k, board));
    worker.handleMessage('removeBoard', { k: 2 });
    await worker.handleMessage('requestTransfer', { boardKeys: [1] });
    await wait(100);
    expect(boards.map(board => board.released)).toEqual([true, true, true]);
  });

  test('messages do not start a second loop', async () => {
    const board = new FakeBoard(0, 'only', 10);
    worker.boards.set(0, board);
    for (let i = 0; i < 5; i++) {
      worker.handleMessage('setFocusedBoard', { k: i });
      await wait(2);
    }
    await wait(150);
    expect(board.mostRunning).toBe(1);
    expect(finished('only')).toBe(true);
  });

  test('reports at once when at least half of the pixels that were left are done', async () => {
    const board = new FakeBoard(0, 'halves', 5);
    const left = [100, 90, 40, 39, 0];  // After each batch. At 40 and 0, at least half is new
    board.iterate = async () => {
      const before = board.un;
      board.un = left.shift();
      board.updateSize += before - board.un;
    };
    board.un = 110;
    board.lastTime = Date.now();  // So that no report is due yet
    worker.boards.set(0, board);
    worker.iterateBoards();
    await wait(50);
    expect(sent.filter(m => m.type === 'iterations').map(m => m.data.un)).toEqual([40, 0]);
  });
});
