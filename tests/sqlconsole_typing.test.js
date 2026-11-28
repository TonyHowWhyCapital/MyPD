import { tokensOf } from '../src/lib/ddl_statements';
import {
  blockEdit, completionEdit, dropEdit, NAME_QUOTES, typingAt,
} from '../src/lib/sqlconsole/typing';

// `|` marks the cursor
const at = (text, dialect = 'generic') => {
  const i = text.indexOf('|');
  return typingAt(text.slice(0, i), text.slice(i + 1).split('\n')[0], dialect);
};
const where = (text, dialect) => at(text, dialect).where;

describe('typingAt: comments, strings and names, by the dialect', () => {
  test.each([
    ['-- a|', 'generic', 'comment'],
    ['select 1 -- a|', 'mssql', 'comment'],
    ['/* a| */', 'generic', 'comment'],
    ['/* a\nb|', 'generic', 'comment'],
    ['# a|', 'mysql', 'comment'],
    ['select #a|', 'mssql', 'code'],
    ['select #a|', 'postgresql', 'code'],
    ["'a|", 'generic', 'string'],
    ["'it''s a|", 'postgresql', 'string'],
    ["'a\nb|", 'mssql', 'string'],
    ['$$ a|', 'postgresql', 'string'],
    ['$tag$ a|', 'postgresql', 'string'],
    ['"a|', 'mysql', 'string'],
    ['"a|', 'postgresql', 'quoted'],
    ['"a|', 'oracle', 'quoted'],
    ['"a|', 'mssql', 'quoted'],
    ['`a|', 'mysql', 'quoted'],
    ['[a|]', 'mssql', 'quoted'],
    ['[Order De|', 'mssql', 'quoted'],
    ['[a|', 'postgresql', 'code'],
    ['[a|', 'mysql', 'code'],
    ['"a\nb|', 'postgresql', 'string'],
    ['select a from t where x = 1 and y|', 'generic', 'code'],
  ])('%s on %s is %s', (text, dialect, expected) => {
    expect(where(text, dialect)).toBe(expected);
  });

  test('a comment, a string or a name that closed before the cursor holds nothing open', () => {
    expect(where('-- a\nsel|')).toBe('code');
    expect(where("'a' sel|")).toBe('code');
    expect(where('/* a */ sel|')).toBe('code');
    expect(where('"a" sel|', 'postgresql')).toBe('code');
    expect(where('[a] sel|', 'mssql')).toBe('code');
    expect(where("select 'a'|")).toBe('code');
    expect(where('select "a"|', 'postgresql')).toBe('code');
  });

  test('a quote that closes at the very end of the text is no longer open', () => {
    expect(at('select * from [dbo]|', 'mssql')).toMatchObject({ where: 'code', typed: '' });
    expect(where('/* a */|')).toBe('code');
  });

  test('every quote listed as a name is a quoted name to the lexer, and `[` is listed only where it is', () => {
    Object.keys(NAME_QUOTES).forEach((dialect) => {
      NAME_QUOTES[dialect].forEach((quote) => {
        expect([dialect, quote, tokensOf(`${quote}a b`, dialect)[0].type])
          .toEqual([dialect, quote, 'quoted']);
      });
      expect([dialect, NAME_QUOTES[dialect].includes('['), tokensOf('[a b', dialect)[0].type === 'quoted'])
        .toEqual([dialect, NAME_QUOTES[dialect].includes('['), NAME_QUOTES[dialect].includes('[')]);
    });
  });
});

