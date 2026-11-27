import React, { useState, useEffect, useMemo } from 'react';
import { Button, FormatMessage, Message, Modal, Radio, openModal } from 'components';
import { planTransfer, applyTransfer } from '../../../lib/project_transfer';
import { transferSummary, openEditConflicts } from '../../../lib/project_transfer_summary';
import { getAllTabData } from '../../../lib/cache';
import { getPrefix } from '../../../lib/prefixUtil';

const t = (id, data) => FormatMessage.string({ id: `projectExplorer.transfer.${id}`, data });
export const LIST_CAP = 8;

const KIND_LABEL = {
  entities: 'project.entities',
  logicEntities: 'project.logicEntities',
  views: 'project.views',
  diagrams: 'project.diagram',
  dicts: 'project.dicts',
  domains: 'project.domains',
  terms: 'glossary.title',
  reportTemplates: 'report.templates',
};
const kindLabel = kind => FormatMessage.string({ id: KIND_LABEL[kind] });

// `defKey[defName]` like the model tree; a term has only a name
const label = ({ defKey, defName }) => (defKey && defName && defKey !== defName
  ? `${defKey}[${defName}]` : (defKey || defName || ''));
const renamedLabel = (x) => {
  const to = x.asKey !== undefined ? label({ defKey: x.asKey, defName: x.as }) : x.as;
  return `${label(x)} → ${to}`;
};

const NameList = ({ title, names, prefix }) => {
  const [open, setOpen] = useState(false);
  const capped = names.length > LIST_CAP && !open;
  return <div className={`${prefix}-project-explorer-transfer-names`}>
    <span className={`${prefix}-project-explorer-transfer-count`}>{title}</span>
    {capped ? names.slice(0, LIST_CAP).join('、') : names.join('、')}
    {names.length > LIST_CAP && <span>
      {capped && <span>{t('more', { n: names.length })}</span>}
      <a
        className={`${prefix}-project-explorer-transfer-toggle`}
        onClick={() => setOpen(!open)}
      >{t(open ? 'collapse' : 'expand')}</a>
    </span>}
  </div>;
};

const Row = ({ kind, added, existing, renamed, prefix }) => <div className={`${prefix}-project-explorer-transfer-row`}>
  <div className={`${prefix}-project-explorer-transfer-kind`}>{kindLabel(kind)}</div>
  {added.length > 0 && <NameList prefix={prefix} title={t('added', { n: added.length })} names={added.map(label)} />}
  {renamed.length > 0 && <NameList prefix={prefix} title={t('renamed', { n: renamed.length })} names={renamed.map(renamedLabel)} />}
  {existing.length > 0 && <NameList prefix={prefix} title={t('existing', { n: existing.length })} names={existing.map(label)} />}
</div>;

const DependencyRow = ({ kind, added, existing, prefix }) => <div className={`${prefix}-project-explorer-transfer-row`}>
  <div className={`${prefix}-project-explorer-transfer-kind`}>{kindLabel(kind)}</div>
  {added.length > 0 && <NameList prefix={prefix} title={`${t('depAdded')} ${added.length}`} names={added.map(label)} />}
  {existing.length > 0 && <NameList prefix={prefix} title={`${t('depExisting')} ${existing.length}`} names={existing.map(label)} />}
</div>;

