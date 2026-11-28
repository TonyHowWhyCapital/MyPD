import {
  joinNames, modelNames, nameList, rankNames, tableName, LIMIT_TABLE,
} from '../src/lib/sqlconsole/names';

const model = {
  entities: [
    { id: '1', defKey: 'orders', defName: '訂單' },
    { id: '2', defKey: 'order_items', defName: '訂單明細' },
    { id: '3', defKey: 'Order Details' },
    { id: '4', defKey: 'sys_order_log', defName: '系統訂單記錄' },
    { id: '5', defKey: 'work_orders', defName: '工單' },
    { id: '6', defKey: 'customers', defName: '客戶' },
    { id: '7', defKey: 'products', defName: '產品' },
  ],
  views: [{ id: '8', defKey: 'v_order_summary', defName: '訂單彙總' }],
  logicEntities: [{ id: '9', defKey: 'order_draft', defName: '草稿' }],
};
const names = matches => matches.map(m => m.entry.name);
const rank = (typed, options, source = model) => names(rankNames(modelNames(source), typed, options));

describe('rankNames: the closest names, best first', () => {
  test.each([
    ['ord', ['orders', 'order_items', 'Order Details', 'v_order_summary', 'sys_order_log',
      'work_orders']],
    ['ORDER_I', ['order_items', 'Order Details', 'orders']],
    ['oredrs', ['orders']],
    ['itm', ['order_items']],
    ['訂單', ['orders', 'order_items', 'v_order_summary', 'sys_order_log']],
    ['cust', ['customers']],
    ['xyz', []],
  ])('%s', (typed, expected) => {
    expect(rank(typed)).toEqual(expected);
  });

  test('an empty query gives every name in alphabetical order', () => {
    expect(rank('')).toEqual(['customers', 'Order Details', 'order_items', 'orders', 'products',
      'sys_order_log', 'v_order_summary', 'work_orders']);
  });

  test('case and `_` do not count', () => {
    expect(rank('ORDERITEMS')).toEqual(rank('order_items'));
    expect(rank('order_items')[0]).toBe('order_items');
  });

  test('a view is listed with the tables, a logic entity is not', () => {
    expect(rank('v_order')).toContain('v_order_summary');
    expect(rank('order_draft')).toEqual([]);
    expect(rank('草稿')).toEqual([]);
  });

  test('a display name ranks just under an equal physical name', () => {
    const list = nameList([
      tableName({ name: 'x', display: 'orders', kind: 'table', source: 'model' }),
      tableName({ name: 'orders', kind: 'table', source: 'model' }),
    ]);
    const found = rankNames(list, 'orders');
    expect(names(found)).toEqual(['orders', 'x']);
    expect(found[0].score).toBe(found[1].score + 1);
  });

  test('a physical match of a lower tier still loses to a display match of a higher one', () => {
    const list = nameList([
      tableName({ name: 'zz_orders', kind: 'table', source: 'model' }),
      tableName({ name: 'x', display: 'orders', kind: 'table', source: 'model' }),
    ]);
    expect(names(rankNames(list, 'ord'))).toEqual(['x', 'zz_orders']);
  });

  test('ties are alphabetical, whatever the order of the model', () => {
    const entities = ['b_item', 'a_item', 'c_item'].map((defKey, i) => ({ id: `${i}`, defKey }));
    expect(rank('item', undefined, { entities })).toEqual(['a_item', 'b_item', 'c_item']);
    expect(rank('item', undefined, { entities: entities.slice().reverse() }))
      .toEqual(['a_item', 'b_item', 'c_item']);
  });

  test('at most `limit` matches, the table limit when none is given', () => {
    const entities = Array.from({ length: 80 }, (v, i) => ({ id: `${i}`, defKey: `t_${i}` }));
    expect(rank('t', undefined, { entities })).toHaveLength(LIMIT_TABLE);
    expect(rank('t', { limit: 12 }, { entities })).toHaveLength(12);
  });

  describe('with a qualifier', () => {
    const schemas = {
      entities: [
        { id: '1', defKey: 'dbo.OrderLog', defName: '訂單日誌' },
        { id: '2', defKey: 'dbo.Customers' },
        { id: '3', defKey: 'sales.Orders' },
        { id: '4', defKey: 'Orders' },
        { id: '5', defKey: 'DBO.Order_Item' },
      ],
    };

    test('only the names of that schema are ranked, the rest of the name is matched', () => {
      expect(rank('Ord', { qualifier: ['dbo'] }, schemas)).toEqual(['dbo.OrderLog',
        'DBO.Order_Item']);
      expect(rank('Ord', { qualifier: ['sales'] }, schemas)).toEqual(['sales.Orders']);
    });

    test('an empty query after the qualifier gives the schema alphabetically', () => {
      expect(rank('', { qualifier: ['dbo'] }, schemas)).toEqual(['dbo.Customers',
        'DBO.Order_Item', 'dbo.OrderLog']);
    });

    test('the display name matches after a qualifier too', () => {
      expect(rank('訂單', { qualifier: ['dbo'] }, schemas)).toEqual(['dbo.OrderLog']);
    });

    test('where a table is expected, names without a schema take part too', () => {
      expect(rank('Ord', { qualifier: ['dbo'], schemaless: true }, schemas)).toEqual(['Orders',
        'dbo.OrderLog', 'DBO.Order_Item']);
      // a model that holds no schema at all: `dbo.Ord` still finds its tables
      const bare = { entities: [{ id: '1', defKey: 'Orders' }, { id: '2', defKey: 'Customers' }] };
      expect(rank('Ord', { qualifier: ['dbo'], schemaless: true }, bare)).toEqual(['Orders']);
      expect(rank('Ord', { qualifier: ['dbo'] }, bare)).toEqual([]);
      // a name of another schema stays out either way
      expect(rank('Ord', { qualifier: ['dbo'], schemaless: true }, schemas)).not.toContain('sales.Orders');
    });

    test('an unknown schema gives nothing', () => {
      expect(rank('Ord', { qualifier: ['nope'] }, schemas)).toEqual([]);
    });

    test('a name with a schema is also found by the whole name', () => {
      expect(rank('dboord', undefined, schemas)).toEqual(['dbo.OrderLog', 'DBO.Order_Item']);
      // the table part is what was typed, so `sales.Orders` ranks with `Orders`
      expect(rank('Ord', undefined, schemas)).toEqual(['Orders', 'sales.Orders', 'dbo.OrderLog',
        'DBO.Order_Item']);
    });
  });
});

