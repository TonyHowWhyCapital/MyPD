// A cursor over the tokens of one T-SQL batch, with the few reads the parser needs.
// Pure: no dom, no fs.

// Words that begin a statement, so they end the one before when it has no semicolon.
const STARTERS = ['ALTER', 'BEGIN', 'CLOSE', 'COMMIT', 'CREATE', 'DEALLOCATE', 'DECLARE', 'DELETE',
  'DENY', 'DROP', 'ELSE', 'END', 'EXEC', 'EXECUTE', 'FETCH', 'GRANT', 'IF', 'INSERT', 'MERGE',
  'OPEN', 'PRINT', 'RAISERROR', 'RETURN', 'REVOKE', 'ROLLBACK', 'SELECT', 'SET', 'THROW',
  'TRUNCATE', 'UPDATE', 'USE', 'WHILE'];
// Starters that are part of the statement led by the key (INSERT ... SELECT, UPDATE ... SET).
const CONTINUES = {
  INSERT: ['SELECT', 'EXEC', 'EXECUTE'],
  UPDATE: ['SET', 'SELECT'],
  DELETE: ['SELECT'],
  DECLARE: ['SELECT'],
  WITH: ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'SET'],
  ALTER: ['ALTER', 'DROP', 'SET'],
  MERGE: STARTERS,
};

export const lower = v => `${v === undefined || v === null ? '' : v}`.toLowerCase();
export const unreadable = () => {
  // eslint-disable-next-line no-throw-literal
  throw { unreadable: true };
};

export class Reader {
  constructor(tokens, text) {
    this.tokens = tokens;
    this.text = text;
    this.i = 0;
  }

  peek(k = 0) { return this.tokens[this.i + k]; }

  done() { return this.i >= this.tokens.length; }

  isWord(k, ...words) {
    const t = this.peek(k);
    return !!t && t.type === 'word' && (words.length === 0 || words.includes(t.upper));
  }

  isOp(k, c) {
    const t = this.peek(k);
    return !!t && t.type === 'op' && t.value === c;
  }

  accept(...words) {
    if (this.isWord(0, ...words)) {
      this.i += 1;
      return this.tokens[this.i - 1];
    }
    return null;
  }

  expect(...words) { return this.accept(...words) || unreadable(); }

  acceptOp(c) {
    if (this.isOp(0, c)) {
      this.i += 1;
      return true;
    }
    return false;
  }

  expectOp(c) { return this.acceptOp(c) || unreadable(); }

  name() {
    const t = this.peek();
    if (!t || (t.type !== 'word' && t.type !== 'ident')) {
      unreadable();
    }
    this.i += 1;
    return t.value;
  }

  // [db.][schema.]name, db..name
  qualified() {
    const parts = [this.name()];
    while (this.acceptOp('.')) {
      parts.push(this.isOp(0, '.') ? '' : this.name());
    }
    return { name: parts[parts.length - 1], schema: parts.length > 1 ? parts[parts.length - 2] : '' };
  }

  // Consumes a balanced ( ... ) and returns its first and last token.
  group() {
    const first = this.peek();
    this.expectOp('(');
    let depth = 1;
    while (depth > 0) {
      if (this.done()) {
        unreadable();
      }
      if (this.isOp(0, '(')) depth += 1;
      if (this.isOp(0, ')')) depth -= 1;
      this.i += 1;
    }
    return [first, this.tokens[this.i - 1]];
  }

  source(first, last) { return this.text.slice(first.start, last.end); }

  // ( a [ASC|DESC], b ) as [{ name, desc }]
  columnList() {
    this.expectOp('(');
    const columns = [];
    do {
      const name = this.name();
      const desc = !!this.accept('DESC');
      this.accept('ASC');
      columns.push({ name, desc });
    } while (this.acceptOp(','));
    this.expectOp(')');
    return columns;
  }

  atStatementEnd(lead) {
    const t = this.peek();
    return !t || (t.type === 'op' && t.value === ';')
      || (t.type === 'word' && STARTERS.includes(t.upper) && !(CONTINUES[lead] || []).includes(t.upper));
  }

  // To the end of the statement led by `lead`: a semicolon (consumed) or the next statement.
  skipStatement(lead) {
    let depth = 0;
    let cases = 0;
    while (!this.done()) {
      const t = this.peek();
      const inCase = cases > 0 && (t.upper === 'END' || t.upper === 'ELSE');
      if (depth === 0 && !inCase && this.atStatementEnd(lead)) {
        this.acceptOp(';');
        return;
      }
      if (t.type === 'op' && t.value === '(') depth += 1;
      if (t.type === 'op' && t.value === ')') depth -= 1;
      if (t.upper === 'CASE') cases += 1;
      if (t.upper === 'END' && cases > 0) cases -= 1;
      this.i += 1;
    }
  }

  // A value argument: a literal, a name, or a variable.
  literal() {
    const t = this.peek();
    if (!t) {
      return undefined;
    }
    this.i += 1;
    if (t.type === 'variable') return { variable: t.value };
    if (t.type === 'word' && t.upper === 'NULL') return { literal: null };
    if (t.type === 'op' && t.value === '-' && this.peek() && this.peek().type === 'number') {
      this.i += 1;
      return { literal: `-${this.tokens[this.i - 1].value}` };
    }
    return t.type === 'op' ? undefined : { literal: t.value };
  }
}

// The source column of a cursor's SELECT item: c, t.c, c AS alias, t.c alias. Else null.
const isName = t => !!t && (t.type === 'word' || t.type === 'ident');
const isDot = t => !!t && t.type === 'op' && t.value === '.';
export const selectedColumn = (tokens) => {
  let k = 0;
  let name = null;
  while (isName(tokens[k])) {
    name = tokens[k].value;
    k += 1;
    if (!isDot(tokens[k])) break;
    k += 1;
  }
  const alias = tokens.slice(k).filter(t => !(t.type === 'word' && t.upper === 'AS'));
  return name !== null && alias.length <= 1 && alias.every(isName) ? name : null;
};
