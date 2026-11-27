import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { configure } from '../src/lib/testdata/db';
import { toUnits } from '../src/lib/sqlconsole/units';
import { unitStatus } from '../src/lib/sqlconsole/model';
import { startRun } from '../src/lib/sqlconsole/run';

// The query tab against a real MySQL and a real PostgreSQL, through startRun. Runs only when
// the throwaway containers of tests/testdata_db_docker.test.js are up and MYPD_TD_PW holds
// their password. Only 127.0.0.1 is ever contacted.
const PW = process.env.MYPD_TD_PW || '';
const root = path.resolve(__dirname, '..');
const jar = path.join(root, 'public/jar/pdmaner-java.jar');
const names = () => {
  try {
    return `${spawnSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' }).stdout || ''}`.split('\n');
  } catch (e) {
    return [];
  }
};
const running = PW && fs.existsSync(jar) ? names() : [];
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mypd-sqlrun-others-'));
afterAll(() => fs.rmdirSync(work, { recursive: true }));
jest.setTimeout(300000);

const DBS = {
  mysql: {
    container: 'mypd-td-mysql',
    properties: {
      driver_class_name: 'com.mysql.cj.jdbc.Driver',
      url: 'jdbc:mysql://127.0.0.1:23306/tdtest?characterEncoding=UTF-8&useSSL=false'
        + '&useUnicode=true&serverTimezone=UTC&allowPublicKeyRetrieval=true',
      username: 'root',
    },
    fifty: 'INSERT INTO sq_rows (id, v) WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 50)\n'
      + '  SELECT i, 0 FROM n',
    counter: 'CREATE FUNCTION sq_count() RETURNS INT READS SQL DATA\nBEGIN\n  DECLARE n INT;\n'
      + '  SELECT COUNT(*) INTO n FROM sq_rows;\n  RETURN n;\nEND',
    sleep: 'SELECT SLEEP(60)',
    missing: 'TABLE_MISSING',
    moment: "SELECT CAST('2024-05-01 10:00:00.123456' AS DATETIME(6)) AS fine, CAST('09:30:00' AS TIME) AS clock",
    moments: ['2024-05-01 10:00:00.123456', '09:30:00'],
  },
  postgresql: {
    container: 'mypd-td-pg',
    properties: {
      driver_class_name: 'org.postgresql.Driver',
      url: 'jdbc:postgresql://127.0.0.1:25432/tdtest',
      username: 'postgres',
    },
    fifty: 'INSERT INTO sq_rows (id, v) SELECT i, 0 FROM generate_series(1, 50) AS i',
    counter: 'CREATE FUNCTION sq_count() RETURNS INT AS $$\nBEGIN\n  RETURN (SELECT COUNT(*) FROM sq_rows);\nEND\n'
      + '$$ LANGUAGE plpgsql',
    sleep: 'SELECT pg_sleep(60)',
    missing: 'TABLE_MISSING',
    moment: "SELECT TIMESTAMP '2024-05-01 10:00:00.123456' AS fine, TIME '09:30:00' AS clock",
    moments: ['2024-05-01 10:00:00.123456', '09:30:00'],
  },
};

