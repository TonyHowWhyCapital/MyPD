// The tabs of the workspace that are tools, not objects of the project file.
//
// A tab type is either in `allType` (lib/datasource_util.js: it has a collection in the
// project, a name there, and unsaved data in lib/cache.js) or in this table. The shell
// (main/index.js) asks toolTab(type) wherever it would otherwise look the type up in `allType`.
// A new tool tab is one entry here.
//
// A tool tab is not given `tabDataChange`, so it cannot put anything into the tab cache that
// updateAllData walks on save.
import React from 'react';
import { FormatMessage } from 'components';
import Glossary from '../container/glossary';
import SqlConsole from '../container/sqlconsole';

/**
 * What the shell lends a tool tab.
 * @typedef {Object} ToolShell
 * @property {Object} dataSource
 * @property {() => Object} getDataSource
 * @property {(dataSource: Object) => void} updateDataSource
 * @property {() => Object} getConfig
 * @property {string} projectFile                '' before the first save
 * @property {string} activeKey                  tabKey of the tab on show
 * @property {(tabKey: string, instance: Object) => void} hasRender
 * @property {(tabKey: string) => void} hasDestroy
 * @property {(item: Object) => void} openGlossaryField
 * @property {() => void} openConnSettings
 *
 * @typedef {{tabKey: string, menuKey: string, type: string, param?: Object}} OpenTab
 *
 * @typedef {Object} ToolTab
 * @property {string} icon                        of the tab header
 * @property {Object} [style]                     of the tab body
 * @property {(tab: OpenTab) => string} title     also the tooltip
 * @property {(tab: OpenTab, shell: ToolShell) => React.ReactNode} render
 */

/** @type {Object<string, ToolTab>} */
const TOOL_TABS = {
  glossary: {
    icon: 'fa-book',
    title: () => FormatMessage.string({ id: 'glossary.title' }),
    render: (tab, shell) => <Glossary
      param={tab.param}
      hasRender={instance => shell.hasRender(tab.tabKey, instance)}
      hasDestory={() => shell.hasDestroy(tab.tabKey)}
      getDataSource={shell.getDataSource}
      dataSource={shell.dataSource}
      updateDataSource={shell.updateDataSource}
      projectPath={shell.projectFile}
      openField={shell.openGlossaryField}
    />,
  },
  sqlConsole: {
    icon: 'fa-terminal',
    style: { overflow: 'hidden' },
    title: tab => FormatMessage.string({ id: 'sqlConsole.tabTitle', data: { no: tab.menuKey } }),
    render: (tab, shell) => <SqlConsole
      draftId={tab.menuKey}
      tabKey={tab.tabKey}
      activeKey={shell.activeKey}
      dataSource={shell.dataSource}
      getDataSource={shell.getDataSource}
      getConfig={shell.getConfig}
      projectFile={shell.projectFile}
      hasRender={instance => shell.hasRender(tab.tabKey, instance)}
      hasDestory={() => shell.hasDestroy(tab.tabKey)}
      openConnSettings={shell.openConnSettings}
    />,
  },
};

/**
 * @param {string} type
 * @returns {ToolTab|null}  null: the type is a model object, look it up in `allType`
 */
export const toolTab = type => (Object.prototype.hasOwnProperty.call(TOOL_TABS, type)
  ? TOOL_TABS[type] : null);

export const toolTabTypes = () => Object.keys(TOOL_TABS);
