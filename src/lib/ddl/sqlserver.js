// Reads the tables of a SQL Server (T-SQL) script, statement by statement. A statement it
// does not understand is skipped and reported, it never fails the whole script.
// Pure: no dom, no fs, no react.
//
// parseSqlServerDdl(text) -> {
//   tables: [{ defKey, schema, remark, line, fields: [field], indexes: [index] }],
//   skipped: [{ kind, line, text }],
//   warnings: [{ kind, line, detail }],
// }
// field = { defKey, remark, type, len, scale, primaryKey, notNull, autoIncrement,
//           defaultValue, computed } with remark null when the script has none.
import { tokenize, splitBatches } from './sqlserver_lexer';
import { emptyDescriptionBatch, resolveVariableDescriptions } from './sqlserver_descriptions';
import { unbracket } from '../reverse_default';
import { Reader, lower, unreadable, selectedColumn } from './sqlserver_reader';

const QUIET = ['SET', 'USE', 'PRINT', 'OPEN', 'CLOSE', 'DEALLOCATE', 'RETURN', 'BREAK', 'CONTINUE',
  'GOTO', 'WAITFOR', 'THROW', 'RAISERROR', 'COMMIT', 'ROLLBACK', 'SAVE', 'CHECKPOINT'];
const DATA = ['SELECT', 'UPDATE', 'DELETE', 'MERGE', 'TRUNCATE', 'WITH', 'BULK'];
const BATCH_OBJECTS = { VIEW: 'view', PROC: 'procedure', PROCEDURE: 'procedure', FUNCTION: 'function',
  TRIGGER: 'trigger' };
const OTHER_OBJECTS = { TYPE: 'type', SCHEMA: 'schema' };
const PROPERTY_ARGS = ['name', 'value', 'level0type', 'level0name', 'level1type', 'level1name',
  'level2type', 'level2name'];

const findByName = (list, name) => list.find(x => lower(x.defKey) === lower(name));

const newField = defKey => ({
  defKey, remark: null, type: '', len: '', scale: '', primaryKey: false, notNull: false,
  autoIncrement: false, defaultValue: '', computed: '',
});

