import '../src/lib/Math';
import { _mergeDataSource } from '../src/lib/utils';

jest.mock('components', () => ({}), { virtual: true });

// What a dropped table does to a table of the same name already in the project: the merge the
// drop runs (through addToProject, in the worker, which passes three arguments) with the table
// read from the database.
const field = (id, defKey, extra = {}) => ({ id, defKey, defName: '', comment: '', type: 'VARCHAR', len: 20, ...extra });
const project = () => ({
  profile: {},
  entities: [{
    id: 'e1',
    defKey: 'orders',
    defName: 'My orders',
    comment: 'kept by hand',
    notes: { tags: [{ content: 'check' }] },
    fields: [
      field('f1', 'id', { type: 'INT', len: '', primaryKey: true }),
      field('f2', 'name', { defName: 'My name' }),
      field('f3', 'note', { defName: 'only in the model' }),
    ],
    indexes: [{ id: 'i1', defKey: 'ix_hand', fields: [{ id: 'if1', fieldDefKey: 'f2' }] }],
  }],
  viewGroups: [
    { id: 'g1', defKey: 'sales', refEntities: ['e1'], refViews: [], refDiagrams: [], refDicts: [] },
    { id: 'g2', defKey: 'stock', refEntities: [], refViews: [], refDiagrams: [], refDicts: [] },
  ],
});
const fromDatabase = () => ({
  id: 'new1',
  defKey: 'ORDERS',
  defName: 'Orders',
  comment: '',
  group: 'g2',
  fields: [
    field('n1', 'ID', { type: 'BIGINT', len: '', primaryKey: true }),
    field('n2', 'name', { len: 40 }),
    field('n3', 'created', { type: 'DATETIME', len: '' }),
  ],
  indexes: [{ id: 'ni1', defKey: 'ix_name', fields: [{ id: 'nif1', fieldDefKey: 'n2' }] }],
});

describe('a table dropped on a table of the same name', () => {
  const merged = () => _mergeDataSource(project(), { viewGroups: [] }, [fromDatabase()]);
  const orders = () => merged().entities[0];

  test('is the same table: one entity, with its id and the case of its code', () => {
    expect(merged().entities).toHaveLength(1);
    expect(orders()).toMatchObject({ id: 'e1', defKey: 'orders' });
  });

  test('takes what the database says for the fields it has, keeping their ids', () => {
    const byKey = key => orders().fields.find(f => f.defKey === key);
    expect(byKey('id')).toMatchObject({ id: 'f1', type: 'BIGINT' });
    expect(byKey('name')).toMatchObject({ id: 'f2', len: 40 });
  });

  test('adds the fields the database has and the model does not', () => {
    expect(orders().fields.map(f => f.defKey)).toContain('created');
  });

  test('keeps the fields only the model has', () => {
    expect(orders().fields.find(f => f.defKey === 'note')).toMatchObject({ id: 'f3', defName: 'only in the model' });
  });

  test('overwrites the name and the comment with the database\'s, empty ones included', () => {
    expect(orders()).toMatchObject({ defName: 'Orders', comment: '' });
  });

  test('keeps the notes of the table and the indexes made by hand, and adds the database\'s', () => {
    expect(orders().notes).toEqual({ tags: [{ content: 'check' }] });
    expect(orders().indexes.map(i => i.defKey).sort()).toEqual(['ix_hand', 'ix_name']);
  });

  test('keeps the groups it is in and joins the group it was dropped on', () => {
    const groups = merged().viewGroups;
    expect(groups.find(g => g.id === 'g1').refEntities).toEqual(['e1']);
    expect(groups.find(g => g.id === 'g2').refEntities).toEqual(['e1']);
  });

  test('leaves no helper properties on the table', () => {
    expect(Object.keys(orders())).not.toEqual(expect.arrayContaining(['old', 'isNew', 'group']));
  });
});
