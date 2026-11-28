// Test data against a real database: row counts, existing keys, a read-only query and writing a
// bundle of generated rows; also the DDL of the model compare and the units of the query tab.
// The work is done by the Java tool mypd.TestData (scripts/java/mypd), started the same way as
// runJavaTool in ../json.js, except that the connection and the options travel in an owner-only
// temporary file instead of the command line, where the password would show in the process list.

import fs from 'fs';
import os from 'os';
import path from 'path';

const { spawn } = require('child_process');

// Stable codes of the errors this module rejects with (err.code); the Java tool adds its own:
// DRIVER_MISSING, CONNECT_FAILED, LOGIN_FAILED, TABLE_MISSING, COLUMN_MISSING,
// COLUMN_NOT_WRITABLE (computed column, row version), VALUE_TOO_LONG, VALUE_OUT_OF_RANGE,
// CONSTRAINT, BAD_VALUE, PERMISSION_DENIED, BUNDLE_INVALID, SQL_ERROR, SQL_SYNTAX (the
// database could not read the statement), TIMEOUT, DB_ERROR, TOOL_ERROR and the SQL_*
// codes of the query check (SQL_EMPTY, SQL_MULTIPLE, SQL_NOT_SELECT, SQL_FORBIDDEN, SQL_QUOTING,
// SQL_UNTERMINATED, SQL_AMBIGUOUS, SQL_TOO_LONG).
export const CANCELLED = 'CANCELLED';
export const JAVA_NOT_FOUND = 'JAVA_NOT_FOUND';
export const TOOL_FAILED = 'TOOL_FAILED';

const MAIN = 'mypd.TestData';
// the value of defaultJVM in ../datasource_util.js, which cannot be loaded without the UI
export const DEFAULT_JVM = '-Xms128m -Xmx1024m -XX:-UseGCOverheadLimit';
const PROGRESS_INTERVAL = 300;
const KILL_AFTER = 3000;
const STDERR_KEPT = 8192;

const environment = {
  jarPath: '',   // engine jar; asked from the main process when empty
  tmpDir: '',    // where the temporary directories go; the system one when empty
};

// For tests and tools outside Electron: {jarPath, tmpDir}
export const configure = (options = {}) => {
  Object.assign(environment, options);
};

const engineJar = () => {
  if (environment.jarPath) {
    return environment.jarPath;
  }
  // required here and not at the top: this module must load without Electron (jest)
  // eslint-disable-next-line global-require, import/no-extraneous-dependencies
  return require('electron').ipcRenderer.sendSync('jarPath');
};

// conn: an entry of dataSource.dbConn ({properties}) or the properties themselves
export const connParams = (conn) => {
  const p = (conn && conn.properties) || conn || {};
  return {
    driver_class_name: p.driver_class_name || '',
    url: p.url || '',
    username: p.username || '',
    password: p.password || '',
    customer_driver: p.customer_driver || '',
  };
};

const javaOf = (dataSource, config) => {
  const javaHome = (config && config.javaHome)
    || (dataSource && dataSource.profile && dataSource.profile.javaHome) || '';
  return javaHome ? path.join(javaHome, 'bin', 'java') : 'java';
};

// JVM options of the settings (config.jvm), as runJavaTool in ../json.js takes them: the
// heap limit the user chose also holds for writing a million rows.
export const jvmArgs = (config) => {
  const jvm = config && typeof config.jvm === 'string' ? config.jvm : DEFAULT_JVM;
  return jvm.split(/\s+/).filter(a => a);
};

const toolError = (code, message, more = {}) => {
  const error = new Error(message || code);
  return Object.assign(error, more, { code });
};

// A directory of its own for one run, readable by the owner only
export const privateDir = prefix => fs.mkdtempSync(
  path.join(environment.tmpDir || os.tmpdir(), prefix),
);

export const removeDir = (dir) => {
  try {
    fs.readdirSync(dir).forEach((name) => {
      try {
        fs.unlinkSync(path.join(dir, name));
      } catch (e) {
        // already gone
      }
    });
    fs.rmdirSync(dir);
  } catch (e) {
    // already gone
  }
};

