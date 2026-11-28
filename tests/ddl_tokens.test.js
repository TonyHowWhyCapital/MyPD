import { tokensOf, WORD_CHAR } from '../src/lib/ddl_statements';

const last = (text, dialect, options) => {
  const tokens = tokensOf(text, dialect, options);
  return tokens[tokens.length - 1];
};

describe('tokensOf without options', () => {
  test('comments leave no token, as the splitter reads them', () => {
    expect(tokensOf('select -- a\n 1 /* b */', 'generic').map(t => t.type))
      .toEqual(['word', 'word']);
    expect(tokensOf('select # a\n 1', 'mysql').map(t => t.type)).toEqual(['word', 'word']);
  });
});

describe('tokensOf with comments', () => {
  test('a comment is a token of its own', () => {
    const tokens = tokensOf('select -- a\n 1 /* b */', 'generic', { comments: true });
    expect(tokens.map(t => [t.type, t.start, t.end])).toEqual([
      ['word', 0, 6], ['comment', 7, 11], ['word', 13, 14], ['comment', 15, 22],
    ]);
  });

  test('# starts a comment on MySQL only', () => {
    expect(last('select # a', 'mysql', { comments: true }).type).toBe('comment');
    expect(last('select #a', 'mssql', { comments: true }).type).toBe('word');
    expect(last('select #a', 'postgresql', { comments: true }).type).toBe('word');
  });
});

describe('the open flag', () => {
  test.each([
    ['a line comment', '-- a', 'generic', 'comment'],
    ['a block comment', '/* a', 'generic', 'comment'],
    ['a MySQL # comment', '# a', 'mysql', 'comment'],
    ['a string', "'a", 'generic', 'string'],
    ['a string with a doubled quote', "'it''s", 'generic', 'string'],
    ['a quoted name', '"a', 'postgresql', 'quoted'],
    ['a back quoted name', '`a', 'mysql', 'quoted'],
    ['a bracketed name', '[a b', 'mssql', 'quoted'],
    ['a dollar string', '$$ a', 'postgresql', 'string'],
    ['a tagged dollar string', '$tag$ a $$', 'postgresql', 'string'],
  ])('%s that never closes is open', (title, text, dialect, type) => {
    const token = last(text, dialect, { comments: true });
    expect(token).toMatchObject({ type, open: true, end: text.length });
  });

  test.each([
    ['a block comment', '/* a */', 'generic', 'comment'],
    ['a string', "'a'", 'generic', 'string'],
    ['a string ending on a doubled quote', "'a'''", 'generic', 'string'],
    ['a quoted name', '"a"', 'postgresql', 'quoted'],
    ['a back quoted name', '`a`', 'mysql', 'quoted'],
    ['a bracketed name', '[a]', 'mssql', 'quoted'],
    ['a dollar string', '$$ a $$', 'postgresql', 'string'],
    ['a tagged dollar string', '$t$ a $t$', 'postgresql', 'string'],
  ])('%s that closes at the very end of the text is not open', (title, text, dialect, type) => {
    const token = last(text, dialect, { comments: true });
    expect(token).toMatchObject({ type, open: false, end: text.length });
  });

  test('a line comment that ends with its line is closed by the line, not by the text', () => {
    const tokens = tokensOf('-- a\nselect', 'generic', { comments: true });
    expect(tokens[0]).toMatchObject({ type: 'comment', open: false, end: 4 });
  });

  test('a MySQL backslash keeps a string open', () => {
    expect(last("'a\\'", 'mysql', { comments: true })).toMatchObject({ type: 'string', open: true });
    expect(last("'a\\'", 'postgresql', { comments: true }))
      .toMatchObject({ type: 'string', open: false });
  });

  test('words, separators and punctuation are never open', () => {
    expect(tokensOf('select a, (b);', 'generic').every(t => t.open === false)).toBe(true);
  });

  test('the flag does not depend on the comments option', () => {
    expect(last("'a", 'generic')).toMatchObject({ type: 'string', open: true });
    expect(last('"a', 'postgresql')).toMatchObject({ type: 'quoted', open: true });
  });
});

describe('WORD_CHAR', () => {
  test('is the character class of an unquoted word', () => {
    expect('aZ09_$#訂'.split('').every(c => WORD_CHAR.test(c))).toBe(true);
    expect([' ', '.', '-', '[', '"', '`', '(', ','].some(c => WORD_CHAR.test(c))).toBe(false);
  });

  test('has no g flag, so repeated tests give the same answer', () => {
    expect(WORD_CHAR.test('a')).toBe(true);
    expect(WORD_CHAR.test('a')).toBe(true);
    expect(WORD_CHAR.global).toBe(false);
  });
});