describe('typingAt: what is typed', () => {
  test('the word before the cursor, from where it starts', () => {
    expect(at('select * from ord|')).toMatchObject({
      where: 'code', typed: 'ord', from: 14, qualifier: [], opener: '', closeAhead: 0,
    });
  });

  test('nothing is typed after a blank or an operator', () => {
    expect(at('select * from |')).toMatchObject({ typed: '', from: 14 });
    expect(at('a = |')).toMatchObject({ typed: '', from: 4 });
  });

  test('a word holds `#`, `$` and Chinese, and not `-`', () => {
    expect(at('select * from #tmp|', 'mssql').typed).toBe('#tmp');
    expect(at('select * from 訂單|').typed).toBe('訂單');
    expect(at('select a-b|').typed).toBe('b');
  });

  test('a quoted name holds everything after its opener', () => {
    expect(at('select * from [Order De|', 'mssql')).toMatchObject({
      typed: 'Order De', opener: '[', from: 14, closeAhead: 0,
    });
    expect(at('select * from [Ord|]', 'mssql')).toMatchObject({
      typed: 'Ord', opener: '[', closeAhead: 1,
    });
    expect(at('select * from "Ord|"', 'postgresql')).toMatchObject({
      typed: 'Ord', opener: '"', closeAhead: 1,
    });
    expect(at('select * from `Ord|', 'mysql')).toMatchObject({
      typed: 'Ord', opener: '`', closeAhead: 0,
    });
  });

  test('inside a name that is closed already, the rest of it up to its closing quote is counted', () => {
    expect(at('select * from [Ord|ers]', 'mssql').closeAhead).toBe(4);
    expect(at('select * from [Ord|er Details] d', 'mssql').closeAhead).toBe(11);
    // another bracket opens first: the name under the cursor is not closed
    expect(at('select * from [Ord| join [x] on 1 = 1', 'mssql').closeAhead).toBe(0);
    // three quotes ahead: the first closes this name. Two: they pair up, this one is open
    expect(at('select * from "Ord|ers" join "x" on true', 'postgresql').closeAhead).toBe(4);
    expect(at('select * from "Ord| join "x" on true', 'postgresql').closeAhead).toBe(0);
    expect(at('select * from `Ord|ers`', 'mysql').closeAhead).toBe(4);
  });

  test('a comment between the keyword and the name does not hide the table position', () => {
    expect(at('select * from /* the big one */ ord|', 'mssql')).toMatchObject({ position: 'table', typed: 'ord' });
    expect(at('select * from -- the big one\n  ord|', 'mssql')).toMatchObject({ position: 'table', typed: 'ord' });
    expect(at('select * from /* t */ |', 'mysql')).toMatchObject({ position: 'table', typed: '' });
    expect(at('select a, /* c */ b|', 'mssql').position).toBe('other');
  });

  test('no names inside a comment or a string', () => {
    expect(at("select 'a|")).toMatchObject({ where: 'string', typed: '', qualifier: [] });
    expect(at('-- from a|')).toMatchObject({ where: 'comment', position: 'other' });
  });

  test('a word with a dot before it is typed behind a qualifier', () => {
    expect(at('select * from dbo.Or|')).toMatchObject({
      typed: 'Or', qualifier: ['dbo'], from: 18, position: 'table',
    });
    expect(at('select * from [dbo].[Or|', 'mssql')).toMatchObject({
      typed: 'Or', qualifier: ['dbo'], opener: '[', from: 20, position: 'table',
    });
    expect(at('select * from [dbo].Or|', 'mssql')).toMatchObject({ typed: 'Or', qualifier: ['dbo'] });
    expect(at('select * from "my schema"."Or|', 'postgresql')).toMatchObject({
      typed: 'Or', qualifier: ['my schema'],
    });
  });

  test('the dot alone is a qualifier with nothing typed yet', () => {
    expect(at('select * from dbo.|')).toMatchObject({
      typed: '', qualifier: ['dbo'], from: 18, position: 'table',
    });
  });

  test('at most two parts are read before the name', () => {
    expect(at('select * from db.dbo.Or|').qualifier).toEqual(['db', 'dbo']);
    expect(at('select * from x.db.dbo.Or|').qualifier).toEqual(['db', 'dbo']);
  });

  test('a dot that is not stuck to both sides is no qualifier', () => {
    expect(at('select * from dbo. Or|').qualifier).toEqual([]);
    expect(at('select * from dbo .Or|').qualifier).toEqual([]);
    expect(at("select * from 'a'.Or|").qualifier).toEqual([]);
    expect(at('select * from "a".Or|', 'mysql').qualifier).toEqual([]);
  });
});

describe('typingAt: where a table is expected', () => {
  test.each([
    ['select * from |', 'table'],
    ['select * from a join |', 'table'],
    ['create table t (a int references |', 'table'],
    ['select * from a left outer join |', 'table'],
    ['insert into |', 'table'],
    ['update |', 'table'],
    ['alter table |', 'table'],
    ['delete from |', 'table'],
    ['FROM |', 'table'],
    ['select * from ord|', 'table'],
    ['select * from a, |', 'table'],
    ['select * from a, b, |', 'table'],
    ['select * from a join b on a.x = b.x, |', 'table'],
    ['select * from (select 1) t, |', 'table'],
    ['select * from a, (select x, y from b) t, |', 'table'],
    ['select a, |', 'other'],
    ['select * from a where x in (1, |', 'other'],
    ['select * from a where x = 1, |', 'other'],
    ['select * from a group by x, |', 'other'],
    ['select * from a order by x, |', 'other'],
    ['update a set x = 1, |', 'other'],
    ['insert into a (x, |', 'other'],
    ['insert into a values (1), |', 'other'],
    ['with a as (select 1), |', 'other'],
    ['select f(x, |', 'other'],
    ['select * from a; select b, |', 'other'],
    ['select * from a;\nselect |', 'other'],
    ['select * from a\ngo\nselect b, |', 'other'],
    ['select |', 'other'],
    ['', 'other'],
    ['sel|', 'other'],
    ['from a where |', 'other'],
  ])('%s is %s', (text, position) => {
    expect(at(`${text}${text.includes('|') ? '' : '|'}`, 'mssql').position).toBe(position);
  });

  test('a comma inside a comment or a string is no comma', () => {
    expect(at("select a, 'x, from t, |", 'generic').position).toBe('other');
    expect(at('select * from a -- x,\n, |').position).toBe('table');
    expect(at('select * from a /* from */ where b, |').position).toBe('other');
  });

  test('a table word inside a string or a comment is no table word', () => {
    expect(at("select 'from' |").position).toBe('other');
    expect(at('select /* from */ |').position).toBe('other');
  });

  test('a qualifier is stepped over', () => {
    expect(at('select * from a, dbo.|').position).toBe('table');
    expect(at('select a, dbo.|').position).toBe('other');
    expect(at('select * from [dbo].[a], [dbo].[Or|', 'mssql').position).toBe('table');
  });
});

