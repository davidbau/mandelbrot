/**
 * Measures which parts of the scripts in index.html the tests run.
 *
 * V8 counts how often each range of a script runs. The counts come from three places:
 * - the page, through Playwright
 * - its workers, through the DevTools protocol, because Playwright does not count there
 * - unit tests, because Node writes its counts to the directory NODE_V8_COVERAGE
 *
 * The code of a worker or a unit test can consist of several scripts of index.html.
 * splitIntoScripts() takes it apart, so that all counts of a script can be added up.
 */

const fs = require('fs');
const path = require('path');
const acorn = require('acorn');
const walk = require('acorn-walk');

const OUTPUT = path.join(__dirname, '../../.nyc_output');
const PAGES_DIR = path.join(OUTPUT, 'pages');   // One file per page of an integration test
const UNIT_DIR = path.join(OUTPUT, 'unit');     // One file per Node process
const HTML_PATH = path.join(__dirname, '../../index.html');
const REPORTED = ['mainCode', 'mathCode', 'workerCode', 'exploreWorkerCode', 'workerStart',
  'i18nCode', 'mp4Muxer', 'startApp'];

const isCoverageEnabled = () => process.env.COLLECT_COVERAGE === '1';

// ---------------------------------------------------------------------------
// Workers

/** Counts in all workers of a page, from when they start. */
class WorkerCoverage {
  static async start(page) {
    const coverage = new WorkerCoverage();
    const session = coverage.session = await page.context().newCDPSession(page);
    session.on('Target.attachedToTarget', ({ sessionId, targetInfo }) => {
      if (targetInfo.type !== 'worker') return;
      coverage.workers.set(sessionId, coverage.startCounting(sessionId));
    });
    session.on('Target.detachedFromTarget', ({ sessionId }) => coverage.detach(sessionId));
    session.on('Target.receivedMessageFromTarget', ({ message }) => coverage.receive(message));
    await session.send('Target.setAutoAttach',
      { autoAttach: true, waitForDebuggerOnStart: true, flatten: false });
    return coverage;
  }

  constructor() {
    this.workers = new Map();   // Session id -> promise that it counts
    this.replies = new Map();   // Message id -> { sessionId, resolve, reject }
    this.lastId = 0;
  }

  async startCounting(sessionId) {
    try {
      await this.send(sessionId, 'Profiler.enable');
      await this.send(sessionId, 'Profiler.startPreciseCoverage',
        { callCount: true, detailed: true });
      await this.send(sessionId, 'Runtime.runIfWaitingForDebugger');
    } catch (e) {
      this.detach(sessionId);   // The worker ended already
    }
  }

  detach(sessionId) {
    this.workers.delete(sessionId);
    for (const [id, reply] of this.replies) {
      if (reply.sessionId !== sessionId) continue;
      this.replies.delete(id);
      reply.reject(new Error('The worker ended'));
    }
  }

  send(sessionId, method, params = {}) {
    const id = ++this.lastId;
    return new Promise((resolve, reject) => {
      this.replies.set(id, { sessionId, resolve, reject });
      this.session.send('Target.sendMessageToTarget',
        { sessionId, message: JSON.stringify({ id, method, params }) }).catch(reject);
    });
  }

  receive(message) {
    const { id, result, error } = JSON.parse(message);
    const reply = this.replies.get(id);
    if (!reply) return;         // An event
    this.replies.delete(id);
    if (error) reply.reject(new Error(error.message)); else reply.resolve(result);
  }

  /** Returns [{ source, functions }]. Workers that ended earlier are not in it. */
  async stop() {
    const scripts = [];
    for (const [sessionId, counting] of [...this.workers]) {
      try {
        await counting;           // A page can be closed right after it starts a worker
        const { result } = await this.send(sessionId, 'Profiler.takePreciseCoverage');
        await this.send(sessionId, 'Debugger.enable');
        for (const { scriptId, functions } of result) {
          const { scriptSource } =
            await this.send(sessionId, 'Debugger.getScriptSource', { scriptId });
          scripts.push({ source: scriptSource, functions });
        }
      } catch (e) {
        if (this.workers.has(sessionId)) throw e;
      }
    }
    return scripts;
  }
}

// ---------------------------------------------------------------------------
// Pages

const workerCoverage = new Map();   // page -> WorkerCoverage

async function startCoverage(page) {
  await page.coverage.startJSCoverage({ resetOnNavigation: false });
  workerCoverage.set(page, await WorkerCoverage.start(page));
}

/** Call this before the workers of the page are terminated. */
async function stopCoverage(page) {
  if (!workerCoverage.has(page)) return;  // A page that the test opened in its own way
  const workers = await workerCoverage.get(page).stop();
  workerCoverage.delete(page);
  const scripts = [...await page.coverage.stopJSCoverage(), ...workers]
    .filter(({ source }) => source)   // Playwright gives no source if it is empty
    .flatMap(({ source, functions }) => splitIntoScripts(source, functions))
    .map(({ id, functions }) => ({ id, functions }));
  fs.mkdirSync(PAGES_DIR, { recursive: true });
  const name = `${process.pid}-${fs.readdirSync(PAGES_DIR).length}.json`;
  fs.writeFileSync(path.join(PAGES_DIR, name), JSON.stringify(scripts));
}

