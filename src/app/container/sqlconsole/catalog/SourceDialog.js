// The definition of one object, read-only, in a dialog. openModal with plain: true: nothing can
// be typed here, so the close guard does not count it (a drawer would always count).
//
// Content: the text in CodeHighlight with a Copy button, a line above it when the text was
// assembled from the catalog and not read from the database, and one when it was cut at the limit.
// While it loads: a spinner and Cancel. When it failed: the message and Retry.
//
// It loads through the store (the source lane), so a second opening of the same definition is
// instant. Closing the dialog while it loads cancels nothing: the answer lands in the store for
// next time. Two dialogs of two objects can be open; the lane reads them one after the other.

import React, { useEffect } from 'react';
import {
  Button, CodeHighlight, FormatMessage, Icon, openModal,
} from 'components';
import { getPrefix } from '../../../../lib/prefixUtil';
import { Copy } from '../../../../lib/event_tool';
import { CANCELLED, objectId, refLabel } from '../../../../lib/sqlconsole/catalog/model';
import { NODE_ICONS } from '../../../../lib/sqlconsole/catalog/kinds';
import { ask } from '../../../../lib/sqlconsole/catalog/store';
import { failureText, useCatalogView } from './useCatalog';

const tr = (id, data) => FormatMessage.string({ id: `sqlConsole.catalog.${id}`, data });

/**
 * @param {{targetKey: string, object: import('../../../../lib/sqlconsole/catalog/model').ObjectRef,
 *   shell: Object}} props
 */
export const SourceBody = ({ targetKey, object, shell }) => {
  const base = `${getPrefix()}-sqlconsole-catalog-source`;
  const current = useCatalogView(targetKey);
  const load = (current && current.sources.get(objectId(object))) || { status: 'idle' };
  const request = { type: 'source', ref: object };
  // a refresh of the catalog forgets what was read: the open dialog reads it again
  useEffect(() => {
    load.status === 'idle' && current && ask(targetKey, request, shell);
  }, [load.status, !!current]);
  const link = (id, run) => <a className={`${base}-link`} onClick={run}>{tr(`note.${id}`)}</a>;
  if (!current) {
    // the last tab of that database closed, or the project changed: nothing will answer
    return <div className={`${base} ${base}-wait`}>
      <Icon type={NODE_ICONS.failed}/>
      <span className={`${base}-message`}>{tr('source.gone')}</span>
    </div>;
  }
  if (load.status === 'ready') {
    const { value } = load;
    return <div className={base}>
      <div className={`${base}-head`}>
        <span className={`${base}-notes`}>
          {value.origin === 'assembled' && <span>{tr('source.assembled')}</span>}
          {value.truncated && <span>{tr('source.truncated', {
            shown: value.text.length, length: value.length === null ? '?' : value.length,
          })}</span>}
        </span>
        <Button onClick={() => Copy(value.text, tr('copied'))}>{tr('source.copy')}</Button>
      </div>
      <CodeHighlight data={value.text} style={{ flex: '1 1 0', minHeight: 0 }}/>
    </div>;
  }
  if (load.status === 'failed') {
    const cancelled = load.failure.code === CANCELLED;
    return <div className={`${base} ${base}-wait`}>
      <Icon type={NODE_ICONS.failed}/>
      <span className={`${base}-message`}>
        {cancelled ? tr('note.cancelled') : tr('note.failed', { message: failureText(load.failure) })}
      </span>
      {link('retry', () => ask(targetKey, { type: 'retry', request }, shell))}
    </div>;
  }
  return <div className={`${base} ${base}-wait`}>
    <Icon type={NODE_ICONS.loading}/>
    <span>{tr('note.loading')}</span>
    {link('cancel', () => ask(targetKey, { type: 'cancel', lane: 'source' }, shell))}
  </div>;
};

/**
 * @param {string} key                 the target key
 * @param {import('../../../../lib/sqlconsole/catalog/model').ObjectRef} object
 * @param {import('../../../../lib/sqlconsole/catalog/read').Shell} shell
 * @returns {{close: () => void}}
 */
export const openSourceDialog = (key, object, shell) => {
  ask(key, { type: 'source', ref: object }, shell);
  return openModal(<SourceBody targetKey={key} object={object} shell={shell}/>, {
    plain: true,
    title: refLabel(object),
    bodyStyle: { width: '70vw', height: '70vh' },
    // the dialog is a block of that height until the user resizes it: the text gets what the
    // header leaves, and goes on getting it after a resize
    contentStyle: { height: 'calc(100% - 43px)', boxSizing: 'border-box' },
  });
};
