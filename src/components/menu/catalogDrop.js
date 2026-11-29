// A drag of tables of the database tree over the model tree. The rows that take a table accept
// it as a copy and are marked; every other row refuses it, so the browser shows that it cannot
// be dropped. The handlers return true when the drag was one, so the row's own handling of
// drags (the reorder by its grip) does not run for it.
import {separator} from '../../../profile';
import {isCatalogTablesDrag, readCatalogTablesDrag} from '../../lib/table_drag';
import {tableDropGroup, tableDropExpand} from '../../lib/table_drop';

/**
 * Made once: the rows are drawn by a function made once, so what changes is read through `read`.
 * @param {() => {groupType: string, onCatalogTablesDrop?: Function}} read
 * @param {(id: string) => void} markOver     the row marked as the one the drag is over
 * @param {(nodes: Array<{key: string, under: string}>) => void} expand   opens these nodes
 */
export const catalogDrop = (read, markOver, expand) => {
  // the row as the tree knows it: in subject-area mode one table sits in several groups
  const dropId = (key, parentKey) => `${key}${separator}${parentKey || ''}`;
  const targetOf = (menu, parentKey) => {
    const {groupType, onCatalogTablesDrop} = read();
    return onCatalogTablesDrop ? tableDropGroup(menu, parentKey, groupType) : null;
  };
  return {
    dropId,
    over: (e, menu, parentKey, key) => {
      if (!isCatalogTablesDrag(e.dataTransfer)) {
        return false;
      }
      const target = targetOf(menu, parentKey);
      if (target) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
      markOver(target ? dropId(key, parentKey) : '');
      e.stopPropagation();
      return true;
    },
    drop: (e, menu, parentKey, parentMenus) => {
      if (!isCatalogTablesDrag(e.dataTransfer)) {
        return false;
      }
      const target = targetOf(menu, parentKey);
      const drag = target && readCatalogTablesDrag(e.dataTransfer);
      markOver('');
      if (drag) {
        e.preventDefault();
        // the table is made when the handler says so (at once, or when its promise is kept),
        // and its row is shown then
        const open = made => made && expand(tableDropExpand(menu, parentMenus));
        const answer = read().onCatalogTablesDrop({...drag, group: target.group});
        answer && typeof answer.then === 'function' ? answer.then(open) : open(answer);
      }
      e.stopPropagation();
      return true;
    },
  };
};