const readJson = (file) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    return undefined;
  }
};

// Starts the tool in one mode. Returns {promise, cancel}; the promise resolves with the body of
// the result. Everything written for the run lives in one private directory removed at the end.
// launch.stopByStdin: cancel() first ends the standard input of the tool, which a mode that
// listens for it takes as the request to stop and to write what it has; a tool that is still
// there afterwards is ended like any other.
// launch.jvm: more arguments for the JVM of this mode, after those of the settings.
const runTool = (dataSource, config, conn, mode, options = {}, onProgress, launch = {}) => {
  let child;
  let cancelled = false;
  let killTimer;
  let stopTimer;
  const end = () => {
    child.kill();
    // a process that ignores the request is ended for good
    killTimer = killTimer || setTimeout(() => child.kill('SIGKILL'), KILL_AFTER);
  };
  const cancel = () => {
    cancelled = true;
    if (child && child.exitCode === null && child.signalCode === null) {
      if (!launch.stopByStdin) {
        end();
      } else if (!stopTimer) {
        child.stdin.end();
        stopTimer = setTimeout(end, KILL_AFTER);
      }
    }
  };
  const promise = new Promise((res, rej) => {
    let dir;
    let timer;
    let lastProgress = '';
    const finish = (settle, value) => {
      clearInterval(timer);
      clearTimeout(stopTimer);
      clearTimeout(killTimer);
      removeDir(dir);
      settle(value);
    };
    const poll = () => {
      let text = '';
      try {
        text = fs.readFileSync(path.join(dir, 'progress.json'), 'utf8');
      } catch (e) {
        return;
      }
      if (text && text !== lastProgress) {
        lastProgress = text;
        try {
          onProgress(JSON.parse(text));
        } catch (e) {
          // a broken listener or a half-read file must not stop the write
        }
      }
    };
    try {
      const params = connParams(conn);
      const jar = engineJar();
      dir = privateDir('mypd-testdata-');
      const paramFile = path.join(dir, 'params.json');
      const outFile = path.join(dir, 'out.json');
      const { customer_driver: customerDriver, ...connection } = params;
      fs.writeFileSync(paramFile, JSON.stringify({
        ...options,
        ...connection,
        mode,
        out: outFile,
        ...(onProgress ? { progress: path.join(dir, 'progress.json') } : {}),
      }), { mode: 0o600, flag: 'wx' });
      const args = [
        '-Dfile.encoding=utf-8',
        ...jvmArgs(config),
        ...(launch.jvm || []),
        '-cp', jar,
        `-Dloader.path=${path.join(path.dirname(jar), 'tools')}${path.sep}`,
        `-Dloader.main=${MAIN}`,
        'org.springframework.boot.loader.PropertiesLauncher',
        `params=${paramFile}`,
      ];
      if (customerDriver) {
        args.unshift(`-Xbootclasspath/a:${customerDriver}`);
      }
      let stderr = '';
      child = spawn(javaOf(dataSource, config), args, {
        stdio: [launch.stopByStdin ? 'pipe' : 'ignore', 'ignore', 'pipe'],
        windowsHide: true,
      });
      if (launch.stopByStdin) {
        // ending the input of a tool that is already gone is not an error of the run
        child.stdin.on('error', () => {});
      }
      child.stderr.on('data', (chunk) => {
        // only the end is of interest, and nothing may grow without limit
        stderr = `${stderr}${chunk}`.slice(-STDERR_KEPT);
      });
      child.on('error', (error) => {
        finish(rej, error.code === 'ENOENT'
          ? toolError(JAVA_NOT_FOUND, 'Java was not found')
          : toolError(TOOL_FAILED, error.message));
      });
      child.on('close', () => {
        if (onProgress) {
          poll();
        }
        const result = readJson(outFile);
        if (cancelled && !(result && result.status === 'SUCCESS')) {
          finish(rej, toolError(CANCELLED, 'Cancelled'));
        } else if (result && result.status === 'SUCCESS') {
          finish(res, result.body);
        } else if (result && result.body && typeof result.body === 'object') {
          const { code, message, ...more } = result.body;
          finish(rej, toolError(code || TOOL_FAILED, message, more));
        } else {
          finish(rej, toolError(TOOL_FAILED, `${(result && result.body) || stderr}`.trim()
            || 'The Java tool ended without a result'));
        }
      });
      if (onProgress) {
        timer = setInterval(poll, PROGRESS_INTERVAL);
      }
      if (cancelled) {
        cancel();
      }
    } catch (error) {
      finish(rej, error.code ? error : toolError(TOOL_FAILED, error.message));
    }
  });
  return { promise, cancel };
};

