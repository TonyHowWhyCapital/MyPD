import React, { useState } from 'react';
import { Button, FormatMessage, Input, Message, Select, openModal } from 'components';
import { validateGroupName } from '../../../lib/project_explorer';

const t = (id, data) => FormatMessage.string({ id: `projectExplorer.${id}`, data });

const GroupNameForm = ({ initial, onChange, onEnter }) => {
  const [value, setValue] = useState(initial);
  return <div>
    <div style={{ marginBottom: 6 }}>{t('groupName')}</div>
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
  modal = openModal(<GroupNameForm initial={initial} onChange={(v) => { name = v; }} onEnter={ok} />, {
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
