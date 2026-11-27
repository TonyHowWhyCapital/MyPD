import React, { useState, useEffect, useMemo, useRef } from 'react';

import {
  Input, Text, Select, MultipleSelect, Button, Icon, Modal, FormatMessage, Upload, Download,
  Message,
} from 'components';
import { getPrefix } from '../../../lib/prefixUtil';
import {
  emptyTerm, TERM_STATUS, aliasesOf, buildMatcher, termUsage, termsOf, validateTermName,
  uniqueTermName, addTerm, deleteTerms, touchTerm,
} from '../../../lib/glossary';
import SharedBar from './SharedBar';
import { readTable } from '../../../lib/xlsx_read';
import { importTerms, templateMatrix } from '../../../lib/glossary_import';
import { toXlsx } from '../../../lib/grid_export';
import './style/index.less';

const noTerms = [];
const TEXT_FIELDS = ['english', 'synonyms', 'definition', 'examples', 'source'];
const LIST_FIELDS = ['english', 'synonyms'];

const viaText = via => via.map(v => FormatMessage.string({ id: `glossary.via.${v}` })).join('、');

const linkText = (item) => {
  const parts = [];
  if (item.manual) {
    parts.push(FormatMessage.string({ id: 'glossary.usage.manual' }));
  }
  if (item.auto) {
    parts.push(FormatMessage.string({ id: 'glossary.usage.auto', data: { via: viaText(item.via) } }));
  }
  return parts.join('，');
};

const Row = ({ label, hint, error, children, prefix }) => (
  <div className={`${prefix}-glossary-row`}>
    <div className={`${prefix}-glossary-row-label`}>
      {label}
      {hint && <div className={`${prefix}-glossary-row-hint`}>{hint}</div>}
    </div>
    <div className={`${prefix}-glossary-row-control`}>
      {children}
      {error && <div className={`${prefix}-glossary-row-error`}>{error}</div>}
    </div>
  </div>
);