describe('typingAt: cost', () => {
  test('a text of 200 kB with the cursor at its end', () => {
    const statement = "select a.id, b.name, 'text; with -- marks' from sales.orders a\n"
      + '  join [dbo].[Customers] b on a.cid = b.id -- note\n  where a.x in (1, 2, 3) /* c */;\n';
    const before = `${statement.repeat(Math.ceil(200000 / statement.length))}select * from dbo.Or`;
    expect(before.length).toBeGreaterThanOrEqual(200000);
    typingAt(before, '', 'mssql');
    const runs = 10;
    const start = process.hrtime();
    for (let i = 0; i < runs; i += 1) {
      typingAt(before, '', 'mssql');
    }
    const [s, ns] = process.hrtime(start);
    const each = (s * 1e3 + ns / 1e6) / runs;
    // eslint-disable-next-line no-console
    console.log(`typingAt, ${before.length} characters before the cursor: ${each.toFixed(1)} ms each`);
    expect(at(`${before}|`, 'mssql')).toMatchObject({ typed: 'Or', qualifier: ['dbo'] });
    expect(each).toBeLessThan(50);
  });
});

describe('completionEdit: what choosing a name writes', () => {
  const edit = (text, name, dialect) => {
    const i = text.indexOf('|');
    const typing = typingAt(text.slice(0, i), text.slice(i + 1).split('\n')[0], dialect);
    const e = completionEdit(typing, i, name, dialect);
    const result = text.replace('|', '');
    return {
      ...e, applied: result.slice(0, e.from) + e.text + result.slice(e.to), caretAt: e.caret,
    };
  };

  test('a bare name replaces what was typed', () => {
    expect(edit('select * from ord|', 'orders', 'mssql')).toMatchObject({
      from: 14, to: 17, applied: 'select * from orders', caret: 20,
    });
    expect(edit('select * from ord| where x', 'orders', 'mssql').applied)
      .toBe('select * from orders where x');
  });

  test('a name that needs quotes is quoted in the dialect', () => {
    expect(edit('select * from ord|', 'Order Item', 'mssql').applied).toBe('select * from [Order Item]');
    expect(edit('select * from ord|', 'Order Item', 'mysql').applied).toBe('select * from `Order Item`');
    expect(edit('select * from ord|', 'Order Item', 'postgresql').applied)
      .toBe('select * from "Order Item"');
    expect(edit('select * from ord|', 'order', 'postgresql').applied).toBe('select * from "order"');
    expect(edit('select * from ord|', 'dbo.User', 'oracle').applied).toBe('select * from dbo."USER"');
    expect(edit('select * from ord|', 'Plan', 'mssql').applied).toBe('select * from [Plan]');
  });

  test('a typed opener leaves one pair of quotes, also with a closer ace paired', () => {
    expect(edit('select * from [Ord|]', 'dbo.Orders', 'mssql').applied)
      .toBe('select * from [dbo].[Orders]');
    expect(edit('select * from [Ord|', 'Orders', 'mssql').applied).toBe('select * from [Orders]');
    expect(edit('select * from "Ord|"', 'Orders', 'postgresql').applied).toBe('select * from "orders"');
    expect(edit('select * from `Ord|', 'Orders', 'mysql').applied).toBe('select * from `Orders`');
    expect(edit('select * from [Ord|]', 'Orders', 'mssql')).toMatchObject({ to: 19, caret: 22 });
  });

  test('a typed qualifier stays, and only the rest of the name is written', () => {
    expect(edit('select * from dbo.Or|', 'dbo.Orders', 'mssql').applied)
      .toBe('select * from dbo.Orders');
    expect(edit('select * from [dbo].[Or|]', 'dbo.Orders', 'mssql').applied)
      .toBe('select * from [dbo].[Orders]');
    expect(edit('select * from dbo.|', 'dbo.Order Item', 'mssql').applied)
      .toBe('select * from dbo.[Order Item]');
  });

  test('the caret goes after the name', () => {
    const e = edit('select * from ord| where x', 'orders', 'mssql');
    expect(e.applied.slice(0, e.caretAt)).toBe('select * from orders');
  });
  test('inside a name that is closed already, the whole name is replaced', () => {
    expect(edit('select * from [Ord|ers] o', 'order_items', 'mssql').applied).toBe('select * from [order_items] o');
    expect(edit('select * from "Ord|ers" o', 'Order Item', 'postgresql').applied)
      .toBe('select * from "Order Item" o');
    // the name under the cursor is not closed: what follows on the line is left alone
    expect(edit('select * from [Ord| join [x] on 1 = 1', 'orders', 'mssql').applied)
      .toBe('select * from [orders] join [x] on 1 = 1');
  });
});