describe('the lists', () => {
  test('modelNames is the same list while entities and views are the same arrays', () => {
    const entities = [{ id: '1', defKey: 'a' }];
    const views = [];
    const list = modelNames({ entities, views });
    expect(modelNames({ entities, views })).toBe(list);
    expect(modelNames({ entities: [...entities], views })).not.toBe(list);
  });

  test('nothing is rebuilt on a keystroke: a model of 5 000 is read once', () => {
    const list = modelNames(model);
    rankNames(list, 'o');
    rankNames(list, 'or');
    expect(modelNames(model)).toBe(list);
  });

  test('a model with nothing in it gives an empty list', () => {
    expect(modelNames(null).entries).toEqual([]);
    expect(modelNames({}).entries).toEqual([]);
    expect(rankNames(modelNames({}), 'a')).toEqual([]);
  });

  test('a case clash keeps the first, entities before views', () => {
    const list = modelNames({
      entities: [{ id: '1', defKey: 'Orders', defName: '訂單' }],
      views: [{ id: '2', defKey: 'ORDERS', defName: '視圖' }],
    });
    expect(list.entries.map(e => [e.name, e.kind, e.display])).toEqual([['Orders', 'table', '訂單']]);
  });

  test('a name without text is left out, and a display name that repeats the name is dropped', () => {
    const list = modelNames({
      entities: [{ id: '1', defKey: '  ' }, { id: '2' }, { id: '3', defKey: ' a ', defName: 'a' }],
    });
    expect(list.entries.map(e => [e.name, e.display])).toEqual([['a', '']]);
  });

  test('entries carry the kind, the source and the parts', () => {
    const entry = modelNames({ entities: [{ id: '1', defKey: 'dbo.Orders' }] }).entries[0];
    expect(entry).toMatchObject({
      name: 'dbo.Orders', kind: 'table', source: 'model', parts: ['dbo', 'Orders'],
    });
  });

  describe('joinNames', () => {
    const fromDatabase = nameList([
      tableName({ name: 'ORDERS', kind: 'table', source: 'database' }),
      tableName({ name: 'audit_log', kind: 'table', source: 'database' }),
    ]);

    // the database says how a table is spelled and so how to reach it; the model lends its
    // display name. The rule is tested with real database entries in sqlconsole_catalog_names.
    test('a table both know is one entry that is the database\'s with the model\'s display name', () => {
      const list = joinNames(modelNames(model), fromDatabase);
      const orders = list.entries.filter(e => e.name.toLowerCase() === 'orders');
      expect(orders).toHaveLength(1);
      expect(orders[0]).toMatchObject({ name: 'ORDERS', display: '訂單', source: 'database' });
      expect(list.entries.find(e => e.name === 'audit_log')).toMatchObject({ source: 'database' });
      expect(rankNames(list, 'audit')[0].entry.name).toBe('audit_log');
    });

    test('one list is that list, and the same lists give the same answer', () => {
      expect(joinNames(fromDatabase)).toBe(fromDatabase);
      const list = joinNames(modelNames(model), fromDatabase);
      expect(joinNames(modelNames(model), fromDatabase)).toBe(list);
    });
  });
});