// ---------------------------------------------------------------------------
// Scripts

let scripts = null;

/** Returns Map of id -> { source, functions: the range of every function in it }. */
function readScripts() {
  if (scripts) return scripts;
  const html = fs.readFileSync(HTML_PATH, 'utf8');
  scripts = new Map();
  for (const [, id, source] of html.matchAll(/^<script id="(\w+)"[^>]*>([\s\S]*?)<\/script>/gm)) {
    if (REPORTED.includes(id)) scripts.set(id, { source, functions: findFunctions(source) });
  }
  const missing = REPORTED.filter(id => !scripts.has(id));
  if (missing.length > 0) throw new Error(`Not found in index.html: ${missing}`);
  return scripts;
}

/** Returns [[start, end]], with the same positions that V8 uses. */
function findFunctions(source) {
  const functions = [];
  const add = ({ start, end }) => functions.push([start, end]);
  walk.ancestor(acorn.parse(source, { ecmaVersion: 'latest' }), {
    Function(node, _, ancestors) {
      const parent = ancestors.at(-2);
      const isMethod = parent.value === node &&
        (parent.type === 'MethodDefinition' || parent.method || parent.kind === 'get' ||
         parent.kind === 'set');
      add(isMethod ? { start: methodStart(source, parent), end: node.end } : node);
    }
  });
  return functions;
}

/** For V8, a method starts at its name, or before that at async, get, set or *. */
function methodStart(source, method) {
  return method.static ? method.start + /^static\s+/.exec(source.slice(method.start))[0].length :
    method.start;
}

/**
 * Finds the scripts of index.html in code, and returns [{ id, source, functions }] with
 * positions in each script.
 */
function splitIntoScripts(code, functions) {
  const parts = [];
  for (const [id, script] of readScripts()) {
    const start = code.indexOf(script.source);
    if (start < 0) continue;
    const end = start + script.source.length;
    const inside = functions
      .filter(({ ranges: [r] }) => r.startOffset >= start && r.endOffset <= end)
      .map(f => ({ ...f, ranges: f.ranges.map(r => ({
        ...r, startOffset: r.startOffset - start, endOffset: r.endOffset - start })) }));
    parts.push({ id, source: script.source, functions: addMissing(inside, script) });
  }
  return parts;
}

/**
 * V8 leaves out functions that never ran if it began to count after the script itself ran,
 * as it does in workers. Adds them with a count of 0, and the script with a count of 1.
 */
function addMissing(functions, { source, functions: all }) {
  const range = (startOffset, endOffset, count) => ({
    functionName: '', isBlockCoverage: true, ranges: [{ startOffset, endOffset, count }]
  });
  const has = (start, end) => known.has(`${start}-${end}`);
  const known = new Set(functions.map(({ ranges: [r] }) => `${r.startOffset}-${r.endOffset}`));
  return [
    ...has(0, source.length) ? [] : [range(0, source.length, 1)],
    ...functions,
    ...all.filter(([start, end]) => !has(start, end)).map(([start, end]) => range(start, end, 0))
  ];
}

// ---------------------------------------------------------------------------
// Report

function clearCoverage() {
  fs.rmSync(PAGES_DIR, { recursive: true, force: true });
  fs.rmSync(UNIT_DIR, { recursive: true, force: true });
}

/** The counts of unit tests. Jest puts the code of a file in a function. */
function readUnitCoverage() {
  if (!fs.existsSync(UNIT_DIR)) return [];
  const JEST_END = '\n}});';
  return fs.readdirSync(UNIT_DIR).flatMap(name => {
    const { result } = JSON.parse(fs.readFileSync(path.join(UNIT_DIR, name), 'utf8'));
    return result.filter(({ url }) => url.includes('/.nyc_output/scripts/'))
      .flatMap(({ url, functions }) => {
        const code = fs.readFileSync(new URL(url), 'utf8');
        const jestStart = functions[0].ranges[0].endOffset - JEST_END.length - code.length;
        return splitIntoScripts(' '.repeat(jestStart) + code, functions);
      });
  });
}

function readPageCoverage() {
  if (!fs.existsSync(PAGES_DIR)) return [];
  return fs.readdirSync(PAGES_DIR).flatMap(name =>
    JSON.parse(fs.readFileSync(path.join(PAGES_DIR, name), 'utf8'))
      .map(part => ({ ...part, source: readScripts().get(part.id).source })));
}

/** Writes an HTML report to directory, and keeps the other files that are there. */
async function writeCoverageReport(directory) {
  const CoverageReport = require('monocart-coverage-reports');
  const report = new CoverageReport({
    outputDir: directory,
    clean: false,
    reports: ['html', 'text'],
    logging: 'error'
  });
  for (const { id, source, functions } of [...readUnitCoverage(), ...readPageCoverage()]) {
    await report.add([{ url: `${id}.js`, source, functions }]);
  }
  await report.generate();
}

module.exports = {
  UNIT_DIR,
  isCoverageEnabled,
  startCoverage,
  stopCoverage,
  clearCoverage,
  splitIntoScripts,
  writeCoverageReport
};
