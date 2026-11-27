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

// Leaves the current project for the one in `path`. A project that is open is replaced by closing it
// first, because the workspace keeps tabs, caches and version lists of the project it was mounted for.
export const switchProject = ({ path, dataSource, saveProject, close, open }) => {
  if (!fileExists(path)) {
    Message.error({ title: t('fileMissing', { path }) });
    return;
  }
  const go = () => {
    stayInExplorer = true;
    close();
    open(FormatMessage.string({ id: 'readProject' }), path);
  };
  if (!validateNeedSave(dataSource)) {
    go();
    return;
  }
  let modal;
  const done = (fn) => () => {
    modal && modal.close();
    fn();
  };
  modal = openModal(<span>{t('switchUnsaved')}</span>, {
    small: true,
    status: 'warring',
    title: t('switchTitle'),
    buttons: [
      <Button
        type='primary'
        key='save'
        onClick={done(() => saveProject(false, (failed) => { if (!failed) go(); }))}
      >{t('saveAndSwitch')}</Button>,
      <Button key='discard' onClick={done(go)}>{t('switchWithout')}</Button>,
      <Button key='cancel' onClick={done(() => {})}><FormatMessage id='button.cancel' /></Button>,
    ],
  });
};
