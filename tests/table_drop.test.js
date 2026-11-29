import {
  dropNames, missingNames, tableDropExpand, tableDropGroup,
} from '../src/lib/table_drop';

const SEP = '%';
// the tree of the plain mode and of the subject-area mode, as main/index.js builds their ids
const row = (id, type, extra = {}) => ({ id, defKey: id, type, ...extra });
const group = (id, defKey) => row(id, 'groups', { defKey });
const listIn = (g, name, type) => row(`${g.defKey}${SEP}${name}`, type);

describe('the plain tree', () => {
  const entities = row('entities', 'entities');
  test('the 資料表 node and a table row take a table and no group', () => {
    expect(tableDropGroup(entities, null, 'modalAll')).toEqual({ group: null });
    expect(tableDropGroup(row('e1', 'entity'), 'entities', 'modalAll')).toEqual({ group: null });
  });

  test.each(['views', 'view', 'logicEntities', 'logicEntity', 'diagrams', 'diagram', 'dicts',
    'dict', 'glossary', 'term', 'domain', 'dataType', 'mapping'])('a %s row takes none', (type) => {
    expect(tableDropGroup(row('x', type), type.endsWith('s') ? null : 'entities', 'modalAll')).toBeNull();
  });

  test('a group row does not exist here, and takes none if one comes', () => {
    expect(tableDropGroup(group('g1', 'sales'), null, 'modalAll')).toBeNull();
  });

  test('a row of nothing takes none', () => {
    expect(tableDropGroup(null, null, 'modalAll')).toBeNull();
    expect(tableDropGroup({}, null, 'modalAll')).toBeNull();
  });
});

describe('the subject-area tree', () => {
  const sales = group('g1', 'sales');
  test('a group row takes the table into that group', () => {
    expect(tableDropGroup(sales, null, 'modalGroup')).toEqual({ group: 'g1' });
  });

  test('the 資料表 node of a group takes it into that group', () => {
    expect(tableDropGroup(listIn(sales, 'entities', 'entities'), 'g1', 'modalGroup'))
      .toEqual({ group: 'g1' });
  });

  test('a table row takes it into the group the row sits in', () => {
    expect(tableDropGroup(row('e1', 'entity'), 'g1', 'modalGroup')).toEqual({ group: 'g1' });
  });

  test('the group of tables in no group takes it with no group', () => {
    const none = group('__ungroup', '__ungroup');
    expect(tableDropGroup(none, null, 'modalGroup')).toEqual({ group: null });
    expect(tableDropGroup(listIn(none, 'entities', 'entities'), '__ungroup', 'modalGroup'))
      .toEqual({ group: null });
    expect(tableDropGroup(row('e2', 'entity'), '__ungroup', 'modalGroup')).toEqual({ group: null });
  });

  test.each([['views', 'views'], ['diagrams', 'diagrams'], ['dicts', 'dicts'],
    ['logicEntities', 'logicEntities'], ['glossary', 'glossary']])(
    'the %s list of a group takes none', (name, type) => {
      expect(tableDropGroup(listIn(sales, name, type), 'g1', 'modalGroup')).toBeNull();
    });

  test.each(['view', 'logicEntity', 'diagram', 'dict', 'term'])('a %s row of a group takes none', (type) => {
    expect(tableDropGroup(row('x', type), 'g1', 'modalGroup')).toBeNull();
  });
});

describe('what a drop opens', () => {
  const sales = group('g1', 'sales');
  test('the plain tree opens its 資料表 node when that is the row', () => {
    expect(tableDropExpand(row('entities', 'entities'), [])).toEqual([{ key: 'entities', under: '' }]);
  });

  test('a table row is in sight already', () => {
    expect(tableDropExpand(row('e1', 'entity'), [row('entities', 'entities')])).toEqual([]);
    expect(tableDropExpand(row('e1', 'entity'), [sales, listIn(sales, 'entities', 'entities')])).toEqual([]);
  });

  test('a group row opens the group and then its 資料表 node, named by the defKey of the group', () => {
    expect(tableDropExpand(sales, [])).toEqual([
      { key: 'g1', under: '' }, { key: `sales${SEP}entities`, under: 'g1' },
    ]);
  });

  test('the 資料表 node of a group opens under its group', () => {
    const list = listIn(sales, 'entities', 'entities');
    expect(tableDropExpand(list, [sales])).toEqual([{ key: list.id, under: 'g1' }]);
  });
});

describe('how dropped names stand with the project', () => {
  const dataSource = {
    entities: [{ defKey: 'Orders' }, { defKey: 'items' }],
    views: [{ defKey: 'v_sum' }, { defKey: 'ORDERS' }],
  };

  test('a table of the name, in any case, is updated', () => {
    expect(dropNames(dataSource, ['orders', 'ITEMS', 'users'])).toEqual({
      updating: ['orders', 'ITEMS'], taken: [],
    });
  });

  test('a view of the name, and no table, makes the name taken', () => {
    expect(dropNames(dataSource, ['V_Sum', 'users'])).toEqual({ updating: [], taken: ['V_Sum'] });
  });

  test('a name that is a table and a view is the table\'s: updating, not taken', () => {
    expect(dropNames(dataSource, ['Orders'])).toEqual({ updating: ['Orders'], taken: [] });
  });

  test('a project with no tables or views takes every name', () => {
    expect(dropNames({}, ['a'])).toEqual({ updating: [], taken: [] });
    expect(dropNames(undefined, ['a'])).toEqual({ updating: [], taken: [] });
  });

  test('the names the engine returned no table for, whatever the case', () => {
    expect(missingNames(['People', 'Gone', 'items'], [{ defKey: 'people' }, { defKey: 'ITEMS' }]))
      .toEqual(['Gone']);
    expect(missingNames(['a'], [])).toEqual(['a']);
  });
});
