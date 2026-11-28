// The eight "copy as SQL" items of a result's context menu, and what a click on one does: write
// the SQL of the rows, copy it, and say what the writer had to do that the user must know. A
// refused statement copies nothing and says only why.
import { useMemo, useRef } from 'react';
import { FormatMessage, Message } from 'components';
import { Copy } from '../../../lib/event_tool';
import { ROW_FORMS } from '../../../lib/sqlconsole/row_sql';
import { failureText } from './catalog/useCatalog';
import { catalogKeyFor, originOf, writeRows } from './rowSql';

const tr = (id, data) => FormatMessage.string({ id: `sqlConsole.rowSql.${id}`, data });

// these forms have no WHERE, so a WHERE that may match more rows is no concern of theirs
const NO_WHERE = ['insert', 'insertNoAuto', 'insertNoKey'];

const reasonOf = failure => (failure.code === 'NOT_FOUND' ? tr('notFound')
  : failureText(failure) || tr('unreadable'));

const notesOf = (form, { notes, failure }) => {
  const said = [];
  if (notes.unknown) {
    said.push(failure ? tr('unknown', { reason: reasonOf(failure) }) : tr('unknownNoCatalog'));
  } else if (notes.loose && !NO_WHERE.includes(form)) {
    said.push(tr('loose'));
  }
  notes.cut > 0 && said.push(tr('cut', { count: notes.cut }));
  notes.skipped.length > 0 && said.push(tr('skipped', { names: notes.skipped.join(', ') }));
  return said;
};

/**
 * @param {{item: Object, plan: Object, unit: number, at: number, count: number|null,
 *   catalogRef: {current: {target: Object|null, shell: Object}}}} props
 *   item: the `rows` item shown; unit, at, count: where it stands among the result sets of its
 *   unit (count null: the unit was cut short)
 * @returns {{rowMenu: Object[], onRowMenu: (form: string, indexes: number[]) => void}}
 */
const useRowMenu = ({
  item, plan, unit, at, count, catalogRef,
}) => {
  const origin = useMemo(() => originOf(plan, unit, at, count), [plan, unit, at, count]);
  const rowMenu = useMemo(() => ROW_FORMS.map(form => ({
    key: form, name: tr(`form.${form}`), icon: 'fa-files-o', disabled: !origin,
  })), [origin]);
  const pending = useRef(false);
  const onRowMenu = (form, indexes) => {
    if (!origin) {
      Message.warring({ title: tr('noTable') });
      return;
    }
    if (pending.current || indexes.length === 0) {
      return;
    }
    pending.current = true;
    const { target, shell } = catalogRef.current;
    writeRows(form, {
      origin,
      dialect: plan.dialect,
      columns: item.columns,
      rows: indexes.map(row => item.rows[row]),
    }, { key: catalogKeyFor(plan, target), shell }).then((written) => {
      pending.current = false;
      const { refused } = written;
      if (refused) {
        Message.warring({
          title: {
            noColumns: () => tr('refusedNoColumns'),
            noKey: () => tr('refusedNoKey'),
            partial: () => tr('refusedPartial', { names: refused.missing.join(', ') }),
          }[refused.reason](),
        });
        return;
      }
      Copy(written.text, tr('copied', { name: tr(`form.${form}`), count: indexes.length }));
      notesOf(form, written).forEach(title => Message.warring({ title }));
    }, () => {
      pending.current = false;
    });
  };
  return { rowMenu, onRowMenu };
};

export default useRowMenu;
