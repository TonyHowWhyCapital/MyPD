import React, { useMemo, useState } from 'react';
import path from 'path';

import { Button, Modal, Message, FormatMessage } from 'components';
import {
  openFileOrDirPath, saveFile, getUiState, setUiState, fileExists,
} from '../../../lib/middle';
import {
  resolveSharedPath, readSharedGlossary, serializeSharedGlossary, newSharedGlossaryText,
  SHARED_SUFFIX,
} from '../../../lib/glossary_file';
import { reportSummary } from '../../../lib/glossary_sync';
import { syncProject } from '../../../lib/glossary_session';

const LAST_FILE = 'glossaryLastFile';

const text = (id, data) => FormatMessage.string({ id: `glossary.${id}`, data });

const fileFilters = () => [{ name: text('link.dialogName'), extensions: ['glossary.json', 'json'] }];

const withSuffix = file => (file.endsWith(SHARED_SUFFIX) ? file : `${file.replace(/\.json$/, '')}${SHARED_SUFFIX}`);

// Where the project stands against its shared glossary file, for the notice under the bar.
export const linkStatus = (link, projectPath) => {
  if (!link) return { status: 'unlinked' };
  const resolved = resolveSharedPath(projectPath, link);
  if (!resolved.found) return { status: 'missing', path: resolved.path };
  const read = readSharedGlossary(resolved.path);
  if (read.ok) return { status: 'ok', path: resolved.path };
  return { status: read.reason === 'invalid' ? 'invalid' : 'unreadable', path: resolved.path };
};

const failureText = (result) => {
  if (result.status === 'invalid') return text('link.notGlossary');
  if (result.status === 'missing') return text('link.missing', { path: result.path });
  return text('link.failed', {
    message: (result.error && result.error.message) || result.reason || result.status,
  });
};

export default ({
  prefix, link, projectName, projectPath, latest, updateDataSource,
}) => {
  const [tick, setTick] = useState(0);
  const info = useMemo(() => linkStatus(link, projectPath), [link, projectPath, tick]);
  const lastFile = useMemo(() => {
    const file = getUiState(LAST_FILE, '');
    return file && fileExists(file) ? file : '';
  }, [link]);

  const apply = (ds, quiet) => {
    const result = syncProject(ds, projectPath);
    if (result.status !== 'synced') {
      Message.warring({ title: failureText(result) });
      return false;
    }
    if (result.dataSource !== latest()) updateDataSource(result.dataSource);
    const summary = reportSummary(result.report, (id, data) => FormatMessage.string({ id, data }));
    if (summary) {
      Message.success({ title: summary });
    } else if (!quiet) {
      Message.success({ title: text('link.upToDate') });
    }
    setTick(n => n + 1);
    return true;
  };

  const linkFile = (file) => {
    const ok = apply({ ...latest(), glossaryLink: { path: file, synced: [] } }, true);
    if (ok) setUiState(LAST_FILE, file);
  };
  const linkExisting = () => {
    openFileOrDirPath(fileFilters()).then(linkFile).catch(err => Message.warring({
      title: text('link.failed', { message: err && err.message }),
    }));
  };
  const createNew = () => {
    saveFile(serializeSharedGlossary([]), fileFilters(), withSuffix, {
      defaultPath: `${projectName || 'glossary'}${SHARED_SUFFIX}`,
    }, (data, file) => newSharedGlossaryText(file))
      .then(({ filePath }) => linkFile(filePath))
      .catch(err => err && err.message && Message.warring({
        title: err.message === 'invalid' ? text('link.notGlossary')
          : text('link.failed', { message: err.message }),
      }));
  };
  const unlink = () => Modal.confirm({
    title: text('link.unlink'),
    message: text('link.unlinkConfirm'),
    onOk: () => {
      const ds = latest();
      const next = { ...ds };
      delete next.glossaryLink;
      next.glossary = (ds.glossary || []).map(t => (t.shared ? { ...t, shared: false } : t));
      updateDataSource(next);
    },
  });

  const cls = `${prefix}-glossary-linkbar`;
  const name = link ? path.basename(info.path || link.path || '') : '';
  return <div className={cls}>
    <div className={`${cls}-main`}>
      {link ? <>
        <span className={`${cls}-name`} title={info.path || link.path}>
          {text('link.linked', { name })}
        </span>
        <Button disable={info.status !== 'ok'} onClick={() => apply(latest())}>
          {text('link.syncNow')}
        </Button>
        <Button onClick={unlink}>{text('link.unlink')}</Button>
      </> : <>
        <span className={`${cls}-name`}>{text('link.none')}</span>
        <Button onClick={linkExisting}>{text('link.linkExisting')}</Button>
        <Button onClick={createNew}>{text('link.createNew')}</Button>
        {lastFile && <Button onClick={() => linkFile(lastFile)}>
          {text('link.linkLast', { name: path.basename(lastFile) })}
        </Button>}
      </>}
    </div>
    {link && info.status !== 'ok' && <div className={`${cls}-notice`}>
      <span>{text(`link.${info.status}`, { path: info.path })}</span>
      <Button onClick={linkExisting}>{text('link.relink')}</Button>
    </div>}
  </div>;
};
