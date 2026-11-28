// What the catalog tests that need a real Java tool and a real database share: the engine jar,
// a private temp directory the tool is held to, the connections of the throwaway containers
// (see tests/testdata_db_docker.test.js for how they are started) and a way to run statements
// in them through the sql mode. The password of the containers is read from MYPD_TD_PW, travels
// only in the parameter file of the tool and is never printed.

import fs from 'fs';
import os from 'os';
import path from 'path';
import { spawnSync } from 'child_process';
import { configure } from '../src/lib/testdata/db';
import { startRun } from '../src/lib/sqlconsole/run';
import { catalogTarget } from '../src/lib/sqlconsole/catalog/target';

export const root = path.resolve(__dirname, '..');
export const jar = path.join(root, 'public/jar/pdmaner-java.jar');
export const PW = process.env.MYPD_TD_PW || '';
export const PROJECT = '/test/project.pdma.json';

const works = (cmd, args) => {
  try {
    return spawnSync(cmd, args).status === 0;
  } catch (e) {
    return false;
  }
};
export const hasJava = works('java', ['-version']) && fs.existsSync(jar)
  && fs.existsSync(path.join(root, 'public/jar/tools/mypd/Catalog.class'));
export const hasSqlite = works('sqlite3', ['-version']);

// The tool's temporary directories go under `tmpDir`, so a test can say what is left there
export const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mypd-catalog-test-'));
export const tmpDir = path.join(work, 'tmp');
fs.mkdirSync(tmpDir);
configure({ jarPath: jar, tmpDir });
export const cleanUp = () => fs.rmdirSync(work, { recursive: true });

// every file below `dir`, as text
export const filesUnder = dir => fs.readdirSync(dir).reduce((all, name) => {
  const file = path.join(dir, name);
  try {
    return all.concat(fs.statSync(file).isDirectory() ? filesUnder(file) : [fs.readFileSync(file, 'latin1')]);
  } catch (e) {
    return all;
  }
}, []);

export const sqliteConn = file => ({
  defKey: 'lite',
  properties: {
    driver_class_name: 'org.sqlite.JDBC', url: `jdbc:sqlite:${file}`, username: 'u', password: 'S3cret-pw-7719',
  },
});

const CONTAINERS = {
  mssql: {
    container: 'mypd-td-mssql',
    properties: {
      driver_class_name: 'com.microsoft.sqlserver.jdbc.SQLServerDriver',
      url: 'jdbc:sqlserver://127.0.0.1:21433;DatabaseName=tdtest',
      username: 'sa',
    },
  },
  mysql: {
    container: 'mypd-td-mysql',
    properties: {
      driver_class_name: 'com.mysql.cj.jdbc.Driver',
      url: 'jdbc:mysql://127.0.0.1:23306/tdtest?characterEncoding=UTF-8&useSSL=false'
        + '&useUnicode=true&serverTimezone=UTC&allowPublicKeyRetrieval=true',
      username: 'root',
    },
  },
  postgresql: {
    container: 'mypd-td-pg',
    properties: {
      driver_class_name: 'org.postgresql.Driver',
      url: 'jdbc:postgresql://127.0.0.1:25432/tdtest',
      username: 'postgres',
    },
  },
  oracle: {
    container: 'mypd-td-oracle',
    properties: {
      driver_class_name: 'oracle.jdbc.OracleDriver',
      url: 'jdbc:oracle:thin:@127.0.0.1:21521/FREEPDB1',
      username: 'tdtest',
    },
  },
};

const runningContainers = () => {
  if (!PW || !fs.existsSync(jar)) {
    return [];
  }
  try {
    return `${spawnSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' }).stdout}`.split('\n');
  } catch (e) {
    return [];
  }
};
const up = runningContainers();
// the dialects whose container is running and whose password is known
export const live = Object.keys(CONTAINERS).filter(d => up.includes(CONTAINERS[d].container));

// `database` replaces the one in the url of MySQL, which names the database (SQL Server, PostgreSQL
// and Oracle take their schemas inside the one the url names)
export const connOf = (dialect, { database } = {}) => {
  const { properties } = CONTAINERS[dialect];
  return {
    defKey: `live-${dialect}`,
    defName: dialect,
    properties: {
      ...properties,
      password: PW,
      ...(database ? { url: properties.url.replace('/tdtest', `/${database}`) } : {}),
    },
  };
};

export const shellOf = conn => ({
  getDataSource: () => ({ dbConn: [conn] }),
  getConfig: () => ({}),
  projectFile: PROJECT,
});
export const targetOf = conn => catalogTarget({ dbConn: [conn] }, conn, '', PROJECT);

// Statements in the sql mode, each in its own batch. Resolves with the errors, as text.
export const runStatements = (dialect, conn, statements) => {
  const units = statements.map((sql, index) => ({
    index, sql, span: { start: 0, end: sql.length }, line: 1, oneSelect: false,
  }));
  const plan = {
    units, dialect, conn: { key: conn.defKey, name: dialect, host: '', database: '' }, database: '', maxRows: 10, scope: 'all',
  };
  return startRun(plan, { dataSource: {}, config: {}, conn }).promise.then(outcome => [
    ...outcome.units.flatMap(u => u.items.filter(i => i.kind === 'error')
      .map(i => `${i.code}: ${i.message} [${units[u.index].sql.slice(0, 60)}]`)),
    ...(outcome.stop.reason === 'refused' ? [`refused: ${outcome.stop.error.message}`] : []),
  ]);
};

// the first column of the first row of a query
export const scalar = (dialect, conn, sql) => {
  const units = [{ index: 0, sql, span: { start: 0, end: sql.length }, line: 1, oneSelect: true }];
  const plan = {
    units, dialect, conn: { key: conn.defKey, name: dialect, host: '', database: '' }, database: '', maxRows: 10, scope: 'all',
  };
  return startRun(plan, { dataSource: {}, config: {}, conn }).promise.then((outcome) => {
    const rows = outcome.units[0].items.find(i => i.kind === 'rows');
    return rows && rows.rows[0] ? rows.rows[0][0] : null;
  });
};

// Jest runs test files side by side, and two of them use the same fixtures. One at a time per
// dialect: the lock is a directory, made atomically, and a lock older than five minutes is the
// leftover of a run that died.
const LOCK_STALE_MS = 5 * 60 * 1000;
export const lockFixtures = async (dialect) => {
  const dir = path.join(os.tmpdir(), `mypdcat-fixtures-${dialect}.lock`);
  for (;;) {
    try {
      fs.mkdirSync(dir);
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') {
        throw e;
      }
      try {
        if (Date.now() - fs.statSync(dir).mtimeMs > LOCK_STALE_MS) {
          fs.rmdirSync(dir);
        }
      } catch (gone) {
        // released by its owner meanwhile
      }
      // eslint-disable-next-line no-await-in-loop
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  }
  return () => {
    try {
      fs.rmdirSync(dir);
    } catch (e) {
      // already gone
    }
  };
};

// Creates the fixtures of a dialect once the lock is ours; the returned function removes them and
// lets the next test file in. Resolves with the errors of creating them, as runStatements does.
export const withFixtures = async (dialect, conn, fixtures) => {
  const unlock = await lockFixtures(dialect);
  await runStatements(dialect, conn, fixtures.down);
  const errors = await runStatements(dialect, conn, fixtures.up);
  return {
    errors,
    remove: async () => {
      try {
        await runStatements(dialect, conn, fixtures.down);
      } finally {
        unlock();
      }
    },
  };
};