const createParser = (text) => {
  const tables = [];
  const skipped = [];
  const warnings = [];
  const remarks = [];
  let desc = emptyDescriptionBatch();
  let r = null;

  const skip = (kind, first) => skipped.push({
    kind,
    line: first.line,
    text: r.text.slice(first.start, first.start + 80).split(/\r?\n/)[0].trim(),
  });

  const markPrimaryKey = (table, columns) => columns.forEach((c) => {
    const field = findByName(table.fields, c.name);
    if (field) {
      field.primaryKey = true;
      field.notNull = true;
    }
  });

  const addIndex = (table, name, unique, columns) => table.indexes.push({
    defKey: name || `${unique ? 'UK' : 'IX'}_${table.defKey}_${columns.map(c => c.name).join('_')}`,
    defName: '',
    unique,
    comment: '',
    fields: columns.map(c => ({ fieldDefKey: c.name, ascOrDesc: c.desc ? 'D' : 'A' })),
  });

  const defaultExpression = () => {
    const first = r.peek();
    if (r.isOp(0, '(')) {
      return unbracket(r.source(...r.group()));
    }
    if (r.isOp(0, '-') || r.isOp(0, '+')) {
      r.i += 1;
    }
    if (r.isWord(0) && r.isOp(1, '(')) {
      r.i += 1;
      r.group();
    } else if (!r.done()) {
      r.i += 1;
    }
    return unbracket(r.source(first, r.tokens[r.i - 1]));
  };

  const references = (first) => {
    r.accept('FOREIGN') && r.expect('KEY');
    if (r.isOp(0, '(')) r.group();
    r.expect('REFERENCES');
    r.qualified();
    if (r.isOp(0, '(')) r.group();
    while (r.isWord(0, 'ON') && r.isWord(1, 'DELETE', 'UPDATE')) {
      r.i += 2;
      r.accept('NO') ? r.expect('ACTION') : (r.accept('SET') ? r.expect('NULL', 'DEFAULT') : r.expect('CASCADE'));
    }
    r.accept('NOT') && r.expect('FOR') && r.expect('REPLICATION');
    skip('foreignKey', first);
  };

  const type = (field) => {
    let name = r.name();
    while (r.acceptOp('.')) name = r.name();
    field.type = lower(name);
    if (!r.isOp(0, '(')) {
      return;
    }
    const [open, close] = r.group();
    const args = r.tokens.slice(r.tokens.indexOf(open) + 1, r.tokens.indexOf(close));
    if (args.length === 1 && args[0].upper === 'MAX') {
      field.type = `${field.type}(max)`;
    } else if (args.length > 0 && args.every(a => a.type === 'number' || (a.type === 'op' && a.value === ','))) {
      const numbers = args.filter(a => a.type === 'number').map(a => Number(a.value));
      field.len = numbers[0];
      field.scale = numbers.length > 1 ? numbers[1] : '';
    }
  };

  const elementEnd = () => r.done() || r.isOp(0, ',') || r.isOp(0, ')') || r.atStatementEnd(null);

  // name type | name AS expr, then its constraints in any order
  const column = (table) => {
    const first = r.peek();
    const field = newField(r.name());
    if (r.accept('AS')) {
      const from = r.peek();
      let last = from;
      while (!elementEnd() && !r.isWord(0, 'PERSISTED')) {
        last = r.isOp(0, '(') ? r.group()[1] : r.tokens[r.i++];
      }
      field.computed = unbracket(r.source(from, last));
      warnings.push({ kind: 'computed', line: first.line, detail: `${table.defKey}.${field.defKey}` });
    } else {
      type(field);
    }
    let constraint = null;
    while (!elementEnd()) {
      const t = r.peek();
      if (r.accept('NOT')) {
        r.accept('NULL') ? (field.notNull = true) : (r.expect('FOR') && r.expect('REPLICATION'));
      } else if (r.accept('NULL')) {
        field.notNull = false;
      } else if (r.accept('IDENTITY')) {
        field.autoIncrement = true;
        r.isOp(0, '(') && r.group();
      } else if (r.accept('CONSTRAINT')) {
        constraint = r.name();
      } else if (r.accept('DEFAULT')) {
        field.defaultValue = defaultExpression();
      } else if (r.accept('PRIMARY')) {
        r.expect('KEY');
        field.primaryKey = true;
        field.notNull = true;
      } else if (r.accept('UNIQUE')) {
        addIndex(table, constraint, true, [{ name: field.defKey, desc: false }]);
      } else if (r.accept('CHECK')) {
        r.group();
        skip('check', t);
      } else if (r.isWord(0, 'FOREIGN', 'REFERENCES')) {
        references(t);
      } else if (r.accept('ON', 'COLLATE')) {
        r.name();
      } else if (r.accept('GENERATED')) {
        r.expect('ALWAYS');
        r.expect('AS');
        r.i += 2;
      } else if (r.isOp(0, '(')) {
        r.group();
      } else {
        r.i += 1;
      }
    }
    return field;
  };

  // PRIMARY KEY / UNIQUE / CHECK / FOREIGN KEY / INDEX of a table, or DEFAULT ... FOR in ALTER
  const constraintOf = (table) => {
    const first = r.peek();
    const name = r.accept('CONSTRAINT') ? r.name() : null;
    if (r.accept('PRIMARY')) {
      r.expect('KEY');
      r.accept('CLUSTERED', 'NONCLUSTERED');
      markPrimaryKey(table, r.columnList());
    } else if (r.accept('UNIQUE')) {
      r.accept('CLUSTERED', 'NONCLUSTERED');
      addIndex(table, name, true, r.columnList());
    } else if (r.accept('CHECK')) {
      r.accept('NOT') && r.expect('FOR') && r.expect('REPLICATION');
      r.group();
      skip('check', first);
    } else if (r.isWord(0, 'FOREIGN')) {
      references(first);
    } else if (r.accept('DEFAULT')) {
      const value = defaultExpression();
      r.expect('FOR');
      const field = findByName(table.fields, r.name());
      field && (field.defaultValue = value);
    } else if (r.accept('INDEX')) {
      const indexName = r.name();
      const unique = !!r.accept('UNIQUE');
      r.accept('CLUSTERED', 'NONCLUSTERED');
      addIndex(table, indexName, unique, r.columnList());
    } else if (!r.accept('PERIOD')) {
      unreadable();
    }
    while (!elementEnd()) {
      r.isOp(0, '(') ? r.group() : (r.i += 1);
    }
  };

  const isConstraint = () => r.isWord(0, 'CONSTRAINT', 'PRIMARY', 'UNIQUE', 'CHECK', 'FOREIGN', 'INDEX')
    || (r.isWord(0, 'PERIOD') && r.isWord(1, 'FOR'));

  // ON [PRIMARY] | TEXTIMAGE_ON x | FILESTREAM_ON x | WITH (...), then an optional ;
  const tableOptions = () => {
    for (;;) {
      if (r.accept('ON', 'TEXTIMAGE_ON', 'FILESTREAM_ON')) {
        r.name();
        r.isOp(0, '(') && r.group();
      } else if (r.isWord(0, 'WITH') && r.isOp(1, '(')) {
        r.i += 1;
        r.group();
      } else {
        r.acceptOp(';');
        return;
      }
    }
  };

  const createTable = (first) => {
    const { name, schema } = r.qualified();
    if (name.startsWith('#')) {
      r.skipStatement('CREATE');
      return;
    }
    const table = { defKey: name, schema, remark: null, line: first.line, fields: [], indexes: [] };
    r.expectOp('(');
    do {
      isConstraint() ? constraintOf(table) : table.fields.push(column(table));
    } while (r.acceptOp(','));
    r.expectOp(')');
    tableOptions();
    const same = tables.findIndex(t => lower(t.defKey) === lower(name));
    same >= 0 ? tables.splice(same, 1, table) : tables.push(table);
    if (schema && lower(schema) !== 'dbo') {
      warnings.push({ kind: 'schema', line: first.line, detail: `${schema}.${name}` });
    }
  };

  const alterTable = (first) => {
    const { name } = r.qualified();
    const table = findByName(tables, name);
    r.accept('WITH') && r.expect('CHECK', 'NOCHECK');
    // CHECK CONSTRAINT follows a scripted foreign key, which is counted already.
    const quiet = name.startsWith('#') || (r.isWord(0, 'CHECK', 'NOCHECK') && r.isWord(1, 'CONSTRAINT'));
    if (!table || !r.accept('ADD')) {
      !quiet && skip('alter', first);
      r.skipStatement('ALTER');
      return;
    }
    do {
      isConstraint() || r.isWord(0, 'DEFAULT') ? constraintOf(table) : table.fields.push(column(table));
    } while (r.acceptOp(','));
    r.skipStatement('ALTER');
  };

  const createIndex = (first, unique) => {
    const name = r.name();
    r.expect('ON');
    const table = findByName(tables, r.qualified().name);
    const columns = r.columnList();
    table ? addIndex(table, name, unique, columns) : skip('index', first);
    r.accept('INCLUDE') && r.group();
    if (r.accept('WHERE')) {
      while (!r.atStatementEnd(null) && !r.isWord(0, 'WITH', 'ON')) {
        r.isOp(0, '(') ? r.group() : (r.i += 1);
      }
    }
    tableOptions();
  };

  const create = (first) => {
    r.accept('OR') && r.expect('ALTER');
    let unique = false;
    let plain = true;
    for (;;) {
      if (r.accept('UNIQUE')) unique = true;
      else if (r.accept('COLUMNSTORE', 'XML', 'SPATIAL', 'FULLTEXT', 'PRIMARY')) plain = false;
      else if (!r.accept('CLUSTERED', 'NONCLUSTERED')) break;
    }
    const what = r.peek();
    if (r.accept('TABLE')) {
      createTable(first);
    } else if (r.accept('INDEX')) {
      plain ? createIndex(first, unique) : (skip('index', first), r.skipStatement('CREATE'));
    } else if (what && BATCH_OBJECTS[what.upper]) {
      skip(BATCH_OBJECTS[what.upper], first);
      r.i = r.tokens.length;
    } else {
      skip((what && OTHER_OBJECTS[what.upper]) || 'createOther', first);
      r.skipStatement('CREATE');
    }
  };

  const exec = (first) => {
    if (r.peek() && r.peek().type === 'variable' && r.isOp(1, '=')) r.i += 2;
    const proc = r.isOp(0, '(') ? '' : r.qualified().name;
    if (lower(proc) !== 'sp_addextendedproperty') {
      skip('exec', first);
      r.skipStatement('EXEC');
      return;
    }
    const args = {};
    let position = 0;
    while (!r.atStatementEnd(null)) {
      let key = PROPERTY_ARGS[position];
      if (r.peek().type === 'variable' && r.isOp(1, '=')) {
        key = lower(r.peek().value.slice(1));
        r.i += 2;
      }
      args[key] = r.literal();
      r.accept('OUTPUT');
      position += 1;
      if (!r.acceptOp(',')) break;
    }
    r.skipStatement('EXEC');
    const literal = arg => (arg && !arg.variable ? arg.literal : undefined);
    if (lower(literal(args.name)) !== 'ms_description' || lower(literal(args.level1type)) !== 'table') {
      return;
    }
    if (['value', 'level1name', 'level2name'].some(k => args[k] && args[k].variable)) {
      desc.calls.push({ args, line: first.line });
    } else if (args.value && args.level1name) {
      remarks.push({
        table: literal(args.level1name),
        column: lower(literal(args.level2type)) === 'column' ? literal(args.level2name) : null,
        text: literal(args.value),
      });
    }
  };

  const nameList = () => {
    r.expectOp('(');
    const names = [];
    do {
      names.push(r.name());
      while (!r.isOp(0, ',') && !r.isOp(0, ')') && !r.done()) {
        r.isOp(0, '(') ? r.group() : (r.i += 1);
      }
    } while (r.acceptOp(','));
    r.expectOp(')');
    return names;
  };

  const valueRow = () => {
    r.expectOp('(');
    const row = [];
    do {
      const from = r.i;
      while (!r.isOp(0, ',') && !r.isOp(0, ')') && !r.done()) {
        r.isOp(0, '(') ? r.group() : (r.i += 1);
      }
      const one = r.i - from === 1 ? r.tokens[from] : null;
      // eslint-disable-next-line no-nested-ternary
      row.push(one && one.type === 'string' ? one.value : (one && one.upper === 'NULL' ? null : undefined));
    } while (r.acceptOp(','));
    r.expectOp(')');
    return row;
  };

  const insert = (first) => {
    r.accept('INTO');
    const target = r.peek();
    if (!target || target.type !== 'variable') {
      skip('insert', first);
      r.skipStatement('INSERT');
      return;
    }
    r.i += 1;
    const columns = r.isOp(0, '(') ? nameList() : null;
    if (r.accept('VALUES')) {
      const rows = [];
      do {
        rows.push(valueRow());
      } while (r.acceptOp(','));
      desc.inserts.push({ target: target.value, columns, rows, line: first.line });
    } else {
      desc.selectInserts.push({ target: target.value, line: first.line });
    }
    r.skipStatement('INSERT');
  };

  const declare = () => {
    const t = r.peek();
    if (t && t.type === 'variable' && r.isWord(1, 'TABLE') && r.isOp(2, '(')) {
      r.i += 2;
      desc.tableVars[lower(t.value)] = nameList();
    } else if (t && t.type !== 'variable') {
      const cursor = r.name();
      while (!r.done() && !r.isWord(0, 'FOR')) r.i += 1;
      r.expect('FOR');
      r.expect('SELECT');
      const columns = [];
      do {
        const from = r.i;
        while (!r.isOp(0, ',') && !r.isWord(0, 'FROM') && !r.done()) r.i += 1;
        columns.push(selectedColumn(r.tokens.slice(from, r.i)));
      } while (r.acceptOp(','));
      r.expect('FROM');
      desc.cursors[lower(cursor)] = { source: r.peek() && r.peek().value, columns };
    }
    r.skipStatement('DECLARE');
  };

  const fetch = () => {
    r.accept('NEXT', 'PRIOR', 'FIRST', 'LAST');
    r.accept('ABSOLUTE', 'RELATIVE') && (r.i += 1);
    r.accept('FROM');
    r.accept('GLOBAL');
    const cursor = r.peek() && r.peek().value;
    r.i += 1;
    const into = [];
    if (r.accept('INTO')) {
      do {
        into.push(r.peek().value);
        r.i += 1;
      } while (r.acceptOp(','));
    }
    desc.fetches.push({ cursor, into });
    r.skipStatement('FETCH');
  };

  const control = (word) => {
    if (word === 'IF' || word === 'WHILE') {
      r.skipStatement(null);
    } else if (word === 'BEGIN' && r.isWord(0, 'TRAN', 'TRANSACTION', 'DISTRIBUTED')) {
      r.skipStatement(null);
    } else {
      r.accept('TRY', 'CATCH');
    }
  };

  // GRANT / REVOKE / DENY permissions ON x TO a, b [WITH GRANT OPTION]: the permission
  // names are statement words, so read up to TO and the principals.
  const grant = (first) => {
    skip('grant', first);
    while (!r.done() && !r.isWord(0, 'TO', 'FROM') && !r.isOp(0, ';')) r.i += 1;
    if (r.accept('TO', 'FROM')) {
      do {
        r.name();
      } while (r.acceptOp(','));
      r.accept('WITH') && r.expect('GRANT') && r.expect('OPTION');
    }
    r.acceptOp(';');
  };

  const alterOther = (first) => {
    const what = r.peek();
    if (what && BATCH_OBJECTS[what.upper]) {
      skip(BATCH_OBJECTS[what.upper], first);
      r.i = r.tokens.length;
      return;
    }
    skip('alter', first);
    r.skipStatement('ALTER');
  };

  const HANDLERS = {
    CREATE: create, ALTER: first => (r.accept('TABLE') ? alterTable(first) : alterOther(first)),
    DROP: (first) => { skip('drop', first); r.skipStatement('DROP'); },
    EXEC: exec, EXECUTE: exec, INSERT: insert, DECLARE: declare, FETCH: fetch,
    GRANT: grant,
  };
  HANDLERS.REVOKE = HANDLERS.GRANT;
  HANDLERS.DENY = HANDLERS.GRANT;

  const statement = () => {
    const first = r.peek();
    r.i += 1;
    const word = first.type === 'word' ? first.upper : '';
    if (first.type === 'op' && first.value === ';') return;
    if (HANDLERS[word]) {
      HANDLERS[word](first);
    } else if (['IF', 'WHILE', 'BEGIN', 'END', 'ELSE'].includes(word)) {
      control(word);
    } else if (QUIET.includes(word)) {
      r.skipStatement(word);
    } else if (DATA.includes(word)) {
      skip('data', first);
      r.skipStatement(word);
    } else {
      skip('unknown', first);
      r.skipStatement(null);
    }
  };

  const batch = (tokens) => {
    r = new Reader(tokens, text);
    desc = emptyDescriptionBatch();
    while (!r.done()) {
      const start = r.i;
      try {
        statement();
      } catch (e) {
        if (!e || !e.unreadable) throw e;
        r.i = start;
        skip('unknown', r.peek());
        r.i += 1;
        r.skipStatement(null);
      }
    }
    const found = resolveVariableDescriptions(desc);
    remarks.push(...found.remarks);
    warnings.push(...found.warnings);
  };

  const applyRemarks = () => remarks.forEach((m) => {
    const table = findByName(tables, m.table);
    const target = table && (m.column === null ? table : findByName(table.fields, m.column));
    target && (target.remark = m.text);
  });

  return { batch, applyRemarks, result: () => ({ tables, skipped, warnings }) };
};

export const parseSqlServerDdl = (text) => {
  const parser = createParser(`${text || ''}`);
  splitBatches(tokenize(text)).forEach(parser.batch);
  parser.applyRemarks();
  return parser.result();
};