const TermForm = ({
  term, terms, groups, usageRows, prefix, onChange, onSelect, openField, linked,
}) => {
  const [draft, setDraft] = useState(term);
  useEffect(() => {
    setDraft(term);
  }, [term]);
  const nameError = validateTermName(terms, term.id, draft.defName);
  const edit = name => (e) => {
    const value = e.target.value;
    setDraft(pre => ({ ...pre, [name]: value }));
  };
  const commit = (name) => {
    if (draft[name] === term[name]) {
      return;
    }
    if (name === 'defName') {
      if (!nameError) {
        onChange({ defName: draft.defName.trim() });
      }
      return;
    }
    onChange({ [name]: draft[name] });
  };
  const names = new Map(terms.map(t => [t.id, t.defName]));
  const related = (term.related || []).filter(id => names.has(id));
  const hasUsage = usageRows.length > 0;
  return <div className={`${prefix}-glossary-form`}>
    <Row
      prefix={prefix}
      label={FormatMessage.string({ id: 'glossary.field.defName' })}
      error={nameError
      ? FormatMessage.string({ id: nameError === 'empty' ? 'glossary.nameEmpty' : 'glossary.nameRepeat' })
      : ''}>
      <div onBlur={() => commit('defName')}>
        <Input value={draft.defName} onChange={edit('defName')} keepSpaces/>
      </div>
    </Row>
    {TEXT_FIELDS.map(name => (
      <Row
        key={name}
        prefix={prefix}
        label={FormatMessage.string({ id: `glossary.field.${name}` })}
        hint={LIST_FIELDS.includes(name) ? FormatMessage.string({ id: 'glossary.listHint' }) : ''}
      >
        <div onBlur={() => commit(name)}>
          {name === 'definition' || name === 'examples'
            ? <Text rows={3} value={draft[name] || ''} onChange={edit(name)}/>
            : <Input value={draft[name] || ''} onChange={edit(name)} keepSpaces/>}
        </div>
      </Row>
    ))}
    <Row prefix={prefix} label={FormatMessage.string({ id: 'glossary.field.status' })}>
      <Select
        notAllowEmpty
        value={term.status || 'draft'}
        onChange={e => onChange({ status: e.target.value })}
      >
        {TERM_STATUS.map(s => (
          <Select.Option key={s} value={s}>
            {FormatMessage.string({ id: `glossary.status.${s}` })}
          </Select.Option>
        ))}
      </Select>
    </Row>
    <Row
      prefix={prefix}
      label={FormatMessage.string({ id: 'glossary.field.scope' })}
      hint={linked || term.shared ? '' : FormatMessage.string({ id: 'glossary.scope.hint' })}
    >
      <Select
        notAllowEmpty
        disable={!linked && !term.shared}
        value={term.shared ? 'shared' : 'project'}
        onChange={e => onChange({ shared: e.target.value === 'shared' })}
      >
        {['project', 'shared'].map(s => (
          <Select.Option key={s} value={s}>
            {FormatMessage.string({ id: `glossary.scope.${s}` })}
          </Select.Option>
        ))}
      </Select>
    </Row>
    <Row prefix={prefix} label={FormatMessage.string({ id: 'glossary.field.groups' })}>
      <MultipleSelect
        checkValue={(term.groups || []).filter(g => groups.some(v => v.id === g))}
        onChange={values => onChange({ groups: values })}
      >
        {groups.map(g => (
          <MultipleSelect.Option key={g.id} value={g.id}>
            {g.defName || g.defKey}
          </MultipleSelect.Option>
        ))}
      </MultipleSelect>
    </Row>
    <Row prefix={prefix} label={FormatMessage.string({ id: 'glossary.field.related' })}>
      <MultipleSelect
        checkValue={related}
        onChange={values => onChange({ related: values })}
      >
        {terms.filter(t => t.id !== term.id).map(t => (
          <MultipleSelect.Option key={t.id} value={t.id}>{t.defName}</MultipleSelect.Option>
        ))}
      </MultipleSelect>
      <div className={`${prefix}-glossary-chips`}>
        {related.map(id => (
          <span key={id} className={`${prefix}-glossary-chip`} onClick={() => onSelect(id)}>
            {names.get(id)}
          </span>
        ))}
      </div>
    </Row>
    <div className={`${prefix}-glossary-usage`}>
      <div className={`${prefix}-glossary-usage-title`}>
        <Icon type='fa-table'/>
        <FormatMessage id='glossary.usage.title'/>
        <span>({usageRows.length})</span>
      </div>
      {hasUsage ? <table>
        <thead>
          <tr>
            <th><FormatMessage id='glossary.usage.entity'/></th>
            <th><FormatMessage id='glossary.usage.field'/></th>
            <th><FormatMessage id='glossary.usage.link'/></th>
          </tr>
        </thead>
        <tbody>
          {usageRows.map(r => (
            <tr key={`${r.entityId}-${r.fieldId}`} onClick={() => openField(r)}>
              <td>{r.entityDefKey}{r.entityDefName ? `[${r.entityDefName}]` : ''}</td>
              <td>{r.fieldDefKey}{r.fieldDefName ? `[${r.fieldDefName}]` : ''}</td>
              <td>{linkText(r)}</td>
            </tr>
          ))}
        </tbody>
      </table> : <div className={`${prefix}-glossary-empty`}><FormatMessage id='glossary.usage.empty'/></div>}
    </div>
  </div>;
};