describe('dropEdit: what dropping names writes', () => {
  const drop = (text, names, dialect = 'mssql', place = 'code') => {
    const i = text.indexOf('|');
    const e = dropEdit(names, i, text[i - 1] || '', text[i + 1] || '', dialect, place);
    const plain = text.replace('|', '');
    const applied = plain.slice(0, e.from) + e.text + plain.slice(e.to);
    return { applied, beforeCaret: applied.slice(0, e.caret), edit: e };
  };

  test('one name, written for the dialect', () => {
    expect(drop('select * from |', ['Order Item']).applied).toBe('select * from [Order Item]');
    expect(drop('select * from |', ['Order Item'], 'mysql').applied).toBe('select * from `Order Item`');
    expect(drop('select * from |', ['orders']).beforeCaret).toBe('select * from orders');
  });

  test('several names are comma separated in the order given', () => {
    const { applied, beforeCaret } = drop('select * from |', ['a', 'b', 'c']);
    expect(applied).toBe('select * from a, b, c');
    expect(beforeCaret).toBe('select * from a, b, c');
  });

  test('a name is not glued to a neighbour', () => {
    expect(drop('select * from|', ['orders']).applied).toBe('select * from orders');
    expect(drop('select * from |where x', ['orders']).applied).toBe('select * from orders where x');
    expect(drop('select * from a|, b', ['orders']).applied).toBe('select * from a orders, b');
    expect(drop('select * from [a]|', ['orders'], 'mssql').applied).toBe('select * from [a] orders');
    expect(drop('select * from |[a]', ['orders'], 'mssql').applied).toBe('select * from orders [a]');
    expect(drop('select * from (|)', ['orders']).applied).toBe('select * from (orders)');
    expect(drop('insert into |(a, b)', ['orders']).applied).toBe('insert into orders (a, b)');
    expect(drop('|', ['orders']).applied).toBe('orders');
  });

  test('the caret stays before an added trailing blank', () => {
    const { applied, beforeCaret } = drop('select * from |where x', ['orders']);
    expect(applied).toBe('select * from orders where x');
    expect(beforeCaret).toBe('select * from orders');
  });

  test('inside a comment, a string or a quoted name the names are written as the model has them', () => {
    expect(drop('-- |', ['Order Item'], 'mssql', 'comment').applied).toBe('-- Order Item');
    expect(drop("'|'", ['order'], 'postgresql', 'string').applied).toBe("'order'");
    expect(drop('/* | */', ['a', 'b'], 'mssql', 'comment').applied).toBe('/* a, b */');
    expect(drop('-- a|b', ['t'], 'mssql', 'comment').applied).toBe('-- a t b');
  });

  test('nothing is replaced', () => {
    expect(drop('select * from |', ['a']).edit).toMatchObject({ from: 14, to: 14 });
  });
});

describe('blockEdit: a statement on lines of its own', () => {
  const text = 'SELECT a\nFROM t;';

  test('at the start of an empty line it is written as it is, the caret after it', () => {
    expect(blockEdit(0, 0, '', '', text)).toEqual({ from: 0, to: 0, text, caret: text.length });
  });

  test('after text on the line it starts a line of its own, and before text it ends one', () => {
    expect(blockEdit(5, 5, 'a b c', '', text)).toEqual({
      from: 5, to: 5, text: `\n${text}`, caret: 5 + 1 + text.length,
    });
    expect(blockEdit(0, 0, '', 'rest', text)).toEqual({
      from: 0, to: 0, text: `${text}\n`, caret: text.length,
    });
    expect(blockEdit(4, 4, 'ab  ', ' cd', text).text).toBe(`\n${text}\n`);
  });

  test('blanks around the cursor are not text, and a selection is replaced', () => {
    expect(blockEdit(3, 3, '   ', '  ', text).text).toBe(text);
    expect(blockEdit(2, 9, 'ab', 'z', text)).toEqual({
      from: 2, to: 9, text: `\n${text}\n`, caret: 2 + 1 + text.length,
    });
  });
});
