import React, { useState } from 'react';
import { Button, FormatMessage, Modal, Select, Upload, openModal } from 'components';
import { getPrefix } from '../../../../lib/prefixUtil';
import { getUiState, setUiState } from '../../../../lib/middle';
import { DDL_DIALECTS, defaultDialect } from '../../../../lib/ddl/dialects';
import './style/index.less';

const Option = Select.Option;
const t = (id, data) => FormatMessage.string({ id: `ddlImport.${id}`, data });
const LIST_CAP = 8;

// The first step of 匯入 DDL: which kind of script the file is.
const DialectPicker = React.memo(({ prefix, defaultKey, onChange }) => {
  const currentPrefix = getPrefix(prefix);
  const [key, setKey] = useState(defaultKey);
  const change = (e) => {
    setKey(e.target.value);
    onChange(e.target.value);
  };
  return <div className={`${currentPrefix}-ddl-import`}>
    <div className={`${currentPrefix}-ddl-import-row`}>
      <span>{t('dialectLabel')}</span>
      <Select notAllowEmpty value={key} onChange={change}>
        {DDL_DIALECTS.map(d => <Option key={d.key} value={d.key}>
          {FormatMessage.string({ id: d.label })}
        </Option>)}
      </Select>
    </div>
    <div className={`${currentPrefix}-ddl-import-hint`}>{t(`hint.${key}`)}</div>
  </div>;
});

const LAST_USED = 'ddlImportDialect';
const isScript = name => /\.(sql|txt|ddl)$/i.test(name);

// Opens the dialog; `onFile(path, dialectKey)` runs once a script file is picked.
export const openDdlImport = (dataSource, onFile) => {
  let key = defaultDialect(dataSource, getUiState(LAST_USED));
  let modal;
  const pick = () => Upload('text/x-sql', (file) => {
    modal.close();
    setUiState(LAST_USED, key);
    onFile(file.path, key);
  }, (file) => {
    const valid = isScript(file.name);
    !valid && Modal.error({
      title: FormatMessage.string({ id: 'optFail' }),
      message: FormatMessage.string({ id: 'invalidDDLFile' }),
    });
    return valid;
  }, false);
  modal = openModal(<DialectPicker defaultKey={key} onChange={(k) => { key = k; }} />, {
    title: t('title'),
    buttons: [
      <Button type='primary' key='pick' onClick={pick}>{t('pickFile')}</Button>,
      <Button key='cancel' onClick={() => modal.close()}><FormatMessage id='button.cancel' /></Button>,
    ],
  });
};

const Lines = ({ prefix, items }) => <ul className={`${prefix}-ddl-import-lines`}>
  {items.slice(0, LIST_CAP).map(item => <li key={`${item.line}-${item.text}`}>{t('line', item)}</li>)}
  {items.length > LIST_CAP && <li>{t('more', { n: items.length })}</li>}
</ul>;

const skippedText = skipped => skipped.map(s => `${t(`kind.${s.kind}`)} ${s.count}`).join('、');

const warningLines = warnings => warnings.map(w => ({ line: w.line, text: t(`warning.${w.kind}`, w) }));

// What a SQL Server import read and left out. Nothing left out shows nothing.
export const DdlReport = React.memo(({ prefix, report, empty }) => {
  const currentPrefix = getPrefix(prefix);
  if (!report || (!empty && report.skipped.length === 0 && report.warnings.length === 0)) {
    return null;
  }
  return <div className={`${currentPrefix}-ddl-import-report`}>
    <div>{empty ? t('noTable') : t('tables', { n: report.tables })}</div>
    {report.skipped.length > 0 && <div>{t('skippedTitle')}{skippedText(report.skipped)}</div>}
    {report.warnings.length > 0 && <div>
      {t('warningsTitle')}
      <Lines prefix={currentPrefix} items={warningLines(report.warnings)} />
    </div>}
    {report.unknown.length > 0 && <div>
      {t('unknownTitle')}
      <Lines prefix={currentPrefix} items={report.unknown} />
    </div>}
  </div>;
});
