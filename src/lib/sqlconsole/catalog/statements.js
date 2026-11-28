// The SQL the tree writes. Pure. Every name goes through catalogName (written as stored); nothing
// here quotes by hand.
//
// firstRowsSql needs no TOP, LIMIT or ROWNUM: a unit of one SELECT stops reading at the tab's row
// limit in SqlRun (setMaxRows). Whether the server also stops scanning is a thing the real run
// measures.
//
// The rest are statements for the editor, which the user finishes and runs. A value the user must
// supply is written `<name type>`. No database reads that, so a generated INSERT, UPDATE, DELETE
// or call does nothing until every placeholder is replaced: it stops at the first one with a
// syntax error, where NULL in its place would run and leave a row of NULLs behind.
//
// For the table `sales.orders (id int key, customer_id int, note varchar(200))` and the
// procedure `sales.close_month (p_from date, p_to date, OUT p_total numeric)`, with the working
// schema another one (names as each dialect writes them):
//
//   SELECT id, customer_id, note
//   FROM sales.orders;
//
//   INSERT INTO sales.orders (id, customer_id, note)
//   VALUES (<id int>, <customer_id int>, <note varchar(200)>);
//
//   UPDATE sales.orders
//   SET customer_id = <customer_id int>,
//       note = <note varchar(200)>
//   WHERE id = <id int>;
//
//   DELETE FROM sales.orders
//   WHERE id = <id int>;
//
//   mssql       DECLARE @p_total numeric;
//               EXEC sales.close_month @p_from = <@p_from date>, @p_to = <@p_to date>,
//                 @p_total = @p_total OUTPUT;
//               SELECT @p_total AS p_total;
//   mysql       CALL close_month(<p_from date>, <p_to date>, @p_total);
//               SELECT @p_total AS p_total;
//   postgresql  CALL sales.close_month(<p_from date>, <p_to date>, NULL);
//   oracle      DECLARE
//                 v_p_total NUMBER;
//               BEGIN
//                 sales.close_month(p_from => <p_from DATE>, p_to => <p_to DATE>,
//                   p_total => v_p_total);
//               END;
//   generic     CALL close_month(<p_from date>, <p_to date>, <p_total numeric>);
//   sqlite      (no routines)
//
// UPDATE and DELETE carry a WHERE on the primary key, or on every column that can be compared
// when there is none, so a table is never written without one. Notes per dialect, each a rule of
// the database and not a taste:
//   mssql       parameter names are stored with their @. An output parameter needs a variable and
//               the word OUTPUT, and is read as inout: the variable is declared without a value. A function is written with its schema, the working one
//               included: SQL Server finds no scalar function by a bare name.
//   postgresql  an OUT parameter of a procedure takes NULL in a CALL. A function is called with
//               SELECT * FROM, which works for a scalar, a set and one with OUT parameters, and
//               its OUT parameters are not passed.
//   oracle      a procedure is called from a block, in named notation, so a parameter with a
//               default can be deleted from the text. The block ends with `END;`, which the
//               tab's splitter keeps whole.
//   mysql       an OUT or INOUT parameter takes a user variable.

import { catalogName } from './catalog_name';
import { reachParts } from './model';

/**
 * The name of an object as a person writes it in a query on the connection the catalog was read
 * from: the schema left out when it is the one the connection works in.
 * @param {import('./model').ObjectRef} ref
 * @param {import('./model').Outline} outline   for the style and the schema the session works in
 * @param {{keepSchema?: boolean}} [options]
 * @returns {string}
 */
export const nameOf = (ref, outline, options) => catalogName(
  reachParts(ref, outline.currentSchema, options), outline.style);

/**
 * `SELECT * FROM <name>`, what the run of "first rows" sends.
 * @param {import('./model').ObjectRef} ref     a table or a view
 * @param {import('./model').Outline} outline
 * @returns {string}
 */
export const firstRowsSql = (ref, outline) => `SELECT * FROM ${nameOf(ref, outline)}`;

/**
 * `<name type>`: a value the user must supply. `<`, `>` and line breaks inside a name or a type
 * are taken out, so a placeholder is always one.
 * @param {string|null} name
 * @param {string} type
 * @returns {string}
 */
export const placeholder = (name, type) => {
  const clean = text => `${text || ''}`.replace(/[<>\r\n]+/g, ' ').trim();
  return `<${[name, type].map(clean).filter(Boolean).join(' ')}>`;
};

/** @typedef {'select'|'insert'|'update'|'delete'|'call'} Form */

// what cannot be compared with `=`
export const NOT_COMPARABLE =/blob|clob|text|image|bytea|xml|json|geometry|geography|^long\b|\braw\b/i;

const named = (column, style) => catalogName([column.name], style);
const holder = column => placeholder(column.name, column.type);
const indent = (lines, by) => lines.map((line, i) => (i === 0 ? line : `${' '.repeat(by)}${line}`));

// the columns a WHERE tests: the key, else every column that can be compared, else a condition
// to write
const whereOf = (columns, style) => {
  const key = columns.filter(c => c.key === 'primary');
  const tested = key.length > 0 ? key : columns.filter(c => !NOT_COMPARABLE.test(c.type));
  return tested.length > 0
    ? `WHERE ${tested.map(c => `${named(c, style)} = ${holder(c)}`).join('\n  AND ')}`
    : 'WHERE <condition>';
};