export default React.memo(({
  prefix, dataSource, getDataSource, updateDataSource, param, hasRender, hasDestory, openField,
  projectPath,
}) => {
  const currentPrefix = getPrefix(prefix);
  const glossary = dataSource?.glossary;
  const terms = useMemo(() => glossary || noTerms, [glossary]);
  const [selectedId, setSelectedId] = useState(param?.defKey || '');
  const [search, setSearch] = useState('');
  const [scopeFilter, setScopeFilter] = useState('all');
  const listRef = useRef(null);
  const matcher = useMemo(() => buildMatcher(terms), [terms]);
  const usage = useMemo(() => termUsage(dataSource, matcher),
    [dataSource?.entities, dataSource?.logicEntities, matcher]);
  useEffect(() => {
    hasRender && hasRender({
      twinkle: (id) => {
        setSearch('');
        setSelectedId(id);
      },
    });
    return () => {
      hasDestory && hasDestory();
    };
  }, []);
  useEffect(() => {
    const row = listRef.current?.querySelector(`[data-term="${selectedId}"]`);
    row?.scrollIntoView && row.scrollIntoView({ block: 'nearest' });
  }, [selectedId, terms]);
  const latest = () => (getDataSource ? getDataSource() : dataSource);
  const patchTerm = id => (patch) => {
    const ds = latest();
    updateDataSource({
      ...ds,
      glossary: termsOf(ds).map(t => (t.id === id ? touchTerm(t, { ...t, ...patch }) : t)),
    });
  };
  const add = () => {
    const ds = latest();
    const term = {
      ...emptyTerm(),
      defName: uniqueTermName(termsOf(ds), FormatMessage.string({ id: 'glossary.newName' })),
    };
    updateDataSource(addTerm(ds, term));
    setSearch('');
    setSelectedId(term.id);
  };
  const remove = () => {
    const sharedTerm = terms.find(t => t.id === selectedId)?.shared;
    Modal.confirm({
      title: FormatMessage.string({ id: 'deleteConfirmTitle' }),
      message: FormatMessage.string({
        id: sharedTerm ? 'glossary.deleteSharedConfirm' : 'glossary.deleteConfirm',
        data: { count: 1 },
      }),
      onOk: () => {
        updateDataSource(deleteTerms(latest(), [selectedId]));
        setSelectedId('');
      },
    });
  };
  const noteText = ({ code, row, name }) => {
    if (code === 'emptyName' || code === 'duplicate' || code === 'unchanged') {
      return FormatMessage.string({
        id: 'glossary.import.skipped',
        data: { row, reason: FormatMessage.string({ id: `glossary.import.${code}` }) },
      });
    }
    return FormatMessage.string({ id: `glossary.import.${code}`, data: { row, name } });
  };
  const showSummary = (result) => {
    const modal = Modal.info({
      title: FormatMessage.string({ id: 'glossary.import.title' }),
      bodyStyle: { width: 520 },
      message: <div style={{ maxHeight: 320, overflow: 'auto' }}>
        <div>
          <b>{FormatMessage.string({ id: 'glossary.import.summary', data: result })}</b>
        </div>
        {result.notes.map((n, i) => <div key={i}>{noteText(n)}</div>)}
      </div>,
      buttons: [
        <Button type='primary' key='close' onClick={() => modal.close()}>
          <FormatMessage id='glossary.import.close'/>
        </Button>,
      ],
    });
  };
  const failure = message => Modal.error({
    title: FormatMessage.string({ id: 'glossary.import.title' }),
    message,
  });
  const importFile = () => {
    Upload('.xlsx,.csv', (file) => {
      const reader = new FileReader();
      reader.onerror = () => failure(FormatMessage.string({
        id: 'glossary.import.failed', data: { message: file.name },
      }));
      reader.onload = (event) => {
        let result;
        try {
          result = importTerms(readTable(new Uint8Array(event.target.result), file.name), latest());
        } catch (err) {
          failure(FormatMessage.string({ id: 'glossary.import.failed', data: { message: err.message } }));
          return;
        }
        if (result.error) {
          failure(FormatMessage.string({ id: 'glossary.import.noHeader' }));
          return;
        }
        updateDataSource({ ...latest(), glossary: result.glossary });
        showSummary(result);
      };
      reader.readAsArrayBuffer(file);
    }, () => true, false);
  };
  const downloadTemplate = () => {
    const name = FormatMessage.string({ id: 'glossary.import.templateName' });
    const matrix = templateMatrix(c => FormatMessage.string({ id: `glossary.field.${c}` }));
    Download([toXlsx(matrix, name)],
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `${name}.xlsx`);
    Message.success({ title: FormatMessage.string({ id: 'glossary.import.saved' }) });
  };
  const keyword = search.trim().toLowerCase();
  const matches = t => aliasesOf(t).some(a => a.toLowerCase().includes(keyword))
    || (t.definition || '').toLowerCase().includes(keyword);
  const inScope = t => scopeFilter === 'all' || !!t.shared === (scopeFilter === 'shared');
  const shown = terms.filter(t => inScope(t) && (!keyword || matches(t)));
  const current = terms.find(t => t.id === selectedId);
  return <div className={`${currentPrefix}-glossary`}>
    <SharedBar
      prefix={currentPrefix}
      link={dataSource?.glossaryLink}
      projectName={dataSource?.name}
      projectPath={projectPath}
      latest={latest}
      updateDataSource={updateDataSource}
    />
    <div className={`${currentPrefix}-glossary-body`}>
      <div className={`${currentPrefix}-glossary-left`}>
        <div className={`${currentPrefix}-glossary-search`}>
          <Input
            value={search}
            placeholder={FormatMessage.string({ id: 'glossary.search' })}
            onChange={e => setSearch(e.target.value)}
            keepSpaces
          />
        </div>
        <div className={`${currentPrefix}-glossary-buttons`}>
          <Button type='primary' onClick={add}><FormatMessage id='glossary.add'/></Button>
          <Button disable={!current} onClick={remove}><FormatMessage id='glossary.delete'/></Button>
          <Button onClick={importFile}><FormatMessage id='glossary.importExcel'/></Button>
          <Button onClick={downloadTemplate}><FormatMessage id='glossary.template'/></Button>
        </div>
        <div className={`${currentPrefix}-glossary-filter`}>
          {['all', 'shared', 'project'].map(f => (
            <span
              key={f}
              className={scopeFilter === f ? 'active' : ''}
              onClick={() => setScopeFilter(f)}
            >
              {FormatMessage.string({ id: `glossary.filter.${f}` })}
            </span>
          ))}
        </div>
        <div className={`${currentPrefix}-glossary-count`}>
          <FormatMessage id='glossary.count' data={{ count: terms.length }}/>
        </div>
        <div className={`${currentPrefix}-glossary-list`} ref={listRef}>
          {terms.length === 0 && <div className={`${currentPrefix}-glossary-empty`}>
            <FormatMessage id='glossary.empty'/>
          </div>}
          {terms.length > 0 && shown.length === 0 && <div className={`${currentPrefix}-glossary-empty`}>
            <FormatMessage id='glossary.noMatch'/>
          </div>}
          {shown.map(t => (
            <div
              key={t.id}
              data-term={t.id}
              className={`${currentPrefix}-glossary-item${t.id === selectedId ? ' selected' : ''}`}
              onClick={() => setSelectedId(t.id)}
            >
              <div className={`${currentPrefix}-glossary-item-main`}>
                <span className={`${currentPrefix}-glossary-item-name`}>{t.defName}</span>
                {t.shared && <span className={`${currentPrefix}-glossary-shared`}>
                  {FormatMessage.string({ id: 'glossary.scope.shared' })}
                </span>}
                <span className={`${currentPrefix}-glossary-status ${t.status || 'draft'}`}>
                  {FormatMessage.string({ id: `glossary.status.${t.status || 'draft'}` })}
                </span>
              </div>
              <div className={`${currentPrefix}-glossary-item-sub`}>
                <span>{t.english}</span>
                <span>
                  <FormatMessage id='glossary.linked' data={{ count: (usage.get(t.id) || noTerms).length }}/>
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className={`${currentPrefix}-glossary-right`}>
        {current ? <TermForm
          key={current.id}
          prefix={currentPrefix}
          term={current}
          terms={terms}
          groups={dataSource?.viewGroups || noTerms}
          usageRows={usage.get(current.id) || noTerms}
          onChange={patchTerm(current.id)}
          onSelect={setSelectedId}
          openField={openField}
          linked={!!dataSource?.glossaryLink}
        /> : <div className={`${currentPrefix}-glossary-empty`}>
          <FormatMessage id='glossary.selectOne'/>
        </div>}
      </div>
    </div>
  </div>;
});
