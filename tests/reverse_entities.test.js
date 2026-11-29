import { reverseEntities } from '../src/lib/reverse_entities';
import { remarkSetting } from '../src/lib/remark';

const body = require('./fixtures/reverse_people_body');

let n;
beforeEach(() => {
  n = 0;
  Math.uuid = () => `id${n++}`;
});

const remark = remarkSetting({});
const make = (tables, flag = 'DEFAULT', url = 'jdbc:sqlite:file') => reverseEntities(
  body(), tables, { url, flag, remark });
const byKey = (list, key) => list.find(x => x.defKey === key);

describe('the entities of a reverse answer', () => {
  test('keeps what the database has: types, key, not null, auto increment, default, indexes', () => {
    const [people, items] = make([{ originDefKey: 'People' }, { originDefKey: 'Order_Items' }]);
    expect(people).toMatchObject({ defKey: 'People', type: 'P' });
    const id = byKey(people.fields, 'Id');
    expect(id).toMatchObject({ type: 'INTEGER', primaryKey: true, autoIncrement: true });
    expect(byKey(people.fields, 'Name')).toMatchObject({
      type: 'VARCHAR', len: 20, notNull: true, defaultValue: "'x'",
    });
    expect(byKey(people.fields, 'Age')).toMatchObject({ primaryKey: false, notNull: false });
    expect(byKey(items.fields, 'Order_Id')).toMatchObject({ type: 'DECIMAL', len: 10, scale: 2 });
    expect(people.indexes).toHaveLength(1);
    expect(items.indexes).toEqual([]);
  });

  test('gives the entity, every field and every index its own new id', () => {
    const [people] = make([{ originDefKey: 'People' }]);
    const ids = [people.id, ...people.fields.map(f => f.id), ...people.indexes.map(i => i.id),
      ...people.indexes.flatMap(i => i.fields.map(f => f.id))];
    expect(ids.every(Boolean)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test('an index field points at the id of its field, whatever the case of the name', () => {
    const [people] = make([{ originDefKey: 'People' }]);
    const [name, age] = people.indexes[0].fields;
    expect(name.fieldDefKey).toBe(byKey(people.fields, 'Name').id);
    expect(age.fieldDefKey).toBe(byKey(people.fields, 'Age').id);
    expect(age.ascOrDesc).toBe('D');
  });

  test('an index field of no field keeps its name', () => {
    const data = body();
    data[0].indexes[0].fields[0].fieldDefKey = 'Ghost';
    const [people] = reverseEntities(data, [], { url: '', flag: 'DEFAULT', remark });
    expect(people.indexes[0].fields[0].fieldDefKey).toBe('Ghost');
  });

  test('the remark is split by the setting, from the table list when it names one', () => {
    const [people, items] = make([
      { originDefKey: 'People', defName: 'People;rows of people', group: 'g1' },
      { originDefKey: 'Order_Items', defName: null, comment: 'listed' },
    ]);
    expect(people).toMatchObject({ defName: 'People', comment: 'rows of people', group: 'g1' });
    expect(items).toMatchObject({ defName: '', comment: 'listed' });
    expect(byKey(people.fields, 'Id')).toMatchObject({ defName: 'Key', comment: 'the key' });
    expect(byKey(people.fields, 'Name')).toMatchObject({ defName: '', comment: 'kept' });
  });

  test('with no table list the remark of the answer itself is split', () => {
    const [people, items] = make([]);
    expect(people).toMatchObject({ defName: 'Person', comment: 'who lives here' });
    expect(people.group).toBeUndefined();
    expect(items).toMatchObject({ defName: '', comment: '' });
  });

  test('a setting that does not split keeps the whole remark as the name', () => {
    const [people] = reverseEntities(body(), [], {
      url: '', flag: 'DEFAULT', remark: { split: false, separator: ';' },
    });
    expect(people).toMatchObject({ defName: 'Person;who lives here', comment: '' });
  });

  test.each([
    ['LOWCASE', 'people', 'id', 'name'],
    ['UPPERCASE', 'PEOPLE', 'ID', 'NAME'],
    ['DEFAULT', 'People', 'Id', 'Name'],
  ])('%s sets the case of the codes, and the index still finds its field', (flag, table, idKey, nameKey) => {
    const [people] = make([{ originDefKey: 'People' }], flag);
    expect(people.defKey).toBe(table);
    expect(people.fields.map(f => f.defKey).slice(0, 2)).toEqual([idKey, nameKey]);
    expect(people.indexes[0].fields[0].fieldDefKey).toBe(byKey(people.fields, nameKey).id);
  });

  test('a SQL Server default is taken out of its brackets, other databases keep theirs', () => {
    const data = body();
    data[0].fields[1].defaultValue = "('abc')";
    const given = { flag: 'DEFAULT', remark };
    const mssql = reverseEntities(data, [], { ...given, url: 'jdbc:sqlserver://host' });
    expect(byKey(mssql[0].fields, 'Name').defaultValue).toBe("'abc'");
    const other = reverseEntities(data, [], { ...given, url: 'jdbc:sqlite:file' });
    expect(byKey(other[0].fields, 'Name').defaultValue).toBe("('abc')");
  });

  test('an answer with no tables gives none, a table with no fields or indexes gives empty lists', () => {
    expect(reverseEntities([], [], { url: '', flag: 'DEFAULT', remark })).toEqual([]);
    const [bare] = reverseEntities([{ defKey: 'Bare' }], [], { url: '', flag: 'DEFAULT', remark });
    expect(bare).toMatchObject({ defKey: 'Bare', fields: [], indexes: [], type: 'P' });
  });
});