const countTool = (dataSource, config, conn, tableNames) => runTool(dataSource, config, conn,
  'count', { tables: tableNames || [] }).promise;

// Rows in each table; null for a table that does not exist (or cannot be read: inspectTables
// tells the two apart)
export const countRows = (dataSource, config, conn, tableNames) => {
  return countTool(dataSource, config, conn, tableNames)
    .then(body => (tableNames || []).reduce((counts, name) => {
      const n = body.counts[name];
      return { ...counts, [name]: typeof n === 'number' ? n : null };
    }, {}));
};

// What is known about each table: {[table]: {exists, rows, error?}}
//   exists  true | false | null (the lookup itself failed, see error)
//   rows    the number of rows; null when the table is missing or cannot be read
//   error   {code, message} when the database refused, e.g. code PERMISSION_DENIED
export const inspectTables = (dataSource, config, conn, tableNames) => {
  return countTool(dataSource, config, conn, tableNames)
    .then(body => (tableNames || []).reduce((tables, name) => {
      const n = body.counts[name];
      const exists = (body.exists || {})[name];
      const error = (body.errors || {})[name];
      return {
        ...tables,
        [name]: {
          exists: typeof exists === 'boolean' ? exists : null,
          rows: typeof n === 'number' ? n : null,
          ...(error ? { error: typeof error === 'object' ? error : { code: 'DB_ERROR', message: `${error}` } } : {}),
        },
      };
    }, {}));
};

// Existing values of one column, NULL left out, at most `limit` of them (default 10000)
export const readKeys = (dataSource, config, conn, table, column, limit) => {
  return runTool(dataSource, config, conn, 'keys', { table, column, limit: limit || 0 }).promise;
};

// Existing rows of several columns, for composite foreign keys whose values must come from
// ONE parent row: any[][] with the values in the order of `columns`; rows holding a NULL in
// any of them are left out; at most `limit` rows (default 10000).
export const readKeyRows = (dataSource, config, conn, table, columns, limit) => {
  return runTool(dataSource, config, conn, 'keyrows', {
    table,
    columns: columns || [],
    limit: limit || 0,
  }).promise;
};

// Where in `sql` the offset is: {offset, line, column} with line and column counted from 1
export const placeOf = (sql, offset) => {
  const text = `${sql || ''}`;
  const at = Math.max(0, Math.min(text.length, offset));
  const before = text.slice(0, at).split('\n');
  return { offset: at, line: before.length, column: before[before.length - 1].length + 1 };
};

// The place a database stopped at arrives as an offset into the text as typed; the error
// carries it as position: {offset, line, column, lineOnly?} (lineOnly: only the line is known)
const withPlace = (error, sql) => {
  if (error && typeof error.position === 'number') {
    const { lineOnly, ...rest } = error;
    delete error.lineOnly;
    error.position = { ...placeOf(sql, rest.position), ...(lineOnly ? { lineOnly: true } : {}) };
  }
  return error;
};