describe('speed', () => {
  // a small deterministic generator, so a slow run is the same run
  let seed = 12345;
  const next = (n) => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return seed % n;
  };
  const WORDS = ['sales', 'order', 'item', 'customer', 'product', 'stock', 'invoice', 'ledger',
    'user', 'audit', 'log', 'detail', 'summary', 'account', 'region', 'price'];
  const TITLES = ['訂單', '銷售', '客戶', '產品', '庫存', '發票', '總帳', '使用者', '稽核', '明細'];

  test('5 000 names, 200 queries of 1 to 8 letters: the median stays well under 10 ms', () => {
    const entities = Array.from({ length: 5000 }, (v, i) => {
      const words = Array.from({ length: 2 + next(3) }, () => WORDS[next(WORDS.length)]);
      const schema = next(4) === 0 ? 'dbo.' : '';
      return {
        id: `${i}`,
        defKey: `${schema}${words.join('_')}_${i}`,
        defName: `${TITLES[next(TITLES.length)]}${TITLES[next(TITLES.length)]}`,
      };
    });
    const list = modelNames({ entities });
    const queries = Array.from({ length: 200 }, (v, i) => {
      const source = WORDS[next(WORDS.length)] + WORDS[next(WORDS.length)];
      const typed = source.slice(0, 1 + (i % 8));
      // every third query holds a typing slip: two neighbours swapped
      return i % 3 === 0 && typed.length > 3
        ? `${typed.slice(0, 2)}${typed[3]}${typed[2]}${typed.slice(4)}` : typed;
    });
    queries.slice(0, 20).forEach(query => rankNames(list, query));
    const times = queries.map((query) => {
      const start = process.hrtime();
      rankNames(list, query);
      const [s, ns] = process.hrtime(start);
      return s * 1e3 + ns / 1e6;
    }).sort((a, b) => a - b);
    const median = times[times.length / 2];
    // eslint-disable-next-line no-console
    console.log(`rankNames, 5 000 names, 200 queries: median ${median.toFixed(2)} ms, `
      + `p95 ${times[Math.floor(times.length * 0.95)].toFixed(2)} ms, max ${times[times.length - 1].toFixed(2)} ms`);
    expect(median).toBeLessThan(10);
  });
});
