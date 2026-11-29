// What the reverse engine's answer for a list of tables becomes: the entities the model takes.
// One place for both ways in, the wizard of 從資料庫導入 and the drop of a table on the model
// tree. No dom or react imports.
import './Math';
import { namedByRemark } from './remark';
import { cleanReverseDefaults } from './reverse_default';

const FOLDS = {
  LOWCASE: text => text?.toLocaleLowerCase(),
  UPPERCASE: text => text?.toLocaleUpperCase(),
};

// the remark comes from the table list when the table has an entry there that names one, from
// the answer itself otherwise (a drop has no list)
const remarkOf = (table, entity) => (table && 'defName' in table ? table : entity);

/**
 * @param {Object[]} body        the `body` of a successful DBReverseGetTableDDL
 * @param {Array<{originDefKey: string, defName?: string, comment?: string, group?: string}>} tables
 *   what was asked for, found again by `originDefKey` (the name as the database has it)
 * @param {{url: string, flag: string, remark: {split: boolean, separator: string}}} options
 *   `flag` LOWCASE or UPPERCASE changes the case of every code, anything else keeps the
 *   database's; `remark` is the project's remark setting (lib/remark.js)
 * @returns {Object[]} one entity per element of `body`, with new ids for the entity, its
 *   fields and its indexes, `type: 'P'`, and an index field pointing at a field's id
 */
export const reverseEntities = (body, tables, { url, flag, remark }) => {
  const fold = FOLDS[flag] || (text => text);
  return cleanReverseDefaults(body, url).map((d) => {
    const table = tables.find(t => t.originDefKey === d.defKey);
    const fields = (d.fields || []).map(f => ({
      ...f,
      ...(FOLDS[flag] ? { defKey: fold(f.defKey) } : {}),
      ...namedByRemark(f, remark),
      id: Math.uuid(),
      primaryKey: !!f.primaryKey,
      notNull: !!f.notNull,
    }));
    return {
      ...d,
      ...namedByRemark(remarkOf(table, d), remark),
      group: table?.group,
      defKey: fold(d.defKey),
      type: 'P',
      id: Math.uuid(),
      fields,
      indexes: (d.indexes || []).map(i => ({
        ...i,
        id: Math.uuid(),
        fields: (i.fields || []).map(f => ({
          ...f,
          fieldDefKey: fields.find(field => field.defKey.toLocaleLowerCase()
            === f.fieldDefKey.toLocaleLowerCase())?.id || f.fieldDefKey,
          id: Math.uuid(),
        })),
      })),
    };
  });
};
