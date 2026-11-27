import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { configure } from '../src/lib/testdata/db';
import { toUnits } from '../src/lib/sqlconsole/units';
import { unitStatus } from '../src/lib/sqlconsole/model';
import { startRun } from '../src/lib/sqlconsole/run';

// How a run walks through a SQL Server batch, through startRun and the real Java tool, against
// a driver that plays back what its "SQL" says (tests/fixtures/sqlrun/Driver.java). The driver
// stands in for mssql-jdbc as its code reads; what the real driver and a real server do is
// tested by tests/sqlconsole_run_live.test.js. Skipped when java, javac or the engine jar is
// not there.
const root = path.resolve(__dirname, '..');
const jar = path.join(root, 'public/jar/pdmaner-java.jar');
const tools = path.join(root, 'public/jar/tools');
const works = (cmd, args) => {
  try {
    return spawnSync(cmd, args).status === 0;
  } catch (e) {
    return false;
  }
};
const hasAll = works('java', ['-version']) && works('javac', ['-version']) && fs.existsSync(jar)
  && fs.existsSync(path.join(tools, 'mypd/SqlRun.class'));

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mypd-sqlrun-batch-'));
const tmpDir = path.join(work, 'tmp');
// The tool finds drivers in the engine jar and in the `tools` directory beside it: a copy of
// that layout with the driver of the test in it
const home = path.join(work, 'jar');
const layOut = () => {
  fs.mkdirSync(path.join(home, 'tools', 'mypd'), { recursive: true });
  try {
    fs.symlinkSync(jar, path.join(home, 'pdmaner-java.jar'));
  } catch (e) {
    // Windows asks for a privilege to link a file
    fs.copyFileSync(jar, path.join(home, 'pdmaner-java.jar'));
  }
  fs.readdirSync(path.join(tools, 'mypd')).forEach((name) => {
    fs.copyFileSync(path.join(tools, 'mypd', name), path.join(home, 'tools', 'mypd', name));
  });
  return spawnSync('javac', ['-d', path.join(home, 'tools'), path.join(__dirname, 'fixtures/sqlrun/Driver.java')]);
};
const connTo = kind => ({
  properties: {
    driver_class_name: 'fakedb.Driver', url: `jdbc:fake:${kind}`, username: 'u', password: 'p',
  },
});
const run = (text, { kind = 'mssql', maxRows = 1000, units } = {}) => {
  const dialect = kind === 'mssql' ? 'mssql' : 'generic';
  const plan = {
    units: units || toUnits({ text }, dialect), dialect, database: '', maxRows,
  };
  return startRun(plan, { dataSource: {}, config: {}, conn: connTo(kind) }).promise;
};
const kinds = unit => unit.items.map(item => item.kind);
const repeat = (step, times) => Array.from({ length: times }, (v, i) => step.replace(/#/g, i + 1)).join('|');

jest.setTimeout(120000);

afterAll(() => {
  fs.rmdirSync(work, { recursive: true });
});

(hasAll ? describe : describe.skip)('startRun through a batch of SQL Server', () => {
  beforeAll(() => {
    fs.mkdirSync(tmpDir, { recursive: true });
    expect(`${layOut().stderr}`).toBe('');
    configure({ jarPath: path.join(home, 'pdmaner-java.jar'), tmpDir });
  });

  afterEach(() => {
    expect(fs.readdirSync(tmpDir)).toEqual([]);
  });

  test('what a batch did is told in the order it happened, messages beside their step', async () => {
    const outcome = await run('PRINT starting|ROWS 2|COUNT 3|PRINT halfway|PRINT there|ROWS 1|PRINT done');
    expect(outcome.stop).toEqual({ reason: 'completed' });
    const [unit] = outcome.units;
    expect(unit.items.map(item => item.text || item.count || (item.rows && item.rows.length)))
      .toEqual(['starting', 2, 3, 'halfway', 'there', 1, 'done']);
    expect(unit.items[1]).toMatchObject({ no: 1, rows: [[1], [2]], cut: null });
    expect(unit.items[5]).toMatchObject({ no: 2, rows: [[1]] });
  });

  test('a batch goes on after a statement fails: the error stands between what came before and after', async () => {
    const outcome = await run('ROWS 1|ERROR 50000 first failure|COUNT 4|ERROR 547 second failure|ROWS 2\nGO\nROWS 1');
    expect(outcome.stop).toEqual({ reason: 'failed', unit: 0 });
    expect(outcome.units).toHaveLength(1);
    const [unit] = outcome.units;
    expect(unitStatus(unit)).toBe('failed');
    expect(kinds(unit)).toEqual(['rows', 'error', 'count', 'error', 'rows']);
    expect(unit.items[1]).toMatchObject({ code: 'SQL_ERROR', message: 'first failure', dbCode: 50000 });
    expect(unit.items[3]).toMatchObject({ code: 'CONSTRAINT', message: 'second failure', dbCode: 547 });
    expect(unit.items[4].rows).toEqual([[1], [2]]);
  });

  test('a batch whose first statement fails still tells the rest', async () => {
    const outcome = await run('PRINT before|ERROR 2627 duplicate key|ROWS 1');
    expect(kinds(outcome.units[0])).toEqual(['message', 'error', 'rows']);
  });

  test('after 20 errors a batch is stopped on the server and says so', async () => {
    const outcome = await run(`${repeat('ERROR # failure #', 25)}|ROWS 1\nGO\nCANCELS`);
    const [unit] = outcome.units;
    expect(kinds(unit)).toEqual(Array(21).fill('error'));
    expect(unit.items[19].message).toBe('failure 20');
    expect(unit.items[20].code).toBe('TOO_MANY_ERRORS');
    expect(outcome.stop).toEqual({ reason: 'failed', unit: 0 });
  });

  test('the same error twice in a batch does not end the walk: what follows is still told', async () => {
    const outcome = await run('ERROR 515 cannot insert NULL|COUNT 1|ERROR 515 cannot insert NULL|COUNT 7');
    expect(kinds(outcome.units[0])).toEqual(['error', 'count', 'error', 'count']);
    expect(outcome.units[0].items[3].count).toBe(7);
  });

  test('a driver that throws the same error at every step is asked 20 times and no more', async () => {
    const outcome = await run('ROWS 1|STUCK 4002 cannot go on|ROWS 1');
    expect(outcome.stop).toEqual({ reason: 'failed', unit: 0 });
    expect(kinds(outcome.units[0])).toEqual(['rows', ...Array(21).fill('error')]);
  });

  test('a batch that ends by itself is not cancelled; one that is left early is', async () => {
    const ended = await run('COUNT 1|ROWS 2\nGO\nCANCELS');
    expect(ended.units[1].items).toEqual([{ kind: 'count', count: 0 }]);
  });

  test('an error that closes the connection ends the walk', async () => {
    const outcome = await run('COUNT 1|FATAL 21 the server went away|ROWS 1');
    expect(kinds(outcome.units[0])).toEqual(['count', 'error']);
    expect(outcome.stop).toEqual({ reason: 'failed', unit: 0 });
  });

  test('on another database the first error ends the unit', async () => {
    const outcome = await run('ROWS 1|ERROR 50000 failure|ROWS 2', { kind: 'other' });
    expect(kinds(outcome.units[0])).toEqual(['rows', 'error']);
    expect(outcome.stop).toEqual({ reason: 'failed', unit: 0 });
  });

  test('past 1000 items of one unit the rest is counted, an error still told', async () => {
    const outcome = await run(`${repeat('COUNT #', 1100)}|${repeat('PRINT line#', 5)}|ROWS 3|ROWS 4|ERROR 50000 at the end`);
    const { items } = outcome.units[0];
    expect(items).toHaveLength(1002);
    expect(items[999]).toEqual({ kind: 'count', count: 1000 });
    expect(items[1000]).toMatchObject({ kind: 'error', message: 'at the end' });
    expect(items[1001]).toEqual({
      kind: 'elided', counts: 100, messages: 5, results: 2,
    });
  });

  test('result sets are numbered through the whole run', async () => {
    const outcome = await run('ROWS 1|ROWS 1\nGO\nCOUNT 1\nGO\nROWS 1');
    expect(outcome.units.map(unit => unit.items.filter(item => item.kind === 'rows').map(item => item.no)))
      .toEqual([[1, 2], [], [3]]);
  });

  test('the driver is never given the row limit; one SELECT is cancelled at it, any other unit goes on', async () => {
    const units = toUnits({ text: 'MAXROWS|ROWS 250|COUNT 7\nGO\nCANCELS' }, 'mssql');
    const told = async (oneSelect) => {
      const outcome = await run('', { units: [{ ...units[0], oneSelect }, units[1]], maxRows: 100 });
      expect(outcome.stop).toEqual({ reason: 'completed' });
      expect(outcome.units[0].items[0]).toEqual({ kind: 'count', count: 0 });
      expect(outcome.units[0].items[1].rows).toHaveLength(100);
      expect(outcome.units[0].items[1].cut).toBe('rows');
      return [kinds(outcome.units[0]), outcome.units[1].items];
    };
    expect(await told(true)).toEqual([['count', 'rows'], [{ kind: 'count', count: 1 }]]);
    expect(await told(false)).toEqual([['count', 'rows', 'count'], [{ kind: 'count', count: 0 }]]);
  });
});
