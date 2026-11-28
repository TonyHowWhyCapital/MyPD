// Runs a plan through the Java tool (mypd.SqlRun) and tells what it did as a RunOutcome (see
// ./model.js). The only module that knows the spool: a private directory made here, where the
// tool writes `unit-<i>.json` when unit i ends, beside its name (`.tmp`) while it is at work.
// The files are on disk before the tool ends, so a run that is killed still shows every unit
// it finished.
//
// Loads without the UI: it imports neither components nor styles.

import fs from 'fs';
import path from 'path';
import { privateDir, removeDir, runSqlUnits } from '../testdata/db';
import { canChooseDatabase, withDatabase } from '../db_database';
import { TOOL_FAILED, closeRun, parseUnitFile } from './model';

const unitFile = (spool, index) => path.join(spool, `unit-${index}.json`);

// The connection with its address pointing at the database chosen for the run
export const targetOf = (conn, database) => {
  const properties = (conn && conn.properties) || {};
  return database
    ? { ...conn, properties: { ...properties, url: withDatabase(properties.url, database) } }
    : conn;
};

// plan: a RunPlan. It holds no credentials: `conn`, the entry of dataSource.dbConn, comes apart
// and goes nowhere but into the parameter file of the tool.
// onUnit(outcome): each unit once, in order, as soon as it ended.
// -> {promise, cancel}
//   promise  resolves with the RunOutcome. It never rejects: no Java, a refused login and a
//            tool that broke down are all ways a run stops.
//   cancel   asks the run to stop; safe to call again and after the end. Units that already
//            ran stay committed.
export const startRun = (plan, {
  dataSource, config, conn, onUnit,
}) => {
  const startedAt = Date.now();
  const units = [];
  const ended = (all, stop) => ({
    plan, startedAt, ms: Date.now() - startedAt, units: all, stop,
  });
  const failure = error => ({ error: { code: error.code || TOOL_FAILED, message: error.message } });
  let spool;
  try {
    // a run asked for one database must not quietly run in another
    if (plan.database && !canChooseDatabase(((conn || {}).properties || {}).url)) {
      throw Object.assign(new Error('The database of this connection cannot be chosen'),
        { code: 'BAD_PARAMS' });
    }
    spool = privateDir('mypd-sql-');
  } catch (error) {
    const { stop } = closeRun(plan, units, failure(error), null);
    return { promise: Promise.resolve(ended(units, stop)), cancel: () => {} };
  }
  const tell = (unit) => {
    try {
      if (onUnit) {
        onUnit(unit);
      }
    } catch (e) {
      // a listener that breaks must not end the run
    }
  };
  const drain = () => {
    while (units.length < plan.units.length) {
      let text;
      try {
        text = fs.readFileSync(unitFile(spool, units.length), 'utf8');
      } catch (e) {
        return;
      }
      units.push(parseUnitFile(text, plan.units[units.length]));
      tell(units[units.length - 1]);
    }
  };
  // {ms} when the tool was at work on the unit that has no file yet
  const begun = () => {
    try {
      const { birthtimeMs, ctimeMs } = fs.statSync(`${unitFile(spool, units.length)}.tmp`);
      return { ms: Math.max(0, Math.round(Date.now() - (birthtimeMs || ctimeMs))) };
    } catch (e) {
      return null;
    }
  };
  const tool = runSqlUnits(dataSource, config, targetOf(conn, plan.database), {
    units: plan.units.map(unit => ({ sql: unit.sql, oneSelect: unit.oneSelect === true })),
    maxRows: plan.maxRows,
    spool,
  }, drain);
  const promise = tool.promise.then(body => ({ end: body && body.end }), failure)
    .then((result) => {
      drain();
      const closed = closeRun(plan, units, result, begun());
      removeDir(spool);
      closed.units.slice(units.length).forEach(tell);
      return ended(closed.units, closed.stop);
    });
  return { promise, cancel: tool.cancel };
};
