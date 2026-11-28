import React from 'react';
import { Button, FormatMessage, Message, openModal } from 'components';
import { fileExists } from '../../../lib/middle';
import { validateNeedSave } from '../../../lib/datasource_util';

const t = (id, data) => FormatMessage.string({ id: `projectExplorer.${id}`, data });

// A switch remounts the workspace; the new one opens on the explorer it was started from.
let stayInExplorer = false;
export const takeStayInExplorer = () => {
  const stay = stayInExplorer;
  stayInExplorer = false;
  return stay;
};

// Reopens the workspace on `path`. The workspace keeps tabs, caches and version lists of the project
// it was mounted for, so the project that is open is closed first.
export const reopenProject = ({ path, close, open }) => {
  stayInExplorer = true;
  close();
  open(FormatMessage.string({ id: 'readProject' }), path);
};

// Runs `go` once the project that is open has no unsaved changes: at once when it has none, else
// after asking to save, to go on without saving, or to cancel.
export const afterUnsavedChoice = ({ dataSource, saveProject, titleId, textId, saveId, withoutId }, go) => {
  if (!validateNeedSave(dataSource)) {
    go();
    return;
  }
  let modal;
  const done = (fn) => () => {
    modal && modal.close();
    fn();
  };
  modal = openModal(<span>{t(textId)}</span>, {
    small: true,
    plain: true,
    status: 'warring',
    title: t(titleId),
    buttons: [
      <Button
        type='primary'
        key='save'
        onClick={done(() => saveProject(false, (failed) => { if (!failed) go(); }))}
      >{t(saveId)}</Button>,
      <Button key='discard' onClick={done(go)}>{t(withoutId)}</Button>,
      <Button key='cancel' onClick={done(() => {})}><FormatMessage id='button.cancel' /></Button>,
    ],
  });
};

// Leaves the current project for the one in `path`.
export const switchProject = ({ path, dataSource, saveProject, close, open }) => {
  if (!fileExists(path)) {
    Message.error({ title: t('fileMissing', { path }) });
    return;
  }
  afterUnsavedChoice({
    dataSource, saveProject, titleId: 'switchTitle', textId: 'switchUnsaved', saveId: 'saveAndSwitch', withoutId: 'switchWithout',
  }, () => reopenProject({ path, close, open }));
};
