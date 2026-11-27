import React, { useState } from 'react';
import { Button, FormatMessage, Input, Message, Select, openModal } from 'components';
import { validateGroupName, validateProjectName } from '../../../lib/project_explorer';
import { fileExists } from '../../../lib/middle';

const t = (id, data) => FormatMessage.string({ id: `projectExplorer.${id}`, data });

const NameForm = ({ label, initial, onChange, onEnter }) => {
  const [value, setValue] = useState(initial);
  return <div>
    <div style={{ marginBottom: 6 }}>{label}</div>
    <Input
      style={{ width: '100%' }}
      value={value}
      onKeyDown={(e) => { if (e.key === 'Enter') onEnter(); }}
      onChange={(e) => { setValue(e.target.value); onChange(e.target.value); }}
    />
  </div>;
};

// `id` is the group being renamed, '' for a new one. Calls `done(name)` with a valid name.
export const askGroupName = (state, id, initial, title, done) => {
  let modal;
  let name = initial;
  const ok = () => {
    const problem = validateGroupName(state, id, name);
    if (problem) {
      Message.error({ title: t(problem === 'empty' ? 'nameEmpty' : 'nameRepeat') });
      return;
    }
    modal && modal.close();
    done(name.trim());
  };
  modal = openModal(<NameForm label={t('groupName')} initial={initial} onChange={(v) => { name = v; }} onEnter={ok} />, {
    title,
    small: true,
    buttons: [
      <Button type='primary' key='ok' onClick={ok}><FormatMessage id='button.ok' /></Button>,
      <Button key='cancel' onClick={() => modal && modal.close()}><FormatMessage id='button.cancel' /></Button>,
    ],
  });
};

// `current` is the id of the group the project is in, '' for none. Calls `done(groupId)`.
export const askGroup = (groups, current, done) => {
  let modal;
  // Select reads its options from a flat list and treats '' as no choice
  const NONE = '__ungrouped';
  let picked = current || NONE;
  const ok = () => {
    modal && modal.close();
    done(picked === NONE ? '' : picked);
  };
  const options = [{ id: NONE, name: t('ungrouped') }].concat(groups);
  const Form = () => {
    const [value, setValue] = useState(picked);
    return <div>
      <div style={{ marginBottom: 6 }}>{t('moveLabel')}</div>
      <Select
        allowClear={false}
        notAllowEmpty
        value={value}
        onChange={(e) => { picked = e.target.value || NONE; setValue(picked); }}
      >
        {options.map(g => <Select.Option key={g.id} value={g.id}>{g.name}</Select.Option>)}
      </Select>
    </div>;
  };
  modal = openModal(<Form />, {
    title: t('moveTitle'),
    small: true,
    buttons: [
      <Button type='primary' key='ok' onClick={ok}><FormatMessage id='button.ok' /></Button>,
      <Button key='cancel' onClick={() => modal && modal.close()}><FormatMessage id='button.cancel' /></Button>,
    ],
  });
};

// `fileOf(name)` is the project file the name would give. Calls `done(name)` with a name that is a
// valid file name and does not hit another file; the unchanged name just closes the dialog.
export const askProjectName = (initial, fileOf, done) => {
  let modal;
  let name = initial;
  const ok = () => {
    const problem = validateProjectName(name);
    if (problem) {
      Message.error({ title: t(problem === 'empty' ? 'projectNameEmpty' : 'projectNameInvalid') });
      return;
    }
    if (name === initial) {
      modal && modal.close();
      return;
    }
    if (fileExists(fileOf(name))) {
      Message.error({ title: t('projectFileExists') });
      return;
    }
    modal && modal.close();
    done(name);
  };
  modal = openModal(<NameForm label={t('projectName')} initial={initial} onChange={(v) => { name = v; }} onEnter={ok} />, {
    title: t('renameProjectTitle'),
    small: true,
    buttons: [
      <Button type='primary' key='ok' onClick={ok}><FormatMessage id='button.ok' /></Button>,
      <Button key='cancel' onClick={() => modal && modal.close()}><FormatMessage id='button.cancel' /></Button>,
    ],
  });
};
