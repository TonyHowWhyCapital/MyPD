import React, { useState } from 'react';

import {
  Icon, Tooltip, Checkbox, MultipleSelect, Button, openModal, FormatMessage,
} from 'components';
import {
  shownTerms, fieldTerms, splitList, GLOSSARY_KEY, GLOSSARY_IGNORE_KEY,
} from '../../../lib/glossary';
import './style/index.less';

const viaText = via => via.map(v => FormatMessage.string({ id: `glossary.via.${v}` })).join('、');

const reasonText = (item) => {
  const parts = [];
  if (item.manual) {
    parts.push(FormatMessage.string({ id: 'glossary.column.manualLink' }));
  }
  if (item.auto) {
    parts.push(FormatMessage.string({ id: 'glossary.column.autoVia', data: { via: viaText(item.via) } }));
  }
  return parts.join('，');
};

const TermTip = ({ term, item, prefix }) => (
  <div className={`${prefix}-glossary-tip`}>
    <div>
      <b>{term.defName}</b>
      {splitList(term.english).length > 0 && <span> {term.english}</span>}
    </div>
    {term.definition && <div className={`${prefix}-glossary-tip-definition`}>{term.definition}</div>}
    <div>
      {FormatMessage.string({ id: `glossary.status.${term.status || 'draft'}` })}
      {' · '}
      {reasonText(item)}
    </div>
  </div>
);

export const GlossaryCell = ({
  f, matcher, currentPrefix, reading, openTerm, onEdit,
}) => {
  const items = shownTerms(f, matcher);
  return <div className={`${currentPrefix}-glossary-cell`}>
    <div className={`${currentPrefix}-glossary-cell-chips`}>
      {items.map((item) => {
        const term = matcher.byId.get(item.termId);
        return <Tooltip
          key={item.termId}
          force
          placement='top'
          mouseEnterDelay={0.3}
          title={<TermTip term={term} item={item} prefix={currentPrefix}/>}>
          <span
            className={`${currentPrefix}-glossary-cell-chip${item.manual ? '' : ' auto'}${term.status === 'retired' ? ' retired' : ''}`}
            onClick={(e) => {
              e.stopPropagation();
              openTerm && openTerm(term.id, 'term');
            }}
          >
            {term.defName}
          </span>
        </Tooltip>;
      })}
    </div>
    {!reading && <span
      className={`${currentPrefix}-glossary-cell-edit`}
      title={FormatMessage.string({ id: 'glossary.column.edit' })}
      onClick={onEdit}
    >
      <Icon type={items.length > 0 ? 'fa-pencil' : 'fa-plus'}/>
    </span>}
  </div>;
};

const FieldTermsEditor = ({
  prefix, f, matcher, terms, onChange,
}) => {
  const [refs, setRefs] = useState(() => (f[GLOSSARY_KEY] || []).filter(id => matcher.ids.has(id)));
  const [ignore, setIgnore] = useState(f[GLOSSARY_IGNORE_KEY] || []);
  // the matches do not depend on the manual links, so the list is not recomputed when they change
  const [autos] = useState(() => fieldTerms({ ...f, [GLOSSARY_KEY]: [] }, matcher));
  const change = (nextRefs, nextIgnore) => {
    setRefs(nextRefs);
    setIgnore(nextIgnore);
    onChange({ refs: nextRefs, ignore: nextIgnore });
  };
  const toggle = (id, excluded) => change(refs,
    excluded ? [...new Set(ignore.concat(id))] : ignore.filter(i => i !== id));
  return <div className={`${prefix}-glossary-editor`}>
    <div className={`${prefix}-glossary-editor-title`}>
      <FormatMessage id='glossary.column.autoMatches'/>
    </div>
    {autos.length === 0 && <div className={`${prefix}-glossary-empty`}>
      <FormatMessage id='glossary.column.noAuto'/>
    </div>}
    {autos.map((item) => {
      const term = matcher.byId.get(item.termId);
      const excluded = ignore.includes(item.termId);
      return <div key={item.termId} className={`${prefix}-glossary-editor-row`}>
        <span className={`${prefix}-glossary-editor-name`}>
          <span className={`${prefix}-glossary-cell-chip auto`}>{term.defName}</span>
          <span className={`${prefix}-glossary-editor-via`}>
            {FormatMessage.string({ id: 'glossary.column.autoVia', data: { via: viaText(item.via) } })}
          </span>
        </span>
        <span className={`${prefix}-glossary-editor-exclude`}>
          <Checkbox checked={excluded} onChange={e => toggle(item.termId, e.target.checked)}/>
          <FormatMessage id='glossary.column.exclude'/>
        </span>
      </div>;
    })}
    <div className={`${prefix}-glossary-editor-title`}>
      <FormatMessage id='glossary.column.manual'/>
    </div>
    <MultipleSelect checkValue={refs} onChange={values => change(values, ignore)}>
      {terms.map(t => (
        <MultipleSelect.Option key={t.id} value={t.id}>
          {t.status === 'retired'
            ? `${t.defName} (${FormatMessage.string({ id: 'glossary.status.retired' })})` : t.defName}
        </MultipleSelect.Option>
      ))}
    </MultipleSelect>
  </div>;
};

// -> opens the editor of the links of one field; `apply(name, value)` writes a property of it
export const openFieldTermsEditor = ({
  f, matcher, terms, prefix, apply,
}) => {
  let result = {
    refs: (f[GLOSSARY_KEY] || []).filter(id => matcher.ids.has(id)),
    ignore: f[GLOSSARY_IGNORE_KEY] || [],
  };
  const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
  const modal = openModal(<FieldTermsEditor
    prefix={prefix}
    f={f}
    matcher={matcher}
    terms={terms}
    onChange={(next) => {
      result = next;
    }}
  />, {
    title: FormatMessage.string({ id: 'glossary.column.edit' }),
    bodyStyle: { width: 520 },
    buttons: [
      <Button
        type='primary'
        key='ok'
        onClick={() => {
        if (!same(result.refs, f[GLOSSARY_KEY] || [])) {
          apply(GLOSSARY_KEY, result.refs);
        }
        if (!same(result.ignore, f[GLOSSARY_IGNORE_KEY] || [])) {
          apply(GLOSSARY_IGNORE_KEY, result.ignore);
        }
        modal.close();
      }}>
        <FormatMessage id='button.ok'/>
      </Button>,
      <Button key='cancel' onClick={() => modal.close()}>
        <FormatMessage id='button.cancel'/>
      </Button>,
    ],
  });
};