// First column of one read-only SELECT, at most `limit` rows (default 10000). Anything that is
// not a single SELECT is refused before the database is reached (err.code starts with SQL_).
// options.timeout: seconds the query may run (default 30); then it rejects with code TIMEOUT.
// A refusal of the database carries what checkQuery tells (object, position, near).
export const runQuery = (dataSource, config, conn, sql, limit, options = {}) => {
  return runTool(dataSource, config, conn, 'query', {
    sql,
    limit: limit || 0,
    ...(options && options.timeout > 0 ? { timeout: Math.ceil(options.timeout) } : {}),
  }).promise.catch((error) => {
    throw withPlace(error, sql);
  });
};

// What is worth knowing about an accepted query: [{code, count?}]
//   multipleColumns  count columns are selected, a rule only uses the first
//   noRows           nothing came back: the rule would have nothing to choose from
//   nullValues       count of the values read are NULL
//   duplicateValues  count of the values read repeat an earlier one
export const checkWarnings = ({ columns = [], sample = [] }) => {
  const nulls = sample.filter(v => v === null).length;
  const seen = sample.filter(v => v !== null).map(v => `${typeof v}:${v}`);
  const repeats = seen.filter((v, i) => seen.indexOf(v) !== i).length;
  return [
    ...(columns.length > 1 ? [{ code: 'multipleColumns', count: columns.length }] : []),
    ...(sample.length === 0 ? [{ code: 'noRows' }] : []),
    ...(nulls > 0 ? [{ code: 'nullValues', count: nulls }] : []),
    ...(repeats > 0 ? [{ code: 'duplicateValues', count: repeats }] : []),
  ];
};

const CHECK_TIMEOUT = 30;
// what connecting and starting Java may take on top of the time the query itself is given
const CHECK_GRACE = 25;

// Lets the database judge one read-only SELECT: prepared, described and run for a few rows on a
// read-only connection that is rolled back. Refused like runQuery when it is not a single SELECT.
// options: timeout (seconds the query may run, default 30), sample (values to read, default 5)
// Resolves with {ok: true, columns: [{name, typeName, jdbcType, nullable}], firstColumn,
//   sample: [values of the first column], rowsSeen, truncated (there are more rows),
//   warnings: [{code, count?}] (see checkWarnings), dialect}
// Rejects with an Error: code (SQL_SYNTAX, TABLE_MISSING, COLUMN_MISSING, PERMISSION_DENIED,
//   TIMEOUT, SQL_ERROR, the connection codes, the SQL_* refusals…), message (what the database
//   said), and when the database tells: object (the table or column it names), near (the text
//   it stopped at), position {offset, line, column, lineOnly?} in `sql`, sqlState, dbCode,
//   phase ('prepare' | 'execute').
// The promise has cancel(): it ends the Java process and rejects with code CANCELLED.
export const checkQuery = (dataSource, config, conn, sql, options = {}) => {
  const { timeout, sample } = options || {};
  const seconds = timeout > 0 ? Math.ceil(timeout) : CHECK_TIMEOUT;
  const run = runTool(dataSource, config, conn, 'check', {
    sql,
    sample: sample > 0 ? Math.floor(sample) : 5,
    timeout: seconds,
  });
  let late = false;
  const promise = new Promise((res, rej) => {
    const timer = setTimeout(() => {
      late = true;
      run.cancel();
    }, (seconds + CHECK_GRACE) * 1000);
    run.promise.then((body) => {
      clearTimeout(timer);
      const columns = body.columns || [];
      const values = body.sample || [];
      res({
        ok: true,
        columns,
        firstColumn: columns[0] || null,
        sample: values,
        rowsSeen: typeof body.rowsSeen === 'number' ? body.rowsSeen : values.length,
        truncated: !!body.truncated,
        warnings: checkWarnings({ columns, sample: values }),
        dialect: body.dialect || '',
      });
    }, (error) => {
      clearTimeout(timer);
      rej(late && error.code === CANCELLED
        ? toolError('TIMEOUT', 'The check took too long and was stopped')
        : withPlace(error, sql));
    });
  });
  promise.cancel = run.cancel;
  return promise;
};

