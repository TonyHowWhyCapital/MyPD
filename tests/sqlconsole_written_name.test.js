import { writtenName } from '../src/lib/testdata/sql_dialects';

const DIALECTS = ['mssql', 'mysql', 'postgresql', 'oracle', 'generic'];

describe('writtenName: a name as a person types it', () => {
  // one row per name, the columns follow DIALECTS
  test.each([
    ['Orders', ['Orders', 'Orders', 'Orders', 'Orders', 'Orders']],
    ['order', ['[order]', '`order`', '"order"', '"ORDER"', '"order"']],
    ['Order Item', ['[Order Item]', '`Order Item`', '"Order Item"', '"Order Item"', '"Order Item"']],
    ['2024_sales', ['[2024_sales]', '`2024_sales`', '"2024_sales"', '"2024_sales"', '"2024_sales"']],
    ['dbo.User', ['dbo.[User]', 'dbo.`User`', 'dbo."user"', 'dbo."USER"', 'dbo."User"']],
    ['訂單', ['訂單', '訂單', '訂單', '訂單', '"訂單"']],
    ['#tmp', ['#tmp', '`#tmp`', '"#tmp"', '"#tmp"', '"#tmp"']],
  ])('%s', (name, expected) => {
    expect(DIALECTS.map(d => writtenName(name, d))).toEqual(expected);
  });

  test('mixed case alone never quotes', () => {
    expect(writtenName('OrderItems', 'postgresql')).toBe('OrderItems');
    expect(writtenName('orderItems', 'oracle')).toBe('orderItems');
    expect(writtenName('dbo.OrderItems', 'mssql')).toBe('dbo.OrderItems');
  });

  test('a reserved word is quoted whatever its case', () => {
    expect(writtenName('Select', 'mssql')).toBe('[Select]');
    expect(writtenName('GROUP', 'mysql')).toBe('`GROUP`');
  });

  test('a word only one dialect reserves is quoted there and bare elsewhere', () => {
    expect(['mssql', 'mysql', 'postgresql', 'oracle'].map(d => writtenName('Transaction', d)))
      .toEqual(['[Transaction]', 'Transaction', 'Transaction', 'Transaction']);
    expect(['mssql', 'mysql', 'postgresql', 'oracle'].map(d => writtenName('Plan', d)))
      .toEqual(['[Plan]', 'Plan', 'Plan', 'Plan']);
    expect(['mssql', 'mysql', 'postgresql', 'oracle'].map(d => writtenName('Groups', d)))
      .toEqual(['Groups', '`Groups`', 'Groups', 'Groups']);
    expect(['mssql', 'mysql', 'postgresql', 'oracle'].map(d => writtenName('Comment', d)))
      .toEqual(['Comment', 'Comment', 'Comment', '"COMMENT"']);
    expect(['mssql', 'mysql', 'postgresql', 'oracle'].map(d => writtenName('Level', d)))
      .toEqual(['Level', 'Level', 'Level', '"LEVEL"']);
    expect(['mssql', 'mysql', 'postgresql', 'oracle'].map(d => writtenName('Analyze', d)))
      .toEqual(['Analyze', '`Analyze`', '"analyze"', 'Analyze']);
    expect(writtenName('dbo.Plan', 'mssql')).toBe('dbo.[Plan]');
  });

  test('a word no dialect reserves stays bare everywhere', () => {
    ['mssql', 'mysql', 'postgresql', 'oracle', 'sqlite', 'generic'].forEach((d) => {
      expect(writtenName('Customers', d)).toBe('Customers');
      expect(writtenName('order_items', d)).toBe('order_items');
    });
  });

  test('a schema and its table are decided one by one', () => {
    expect(writtenName('my schema.Orders', 'mssql')).toBe('[my schema].Orders');
    expect(writtenName('sales.order', 'mysql')).toBe('sales.`order`');
  });

  test('sqlite is written as standard SQL, and does not throw', () => {
    expect(writtenName('order', 'sqlite')).toBe('"order"');
    expect(writtenName('Orders', 'sqlite')).toBe('Orders');
    expect(writtenName('dbo.Order Item', 'sqlite')).toBe('dbo."Order Item"');
  });

  describe('with a typed opener every part is quoted in that style, once', () => {
    test.each([
      ['dbo.Orders', 'mssql', '[', '[dbo].[Orders]'],
      ['Orders', 'mssql', '"', '"Orders"'],
      ['Orders', 'postgresql', '"', '"orders"'],
      ['dbo.Orders', 'postgresql', '"', '"dbo"."orders"'],
      ['Orders', 'oracle', '"', '"ORDERS"'],
      ['Orders', 'mysql', '`', '`Orders`'],
      ['Order Item', 'postgresql', '"', '"Order Item"'],
      ['a]b', 'mssql', '[', '[a]]b]'],
      ['a"b', 'postgresql', '"', '"a""b"'],
      ['a`b', 'mysql', '`', '`a``b`'],
    ])('%s on %s after %s', (name, dialect, opener, expected) => {
      expect(writtenName(name, dialect, { opener })).toBe(expected);
    });
  });

  describe('skip leaves out the parts already typed', () => {
    test.each([
      ['dbo.Orders', 'mssql', {}, 'Orders'],
      ['dbo.Order Item', 'mssql', {}, '[Order Item]'],
      ['dbo.Orders', 'mssql', { opener: '[' }, '[Orders]'],
      ['a.b.c', 'postgresql', { skip: 2 }, 'c'],
    ])('%s on %s', (name, dialect, options, expected) => {
      expect(writtenName(name, dialect, { skip: 1, ...options })).toBe(expected);
    });

    test('never skips the table itself', () => {
      expect(writtenName('Orders', 'mssql', { skip: 3 })).toBe('Orders');
      expect(writtenName('dbo.Orders', 'mssql', { skip: 5 })).toBe('Orders');
    });
  });
});
