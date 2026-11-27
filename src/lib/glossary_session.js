import { Message, FormatMessage } from 'components';
import { syncProjectGlossary } from './glossary_file';
import { reportSummary } from './glossary_sync';

const text = (id, data) => FormatMessage.string({ id, data });

const safeSync = (dataSource, projectPath, options) => {
  try {
    return syncProjectGlossary(dataSource, projectPath, options);
  } catch (error) {
    return {
      dataSource, report: null, status: 'error', reason: 'exception', error,
    };
  }
};

// fs work stays here, out of the reducers. Callers: a project just read, a manual save (what
// the file and the other projects hold is part of what gets saved) and the glossary tab.
export const syncProject = safeSync;

export const notifySync = (result, saving) => {
  if (result.status === 'synced' && result.report) {
    const summary = reportSummary(result.report, text);
    if (summary) Message.success({ title: summary });
  } else if (result.status === 'error' && saving) {
    Message.warring({
      title: text('glossary.sync.saveFailed', { message: (result.error && result.error.message) || result.reason }),
    });
  }
};
