import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync, spawnSync } from 'child_process';
import { configure } from '../src/lib/testdata/db';
import { toUnits } from '../src/lib/sqlconsole/units';
import { resultSets, unitStatus } from '../src/lib/sqlconsole/model';
import { startRun } from '../src/lib/sqlconsole/run';
import { rowSql } from '../src/lib/sqlconsole/row_sql';

// Runs the sql mode of the real Java tool through startRun against a throwaway SQLite file with
// the driver inside the engine jar. Skipped when java, the jar or the sqlite3 command is not there.
const root = path.resolve(__dirname, '..');
const jar = path.join(root, 'public/jar/pdmaner-java.jar');
const works = (cmd, args) => {
  try {
    return spawnSync(cmd, args).status === 0;
  } catch (e) {
    return false;
  }
};
const hasAll = works('java', ['-version']) && fs.existsSync(jar) && works('sqlite3', ['-version'])
  && fs.existsSync(path.join(root, 'public/jar/tools/mypd/SqlRun.class'));

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mypd-sqlrun-test-'));
const tmpDir = path.join(work, 'tmp');
const password = 'S3cret-pw-7719';
let files = 0;
const freshDb = () => {
  files += 1;
  const file = path.join(work, `test${files}.db`);
  execFileSync('sqlite3', [file, 'CREATE TABLE people (id INTEGER PRIMARY KEY, name TEXT);']);
  return {
    file,
    conn: {
      defKey: 'lite',
      properties: {
        driver_class_name: 'org.sqlite.JDBC', url: `jdbc:sqlite:${file}`, username: 'u', password,
      },
    },
  };
};
const names = file => execFileSync('sqlite3', [file, 'SELECT name FROM people ORDER BY id'])
  .toString().trim().split('\n').filter(n => n);
const planOf = (text, maxRows = 1000) => ({
  units: toUnits({ text }, 'sqlite'),
  dialect: 'sqlite',
  conn: {
    key: 'lite', name: 'SQLite', host: '', database: '',
  },
  database: '',
  maxRows,
  scope: 'all',
});
// every file below `dir`, as text
const filesUnder = dir => fs.readdirSync(dir).reduce((all, name) => {
  const file = path.join(dir, name);
  try {
    return all.concat(fs.statSync(file).isDirectory() ? filesUnder(file) : [fs.readFileSync(file, 'latin1')]);
  } catch (e) {
    // gone between the listing and the read
    return all;
  }
}, []);
const run = (plan, conn, more = {}) => {
  const told = [];
  const onDisk = [];
  const handle = startRun(plan, {
    dataSource: {},
    config: {},
    conn,
    ...more,
    onUnit: (unit) => {
      told.push(unit);
      onDisk.push(...filesUnder(tmpDir));
      if (more.onUnit) {
        more.onUnit(unit, handle);
      }
    },
  });
  return handle.promise.then(outcome => ({ outcome, told, onDisk }));
};
const SERIES = n => `WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c WHERE x < ${n}) SELECT x FROM c`;
const ENDLESS = 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT count(*) FROM c';

jest.setTimeout(120000);

afterAll(() => {
  fs.rmdirSync(work, { recursive: true });
});

