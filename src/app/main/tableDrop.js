// What the model does with a table dropped on its tree from the database tree: ask when the table
// is there already, read it from the database as the wizard of 從資料庫導入 does, and add it to
// the project. The page lends what it owns (the project, the config, how a result enters the
// project, the cover with the bar of progress) so this file holds no state of the page.
import {Modal, Message, FormatMessage} from 'components';
import {reverseTables} from '../../lib/reverse_tables';
import {dropNames, missingNames} from '../../lib/table_drop';
import {showReverseError} from '../container/tools/dbreverseparse/reverseError';

const text = (id, data) => FormatMessage.string({id: `tableDrop.${id}`, data});
const fail = message => Modal.error({title: FormatMessage.string({id: 'optFail'}), message});
const same = (a, b) => `${a}`.toLowerCase() === `${b}`.toLowerCase();

// where the bar stands at each step: the reads take nearly all the time, one call of the engine
// per few tables, so they fill most of it
const STEPS = {
  read: ({done, total}) => [5 + (80 * done) / total, text('reading', {done, total})],
  domains: () => [88, text('domains')],
  adding: () => [95, text('adding')],
};

const doneTitle = (entities, updating) => {
  const updated = entities.filter(e => updating.some(n => same(n, e.defKey)));
  const added = entities.length - updated.length;
  if (entities.length === 1) {
    return text(updated.length ? 'updated' : 'added', {name: entities[0].defKey});
  }
  if (added === 0 || updated.length === 0) {
    return text(added ? 'addedMany' : 'updatedMany', {count: entities.length});
  }
  return text('mixed', {added, updated: updated.length});
};

/**
 * @param {Object} page
 * @param {() => Object} page.getDataSource
 * @param {() => Object} page.getConfig
 * @param {{current: boolean}} page.busy   true while a drop is being made: another is ignored
 * @param {(text: string) => {set: (percent: number, text: string) => void, close: () => void}}
 *   page.openProgress
 * @param {(entities: Object[], connKey: string, groups: Object[],
 *          options: {title: string, done: (made: boolean) => void,
 *                    loading: {open: () => void, close: () => void}}) => void} page.addToProject
 * @returns {(drop: {connKey: string, database: string, tables: Array<{name: string}>,
 *          group?: string|null}) => Promise<boolean>}   true when the tables are in the project
 */
export const createTableDrop = ({
  getDataSource, getConfig, busy, openProgress, addToProject,
}) => ({connKey, database, tables, group}) => {
  if (busy.current) {
    return Promise.resolve(false);
  }
  const dataSource = getDataSource();
  const conn = (dataSource?.dbConn || []).find(c => c.defKey === connKey);
  if (!conn) {
    fail(text('noConnection'));
    return Promise.resolve(false);
  }
  const names = [...new Set(tables.map(t => t.name))];
  const {updating, taken} = dropNames(dataSource, names);
  if (taken.length > 0) {
    fail(text('viewNamed', {names: taken.join(', ')}));
    return Promise.resolve(false);
  }
  busy.current = true;
  const finish = (made) => {
    busy.current = false;
    return made;
  };
  const read = () => {
    const progress = openProgress(text('reading', {done: 0, total: names.length}));
    return reverseTables({
      dataSource,
      config: getConfig(),
      conn,
      database,
      names,
      onDomainFail: () => Message.warring({title: FormatMessage.string({id: 'pdm.domainReadFail'})}),
      onProgress: p => progress.set(...STEPS[p.stage](p)),
    }).then((entities) => {
      const missing = missingNames(names, entities);
      const warn = () => missing.length > 0 && fail(text('notFound', {names: missing.join(', ')}));
      if (entities.length === 0) {
        progress.close();
        warn();
        return finish(false);
      }
      return new Promise((resolve) => {
        addToProject(entities.map(e => (group ? {...e, group} : e)), connKey, [], {
          title: doneTitle(entities, updating),
          done: resolve,
          loading: {open: () => progress.set(...STEPS.adding()), close: progress.close},
        });
      }).then((made) => {
        warn();
        return finish(made);
      });
    }, (err) => {
      progress.close();
      showReverseError(err.message);
      return finish(false);
    }).catch((err) => {
      // whatever else went wrong must not leave the drop busy for good
      progress.close();
      fail(err?.message || `${err}`);
      return finish(false);
    });
  };
  if (updating.length === 0) {
    return read();
  }
  return new Promise((resolve) => {
    Modal.confirm({
      title: text('confirmTitle'),
      message: text('confirmMessage', {names: updating.join(', ')}),
      onOk: () => resolve(read()),
      onCancel: () => resolve(finish(false)),
    });
  });
};