Object.keys(DBS).forEach((dialect) => {
  const db = DBS[dialect];
  const there = running.includes(db.container);
  const run = (text, more = {}) => {
    const plan = {
      units: toUnits({ text }, dialect),
      dialect,
      conn: {
        key: dialect, name: dialect, host: '127.0.0.1', database: 'tdtest',
      },
      database: '',
      maxRows: more.maxRows || 1000,
      scope: 'all',
    };
    const handle = startRun(plan, {
      dataSource: {},
      config: {},
      conn: { defKey: dialect, properties: { ...db.properties, password: PW } },
      onUnit: unit => more.onUnit && more.onUnit(unit, handle),
    });
    return handle.promise;
  };
  const statuses = outcome => outcome.units.map(unit => unitStatus(unit));

  (there ? describe : describe.skip)(`startRun against ${dialect}`, () => {
    beforeAll(() => there && configure({ jarPath: jar, tmpDir: work }));

    beforeEach(() => there && run('DROP FUNCTION IF EXISTS sq_count;\nDROP TABLE IF EXISTS sq_copy;\n'
      + 'DROP TABLE IF EXISTS sq_rows;\nCREATE TABLE sq_rows (id INT PRIMARY KEY, v INT NOT NULL);\n'
      + `CREATE TABLE sq_copy (id INT PRIMARY KEY);\n${db.fifty};`).then((outcome) => {
      expect(outcome.stop).toEqual({ reason: 'completed' });
    }));

    afterEach(() => {
      expect(fs.readdirSync(work)).toEqual([]);
    });

    test('a script runs statement by statement, each told with its rows or its count', async () => {
      const outcome = await run("UPDATE sq_rows SET v = 1 WHERE id <= 5;\nSELECT id, '臺北; x' AS city FROM sq_rows WHERE v = 1 ORDER BY id;\n"
        + 'DELETE FROM sq_rows WHERE id > 48;');
      expect(outcome.stop).toEqual({ reason: 'completed' });
      expect(outcome.units.map(unit => unit.items.map(item => item.kind))).toEqual([['count'], ['rows'], ['count']]);
      expect(outcome.units[0].items[0].count).toBe(5);
      expect(outcome.units[1].items[0].rows).toEqual([1, 2, 3, 4, 5].map(id => [id, '臺北; x']));
      expect(outcome.units[2].items[0].count).toBe(2);
    });

    test('the row limit cuts what a query returns and nothing else', async () => {
      const outcome = await run(`${db.counter};\nSELECT id FROM sq_rows ORDER BY id;\n`
        + 'UPDATE sq_rows SET v = v + 1;\nINSERT INTO sq_copy (id) SELECT id FROM sq_rows;\n'
        + 'SELECT sq_count() AS n, (SELECT COUNT(*) FROM sq_rows WHERE v = 1) AS updated,\n'
        + '  (SELECT COUNT(*) FROM sq_copy) AS copied;', { maxRows: 10 });
      expect(outcome.stop).toEqual({ reason: 'completed' });
      const [, limited, updated, copied, counted] = outcome.units;
      expect(limited.items[0].rows.map(row => row[0])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
      expect(limited.items[0].cut).toBe('rows');
      expect(updated.items[0].count).toBe(50);
      expect(copied.items[0].count).toBe(50);
      expect(counted.items[0].rows).toEqual([[50, 50, 50]]);
    });

    test('a statement the database refuses ends the run; what ran before stays, what follows does not run', async () => {
      const outcome = await run('UPDATE sq_rows SET v = 7 WHERE id = 1;\nSELECT * FROM sq_no_such_table;\n'
        + 'UPDATE sq_rows SET v = 9 WHERE id = 2;');
      expect(outcome.stop).toEqual({ reason: 'failed', unit: 1 });
      expect(statuses(outcome)).toEqual(['done', 'failed']);
      expect(outcome.units[1].items).toHaveLength(1);
      expect(outcome.units[1].items[0]).toMatchObject({ kind: 'error', code: db.missing });
      const after = await run('SELECT v FROM sq_rows WHERE id IN (1, 2) ORDER BY id;');
      expect(after.units[0].items[0].rows).toEqual([[7], [0]]);
    });

    test('a time comes with its fraction of a second', async () => {
      const outcome = await run(db.moment);
      expect(outcome.units[0].items[0].rows).toEqual([db.moments]);
    });

    test('Stop ends a statement at work and keeps the unit before it', async () => {
      let stoppedAt = 0;
      const outcome = await run(`SELECT 1 AS one;\n${db.sleep};\nSELECT 2 AS never;`, {
        onUnit: (unit, handle) => {
          if (unit.index === 0) {
            setTimeout(() => {
              stoppedAt = Date.now();
              handle.cancel();
            }, 1000);
          }
        },
      });
      expect(Date.now() - stoppedAt).toBeLessThan(3500);
      expect(outcome.stop).toEqual({ reason: 'cancelled' });
      expect(statuses(outcome)).toEqual(['done', 'cancelled']);
    });
  });
});