// Writes the bundle in `dir` (see createDbBundleWriter). Returns {promise, cancel}.
// promise -> {tables: [{name, written, failed, deleted, errors: [{row, code, message}], warnings}]}
// onError 'rollback': the first failing row rejects with {code, message, table, row} and nothing
// is kept. 'skip': bad rows are left out and listed (the first 100 of a table; `failed` counts
// all). onProgress({table, done, total, tableIndex, tableCount, phase, written, failed}), with
// tableIndex counted from 0.
// cancel() ends the Java process: what was not committed is rolled back by the database, and the
// promise rejects with code CANCELLED. In 'skip' mode the batches already committed stay.
export const writeBundle = (dataSource, config, conn, dir, options = {}) => {
  const { existing = 'append', onError = 'rollback', onProgress } = options;
  const run = runTool(dataSource, config, conn, 'write', {
    dir,
    existing: existing === 'clear' ? 'clear' : 'append',
    onError: onError === 'skip' ? 'skip' : 'rollback',
  }, onProgress || (() => {}));
  return {
    promise: run.promise.then(body => ({ tables: body.tables })),
    cancel: run.cancel,
  };
};

// Runs DDL statements (see splitStatements in ../ddl_statements.js) in their order. Returns
// {promise, cancel}. PostgreSQL, SQL Server and SQLite run them in one transaction that a
// failure rolls back; the other databases commit each statement and stop at the first failure.
// promise -> {executed, transactional}
// A failure rejects with the usual {code, message, sqlState, dbCode} plus index (the failing
// statement, from 0), executed (statements that took effect and stay; 0 after a rollback) and
// rolledBack. onProgress({done, total}) after each statement.
// cancel() ends the Java process; what was not committed is rolled back by the database.
export const executeDdl = (dataSource, config, conn, statements, onProgress) => {
  return runTool(dataSource, config, conn, 'ddl', { statements: statements || [] }, onProgress);
};

// A run of the query tab is short and is waited for: without the optimising compiler the tool
// starts and connects about a quarter faster (1.45 s -> 1.1 s for SELECT 1, measured on
// SQLite and SQL Server), and reading ten thousand rows does not need it.
const quickStart = ['-XX:TieredStopAtLevel=1'];

// Runs the units of the query tab (see ../sqlconsole/units.js) in their order on one connection
// with auto-commit (mypd.SqlRun). Returns {promise, cancel}.
// options: {units: [{sql, oneSelect}], maxRows, spool}. What the units did is not in the
//   promise: the tool writes one file per unit into the directory `spool` as it goes
//   (../sqlconsole/run.js reads them).
// promise -> {end: 'completed' | 'failed' | 'cancelled'}. It rejects only when the tool could
//   not do its work at all (Java or the driver missing, the login refused) or was ended.
// onProgress({done, total}) after each unit.
// cancel() asks the tool to stop: the statement at work is cancelled on the server, its unit
//   is written with what it had and the promise resolves with end 'cancelled'. Units that
//   already ran stay committed. A tool that has not ended 3 seconds later is ended, and the
//   promise rejects with code CANCELLED.
export const runSqlUnits = (dataSource, config, conn, options, onProgress) => {
  return runTool(dataSource, config, conn, 'sql', options, onProgress || (() => {}),
    { stopByStdin: true, jvm: quickStart });
};

// Reads what a database holds, never what is in it (mypd.Catalog, mode `catalog`; the wire
// format is written in Catalog.java and parsed by ../sqlconsole/catalog/read.js). Returns
// {promise, cancel}. The tool sets the connection read-only, never commits, and ends when its
// standard input does, so cancel() takes effect at once and nothing is left running.
// options: {op: 'outline', schemas, maxObjects, columnsUpTo, maxColumns}
//        | {op: 'details', objects}
//        | {op: 'source', object, maxChars}
// promise -> the body of the answer. It rejects with {code, message} (cleaned) when the tool
// could not work at all, and with code CANCELLED after cancel(). A kind or an object that
// cannot be read is reported inside the body.
export const readCatalog = (dataSource, config, conn, options) => {
  return runTool(dataSource, config, conn, 'catalog', options, undefined,
    { stopByStdin: true, jvm: quickStart });
};
