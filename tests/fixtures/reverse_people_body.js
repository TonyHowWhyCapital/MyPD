// The body of a DBReverseGetTableDDL answer, in the shape the jar writes it (the trailing
// attr1..attr9 and the *Name columns of a field left out), for a table 'People' and a table
// 'Order_Items', invented names.
const field = (rowNo, defKey, extra = {}) => ({
  rowNo, defKey, defName: null, comment: null, domain: '', type: 'VARCHAR', len: null, scale: null,
  primaryKey: false, notNull: false, autoIncrement: false, defaultValue: '', hideInGraph: false,
  refDict: '', ...extra,
});

module.exports = () => [{
  id: null, rowNo: 0, defKey: 'People', defName: 'Person;who lives here', comment: '', properties: {},
  fields: [
    field(1, 'Id', { type: 'INTEGER', primaryKey: true, autoIncrement: true, defName: 'Key;the key' }),
    field(2, 'Name', { len: 20, notNull: true, defaultValue: "'x'", comment: 'kept' }),
    field(3, 'Age', { type: 'INT', primaryKey: null, notNull: undefined }),
  ],
  indexes: [{
    defKey: 'ix_name', unique: false, defName: null, comment: '', id: null,
    fields: [{ ascOrDesc: null, id: null, fieldDefKey: 'NAME' }, { ascOrDesc: 'D', id: null, fieldDefKey: 'age' }],
  }],
}, {
  id: null, rowNo: 0, defKey: 'Order_Items', defName: null, comment: '', properties: {},
  fields: [field(1, 'Order_Id', { type: 'DECIMAL', len: 10, scale: 2 })],
  indexes: [],
}];
