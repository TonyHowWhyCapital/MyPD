import React, { useState } from 'react';
import { FormatMessage, Button, Select, Icon, Message, Download, openModal } from 'components';
import { buildReport, renderReport, renderReportPdf } from '../../../../lib/report';
import { printHtmlToPdf, showPdf } from '../../../../lib/report_print';
import { openProjectFilePath, readJsonPromise } from '../../../../lib/middle';
import { getPrefix } from '../../../../lib/prefixUtil';
import ReportPreview from './ReportPreview';

const Option = Select.Option;
const FORMATS = ['docx', 'pdf', 'html', 'markdown', 'csv'];

export default React.memo(({ prefix, template, getDataSource, lang, onTemplateChange }) => {
  const currentPrefix = getPrefix(prefix);
  const [extras, setExtras] = useState([]);
  const [format, setFormat] = useState('docx');
  // What the PDF is being printed for, '' when it is not: 'export' or 'preview'.
  const [busy, setBusy] = useState('');
  const addModel = () => {
    openProjectFilePath().then(path => readJsonPromise(path).then((data) => {
      setExtras(pre => pre.concat({ path, data }));
    })).catch((err) => {
      // A cancelled file dialog rejects without a message.
      if (err && err.message) {
        Message.error({ title: `${FormatMessage.string({ id: 'report.loadFail' })}: ${err.message}` });
      }
    });
  };
  const allModels = () => [getDataSource(), ...extras.map(e => e.data)];
  const build = () => buildReport(template, allModels(), { lang });
  const failed = id => err => Message.error({
    title: `${FormatMessage.string({ id })}: ${err.message}`,
  });
  // The pages of a PDF are printed by the browser, which takes a moment.
  const printed = (purpose, then) => {
    setBusy(purpose);
    return Promise.resolve()
      .then(() => renderReportPdf(build(), printHtmlToPdf))
      .then(then)
      .catch(failed(`report.${purpose}Fail`))
      .then(() => setBusy(''));
  };
  const preview = () => {
    // A PDF is shown as it is, page by page.
    if (format === 'pdf') {
      printed('preview', ({ data }) => showPdf(data, template.defName || 'report'));
      return;
    }
    // docx and html honour column widths, so their preview is the one that can be resized.
    const laidOut = ['docx', 'html'].includes(format);
    const modal = openModal(laidOut
      ? <ReportPreview prefix={prefix} template={template} models={allModels()} lang={lang} onChange={onTemplateChange}/>
      : <pre style={{ margin: 0, maxHeight: '70vh', overflow: 'auto', whiteSpace: 'pre-wrap' }}>{renderReport(build(), format).data}</pre>, {
      title: FormatMessage.string({ id: 'report.previewTitle' }),
      bodyStyle: { width: '80%' },
      buttons: [<Button key='close' onClick={() => modal.close()}><FormatMessage id='report.close'/></Button>],
    });
  };
  const exportReport = () => {
    // Download wraps parts in a Blob, so a docx Uint8Array goes in as one binary part.
    const save = ({ data, extension, mime }) => Download(
      [data], mime, `${template.defName || 'report'}.${extension}`,
    );
    if (format === 'pdf') {
      printed('export', save);
      return;
    }
    try {
      save(renderReport(build(), format));
    } catch (err) {
      failed('report.exportFail')(err);
    }
  };
  return <div className={`${currentPrefix}-report-generate`}>
    <div className={`${currentPrefix}-report-title`}><FormatMessage id='report.generate'/></div>
    <div className={`${currentPrefix}-report-label`}><FormatMessage id='report.models'/></div>
    <div className={`${currentPrefix}-report-models`}>
      <div className={`${currentPrefix}-report-model`}>
        <span><Icon type='fa-database'/><FormatMessage id='report.currentModel'/></span>
      </div>
      {extras.map((e, i) => <div key={e.path} className={`${currentPrefix}-report-model`}>
        <span title={e.path}><Icon type='fa-file-o'/>{e.data.name || e.path}</span>
        <a
          className='danger'
          title={FormatMessage.string({ id: 'report.removeModel' })}
          onClick={() => setExtras(extras.filter((_, idx) => idx !== i))}
        ><Icon type='fa-times'/></a>
      </div>)}
    </div>
    <Button onClick={addModel}><Icon type='fa-plus'/> <FormatMessage id='report.addModel'/></Button>
    <div className={`${currentPrefix}-report-row`}>
      <span className={`${currentPrefix}-report-label`}><FormatMessage id='report.format'/></span>
      <Select notAllowEmpty value={format} onChange={e => setFormat(e.target.value)}>
        {FORMATS.filter(f => f !== 'csv' || template.kind === 'list').map(f => <Option key={f} value={f}>{FormatMessage.string({ id: `report.formats.${f}` })}</Option>)}
      </Select>
    </div>
    <div className={`${currentPrefix}-report-hint`}><FormatMessage id={`report.formatHint.${format}`}/></div>
    <div className={`${currentPrefix}-report-actions`}>
      <Button type='primary' disable={!!busy} onClick={exportReport}>
        <FormatMessage id={busy === 'export' ? 'report.exporting' : 'report.export'}/>
      </Button>
      <Button disable={!!busy} onClick={preview}>
        <FormatMessage id={busy === 'preview' ? 'report.exporting' : 'report.preview'}/>
      </Button>
    </div>
  </div>;
});
