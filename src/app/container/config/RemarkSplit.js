import React, {useState} from 'react';
import { Input, Checkbox, Select, FormatMessage } from 'components';
import {getPrefix} from '../../../lib/prefixUtil';
import {
  remarkSetting, parseSeparator, buildSeparator, SEPARATOR_PRESETS,
} from '../../../lib/remark';

export default React.memo(({ prefix, dataSource, dataChange }) => {
  const setting = remarkSetting(dataSource);
  const [split, setSplit] = useState(setting.split);
  const [separator, setSeparator] = useState(setting.separator);
  // raw text, so typing and IME composition are not rewritten while the user is still on it
  const [customText, setCustomText] = useState(parseSeparator(setting.separator).custom);
  const parsed = parseSeparator(separator);
  const presetOf = c => SEPARATOR_PRESETS.find(p => Array.from(p.chars).includes(c));
  const joinValue = presetOf(parsed.join) ? Array.from(presetOf(parsed.join).chars)[0] : parsed.join;
  const apply = (next) => {
    setSeparator(next);
    dataChange && dataChange(next, 'profile.sql.remarkSeparator');
  };
  const onSplit = (e) => {
    setSplit(e.target.checked);
    dataChange && dataChange(e.target.checked, 'profile.sql.remarkSplit');
  };
  const onPreset = (key) => (e) => {
    const presets = e.target.checked ? parsed.presets.concat(key) : parsed.presets.filter(k => k !== key);
    const next = buildSeparator({ presets, custom: parsed.custom, join: joinValue });
    // a character typed into the box that a checkbox covers leaves the box with its checkbox
    setCustomText(parseSeparator(next).custom);
    apply(next);
  };
  const onCustom = (e) => {
    setCustomText(e.target.value);
    apply(buildSeparator({ presets: parsed.presets, custom: e.target.value, join: joinValue }));
  };
  const onJoin = (e) => {
    apply(buildSeparator({ presets: parsed.presets, custom: parsed.custom, join: e.target.value }));
  };
  const joinOptions = SEPARATOR_PRESETS.filter(p => parsed.presets.includes(p.key))
    .map(p => ({ value: Array.from(p.chars)[0], label: FormatMessage.string({id: `config.remarkSeparatorPreset.${p.key}`}) }))
    .concat(Array.from(parsed.custom).map(c => ({ value: c, label: c })));
  const currentPrefix = getPrefix(prefix);
  const label = (id) => <span
    className={`${currentPrefix}-form-item-label`}
    title={FormatMessage.string({id})}
  >
    <FormatMessage id={id}/>
  </span>;
  return <div className={`${currentPrefix}-setting-remark-split`}>
    <div className={`${currentPrefix}-form-item`}>
      {label('config.remarkSplitLabel')}
      <span className={`${currentPrefix}-form-item-component`}>
        <Checkbox checked={split} onChange={onSplit}>
          <FormatMessage id='config.remarkSplitTip'/>
        </Checkbox>
      </span>
    </div>
    <div className={`${currentPrefix}-form-item`}>
      {label('config.remarkSeparatorLabel')}
      <span className={`${currentPrefix}-form-item-component`}>
        <div className={`${currentPrefix}-setting-remark-split-separators`}>
          {SEPARATOR_PRESETS.map(p => (
            <Checkbox
              key={p.key}
              checked={parsed.presets.includes(p.key)}
              onChange={onPreset(p.key)}
            >
              {FormatMessage.string({id: `config.remarkSeparatorPreset.${p.key}`})}
            </Checkbox>
          ))}
          <span className={`${currentPrefix}-setting-remark-split-other`}>
            <FormatMessage id='config.remarkSeparatorOther'/>
            <Input
              value={customText}
              onChange={onCustom}
              placeholder={FormatMessage.string({id: 'config.remarkSeparatorOtherPlaceholder'})}
            />
          </span>
        </div>
      </span>
    </div>
    <div className={`${currentPrefix}-form-item`}>
      {label('config.remarkJoinLabel')}
      <span className={`${currentPrefix}-form-item-component`}>
        <Select
          allowClear={false}
          notAllowEmpty
          value={joinValue}
          onChange={onJoin}
        >
          {joinOptions.map(o => (
            <Select.Option key={o.value} value={o.value}>{o.label}</Select.Option>
          ))}
        </Select>
        <div className={`${currentPrefix}-setting-remark-split-tip`}>
          <FormatMessage id='config.remarkJoinTip'/>
        </div>
      </span>
    </div>
  </div>;
});