(hasAll ? describe : describe.skip)('startRun against SQLite', () => {
  beforeAll(() => {
    fs.mkdirSync(tmpDir, { recursive: true });
    configure({ jarPath: jar, tmpDir });
  });

  afterEach(() => {
    // the spool and the parameter, result and progress files never outlive a run
    expect(fs.readdirSync(tmpDir)).toEqual([]);
    expect(filesUnder(work).filter(text => text.includes(password))).toEqual([]);
  });

  test('units run in their order on one connection, and each tells what it did', async () => {
    const { file, conn } = freshDb();
    const plan = planOf('CREATE TEMP TABLE scratch (n INTEGER);\n'
      + 'INSERT INTO scratch VALUES (1), (2), (3);\n'
      + "INSERT INTO people (name) SELECT 'p' || n FROM scratch;\n"
      + "UPDATE people SET name = name || '!' WHERE id > 1;\n"
      + 'SELECT id, name FROM people ORDER BY id;');
    const { outcome, told, onDisk } = await run(plan, conn);
    expect(outcome.stop).toEqual({ reason: 'completed' });
    expect(outcome.plan).toBe(plan);
    expect(outcome.units.map(u => [u.index, unitStatus(u)]))
      .toEqual([[0, 'done'], [1, 'done'], [2, 'done'], [3, 'done'], [4, 'done']]);
    expect(outcome.units.slice(1, 4).map(u => u.items)).toEqual([
      [{ kind: 'count', count: 3 }], [{ kind: 'count', count: 3 }], [{ kind: 'count', count: 2 }],
    ]);
    expect(outcome.units[4].items).toEqual([{
      kind: 'rows',
      no: 1,
      columns: [
        {
          name: 'id', typeName: 'INTEGER', jdbcType: 4, auto: false, readOnly: false,
        },
        {
          name: 'name', typeName: 'TEXT', jdbcType: 12, auto: false, readOnly: false,
        },
      ],
      rows: [[1, 'p1'], [2, 'p2!'], [3, 'p3!']],
      cut: null,
    }]);
    expect(told).toEqual(outcome.units);
    expect(outcome.ms).toBeGreaterThanOrEqual(outcome.units.reduce((sum, u) => sum + u.ms, 0));
    expect(names(file)).toEqual(['p1', 'p2!', 'p3!']);
    expect(onDisk.length).toBeGreaterThan(0);
    expect(onDisk.filter(text => text.includes(password))).toEqual([]);
  });

  test('a result longer than the limit is cut at it and says so; one that just fits does not', async () => {
    const { conn } = freshDb();
    const { outcome } = await run(planOf(`${SERIES(250)};\n${SERIES(100)};\n${SERIES(101)};`, 100), conn);
    expect(resultSets(outcome.units).map(r => [r.unit, r.item.no, r.item.rows.length, r.item.cut]))
      .toEqual([[0, 1, 100, 'rows'], [1, 2, 100, null], [2, 3, 100, 'rows']]);
    expect(outcome.units[0].items[0].rows[99]).toEqual([100]);
  });

  test('a long text and bytes arrive clipped, with their whole length', async () => {
    const { conn } = freshDb();
    const { outcome } = await run(planOf("SELECT printf('%.*c', 40000, 'x') AS big, zeroblob(5000) AS zb, "
      + "x'00ff10' AS few, printf('%.*c', 32768, 'y') AS fits, NULL AS none, 9007199254740993 AS wide"), conn);
    expect(outcome.stop).toEqual({ reason: 'completed' });
    const [[big, zb, few, fits, nothing, wide]] = outcome.units[0].items[0].rows;
    expect(big).toEqual({ clipped: 'x'.repeat(32768), length: 40000, binary: false });
    expect(zb).toEqual({ clipped: '00'.repeat(4096), length: 5000, binary: true });
    expect(few).toEqual({ clipped: '00ff10', length: 3, binary: true });
    expect(fits).toBe('y'.repeat(32768));
    expect(nothing).toBe(null);
    expect(wide).toBe('9007199254740993');
  });

  test('past 64 MB of row text a run reads no more rows, and its results say so', async () => {
    const { conn } = freshDb();
    const wide = SERIES(3000).replace('SELECT x FROM c', "SELECT printf('%.*c', 30000, 'x') AS t FROM c");
    const { outcome } = await run(planOf(`${wide};\nSELECT 1 AS more;\nSELECT 2 AS none WHERE 1 = 0;`, 10000), conn);
    expect(outcome.stop).toEqual({ reason: 'completed' });
    const [first, second, third] = resultSets(outcome.units).map(r => r.item);
    expect(first.cut).toBe('budget');
    const read = first.rows.reduce((sum, row) => sum + row[0].length, 0);
    expect(read).toBeGreaterThan(63 * 1024 * 1024);
    expect(read).toBeLessThan(65 * 1024 * 1024);
    expect([second.rows, second.cut]).toEqual([[], 'budget']);
    expect([third.rows, third.cut]).toEqual([[], null]);
  });

  test('a failure in the middle stops the run, keeps what ran before and points into the editor', async () => {
    const { file, conn } = freshDb();
    const editor = "-- load\nINSERT INTO people (name) VALUES ('kept');\n\nSELECT id,\n  nme\nFROM people;\n"
      + "INSERT INTO people (name) VALUES ('never');";
    const { outcome, told } = await run(planOf(editor), conn);
    expect(outcome.stop).toEqual({ reason: 'failed', unit: 1 });
    expect(outcome.units.map(u => unitStatus(u))).toEqual(['done', 'failed']);
    expect(outcome.units[0].items).toEqual([{ kind: 'count', count: 1 }]);
    const [error] = outcome.units[1].items;
    expect(error).toMatchObject({ kind: 'error', code: 'COLUMN_MISSING', line: 5 });
    expect(error.message).toMatch(/nme/);
    expect(editor.slice(error.at.start, error.at.end)).toBe('nme');
    expect(told).toHaveLength(2);
    expect(names(file)).toEqual(['kept']);
  });

  test('Stop during a long statement ends it and the run; what ran before stays', async () => {
    const { file, conn } = freshDb();
    let stoppedAt = 0;
    const { outcome } = await run(planOf("INSERT INTO people (name) VALUES ('before');\n"
      + `${ENDLESS};\nINSERT INTO people (name) VALUES ('after');`), conn, {
      onUnit: (unit, handle) => {
        if (unit.index === 0) {
          // by then the endless statement is the one at work
          setTimeout(() => {
            stoppedAt = Date.now();
            handle.cancel();
            handle.cancel();
          }, 800);
        }
      },
    });
    const took = Date.now() - stoppedAt;
    expect(outcome.stop).toEqual({ reason: 'cancelled' });
    expect(outcome.units.map(u => [u.index, unitStatus(u), u.items])).toEqual([
      [0, 'done', [{ kind: 'count', count: 1 }]],
      [1, 'cancelled', []],
    ]);
    expect(outcome.units[1].ms).toBeGreaterThanOrEqual(500);
    // the tool stopped by itself; it was not ended after its three seconds
    expect(took).toBeLessThan(2500);
    expect(names(file)).toEqual(['before']);
  });

  test('Stop asked for before the tool has connected runs nothing, and nothing is told as stopped half-way', async () => {
    const { file, conn } = freshDb();
    const handle = startRun(planOf("INSERT INTO people (name) VALUES ('x');\nSELECT 1;"), {
      dataSource: {}, config: {}, conn,
    });
    handle.cancel();
    const outcome = await handle.promise;
    expect(outcome.stop).toEqual({ reason: 'cancelled' });
    expect(outcome.units).toEqual([]);
    expect(names(file)).toEqual([]);
  });

  test('Stop is safe after the end of a run', async () => {
    const { conn } = freshDb();
    let handle;
    const { outcome } = await run(planOf('SELECT 1'), conn, {
      onUnit: (unit, h) => {
        handle = h;
      },
    });
    expect(outcome.stop).toEqual({ reason: 'completed' });
    expect(() => handle.cancel()).not.toThrow();
  });

  test('a run is refused when there is nowhere to write what it does', async () => {
    const { file, conn } = freshDb();
    configure({ tmpDir: path.join(work, 'not', 'there') });
    try {
      const outcome = await startRun(planOf("INSERT INTO people (name) VALUES ('x')"), {
        dataSource: {}, config: {}, conn,
      }).promise;
      expect(outcome.stop).toMatchObject({ reason: 'refused', error: { code: 'ENOENT' } });
      expect(outcome.units).toEqual([]);
      expect(names(file)).toEqual([]);
    } finally {
      configure({ tmpDir });
    }
  });

  test.each([
    ['the driver is missing', { driver_class_name: 'org.nowhere.Driver' }, {}, 'DRIVER_MISSING'],
    ['the database cannot be opened', { url: `jdbc:sqlite:${path.join(work, 'no', 'such', 'dir', 'x.db')}` }, {}, 'CONNECT_FAILED'],
    ['Java is missing', {}, { javaHome: path.join(work, 'no-java') }, 'JAVA_NOT_FOUND'],
  ])('a run is refused when %s: no unit is run and the promise still resolves', async (name, properties, config, code) => {
    const { file, conn } = freshDb();
    const { outcome, told } = await run(planOf("INSERT INTO people (name) VALUES ('x')"),
      { ...conn, properties: { ...conn.properties, ...properties } }, { config });
    expect(outcome.stop).toMatchObject({ reason: 'refused', error: { code } });
    expect(outcome.units).toEqual([]);
    expect(told).toEqual([]);
    expect(JSON.stringify(outcome)).not.toContain(password);
    expect(names(file)).toEqual([]);
  });
  describe('the auto flag of a result column and the SQL written for its row', () => {
    const withKeyTable = () => {
      const fresh = freshDb();
      execFileSync('sqlite3', [fresh.file, 'CREATE TABLE seq (id INTEGER PRIMARY KEY AUTOINCREMENT, '
        + "label TEXT, n INTEGER); INSERT INTO seq (label, n) VALUES ('it''s', 5), (NULL, 6);"]);
      return fresh;
    };
    const select = async (conn, sql) => {
      const { outcome } = await run(planOf(sql), conn);
      const [{ item }] = resultSets(outcome.units);
      return item;
    };

    test('is true for an autoincrement key and false for the others and for an expression', async () => {
      const { conn } = withKeyTable();
      const item = await select(conn, 'SELECT id, label, n, n + 1 AS next FROM seq');
      expect(item.columns.map(c => [c.name, c.auto])).toEqual([
        ['id', true], ['label', false], ['n', false], ['next', false]]);
    });

    test('a row written as DELETE and INSERT puts the same row back', async () => {
      const { conn } = withKeyTable();
      const before = await select(conn, 'SELECT * FROM seq ORDER BY id');
      const table = {
        name: 'seq',
        dialect: 'sqlite',
        style: { dialect: 'sqlite', fold: 'none', quote: '"' },
        columns: [{ name: 'id', key: true }, { name: 'label', key: false }, { name: 'n', key: false }],
      };
      const columns = before.columns.map(column => ({ ...column, plain: true }));
      const { text } = rowSql('deleteInsert', table, columns, before.rows);
      expect(text).toBe([
        'DELETE FROM seq WHERE id = 1;',
        "INSERT INTO seq (id, label, n) VALUES (1, 'it''s', 5);",
        'DELETE FROM seq WHERE id = 2;',
        'INSERT INTO seq (id, label, n) VALUES (2, NULL, 6);',
      ].join('\n'));
      const { outcome } = await run(planOf(text), conn);
      expect(outcome.stop).toEqual({ reason: 'completed' });
      const after = await select(conn, 'SELECT * FROM seq ORDER BY id');
      expect(after.rows).toEqual(before.rows);
    });
  });
});