// `onState({ onExisting, canCopy })` tells the buttons of the modal what the body currently allows.
export const TransferBody = ({
  prefix, target, source, selection, lang, sourceName, targetName, tabs, onState, initialOnExisting = 'skip',
}) => {
  const currentPrefix = getPrefix(prefix);
  const [onExisting, setOnExisting] = useState(initialOnExisting);
  // skipped tables bring no dependencies, so the plan depends on the choice
  const plan = useMemo(() => planTransfer(target, source, selection, { onExisting, lang }),
    [target, source, selection, onExisting, lang]);
  const summary = useMemo(() => transferSummary(plan), [plan]);
  const conflicts = useMemo(() => (onExisting === 'replace' ? openEditConflicts(plan, target, tabs) : []),
    [plan, target, tabs, onExisting]);
  const { totals } = summary;
  const canCopy = !conflicts.length
    && (totals.added + totals.renamed > 0 || (onExisting === 'replace' && totals.existing > 0));
  useEffect(() => {
    onState && onState({ onExisting, canCopy });
  }, [onExisting, canCopy]);
  return <div className={`${currentPrefix}-project-explorer-transfer`}>
    <div>{t('intro', { source: sourceName, target: targetName })}</div>
    {summary.rows.length === 0 && <div className={`${currentPrefix}-project-explorer-transfer-note`}>{t('nothing')}</div>}
    {summary.rows.map(r => <Row key={r.kind} prefix={currentPrefix} {...r} />)}
    {summary.dependencies.length > 0 && <div className={`${currentPrefix}-project-explorer-transfer-section`}>
      <div className={`${currentPrefix}-project-explorer-transfer-title`}>{t('dependencies')}</div>
      <div className={`${currentPrefix}-project-explorer-transfer-note`}>{t('dependenciesNote')}</div>
      {summary.dependencies.map(d => <DependencyRow key={d.kind} prefix={currentPrefix} {...d} />)}
    </div>}
    {summary.hasExisting && <div className={`${currentPrefix}-project-explorer-transfer-section`}>
      <div className={`${currentPrefix}-project-explorer-transfer-title`}>{t('onExisting')}</div>
      <Radio.RadioGroup value={onExisting} onChange={e => setOnExisting(e.target.value)}>
        <Radio value='skip'>{t('skip')}</Radio>
        <Radio value='replace'>{t('replace')}</Radio>
      </Radio.RadioGroup>
      <div className={`${currentPrefix}-project-explorer-transfer-note`}>
        {t(onExisting === 'replace' ? 'replaceNote' : 'skipNote')}
      </div>
    </div>}
    {conflicts.length > 0 && <div className={`${currentPrefix}-project-explorer-transfer-warn`}>
      <div>{t('blocked')}</div>
      <div>{conflicts.map(c => `${kindLabel(c.kind)} ${label(c)}`).join('、')}</div>
    </div>}
    <div className={`${currentPrefix}-project-explorer-transfer-note`}>{t('saveNote')}</div>
  </div>;
};

// The copy button follows what the body reports.
const ConfirmButton = ({ gate, onClick }) => {
  const [canCopy, setCanCopy] = useState(gate.current.canCopy);
  useEffect(() => {
    gate.listener = setCanCopy;
    // the body may have reported before this button was listening
    setCanCopy(gate.current.canCopy);
    return () => { gate.listener = null; };
  }, []);
  return <Button type='primary' disable={!canCopy} onClick={onClick}>{t('copy')}</Button>;
};

// Applies the copy to the current project. The timer lets the loading overlay paint first, the
// copy itself is synchronous and can take a moment on a big project.
const runTransfer = ({ target, source, selection, lang, onExisting, host }) => {
  const { totals } = transferSummary(planTransfer(target, source, selection, { onExisting, lang }));
  host.openLoading();
  setTimeout(() => {
    try {
      const next = applyTransfer(target, source, selection, { onExisting, lang });
      host.update(next);
      host.closeLoading();
      Message.success({
        title: t('success', {
          added: totals.added + totals.renamed,
          replaced: onExisting === 'replace' ? totals.existing : 0,
        }),
        time: 5,
      });
    } catch (error) {
      host.closeLoading();
      Modal.error({ title: t('failed', { message: error.message }), message: error.message });
    }
  }, 50);
};

// Asks before anything is copied. `host = { openLoading, closeLoading, update }` is the workspace's
// own; the project stays as it was when the copy throws.
export const openTransfer = ({
  prefix, target, source, sourceName, targetName, selection, lang, host,
}) => {
  if (!source || planTransfer(target, source, selection, { lang }).empty) {
    Message.error({ title: t('nothing') });
    return null;
  }
  const gate = { current: { onExisting: 'skip', canCopy: false }, listener: null };
  const onState = (state) => {
    gate.current = state;
    gate.listener && gate.listener(state.canCopy);
  };
  let modal;
  const close = () => modal && modal.close();
  const confirm = () => {
    close();
    runTransfer({
      target, source, selection, lang, host, onExisting: gate.current.onExisting,
    });
  };
  modal = openModal(<TransferBody
    prefix={prefix}
    target={target}
    source={source}
    selection={selection}
    lang={lang}
    sourceName={sourceName}
    targetName={targetName}
    tabs={getAllTabData()}
    onState={onState}
  />, {
    title: t('title'),
    buttons: [
      <ConfirmButton key='ok' gate={gate} onClick={confirm} />,
      <Button key='cancel' onClick={close}><FormatMessage id='button.cancel' /></Button>,
    ],
  });
  return modal;
};
