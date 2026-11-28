import { startRun } from '../src/lib/sqlconsole/run';
import { toUnits } from '../src/lib/sqlconsole/units';
import { acquire, resetCatalogs } from '../src/lib/sqlconsole/catalog/store';
import { originOf, writeRows } from '../src/app/container/sqlconsole/rowSql';
import {
  cleanUp, connOf, live, shellOf, targetOf, PROJECT,
} from './sqlconsole_catalog_live';

// One column type at a time: a row of `(id, v)` is written as DELETE and INSERT, run, and read
// again. It must be the row it was. A type whose value the database refuses back would lose the
// row, since the DELETE runs first, so every type a person is likely to meet stands here. Runs
// only when MYPD_TD_PW holds the password of the throwaway containers and one is up. Each type
// has a table of its own, named mypdrow_ty, dropped when it is done.
jest.setTimeout(900000);
afterAll(() => {
  resetCatalogs();
  cleanUp();
});

// [type, a value as SQL]
const TYPES = {
  mssql: [
    ['tinyint', '255'], ['smallint', '-7'], ['numeric(30,10)', '12345678901234567890.0123456789'],
    ['smallmoney', '12.34'], ['real', '0.1'], ['nchar(3)', "N'ab'"], ['binary(4)', '0x01'],
    ['varchar(max)', "REPLICATE('x', 10)"], ['text', "'legacy text'"], ['ntext', "N'舊文字'"],
    ['image', '0xDEADBEEF'], ['time(0)', "'13:14:15'"], ['datetime', "'2024-05-01T10:11:12.997'"],
    ['hierarchyid', "'/1/2/'"], ['geography', 'geography::Point(1, 2, 4326)'],
  ],
  mysql: [
    ['tinyint', '-128'], ['tinyint unsigned', '255'], ['tinyint(1)', '5'], ['smallint', '-7'],
    ['mediumint', '70000'], ['bigint unsigned', '18446744073709551615'],
    ['decimal(30,10)', '12345678901234567890.0123456789'], ['float', '0.1'], ['bit(8)', "b'00000101'"],
    ['bit(64)', "b'1111111111111111111111111111111111111111111111111111111111111111'"],
    ['char(3)', "'ab'"], ["set('a','b','c')", "'a,c'"], ['longtext', "'long'"],
    ['varbinary(8)', "X'00FF10'"], ['binary(4)', "X'01'"], ['time', "'-12:30:00'"], ['year', '2024'],
    ['geometry', "ST_GeomFromText('POINT(1 2)')"],
  ],
  postgresql: [
    ['smallint', '-7'], ['real', '0.1'], ['numeric', "'NaN'"], ['double precision', "'Infinity'"],
    ['money', "'12.34'"], ['char(3)', "'ab'"], ['bit(1)', "B'1'"], ['bit(8)', "B'00000101'"],
    ['varbit', "B'101'"], ['json', "'{\"a\": 1}'"], ['xml', "'<a>1</a>'"], ['text[]', "'{\"a b\",\"c\"}'"],
    ['timetz', "'13:14:15+08'"], ['interval', "'1 day 02:03:04'"], ['inet', "'192.168.1.5/24'"],
    ['point', "'(1,2)'"],
  ],
};

const run = async (dialect, conn, text) => {
  const plan = {
    units: toUnits({ text }, dialect),
    dialect,
    conn: {
      key: conn.defKey, name: dialect, host: '', database: '',
    },
    database: '',
    maxRows: 100,
    scope: 'all',
    text,
    subject: null,
  };
  const outcome = await startRun(plan, { dataSource: {}, config: {}, conn }).promise;
  const items = outcome.units.reduce((all, unit) => all.concat(unit.items), []);
  return {
    plan,
    errors: items.filter(i => i.kind === 'error').map(i => `${i.code}: ${i.message}`)
      .concat(outcome.stop.reason === 'refused' ? [`refused: ${outcome.stop.error.message}`] : []),
    sets: items.filter(i => i.kind === 'rows'),
  };
};

Object.keys(TYPES).forEach((dialect) => {
  const describeOne = live.includes(dialect) ? describe : describe.skip;
  describeOne(`DELETE and INSERT of a row gives the row back, type by type, on ${dialect}`, () => {
    const conn = live.includes(dialect) ? connOf(dialect) : null;
    const table = `${dialect === 'mssql' ? 'dbo.' : ''}mypdrow_ty`;

    test.each(TYPES[dialect])('%s', async (type, value) => {
      const target = targetOf(conn);
      await run(dialect, conn, `DROP TABLE IF EXISTS ${table}`);
      // a table made anew under one name: the catalog of the test before is no use
      resetCatalogs();
      const release = acquire(target, PROJECT);
      try {
        expect((await run(dialect, conn, `CREATE TABLE ${table} (id int PRIMARY KEY, v ${type})`)).errors)
          .toEqual([]);
        expect((await run(dialect, conn, `INSERT INTO ${table} VALUES (1, ${value})`)).errors).toEqual([]);
        const before = await run(dialect, conn, `SELECT * FROM ${table}`);
        const [item] = before.sets;
        const written = await writeRows('deleteInsert', {
          origin: originOf(before.plan, 0, 0, 1), dialect, columns: item.columns, rows: item.rows,
        }, { key: target.key, shell: shellOf(conn) });
        expect(written.refused).toBeNull();
        expect((await run(dialect, conn, written.text)).errors).toEqual([]);
        expect((await run(dialect, conn, `SELECT * FROM ${table}`)).sets[0].rows).toEqual(item.rows);
      } finally {
        release();
        await run(dialect, conn, `DROP TABLE IF EXISTS ${table}`);
      }
    });
  });
});