const ROW_STATEMENTS = {
  select: (name, columns, style) => `SELECT ${columns.length > 0
    ? columns.map(c => named(c, style)).join(', ') : '*'}\nFROM ${name};`,
  // no columns known: with empty brackets MySQL would run it and add a row of defaults
  insert: (name, columns, style) => (columns.length > 0
    ? `INSERT INTO ${name} (${columns.map(c => named(c, style)).join(', ')})\nVALUES (${
      columns.map(holder).join(', ')});`
    : `INSERT INTO ${name} (<columns>)\nVALUES (<values>);`),
  update: (name, columns, style) => {
    // the key is what the WHERE finds the row by; a table that is all key still gets a SET
    const settable = columns.filter(c => c.key !== 'primary');
    const set = (settable.length > 0 ? settable : columns)
      .map(c => `${named(c, style)} = ${holder(c)}`);
    return `UPDATE ${name}\nSET ${indent(set, 4).join(',\n')}\n${whereOf(columns, style)};`;
  },
  delete: (name, columns, style) => `DELETE FROM ${name}\n${whereOf(columns, style)};`,
};

// a parameter that is given a value, and one that is given back
const goesIn = param => param.mode !== 'out';
const comesOut = param => param.mode !== 'in';

// the variable that takes an OUT parameter where the dialect needs one
const variableOf = (param, i) => (/^\w+$/.test(param.name || '') ? `v_${param.name}` : `v_${i + 1}`);

// Oracle declares a variable of VARCHAR2 and its kind only with a length
const ORACLE_SIZED = { VARCHAR2: 4000, NVARCHAR2: 2000, CHAR: 2000, NCHAR: 1000, RAW: 2000 };
const oracleType = (type) => {
  const size = ORACLE_SIZED[`${type}`.toUpperCase()];
  return size ? `${type}(${size})` : type;
};

const nameParam = (param, style) => catalogName([param.name], style);
const arguments_ = (params, show) => params.map(show).join(', ');

// How each dialect calls a routine: (name, params, returns, style) -> text. A dialect with no
// entry (sqlite) has no routines, and the tree offers none there.
const CALLS = {
  mssql: {
    procedure: (name, params) => {
      // T-SQL has no parameter that only comes out: OUTPUT takes a value too, and the catalog
      // says only is_output, which is read as inout. The variable is declared without a value,
      // so NULL goes in, as in nearly every call; whoever passes one sets the variable.
      const outs = params.filter(comesOut);
      const declare = outs.map(p => `DECLARE ${p.name} ${p.type};`);
      const passed = params.map(p => (comesOut(p) ? `${p.name} = ${p.name} OUTPUT`
        : `${p.name} = ${placeholder(p.name, p.type)}`));
      const show = outs.length > 0
        ? [`SELECT ${outs.map(p => `${p.name} AS ${p.name.replace(/^@/, '')}`).join(', ')};`] : [];
      return [...declare, `EXEC ${name}${passed.length > 0 ? ` ${passed.join(', ')}` : ''};`, ...show]
        .join('\n');
    },
    function: (name, params, returns) => `SELECT ${returns === 'table' ? '* FROM ' : ''}${name}(${
      arguments_(params, p => placeholder(p.name, p.type))});`,
  },
  mysql: {
    procedure: (name, params) => {
      const outs = params.filter(comesOut);
      const set = outs.filter(goesIn).map(p => `SET @${p.name} = ${placeholder(p.name, p.type)};`);
      const passed = params.map(p => (comesOut(p) ? `@${p.name}` : placeholder(p.name, p.type)));
      const show = outs.length > 0
        ? [`SELECT ${outs.map(p => `@${p.name} AS ${p.name}`).join(', ')};`] : [];
      return [...set, `CALL ${name}(${passed.join(', ')});`, ...show].join('\n');
    },
    function: (name, params) => `SELECT ${name}(${
      arguments_(params, p => placeholder(p.name, p.type))});`,
  },
  postgresql: {
    procedure: (name, params) => `CALL ${name}(${arguments_(params,
      p => (p.mode === 'out' ? 'NULL' : placeholder(p.name, p.type)))});`,
    function: (name, params) => `SELECT * FROM ${name}(${arguments_(params.filter(goesIn),
      p => placeholder(p.name, p.type))});`,
  },
  oracle: {
    procedure: (name, params, returns, style) => {
      const outs = params.filter(comesOut);
      const declare = outs.map((p, i) => `  ${variableOf(p, i)} ${oracleType(p.type)}${goesIn(p)
        ? ` := ${placeholder(p.name, p.type)}` : ''};`);
      const passed = params.map((p) => {
        const value = comesOut(p) ? variableOf(p, outs.indexOf(p)) : placeholder(p.name, p.type);
        return p.name ? `${nameParam(p, style)} => ${value}` : value;
      });
      return [...(outs.length > 0 ? ['DECLARE', ...declare] : []), 'BEGIN',
        `  ${name}(${passed.join(', ')});`, 'END;'].join('\n');
    },
    function: (name, params) => `SELECT ${name}(${
      arguments_(params, p => placeholder(p.name, p.type))}) FROM DUAL;`,
  },
  generic: {
    procedure: (name, params) => `CALL ${name}(${
      arguments_(params, p => placeholder(p.name, p.type))});`,
    function: (name, params) => `SELECT ${name}(${
      arguments_(params, p => placeholder(p.name, p.type))});`,
  },
};

/**
 * The statement of `form` for `ref`, laid out on several lines as above, ending with `;`.
 * @param {Form} form
 * @param {import('./model').ObjectRef} ref
 * @param {import('./model').Details} details   a table or a view: its columns; a routine: its
 *   parameters
 * @param {import('./model').Outline} outline
 * @returns {string}
 */
export const statementText = (form, ref, details, outline) => {
  const { dialect, style } = outline;
  if (form === 'call') {
    const keepSchema = dialect === 'mssql' && ref.kind === 'function';
    return CALLS[dialect][ref.kind](nameOf(ref, outline, { keepSchema }), details.params,
      details.returns, style);
  }
  return ROW_STATEMENTS[form](nameOf(ref, outline), details.columns, style);
};
