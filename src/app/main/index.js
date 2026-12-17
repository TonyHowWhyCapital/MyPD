import React, {useState, useMemo, useEffect, useRef} from 'react';
import fs from 'fs';
import _ from 'lodash/object';
import moment from 'moment';
import {
  Menu,
  Tab,
  Button,
  Loading,
  openProgress,
  openModal,
  Message,
  Icon,
  Modal,
  FormatMessage,
  Checkbox, Tooltip, Upload, Terminal, Download,
  VersionListBar,
  VersionInfoBar, List, CompareList,
} from 'components';
import Dict from '../container/dict';
import Entity from '../container/entity';
import View from '../container/view';
import Relation from '../container/relation';
import Config from '../container/config';
import DbConnect from '../container/dbconnect';
import DbReverseParse from '../container/tools/dbreverseparse';
import ModelEdit from '../container/tools/modeledit';
import ExportSql from '../container/tools/exportsql';
import ImportPd from '../container/tools/importpd';
import ImportExcel from '../container/tools/excel';
import { openDdlImport, DdlReport } from '../container/tools/ddlimport';
import ExportWord from '../container/tools/word';
import StandardField from '../container/standardfield';
import HeaderTool from './HeaderTool';
import MessageHelp from './MessageHelp';
import ToggleCase from '../container/tools/togglecase';
import CompareTable from '../container/tools/comparetable';
import ImpactAnalysis from '../container/tools/impactanalysis';
import {
  RuleLibrary as TestDataRules, setProjectFile, setAppConfig,
} from '../container/tools/testdata';
import TestData from '../container/tools/testdata/generate';
import ModelCompare from '../container/tools/modelcompare';
import DbObject from '../container/tools/dbobject';
import Report from '../container/tools/report';
import EntityTemplate from '../container/tools/entitytemplate';
import History from '../container/tools/operationshistory';
import CheckRule from '../container/checkrule';
import ProjectExplorer from '../container/projectexplorer';
import { takeStayInExplorer } from '../container/projectexplorer/switchProject';
import { openTransfer } from '../container/projectexplorer/TransferDialog';
import { categoryOf } from '../../lib/project_explorer';
import { separator } from '../../../profile';
import { getMenu, getMenus, dealMenuClick } from '../../lib/contextMenuUtil';
import { moveArrayPosition } from '../../lib/array_util';
import AppCodeEdit from '../container/appcode/AppCodeEdit';
import { generateFile } from '../../lib/generatefile';
import {
  validateKey,
  updateAllData,
  allType,
  pdman2sino,
  emptyDictSQLTemplate,
  reduceProject,
  calcDomains,
  updateHeaders,
  mergeDataSource,
  mergeData,
  mergeDomains,
  resetHeader,
  validateNeedSave,
  toggleCaseDataSource,
  toggleCaseEntityOrView, getUnGroup, getEmptyEntity, transformFieldType,
} from '../../lib/datasource_util';
import {localizeProject} from '../../lib/locale/project';
import {
  clearAllTabData,
  getAllTabData,
  getDataByTabId,
  replaceDataByTabId,
  setDataByTabId,
} from '../../lib/cache';
import {removeSave, Save} from '../../lib/event_tool';

import './style/index.less';
import {getPrefix} from '../../lib/prefixUtil';
import {addBodyEvent, removeBodyEvent} from '../../lib/listener';
import {firstUp} from '../../lib/string';
import {
  connectDB, getLogPath, selectWordFile, selectDir, showItemInFolder, saveFile, dirSplicing,
  dirname,
  getUiState, setUiState, getSharedSettings, setSharedSettings, userDataDir,
} from '../../lib/middle';
import {SHARED_FIELDS, portableSettings, applySettings} from '../../lib/shared_settings';
import { sortNav, nextNavSort, readNavSorts } from '../../lib/nav_sort';
import { imgAll } from '../../lib/generatefile/img';
import {compareVersion} from '../../lib/update';
import {notify} from '../../lib/subscribe';
import {READING} from '../../lib/variable';
import { useUnsaved } from '../../lib/unsaved';
import { projectUnsaved } from '../../lib/project_unsaved';
import { isLeaving } from '../../lib/close_guard';
import {
  isPdmFile, createPdm, remarksAsComments, pdmToDataSource, mergePdm, rememberSource, projectToPdm,
} from '../../lib/pdm';
import {remarkSetting, hasSplittableComment, namedByComment} from '../../lib/remark';
import {resolveColumnDomains, keepColumnDomains} from '../../lib/column_domain';
import {defaultConn, dbToFollow, withDefaultDb} from '../../lib/conn_db';
import {pickNewGroups} from '../../components/listgroupselect/newGroup';
import {dialectOf, FALLBACK_DIALECT} from '../../lib/ddl/dialects';
import LogicEntity from '../container/logicentity';
import {
  emptyTerm, termsOf, uniqueTermName, addTerm, deleteTerms,
} from '../../lib/glossary';
import { syncProject, notifySync } from '../../lib/glossary_session';
import { toolTab } from './toolTabs';
import { createTableDrop } from './tableDrop';
import { draftDir, openDrafts, draftToOpen } from '../../lib/sqlconsole/drafts';

const TabItem = Tab.TabItem;
const GLOSSARY_TAB = 'glossary';
const GLOSSARY_ICON = toolTab(GLOSSARY_TAB).icon;

const sharedSettingName = key => SHARED_FIELDS.find(f => f.key === key).place
  .map(id => FormatMessage.string({id: `config.${id}`}))
  .join(' › ');

const Index = React.memo(({getUserData, mode, isChildWindow,
                            open, openTemplate, config, common, prefix, projectInfo,
                            ...restProps}) => {
  const isRefreshRef = useRef(false);
  const [mainId, setMainId] = useState(Math.uuid());
  const [tabs, updateTabs] = useState([]);
  const autoSaveRef = useRef(null);
  const isResize = useRef({status: false});
  const resizeContainer = useRef(null);
  const activeTabStack = useRef([]);
  const importPdRef = useRef(null);
  const checkRuleRef = useRef(null);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const dataSourceRef = useRef({});
  dataSourceRef.current = restProps.dataSource;
  const appCodeRef = useRef(null);
  const menuContainerWidth = 290;
  // profile.menuWidth is the width of the panel. The side bar used to add a 50px strip beside
  // it, and keeps that total so a stored width opens as wide as it did before.
  const menuWidthOffset = 50;
  const menuNorWidth = parseFloat(dataSourceRef.current?.profile?.menuWidth)
    || (menuContainerWidth - menuWidthOffset);
  const sidebarWidth = menuNorWidth + menuWidthOffset;
  const foldedWidth = 26;
  const [folded, setFolded] = useState(false);
  const configRef = useRef({});
  configRef.current = config;
  const [groupType, setGroupType] = useState(restProps.dataSource?.profile?.modelType || 'modalAll');
  const groupTypeRef = useRef(groupType);
  groupTypeRef.current = groupType;
  const [activeKey, updateActiveKey] = useState('');
  const tabInstanceRef = useRef({});
  const menuModelRef = useRef(null);
  const menuDomainRef = useRef(null);
  const currentMenu = useRef(null);
  const standardFieldRef = useRef(null);
  const activeKeyRef = useRef(activeKey);
  activeKeyRef.current = activeKey;
  const activeTab = tabs.filter(t => t.tabKey === activeKey)[0];
  const [contextMenus, updateContextMenus] = useState([]);
  const [draggable, setDraggable] = useState(false);
  const { lang } = config;
  const cavRefArray = useRef([]);
  const headerToolRef = useRef(null);
  //const [menus, setMenus] = useState([]);
  const [menuType, setMenuType] = useState(() => (takeStayInExplorer() ? '6' : '1'));
  const [ruleConfigOpen, openCheckRuleConfig] = useState(false);
  const [versionType, setVersionType] = useState('1');
  const currentVersionRef = useRef(null);
  const currentMetaRef = useRef(null);
  const projectInfoRef = useRef(projectInfo);
  projectInfoRef.current = projectInfo;
  // `file` rules of the test data store paths relative to the project file
  setProjectFile(projectInfo);
  // the database check of a query rule starts Java with the settings of the app
  setAppConfig(config);
  const refreshProject = () => {
    Modal.confirm({
      title: FormatMessage.string({id: 'refreshConfirmTitle'}),
      message: FormatMessage.string({id: 'refreshConfirm'}),
      onOk:() => {
        isRefreshRef.current = true;
        if (projectInfoRef.current) {
          open(FormatMessage.string({id: 'readProject'}), projectInfoRef.current);
        } else {
          openTemplate(null, null, FormatMessage.string({id: 'readProject'}));
        }
      },
    });
  };
  const updateGroupType = (t) => {
    if(dataSourceRef.current.profile?.modelType !== t)  {
      restProps.update({
        ...dataSourceRef.current,
        profile: {
          ...dataSourceRef.current.profile,
          modelType: t,
        },
      });
      setGroupType(t);
    }
  };
  useEffect(() => {
    if(isRefreshRef.current) {
      isRefreshRef.current = false;
      updateTabs((pre) => {
        return pre.filter((p) => {
          if (toolTab(p.type)) {
            return true;
          }
          const { name } = allType.filter(t => t.type === p.type)[0];
          return restProps.dataSource[name].findIndex(d => d.id === p.menuKey) > -1 || p.menuKey === 'home-cover';
        });
      });
      setMainId(Math.uuid());
    }
  }, [restProps.dataSource]);
  const pdmSaveConfirmedRef = useRef(false);
  const saveProject = (saveAs, callback) => {
    if (mode === READING) {
      // nothing is written in a read-only window; say so, or a caller waits for ever
      callback && callback(true);
      return;
    }
    const isSaveAs = saveAs || !projectInfoRef.current;
    if (!isSaveAs && isPdmFile(projectInfoRef.current) && !pdmSaveConfirmedRef.current) {
      Modal.confirm({
        title: FormatMessage.string({id: 'pdm.saveTitle'}),
        message: <div style={{whiteSpace: 'pre-wrap', maxWidth: 520}}>
          {FormatMessage.string({id: 'pdm.saveConfirm'})}
        </div>,
        onOk: () => {
          pdmSaveConfirmedRef.current = true;
          saveProject(saveAs, callback);
        },
        onCancel: () => callback && callback(true),
      });
      return;
    }
    const newData = updateAllData(dataSourceRef.current);
    if (newData.result.status) {
      let toSave = newData.dataSource;
      if (toSave.glossaryLink && !isPdmFile(projectInfoRef.current)) {
        const glossarySync = syncProject(toSave, projectInfoRef.current);
        toSave = glossarySync.dataSource;
        notifySync(glossarySync, true);
      }
      restProps.save(toSave, FormatMessage.string({id: 'saveProject'}), isSaveAs, (err) => {
        if (!err) {
          if (!isSaveAs) {
            restProps?.update(toSave);
          }
          Message.success({title: FormatMessage.string({id: 'saveSuccess'})});
          clearAllTabData();
          callback && callback(false);
        } else {
          callback && callback(true);
          Message.error({title: `${FormatMessage.string({id: 'saveFail'})}:${err?.message}`});
        }
      });
    } else {
      callback && callback(true);
      Modal.error({
        title: FormatMessage.string({id: 'optFail'}),
        message: newData.result.message,
        id: 'saveError',
      });
    }
  };
  // Not `mode === EDIT`: a project made by "new project" has no mode at all, and a project
  // that can be saved must never go unreported.
  useUnsaved(() => (mode !== READING
    && projectUnsaved({ dataSource: dataSourceRef.current, info: projectInfoRef.current })
    ? { kind: 'project', save: done => saveProject(false, done) } : null));
  useEffect(() => {
    Save(() => {
      saveProject();
    });
    return () => {
      removeSave();
    };
  }, [restProps.dataSource, tabs]);
  const validateTableStatus = (key) => {
    return tabsRef.current.findIndex(t => t.tabKey === key) >= 0;
  };
  const renderReady = (cav, key) => {
    cavRefArray.current = cavRefArray.current.filter(c => c.key !== key)
        .concat({
      cav,
      key,
    });
  };
  const updateNavEmptyHide = (t) => {
    restProps.update({
      ...dataSourceRef.current,
      profile: {
        ...dataSourceRef.current.profile,
        navEmptyHide: t,
      },
    });
  };
  const _groupMenuChange = () => {
    (currentMenu.current || menuModelRef.current)?.restSelected?.();
    updateGroupType(groupTypeRef.current === 'modalAll' ?  'modalGroup' : 'modalAll');
  };
  const onLocation = (e) => {
    e.stopPropagation();
    const activeArray = activeKeyRef.current?.split(separator) || [];
    menuModelRef.current?.jumpSimplePosition(activeArray[0], activeArray[1]);
  };
  const getCurrentCav = () => {
    return cavRefArray.current.filter(cav => activeKeyRef.current === cav.key)[0]?.cav;
  };
  useEffect(() => {
    const cavRef = getCurrentCav();
    if (cavRef) {
      setDraggable(true);
    } else {
      setDraggable(false);
    }
  }, [activeKey]);
  const _tabChange = (menuKey) => {
    updateActiveKey(menuKey);
    activeTabStack.current = activeTabStack.current.filter(k => k !== menuKey);
    activeTabStack.current.push(menuKey);
  };
  const _tabClose = (tabKey, force) => {
    const closeTab = () => {
      const tabKeys = [].concat(tabKey);
      // 重新设置激活的tab页
      let newActiveKey = null;
      activeTabStack.current = activeTabStack.current.filter(k => !tabKeys.includes(k));
      if (tabKeys.includes(activeKey)) {
        newActiveKey = activeTabStack.current[activeTabStack.current.length - 1];
      }
      updateTabs((pre) => {
        return pre.filter(t => !tabKeys.includes(t.tabKey));
      });
      cavRefArray.current = cavRefArray.current.filter(c => !tabKeys.includes(c.key));
      updateActiveKey((pre) => {
        return newActiveKey || pre;
      });
    };
    const tabData = getDataByTabId(tabKey);
    const busy = force ? null : tabInstanceRef.current[tabKey]?.busyMessage?.();
    if (busy) {
      Modal.confirm({
        title: FormatMessage.string({id: 'saveConfirmTitle'}),
        message: busy,
        onOk: closeTab,
      });
    } else if (!force && (tabData && !tabData?.isInit)) {
      Modal.confirm({
        title: FormatMessage.string({id: 'saveConfirmTitle'}),
        message: FormatMessage.string({id: 'saveConfirm'}),
        onOk:() => {
          closeTab();
        },
      });
    } else {
      closeTab();
    }
  };
  const _tabCloseOther = (tabKey) => {
    activeTabStack.current = [tabKey];
    updateTabs(pre => pre.filter(t => t.tabKey === tabKey));
    cavRefArray.current = cavRefArray.current.filter(c => c.key !== tabKey);
    updateActiveKey(tabKey);
    _tabChange(tabKey);
  };
  const _tabCloseAll = () => {
    updateTabs([]);
    cavRefArray.current = [];
    activeTabStack.current = [];
    updateActiveKey('');
  };
  const _onMenuClick = (menuKey, type, parentKey, icon, param) => {
    if (type === 'term') {
      _onMenuClick(GLOSSARY_TAB, GLOSSARY_TAB, null, GLOSSARY_ICON, {defKey: menuKey});
      return;
    }
    console.log(menuKey, type, parentKey, icon);
    const tabKey = menuKey + separator + type;
    const tempTabs = [...tabsRef.current];
    if (!tempTabs.some(t => t.tabKey === tabKey)) {
      tempTabs.push({
        tabKey,
        menuKey,
        type,
        icon,
        style: toolTab(type)?.style || (type === 'diagram' ? { overflow: 'hidden' } : {}),
        param,
      });
    } else if (param){
      tabInstanceRef.current[tabKey]?.twinkle(param.defKey);
    }
    updateTabs(tempTabs);
    updateActiveKey(tabKey);
    activeTabStack.current = activeTabStack.current.filter(k => k !== tabKey);
    activeTabStack.current.push(tabKey);
  };
  const _onContextMenu = (key, type, selectedMenu, parentKey) => {
    updateContextMenus(getMenus(key, type, selectedMenu, parentKey, groupTypeRef.current));
  };
  const _contextMenuClick = (e, m, callback) => {
    if (m.key === 'openGlossary') {
      _onMenuClick(GLOSSARY_TAB, GLOSSARY_TAB, null, GLOSSARY_ICON,
          m.dataType === 'term' ? {defKey: m.dataKey} : undefined);
      return;
    }
    if (m.key === 'addTerm') {
      // added under a subject area, the term belongs to it and shows where it was added
      const group = (dataSourceRef.current?.viewGroups || []).find(g => [m.dataKey, m.parentKey]
          .some(k => typeof k === 'string'
              && (k === g.id || k.split(separator)[0] === g.defKey)));
      const term = {
        ...emptyTerm(),
        defName: uniqueTermName(termsOf(dataSourceRef.current),
            FormatMessage.string({id: 'glossary.newName'})),
        ...(group ? {groups: [group.id]} : {}),
      };
      restProps.update(addTerm(dataSourceRef.current, term));
      callback && callback('glossary');
      _onMenuClick(GLOSSARY_TAB, GLOSSARY_TAB, null, GLOSSARY_ICON, {defKey: term.id});
      return;
    }
    if (m.key === 'deleteTerm') {
      const selected = (m.otherMenus || []).filter(o => o.type === 'term').map(o => o.key);
      const ids = selected.includes(m.dataKey) ? selected : [m.dataKey];
      Modal.confirm({
        title: FormatMessage.string({id: 'deleteConfirmTitle'}),
        message: FormatMessage.string({
          id: termsOf(dataSourceRef.current).some(t => ids.includes(t.id) && t.shared)
              ? 'glossary.deleteSharedConfirm' : 'glossary.deleteConfirm',
          data: {count: ids.length},
        }),
        onOk: () => {
          restProps.update(deleteTerms(dataSourceRef.current, ids));
          Message.success({title: FormatMessage.string({id: 'deleteSuccess'})});
        },
      });
      return;
    }
    if (m.key === 'splitRemark') {
      // eslint-disable-next-line no-use-before-define
      splitRemarks(m);
      return;
    }
    if (m.key === 'testData') {
      // the table under the pointer and the other tables selected with it
      const ids = (m.otherMenus || []).filter(o => o.type === 'entity').map(o => o.key);
      // eslint-disable-next-line no-use-before-define
      openTestData(ids.includes(m.dataKey) ? ids : ids.concat(m.dataKey));
      return;
    }
    dealMenuClick(dataSourceRef.current, m, restProps?.update, _tabClose,
        // eslint-disable-next-line no-use-before-define
        callback, genImg, _jumpDetail);
  };
  const getDataSource = () => {
    return dataSourceRef.current;
  };
  // Name and comment out of the remarks of tables the project already has: the tables of
  // the folder under the pointer, or the table under it and the ones selected with it.
  const splitRemarks = (m) => {
    const project = dataSourceRef.current;
    const remark = remarkSetting(project);
    const groups = project.viewGroups || [];
    const picked = (m.otherMenus || []).filter(o => o.type === 'entity').map(o => o.key);
    const inFolder = (e) => {
      if (!m.parentKey) {
        return true;
      }
      return m.parentKey === '__ungroup'
        ? !groups.some(g => (g.refEntities || []).includes(e.id))
        : groups.some(g => g.id === m.parentKey && (g.refEntities || []).includes(e.id));
    };
    const targets = (project.entities || []).filter(e => (m.dataType === 'entities'
      ? inFolder(e) : picked.concat(m.dataKey).includes(e.id)));
    // an open table is split as its tab has it, so edits not yet saved are kept
    const tabData = getAllTabData();
    const openTabs = Object.keys(tabData).map(k => ({tabKey: k, tab: tabData[k]}))
      .filter(({tab}) => tab.type === 'entity' && targets.some(e => e.id === tab.key));
    const count = targets.concat(openTabs.map(({tab}) => tab.data))
      .filter(e => hasSplittableComment([e], remark))
      .reduce((ids, e) => (ids.includes(e.id) ? ids : ids.concat(e.id)), []).length;
    if (count === 0) {
      Message.warring({title: FormatMessage.string({id: 'remarkSplit.none'})});
      return;
    }
    Modal.confirm({
      title: FormatMessage.string({id: 'menus.opt.splitRemark'}),
      message: <div style={{whiteSpace: 'pre-wrap', maxWidth: 520}}>
        {FormatMessage.string({
          id: 'remarkSplit.confirm',
          data: {count, separator: Array.from(remark.separator).map(c => `「${c}」`).join(' ')},
        })}
      </div>,
      onOk: () => {
        const ids = targets.map(e => e.id);
        const current = dataSourceRef.current;
        restProps.update({
          ...current,
          entities: (current.entities || [])
            .map(e => (ids.includes(e.id) ? namedByComment([e], remark)[0] : e)),
        });
        openTabs.forEach(({tabKey, tab}) => {
          const data = namedByComment([tab.data], remark)[0];
          replaceDataByTabId(tabKey, {...tab, data});
          notify('tabDataChange', {id: tab.key, d: data});
        });
        Message.success({title: FormatMessage.string({id: 'remarkSplit.done', data: {count}})});
      },
    });
  };
  const resize = (factor) => {
    const cavRef = getCurrentCav();
    if (cavRef) {
      cavRef.validateScale(factor);
    }
  };
  const genImg = (useBase = false, filterDiagrams = [], imageType = 'svg') => {
    const currentDiagrams = dataSourceRef.current?.diagrams || [];
    const diagrams = filterDiagrams.length === 0 ? currentDiagrams
        : currentDiagrams.filter(d => filterDiagrams.includes(d.id));
    return new Promise((resolve) => {
      const length = diagrams.length || 0;
      let count = 0;
      restProps.openLoading(FormatMessage.string({
        id: 'toolbar.exportWordStep1',
        data: { count, length },
      }));
      imgAll({
        ...dataSourceRef.current,
        diagrams,
      }, () => {
        count += 1;
        restProps.openLoading(FormatMessage.string({
          id: 'toolbar.exportWordStep1',
          data: { count, length },
        }));
      }, useBase, imageType).then((res) => {
        restProps.closeLoading();
        resolve(res);
      }).catch(() => {
        restProps.closeLoading();
      });
    });
  };
  const generateSimpleFile = (fileType) => {
    generateFile(fileType, dataSourceRef.current, (callback) => {
      genImg(true, [], 'svg').then((res) => {
        callback(res);
      });
    });
  };

  const dealExportFile = (result, file) => {
    if (result.status === 'FAILED') {
      const termReady = (term) => {
        term.write(typeof result.body === 'object' ? JSON.stringify(result.body, null, 2)
            : result.body);
      };
      restProps.closeLoading();
      Modal.error({
        bodyStyle: {width: '80%'},
        contentStyle: {width: '100%', height: '100%'},
        title: FormatMessage.string({id: 'optFail'}),
        message: <div>
          <div style={{textAlign: 'center'}}><FormatMessage id='dbConnect.log'/><a onClick={showItemInFolder}>{getLogPath()}</a></div>
          <Terminal termReady={termReady}/>
        </div>,
      });
    } else {
      restProps.closeLoading();
      Modal.success({
        title: FormatMessage.string({
          id: 'toolbar.exportSuccess',
        }),
        message: FormatMessage.string({
          id: 'toolbar.exportPath',
          data: {path: file},
        }),
      });
    }
  };

  const exportExcel = () => {
    selectDir(dataSourceRef.current.name, 'xlsx')
        .then((file) => {
          restProps.openLoading(FormatMessage.string({id: 'toolbar.exportExcel'}));
          connectDB(dataSourceRef.current, configRef.current, {
            sinerFile: projectInfo,
            outFile: file,
          }, 'GenExcelImpl', (result) => {
            dealExportFile(result, file);
          });
        });
  };
  const exportWord = () => {
    openModal(<ExportWord
      save={restProps.save}
      projectInfo={projectInfoRef.current}
      dataSource={dataSourceRef.current}
      onOk={(t, filterDataSource) => {
      selectWordFile(dataSourceRef.current, t)
          .then(([dir, template]) => {
            genImg(false, [], 'png').then((imgDir) => {
              //console.log(template, imgDir);
              restProps.openLoading(FormatMessage.string({id: 'toolbar.exportWordStep2'}));
              connectDB(filterDataSource || dataSourceRef.current, configRef.current, {
                sinerFile: projectInfo,
                docxTpl: template,
                imgDir: imgDir,
                imgExt: '.png',
                outFile: dir,
              }, 'GenDocx', (result) => {
                dealExportFile(result, dir);
              });
            });
          });
    }}/>, {
      bodyStyle: { width: '70%' },
      title: FormatMessage.string({id: 'toolbar.exportWord'}),
    });
  };
  const exportImg = (type) => {
    const cavRef = getCurrentCav();
    cavRef.exportImg(type);
  };
  /**
   * 计算类型的度量，长度,精度
   * 初衷：各个数据库类型和写法的不一致也能在逆向解析中成功识别到domain，比如 整型字段
   * mysql: INT
   * oracle: NUMBER(10), 如果也写成int，则oracle中会是 NUMBER(38)
   * 在oralce中得到的某个field为：
   * {
   *   "len": 10,
   *   "scale": null,
   *   "type": "NUMBER",
   *   "typeFullName": "NUMBER(10)"
   * }
   * 就能匹配上如下的mapping和domain了
   * 如下的mapping：
   * {
   *   "defKey": "int",
   *   "id": "IDxINT",
   *   "defName": "整数",
   *   "IDxMYSQL": "INT",
   *   "IDxORACLE": "NUMBER(10)",
   *   "IDxJAVA": "Integer"
   * },
   * 以及如下的domain定义：
   * {
   *   "defKey": "Int",
   *   "defName": "整数(INT)",
   *   "applyFor": "IDxINT",
   *   "len": "",
   *   "scale": "",
   *   "uiHint": "",
   *   "id": "IDxDOMAINxInt"
   * }
   * @param {String} len - 字段长度
   * @param {String} scale - 字段精度
   * @returns (长度[,精度]) 或者 ''
   */
  const calcMeasure = (len = '', scale = '') => {
    if (!len) {
      return '';
    }
    if (!scale) {
      return `(${len})`;
    }
    return `(${len},${scale}`;
  };
  const calcDomain = (data = [], dbKey = null, finalDomains) => {
    const dataTypeSupports = _.get(dataSourceRef.current, 'profile.dataTypeSupports', []);
    const defaultDb = _.get(dataSourceRef.current, 'profile.default.db', dataTypeSupports[0]);
    const mappings = _.get(dataSourceRef.current, 'dataTypeMapping.mappings', []);
    const domains = finalDomains || _.get(dataSourceRef.current, 'domains', []);
    const dbConn = dataSourceRef.current?.dbConn || [];
    const currentDb = dbConn.filter(d => d.defKey === dbKey)[0]?.type || defaultDb;
    const omitNames = ['autoIncrementName', 'notNullName', 'primaryKeyName', 'typeFullName', 'rowNo', 'typeFullName'];
    return data.map((d) => {
      return {
        ...updateHeaders(d, 'entity', true),
        fields: (d.fields || []).map((f) => {
          const domainData = domains.map((domain) => {
            const mapping = mappings.filter(m => m.id === domain.applyFor)[0];
            return {
              id: domain.id,
              // 为了存储到后面的 baseType
              applyFor: domain.applyFor,
              type: `${mapping?.[currentDb]?.toLocaleLowerCase()}${calcMeasure(domain.len || '', domain.scale || '')}`,
            };
          }).filter(domain => domain.type === `${f.type?.toLocaleLowerCase()}${calcMeasure(f.len || '', f.scale || '')}`)[0];
          const domain = domainData?.id || '';
          if (domain) {
            return {
              ..._.omit(f, omitNames),
              domain,
              len: '',
              scale: '',
              // 有domain后，type置空，才能根据domain以及目标数据库来动态生成类型
              type: '',
              baseType: domainData.applyFor,
            };
          }
          return {
            ..._.omit(f, omitNames),
            len: f.len === null ? '' : f.len,
            scale: f.scale === null ? '' : f.scale,
            domain: '',
          };
        }),
      };
    });
  };
  const followConn = (dataSource, conn) => {
    const db = dbToFollow(dataSource, conn);
    if (!db) {
      return dataSource;
    }
    Message.success({title: FormatMessage.string({id: 'connDb.followed', data: {name: db.defKey}})});
    return transformFieldType(withDefaultDb(dataSource, db.id), dataSource.profile?.default?.db);
  };
  const injectDataSource = (dataSource, modal, title) => {
    restProps?.update({...dataSource});
    Message.success({title: title || FormatMessage.string({id: 'optSuccess'})});
    modal && modal.close();
  };
  const importFromPDMan = (type) => {
    Upload('application/json', (data, file) => {
      try {
        let newData = (type === 'chiner' || type === 'PDManer') ? JSON.parse(data) : pdman2sino(JSON.parse(data), file.name);
        let modal;
        const onCancel = () => {
          modal.close();
        };
        const compareType = compareVersion('3.5.0', newData.version.split('.')) ? 'defKey' : 'old';
        newData = reduceProject(newData, compareType);
        const checkDefaultDb = () => {
          const dbPath = 'profile.default.db';
          const dataTypeSupportsPath = 'profile.dataTypeSupports';
          const newDefault = _.get(newData, dbPath);
          const currentDefault = _.get(dataSourceRef.current, dbPath);
          const newDataTypeSupport = _.get(newData, dataTypeSupportsPath, [])
              .find(d => d.id === newDefault)?.defKey?.toLocaleLowerCase() || '';
          const currentDataTypeSupport = _.get(dataSourceRef.current, dataTypeSupportsPath, [])
              .find(d => d.id === currentDefault)?.defKey?.toLocaleLowerCase() || '';
          return newDefault === currentDefault || newDataTypeSupport === currentDataTypeSupport;
        };
        const checkResult = checkDefaultDb();
        const injectData = () => {
          const onOk = () => {
            const importData = importPdRef.current.getData()
                .reduce((a, b) => a.concat((b.fields || [])
                    .map(f => ({
                      ...f,
                      group: b.id,
                    }))), []);
            restProps.openLoading();
            const newGroups = pickNewGroups(importPdRef.current.getData());
            mergeDataSource(dataSourceRef.current, {
              ...newData,
              viewGroups: (newData.viewGroups || []).concat(newGroups),
            }, importData, true, (d) => {
              if(d) {
                injectDataSource(d, modal);
              } else {
                modal?.close();
              }
              restProps.closeLoading();
            });
          };
          const allRefEntities = newData.viewGroups.reduce((a, b) => a.concat(b.refEntities), []);
          restProps.closeLoading();
          modal = openModal(<ImportPd
            defaultSelected={newData.diagrams.reduce((a, b) => a
                  .concat((b.canvasData?.cells || []).map(c => c.originKey)
                      .filter(c => !!c)), [])}
            customerData={newData.viewGroups.map((g) => {
                return {
                  ...g,
                  id: dataSourceRef.current.viewGroups
                      ?.filter(group => group.defKey === g.defKey)[0]?.id || g.id,
                  fields: (newData.entities || [])
                      .filter(e => (g.refEntities || [])
                          .includes(e.id)),
                };
              }).concat({
                id: '',
                defKey: '',
                defName: FormatMessage.string({id: 'components.select.empty'}),
                fields: newData.entities.filter(e => !allRefEntities.includes(e.id)),
              })}
            ref={importPdRef}
            dataSource={dataSourceRef.current}
          />, {
            bodyStyle: {width: '80%'},
            buttons: [
              <Button type='primary' key='ok' onClick={onOk}><FormatMessage id='button.ok'/></Button>,
              <Button key='cancel' onClick={onCancel}><FormatMessage id='button.cancel'/></Button>],
            // eslint-disable-next-line no-nested-ternary
            title: FormatMessage.string({id: `toolbar.${type === 'chiner' ? 'importCHNR' : (type === 'PDManer' ? 'importPDManer' : 'importPDMan')}`}),
          });
        };
        if (checkResult) {
          injectData();
        } else {
          restProps.closeLoading();
          Modal.confirm({
            title: FormatMessage.string({id: 'importConfirmTitle'}),
            message: FormatMessage.string({id: 'importConfirm'}),
            onOk:() => {
              injectData();
            },
          });
        }
      } catch (err) {
        console.log(err);
        Modal.error({
          title: FormatMessage.string({id: 'optFail'}),
          message: err.message,
        });
      }
    }, (file) => {
      const calcResult = () => {
        if (type === 'chiner') {
          return file.name.endsWith('.chnr.json');
        } else if (type === 'PDManer') {
          return file.name.endsWith('.pdma.json');
        }
        return file.name.endsWith('.pdman.json');
      };
      const result = calcResult();
      if (!result) {
        Modal.error({
          title: FormatMessage.string({id: 'optFail'}),
          // eslint-disable-next-line no-nested-ternary
          message: FormatMessage.string({id: type === 'chiner' ? 'invalidCHNRFile' : (type === 'PDManer' ? 'invalidPDManerFile' : 'invalidPDManFile')}),
        });
      }
      if(result) {
        restProps.openLoading();
      }
      return result;
    });
  };
  const dealParseFile = (result, type, dialect) => {
    if (result.status === 'FAILED') {
      const termReady = (term) => {
        term.write(typeof result.body === 'object' ? JSON.stringify(result.body, null, 2)
            : result.body);
      };
      Modal.error({
        bodyStyle: {width: '80%'},
        contentStyle: {width: '100%', height: '100%'},
        title: FormatMessage.string({id: 'optFail'}),
        message: <div>
          {dialect === FALLBACK_DIALECT && <div><FormatMessage id='ddlImport.genericFailed'/></div>}
          <div style={{textAlign: 'center'}}><FormatMessage id='dbConnect.log'/><a onClick={showItemInFolder}>{getLogPath()}</a></div>
          <Terminal termReady={termReady}/>
        </div>,
      });
      restProps.closeLoading();
    } else if (result.report && (result.body || []).length === 0) {
      restProps.closeLoading();
      Modal.error({
        title: FormatMessage.string({id: 'optFail'}),
        message: <DdlReport report={result.report} empty/>,
      });
    } else {
      restProps.closeLoading();
      const entities = (result.body?.tables || result.body?.entities || result.body || [])
          .map((t) => {
        const fields = (t.fields || []).map(f => ({...f, id: Math.uuid()}));
        return {
          ...t,
          id: Math.uuid(),
          fields,
          oldId: t.id,
          indexes: (t.indexes || []).map(i => ({
            ...i,
            id: Math.uuid(),
            fields: (i.fields || []).map((f) => {
              return {
                ...f,
                fieldDefKey: fields.find(field => field.defKey.toLocaleLowerCase() ===
                        f.fieldDefKey.toLocaleLowerCase())?.id
                    || f.fieldDefKey,
                id: Math.uuid(),
              };
            }),
          })),
        };
      });
      const dicts = (result.body?.dicts || []).map((d) => {
        return {
          ...d,
          id: d.id || Math.uuid(),
          items: (d.items || []).map((i) => {
            return {
              ..._.omit(i, ['rowNo', 'enabledName']),
              id: Math.uuid(),
            };
          }),
        };
      });
      const viewGroups = (result.body?.groupTopics || result.body?.viewGroups)?.map((g) => {
        return {
          ...g,
          id: dataSourceRef.current.viewGroups
              ?.filter(group => group.defKey === g.defKey)[0]?.id || g.id || Math.uuid(),
          fields: (entities || [])
              .filter(e => (g.refEntities || [])
                  .includes(e.oldId)).map(e => _.omit(e, 'oldId')),
          refViews: [],
          refDiagrams: [],
          refDicts: [],
        };
      });
      let modal;
      const onCancel = () => {
        modal.close();
      };
      const onOk = () => {
        console.log('====');
        const importData = importPdRef.current.getData()
            .reduce((a, b) => a.concat((b.fields || [])
                .map(f => ({
                  ...f,
                  group: b.id,
                }))), []);
        const domains = calcDomains(result.body?.domains || [], dataSourceRef.current.dataTypeMapping?.mappings, 'defKey');
        const finallyDomains = mergeData(dataSourceRef.current?.domains || [],
            domains,false, false);
        restProps.openLoading();
        mergeDataSource(dataSourceRef.current,
            {
              domains,
              dicts,
              viewGroups: (viewGroups || [])
                  .map((g) => {
                    return {
                      ..._.omit(g, 'fields'),
                      refEntities: g.fields.map(f => f.id),
                    };
                  }).concat(pickNewGroups(importPdRef.current.getData())),
            }, calcDomain(importData, null, finallyDomains), true, (d) => {
              if(d) {
                injectDataSource(d, modal);
              } else {
                modal?.close();
              }
              restProps.closeLoading();
            });
      };
      const allRefEntities = (viewGroups || [])
          .reduce((a, b) => a.concat(b.fields.map(f => f.id)), []);
      modal = openModal(<ImportPd
        notice={<DdlReport report={result.report}/>}
        customerData={viewGroups ? viewGroups.concat({
            id: '',
            defKey: '',
            defName: FormatMessage.string({id: 'components.select.empty'}),
            fields: entities.filter(e => !allRefEntities.includes(e.id)).map(e => _.omit(e, 'oldId')),
          }) : null}
        data={entities.map(e => _.omit(e, 'oldId'))}
        ref={importPdRef}
        dataSource={dataSourceRef.current}
      />, {
        bodyStyle: {width: '80%'},
        buttons: [
          <Button type='primary' key='ok' onClick={onOk}><FormatMessage id='button.ok'/></Button>,
          <Button key='cancel' onClick={onCancel}><FormatMessage id='button.cancel'/></Button>],
        title: FormatMessage.string({id: `toolbar.${type}`}),
      });
    }
  };
  const importFromExcel = () => {
    let model;
    const onPicker = () => {
      Upload('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', (file) => {
        model && model.close();
        restProps.openLoading();
        connectDB(dataSourceRef.current, configRef.current, {
          excelFile: file.path,
        }, 'ParseExcelFileImpl', (result) => {
          dealParseFile(result);
        });
      }, (f) => {
        return f.name.endsWith('.xlsx');
      }, false);
    };
    model = openModal(<ImportExcel onPicker={onPicker}/>, {
      title: FormatMessage.string({id: 'toolbar.importExcel'}),
    });
  };
  // The tables of a PDM file join the open project with their domains, references and
  // diagrams. The file is read here, the same way as when it is opened on its own.
  const pickFromPdm = (imported, project, file, xml) => {
    const sameKey = (a, b) => `${a || ''}`.toLowerCase() === `${b || ''}`.toLowerCase();
    // A package of the file is the project's group of the same code, or a new group.
    const fileGroups = (imported.viewGroups || []).map(g => ({
      ...g,
      id: (project.viewGroups || []).find(o => sameKey(o.defKey, g.defKey))?.id || g.id,
    }));
    const grouped = fileGroups.reduce((a, g) => a.concat(g.refEntities), []);
    const tablesOf = keep => imported.entities.filter(keep);
    let modal;
    const onOk = () => {
      const picked = importPdRef.current.getData();
      const groupOf = {};
      picked.forEach(g => (g.fields || []).forEach((f) => { groupOf[f.id] = g.id; }));
      const newGroups = pickNewGroups(picked).concat(fileGroups
        .filter(g => !(project.viewGroups || []).some(o => o.id === g.id)
          && picked.some(p => p.id === g.id && (p.fields || []).length > 0))
        .map(g => ({...g, refEntities: [], refDiagrams: []})));
      injectDataSource(rememberSource(mergePdm(dataSourceRef.current, imported,
        {entityIds: Object.keys(groupOf), groupOf, newGroups}), file.name, xml), modal);
    };
    modal = openModal(<ImportPd
      customerData={fileGroups.length > 0 ? fileGroups.map(g => ({
        id: g.id,
        defKey: g.defKey,
        defName: g.defName,
        fields: tablesOf(e => g.refEntities.includes(e.id)),
      })).concat({
        id: '',
        defKey: '',
        defName: FormatMessage.string({id: 'components.select.empty'}),
        fields: tablesOf(e => !grouped.includes(e.id)),
      }) : null}
      data={imported.entities}
      ref={importPdRef}
      dataSource={project}
    />, {
      bodyStyle: {width: '80%'},
      buttons: [
        <Button type='primary' key='ok' onClick={onOk}><FormatMessage id='button.ok'/></Button>,
        <Button key='cancel' onClick={() => modal.close()}><FormatMessage id='button.cancel'/></Button>],
      title: FormatMessage.string({id: 'toolbar.importPowerDesigner'}),
    });
  };
  // A file whose comments hold the remark separator is split only if the user says so.
  const importFromPdm = () => {
    Upload('', (xml, file) => {
      const project = dataSourceRef.current;
      let read;
      try {
        read = pdmToDataSource(xml, project, {createEntity: () => getEmptyEntity()});
      } catch (err) {
        Modal.error({
          title: FormatMessage.string({id: 'optFail'}),
          message: `${FormatMessage.string({id: 'invalidPdmFile'})}: ${err.message}`,
        });
        return;
      }
      const remark = remarkSetting(project);
      if (!hasSplittableComment(read.entities, remark)) {
        pickFromPdm(read, project, file, xml);
        return;
      }
      Modal.confirm({
        title: FormatMessage.string({id: 'pdm.splitCommentTitle'}),
        message: <div style={{whiteSpace: 'pre-wrap', maxWidth: 520}}>
          {FormatMessage.string({
            id: 'pdm.splitCommentConfirm',
            data: {separator: Array.from(remark.separator).map(c => `「${c}」`).join(' ')},
          })}
        </div>,
        onOk: () => pickFromPdm({...read, entities: namedByComment(read.entities, remark)},
          project, file, xml),
        onCancel: () => pickFromPdm(read, project, file, xml),
      });
    }, (file) => {
      const valid = /\.pdm$/i.test(file.name);
      !valid && Modal.error({
        title: FormatMessage.string({id: 'optFail'}),
        message: FormatMessage.string({id: 'invalidPdmFile'}),
      });
      return valid;
    });
  };
  // The whole project as a PDM file, written onto the file it was imported from if any.
  // A file saved from the project is offered in the folder of the project.
  const besideProject = name => (projectInfoRef.current
    ? dirSplicing(dirname(projectInfoRef.current), name) : name);
  const exportPdm = () => {
    const project = dataSourceRef.current;
    const fail = err => err?.message && Modal.error({
      title: FormatMessage.string({id: 'pdm.createFail'}),
      message: err.message,
    });
    try {
      const xml = projectToPdm(project);
      saveFile(xml, [{name: 'PDM', extensions: ['pdm']}],
        p => (/\.pdm$/i.test(p) ? p : `${p}.pdm`),
        {defaultPath: besideProject(`${project.name || 'model'}.pdm`)})
        .then(() => Message.success({title: FormatMessage.string({id: 'optSuccess'})}))
        .catch(fail);
    } catch (err) {
      fail(err);
    }
  };
  const importDDL = () => openDdlImport(dataSourceRef.current, (path, key) => {
    restProps.openLoading();
    dialectOf(key).parse(path, {
      dataSource: dataSourceRef.current,
      readFile: p => fs.readFileSync(p),
      runEngine: p => new Promise(resolve => connectDB(dataSourceRef.current, configRef.current,
        {ddlFile: p}, 'DDLParseImpl', resolve)),
    }).then(result => dealParseFile(result, 'importDDL', key)).catch((err) => {
      restProps.closeLoading();
      Modal.error({
        title: FormatMessage.string({id: 'optFail'}),
        message: FormatMessage.string({id: 'ddlImport.readFail', data: {message: err.message}}),
      });
    });
  });
  const importConfig = () => {
    Upload('application/json', (d) => {
      const next = applySettings(dataSourceRef.current, JSON.parse(d));
      restProps?.update(next);
      refreshTabHeaders(next, false);
      shareSettings(next);
      Message.success({title: FormatMessage.string({id: 'optSuccess'})});
    }, (file) => {
      const result = file.name.endsWith('.json');
      if (!result) {
        Modal.error({
          title: FormatMessage.string({id: 'optFail'}),
          message: FormatMessage.string({id: 'invalidConfigFile'}),
        });
      }
      return result;
    });
  };
  const exportConfig = () => {
    Download(
      [JSON.stringify(portableSettings(dataSourceRef.current), null, 2)],
      'application/json',
      `${dataSourceRef.current.name}-${FormatMessage.string({id: 'toolbar.setting'})}-${moment().format('YYYYMDHHmmss')}.json`);

  };
  const exportDicts = () => {
    let data = {
      dicts: dataSourceRef.current.dicts || [],
    };
    Download(
        [JSON.stringify(data, null, 2)],
        'application/json',
        `${dataSourceRef.current.name}-${FormatMessage.string({id: 'toolbar.dicts'})}-${moment().format('YYYYMDHHmmss')}.json`);

  };
  const importDicts = () => {
    Upload('application/json', (d) => {
      const data = JSON.parse(d);
      if (!data.dicts) {
        Modal.error({
          title: FormatMessage.string({id: 'optFail'}),
          message: FormatMessage.string({id: 'invalidDictsFile'}),
        });
      } else {
        restProps?.update(
            {
              ...dataSourceRef.current,
              dicts: mergeData(dataSourceRef.current.dicts || [], data.dicts, false, true),
            },
        );
        Message.success({title: FormatMessage.string({id: 'optSuccess'})});
      }
    }, (file) => {
      const result = file.name.endsWith('.json');
      if (!result) {
        Modal.error({
          title: FormatMessage.string({id: 'optFail'}),
          message: FormatMessage.string({id: 'invalidDictsFile'}),
        });
      }
      return result;
    });
  };
  const exportDomains = (type) => {
    const codeTemplates = _.get(dataSourceRef.current, 'profile.codeTemplates', [])
        .filter((t) => {
          if (type === 'dbDDL') {
            return (t.applyFor !== 'dictSQLTemplate') && (t.type === 'dbDDL');
          } else {
            return t.type === 'appCode';
          }
        });
    const dataTypeMapping = _.get(dataSourceRef.current, 'dataTypeMapping', {});
    Download(
      [JSON.stringify({
        codeTemplates,
        dataTypeSupports: _.get(dataSourceRef.current, 'profile.dataTypeSupports', [])
            .filter(d => codeTemplates.findIndex(c => c.applyFor === d.id) > -1),
        dataTypeMapping: {
          ...dataTypeMapping,
          mappings: (dataTypeMapping.mappings).map(m => Object.keys(m).reduce((a, b) => {
            const names = ['defKey', 'defName', 'id'];
            if (!names.includes(b) && codeTemplates.findIndex(c => c.applyFor === b) < 0) {
              return a;
            }
            return {
              ...a,
              [b]: m[b],
            };
          }, {})),
        },
        domains: _.get(dataSourceRef.current, 'domains', []),
      }, null, 2)],
      'application/json',
      `${dataSourceRef.current.name}-${FormatMessage.string({id: `${type === 'dbDDL' ? 'domainTab' : `project.${type}`}`})}-${moment().format('YYYYMDHHmmss')}.json`);
  };
  const importDomains = (type) => {
    Upload('application/json', (d) => {
      const data = JSON.parse(d);
      if (!data.domains) {
        Modal.error({
          title: FormatMessage.string({id: 'optFail'}),
          message: type ? FormatMessage.string({id: 'invalidAppCodesFile'}) : FormatMessage.string({id: 'invalidDomainsFile'}),
        });
      } else {
        restProps?.update(
            mergeDomains(dataSourceRef.current, data, type));
        Message.success({title: FormatMessage.string({id: 'optSuccess'})});
      }
    }, (file) => {
      const result = file.name.endsWith('.json');
      if (!result) {
        Modal.error({
          title: FormatMessage.string({id: 'optFail'}),
          message: FormatMessage.string({id: 'invalidDomainsFile'}),
        });
      }
      return result;
    });
  };
  const reverseToPdm = (data, dbKey, addToProject) => {
    const conn = (dataSourceRef.current?.dbConn || []).find(d => d.defKey === dbKey) || {};
    try {
      const linked = resolveColumnDomains(dataSourceRef.current, data, conn.type);
      const xml = createPdm({
        ...linked.dataSource,
        entities: remarksAsComments(linked.entities).map(e => ({...e, id: e.id || Math.uuid()})),
      }, {
        name: conn.defName,
        dbId: conn.type,
        domainIds: Object.values(linked.links).map(l => l.domain),
      });
      saveFile(xml, [{name: 'PDM', extensions: ['pdm']}],
        p => (/\.pdm$/i.test(p) ? p : `${p}.pdm`),
        {defaultPath: besideProject(`${conn.defName || 'model'}.pdm`)}).then(({filePath}) => {
        Modal.confirm({
          title: FormatMessage.string({id: 'pdm.addToProjectTitle'}),
          message: <div style={{whiteSpace: 'pre-wrap', maxWidth: 520, wordBreak: 'break-all'}}>
            {FormatMessage.string({
              id: 'pdm.addToProject',
              data: {count: data.length, path: filePath},
            })}
          </div>,
          onOk: addToProject,
        });
      }).catch((err) => {
        err?.message && Modal.error({
          title: FormatMessage.string({id: 'pdm.createFail'}),
          message: err.message,
        });
      });
    } catch (err) {
      Modal.error({title: FormatMessage.string({id: 'pdm.createFail'}), message: err.message});
    }
  };
  // `done(made)` hears whether the tables are in the project; `title` is the message of that;
  // `loading` stands for the page's spinner when the caller shows a cover of its own
  const addToProject = (data, dbKey, newGroups, {modal, title, done, loading} = {}) => {
    const {open, close} = loading || {open: restProps.openLoading, close: restProps.closeLoading};
    open();
    const conn = (dataSourceRef.current?.dbConn || []).find(c => c.defKey === dbKey);
    const linked = resolveColumnDomains(
        followConn(dataSourceRef.current, conn), data, conn?.type);
    mergeDataSource(linked.dataSource, {viewGroups: newGroups || []},
        keepColumnDomains(calcDomain(data, dbKey, dataSourceRef.current.domains || []),
          linked.links), true, (d) => {
          if(d) {
            injectDataSource(d, modal, title);
          } else {
            modal?.close();
          }
          close();
          done && done(!!d);
        });
  };
  const importFromDb = (toPdm) => {
    // 判断是否已经存在数据库连接
    const dbConn = dataSourceRef.current?.dbConn || [];
    if (dbConn.length === 0) {
      Modal.error({
        title: FormatMessage.string({id: 'optFail'}),
        message: FormatMessage.string({id: 'dbReverseParse.emptyDbConn'}),
      });
    } else {
      let modal;
      const onClose = () => {
        modal && modal.close();
      };
      const onOk = (data, dbKey, newGroups) => {
        if (toPdm) {
          reverseToPdm(data, dbKey, () => addToProject(data, dbKey, newGroups, {modal}));
          return;
        }
        addToProject(data, dbKey, newGroups, {modal});
      };
      modal = openModal(<DbReverseParse
        openLoading={restProps.openLoading}
        closeLoading={restProps.closeLoading}
        config={configRef.current}
        onOk={onOk}
        onClose={onClose}
        dataSource={dataSourceRef.current}
      />, {
        closeable: false,
        title: FormatMessage.string({id: toPdm ? 'pdm.reverseToPdm' : 'toolbar.importDb'}),
        bodyStyle: { width: '80%' },
      });
    }
  };
  const exportSql = (type) => {
    let modal;
    const onClose = () => {
      modal && modal.close();
    };
    modal = openModal(<ExportSql templateType={type} dataSource={dataSourceRef.current}/>, {
      title: FormatMessage.string({id: `toolbar.${type === 'dict' ? 'exportDict' : 'exportSql'}`}),
      bodyStyle: { width: '80%' },
      buttons: [
        <Button key='onClose' onClick={onClose}>
          <FormatMessage id='button.close'/>
        </Button>,
      ],
    });
  };
  const createEmptyTable = (e, key, type) => {
    const cavRef = getCurrentCav();
    cavRef?.startDrag(e, key, type);
    return cavRef;
  };
  // Read at each drag: the model tree draws its rows with a function made once, so this reads
  // refs and not state. A table row drags its name only while a SQL query tab is in front.
  const tableNameDrag = () => tabsRef.current
    .find(t => t.tabKey === activeKeyRef.current)?.type === 'sqlConsole';
  const tableDropBusy = useRef(false);
  const dropTable = createTableDrop({
    getDataSource: () => dataSourceRef.current,
    getConfig: () => configRef.current,
    busy: tableDropBusy,
    openProgress,
    addToProject,
  });
  const createTopicNode = (e) => {
    // Message.warring({title: FormatMessage.string({id: 'wait'})});
    const cavRef = getCurrentCav();
    cavRef?.createTopicNode(e);
  };
  const quickCompareDb = () => {
    setMenuType('4');
    setVersionType('2');
  };
  const createNode = (e, type) => {
    const cavRef = getCurrentCav();
    cavRef?.startRemarkDrag(e, type);
  };
  const createGroupNode = (e) => {
    const cavRef = getCurrentCav();
    cavRef?.startGroupNodeDrag(e);
  };
  const createPolygonNode = (e) => {
    const cavRef = getCurrentCav();
    cavRef?.startPolygonNodeDrag(e);
  };
  const createCircleNode = (e) => {
    const cavRef = getCurrentCav();
    cavRef?.createCircleNode(e);
  };
  const alignment = (align) => {
    const cavRef = getCurrentCav();
    cavRef?.alignment(align);
  };
  const themeChange = () => {
    const themeMode = dataSourceRef.current?.profile?.themeMode || 'themeDay';
    restProps?.update({
      ...dataSourceRef.current,
      profile: {
        ...dataSourceRef.current.profile,
        themeMode: themeMode === 'themeDay' ? 'themeNigh' : 'themeDay',
      },
    });
  };
  const showHistory = () => {
    let modal;
    const onCancel = () => {
      modal && modal.close();
    };
    const close = () => {
      onCancel();
      _tabCloseAll();
    };
    modal = openModal(<History
      config={config}
      close={close}
      info={projectInfoRef.current}
      data={dataSourceRef.current}
      openLoading={restProps.openLoading}
      closeLoading={restProps.closeLoading}
      updateProject={restProps.update}
    />, {
      bodyStyle: { width: '60%' },
      buttons:  [
        <Button key='cancel' onClick={onCancel}>
          <FormatMessage id='button.close'/>
        </Button>],
      title: FormatMessage.string({id: 'toolbar.history'}),
    });
  };
  const quickCompareTable = () => {
    let modal;
    const onCancel = () => {
      modal && modal.close();
    };
    modal = openModal(<CompareTable
      getDataSource={getDataSource}
      updateProject={restProps.update}
      openLoading={restProps.openLoading}
      closeLoading={restProps.closeLoading}
      dataSource={dataSourceRef.current}
    />, {
      bodyStyle: { width: '90%' },
      buttons:  [
        <Button key='cancel' onClick={onCancel}>
          <FormatMessage id='button.close'/>
        </Button>],
      title: FormatMessage.string({id: 'toolbar.compareTable'}),
    });
  };
  const extTools = {
    impactAnalysis: [ImpactAnalysis, 'impact.title', '70%'],
    modelCompare: [ModelCompare, 'modelCompare.title'],
    dbObject: [DbObject, 'dbObject.title'],
    report: [Report, 'report.title'],
    entityTemplate: [EntityTemplate, 'entityTemplate.title', '70%'],
    modelEdit: [ModelEdit, 'modelEdit.title'],
    // test data: the rule library; the generate window is opened by `openTestData`
    testDataRules: [TestDataRules, 'testDataRule.title'],
  };
  const openExtTool = (key, extraProps) => {
    let modal;
    // A tool may ask to be consulted before it is closed, e.g. for unsaved changes.
    let guard = null;
    const tryClose = () => (guard ? guard(() => modal && modal.close()) : modal && modal.close());
    // a tool that is a list beside a form takes the narrower of the two window sizes
    const [Com, title, width = '90%'] = extTools[key];
    modal = openModal(<Com
      onCloseGuard={(fn) => { guard = fn; }}
      dataSource={dataSourceRef.current}
      getDataSource={getDataSource}
      updateDataSource={restProps.update}
      config={configRef.current}
      openLoading={restProps.openLoading}
      closeLoading={restProps.closeLoading}
      {...extraProps}
    />, {
      bodyStyle: { width },
      buttons:  [
        <Button key='cancel' onClick={tryClose}>
          <FormatMessage id='button.close'/>
        </Button>],
      beforeClose: tryClose,
      title: FormatMessage.string({id: title}),
    });
  };
  const toggleCase = () => {
    let modal;
    let tempValue;
    const onChange = (value) => {
      tempValue = value;
    };
    const onOk = () => {
      if (tempValue) {
        const toggleDatasource = toggleCaseDataSource(tempValue, dataSourceRef.current);
        restProps?.update(
            {
              ...toggleDatasource,
              profile: {
                ...toggleDatasource.profile,
                DDLToggleCase: tempValue?.DDLToggleCase || toggleDatasource?.profile?.DDLToggleCase,
              },
            },
        );
        const allTab = getAllTabData();
        Object.keys(allTab).map(t => ({tabKey: t, tabData: allTab[t]})).forEach((t) => {
          const type = t.tabData.type;
          if (type === 'entity' || type === 'view') {
            const data = toggleCaseEntityOrView(t.tabData.data, tempValue);
            if (data) {
              replaceDataByTabId(t.tabKey, {
                ...t.tabData,
                data,
              });
              notify('tabDataChange', {id: t.tabData.key, d: data});
            }
          }
        });
      }
      Message.success({title: FormatMessage.string({id: 'optSuccess'})});
      modal && modal.close();
    };
    const onCancel = () => {
      modal && modal.close();
    };
    modal = openModal(<ToggleCase
      onChange={onChange}
      dataSource={dataSourceRef.current}
    />, {
      bodyStyle: { width: '400px' },
      buttons:  [<Button type='primary' key='ok' onClick={onOk}>
        <FormatMessage id='button.ok'/>
      </Button>,
        <Button key='cancel' onClick={onCancel}>
          <FormatMessage id='button.cancel'/>
        </Button>],
      title: FormatMessage.string({id: 'toolbar.toggleCase'}),
    });
  };
  const domainMenu = useMemo(() => {
    if(menuType === '2') {
      return [
        {
          id: 'dataTypeMapping',
          defKey: 'dataTypeMapping',
          type: 'dataTypeMapping',
          icon: 'fa-cube',
          defName: FormatMessage.string({id: 'project.dataTypeMapping'}),
          children: (restProps.dataSource?.dataTypeMapping?.mappings || []).map(d => ({...d, type: 'mapping'})),
        },
        {
          id: 'domains',
          defKey: 'domains',
          type: 'domains',
          icon: 'fa-key',
          defName: FormatMessage.string({id: 'project.domains'}),
          children: (restProps.dataSource?.domains || []).map(d => ({...d, type: 'domain'})),
        },
        {
          id: 'dataTypeSupports',
          defKey: 'dataTypeSupports',
          type: 'dataTypeSupport',
          icon: 'fa-database',
          defName: FormatMessage.string({id: 'project.dataTypeSupport'}),
          children: (restProps.dataSource?.profile?.dataTypeSupports || [])
              .filter((d) =>  {
                const codeTemplate = (restProps.dataSource?.profile?.codeTemplates || [])
                    .find(c => c.applyFor === d.id);
                return codeTemplate?.type !== 'appCode';
              })
              .map(d => ({...d, type: 'dataType'})),
        },
      ];
    }
    return [];
  }, [restProps.dataSource?.dataTypeMapping?.mappings,
      restProps.dataSource?.domains,
    restProps.dataSource?.profile?.dataTypeSupports,
    restProps.dataSource?.profile?.codeTemplates,
    restProps.dataSource?.profile?.default?.db,
    config.lang, menuType]);
  const navEmptyHide = !!restProps.dataSource?.profile?.navEmptyHide;
  // how the tree orders its lists, kept on this machine
  const [navSort, setNavSort] = useState(() => readNavSorts(getUiState('navSort')));
  const changeNavSort = (list) => {
    const next = { ...navSort, [list]: nextNavSort(navSort[list] || '') };
    setUiState('navSort', next);
    setNavSort(next);
  };
  const simpleMenu = useMemo(() => [
    {
      id: 'entities',
      defKey: 'entities',
      type: 'entities',
      icon: 'fa-table',
      defName: FormatMessage.string({id: 'project.entities'}),
      children: (restProps.dataSource?.entities || []).map(e => ({...e, type: 'entity'})),
    },
    {
      id: 'logicEntities',
      defKey: 'logicEntities',
      type: 'logicEntities',
      icon: 'fa-columns',
      defName: FormatMessage.string({id: 'project.logicEntities'}),
      children: (restProps.dataSource?.logicEntities || []).map(e => ({...e, type: 'logicEntity'})),
    },
    {
      id: 'views',
      defKey: 'views',
      type: 'views',
      icon: 'icon-shitu',
      defName: FormatMessage.string({id: 'project.views'}),
      children: (restProps.dataSource?.views || []).map(v => ({...v, type: 'view'})),
    },
    {
      id: 'diagrams',
      defKey: 'diagrams',
      type: 'diagrams',
      icon: 'icon-guanxitu',
      defName: FormatMessage.string({id: 'project.diagram'}),
      children: (restProps.dataSource?.diagrams || []).map(d => ({...d, type: 'diagram'})),
    },
    {
      id: 'dicts',
      defKey: 'dicts',
      type: 'dicts',
      icon: 'icon-shujuzidian',
      defName: FormatMessage.string({id: 'project.dicts'}),
      children: (restProps.dataSource?.dicts || []).map(d => ({...d, type: 'dict'})),
    },
    {
      id: 'glossary',
      defKey: 'glossary',
      type: 'glossary',
      icon: GLOSSARY_ICON,
      defName: FormatMessage.string({id: 'glossary.title'}),
      children: termsOf(restProps.dataSource).map(t => ({...t, defKey: t.defName, type: 'term'})),
    },
  ], [restProps.dataSource?.entities,
      restProps.dataSource?.logicEntities,
    restProps.dataSource?.views,
    restProps.dataSource?.diagrams,
    restProps.dataSource?.dicts,
    restProps.dataSource?.glossary,
    config.lang]);
  const appCodeMenu = useMemo(() => {
    if(menuType === '3') {
      return (restProps.dataSource?.profile?.dataTypeSupports || [])
          .map((d) => {
            const template = (restProps.dataSource?.profile?.codeTemplates || [])
                .find(c => c.applyFor === d.id);
            if (template && template.type === 'appCode') {
              return {...d, type: 'appCode'};
            }
            return null;
          }).filter(d => !!d);
    }
    return [];
  }, [
              restProps.dataSource?.profile?.dataTypeSupports,
              restProps.dataSource?.profile?.codeTemplates,
    menuType,
    config.lang]);
  const defaultGroupMenu =
      getUnGroup(restProps.dataSource, FormatMessage.string({id: 'exportSql.defaultGroup'}));
  const useDefaultGroupMenu = ['refDiagrams', 'refDicts', 'refEntities', 'refViews', 'refLogicEntities']
      .some(key => defaultGroupMenu[key].length > 0);
  const groupMenu = useMemo(() => restProps.dataSource?.viewGroups
      ?.concat(useDefaultGroupMenu ? defaultGroupMenu : [])?.map(v => ({
    ...v,
    type: 'groups',
    icon: 'fa-th-large',
    children: simpleMenu.map((c) => {
      if (c.type === 'glossary') {
        // a term names its own subject areas; one in none of them is shown under 未分组
        const groupIds = (restProps.dataSource?.viewGroups || []).map(g => g.id);
        return {
          ...c,
          id: `${v.defKey}${separator}${c.defKey}`,
          defKey: `${v.defKey}${separator}${c.defKey}`,
          children: c.children.filter(t => (v.id === '__ungroup'
              ? !(t.groups || []).some(g => groupIds.includes(g))
              : (t.groups || []).includes(v.id))),
        };
      }
      const currentRef = (v[`ref${c.defKey.slice(0, 1).toUpperCase() + c.defKey.slice(1)}`] || []);
      const temChildren = [...c.children];
      return {
        ...c,
        id: `${v.defKey}${separator}${c.defKey}`,
        defKey: `${v.defKey}${separator}${c.defKey}`,
        type: c.defKey,
        children: currentRef.map((r) => {
          const cIndex = temChildren.findIndex(e => e.id === r);
          const child = temChildren[cIndex];
          // 移除已经排好序的数据 在海量的数据下优化下一次查找的次数
          if(cIndex > -1) {
            temChildren.splice(cIndex, 1);
          }
          return child;
        }).filter(r => !!r),
      };
    }).filter(c => (navEmptyHide ? c?.children?.length > 0 : true)),
  })), [simpleMenu, navEmptyHide, restProps.dataSource?.viewGroups]);
  const menus = {
    modalAll: simpleMenu.filter(s => (navEmptyHide ? s?.children?.length > 0 : true)),
    modalGroup: groupMenu,
  };
  const tabDataChange = (data, t) => {
    setDataByTabId(t.tabKey, data);
  };
  const hasRender = (key, instance) => {
    tabInstanceRef.current[key] = instance;
  };
  const hasDestroy = (key) => {
    delete tabInstanceRef.current[key];
  };
  const otherTabSave = (tab, callback) => {
    saveProject(false, tab, callback);
  };
  const selectionChanged = (cell) => {
    headerToolRef.current.setIsCellSelected(cell);
  };
  const jumpEntity = (tabKey) => {
    setMenuType('1');
    updateActiveKey(tabKey);
    activeTabStack.current = activeTabStack.current.filter(k => k !== tabKey);
    activeTabStack.current.push(tabKey);
  };
  // open tables show the columns of the settings, as their saved copies do
  const refreshTabHeaders = (dataSource, freeze) => {
    const allTab = getAllTabData();
    Object.keys(allTab).map(t => ({tabKey: t, tabData: allTab[t]})).forEach((t) => {
      if (t.tabData.type === 'entity' || t.tabData.type === 'view') {
        const data =  {
          ...t.tabData.data,
          headers: resetHeader(dataSource, t.tabData.data, freeze),
        };
        replaceDataByTabId(t.tabKey, {
          ...t.tabData,
          data,
        });
        notify('tabDataChange', {id: t.tabData.key, d: data});
      }
    });
  };
  const shareSettings = (dataSource) => {
    if (mode !== READING && !setSharedSettings(portableSettings(dataSource))) {
      Message.error({title: FormatMessage.string({id: 'sharedSettings.saveFail'})});
    }
  };
  const getConfig = () => {
    return configRef.current;
  };
  const tempData = {};
  const _openModal = (name, active) => {
    let modal = null;
    let Com = '';
    let title = '';
    const onOk = () => {
      if (Object.keys(tempData).length !== 0) {
        let tempDataSource = getDataSource();
        const connBefore = defaultConn(tempDataSource);
        const filterData = ['lang', 'langSetting', 'javaHome', 'autoSave', 'jvm', 'autoBackup'];
        if (name === 'dbreverse') {
          const { value = [], realData : { entities = [], viewGroups = [] } = {} }
              = tempData?.dbreverse || {};
          // 此处有多处需要更新
          // 先处理实体和分组信息
          const entitiesKey = (tempDataSource?.entities || [])
              .concat(tempDataSource?.views || [])
              .map(e => e.defKey);
          const newEntities = entities
              .filter(e => value.includes(e.defKey))
              .map((e) => {
                const defKey = validateKey(e.defKey, entitiesKey);
                entitiesKey.push(defKey);
                return {
                  ...e,
                  defKey,
                };
              });
          tempDataSource = {
            ...tempDataSource,
            entities: (tempDataSource?.entities || []).concat(newEntities),
            viewGroups: (tempDataSource?.viewGroups || []).concat({
              ...(viewGroups[0] || {}),
              refEntities: newEntities.map(e => e.defKey),
            }),
          };
          const valueNames = ['domains', 'dataTypeMapping.mappings'];
          valueNames.forEach((n) => {
            const oldKeys = _.get(tempDataSource, n, []).map(d => d.defKey);
            const newData = _.get(tempData, `dbreverse.realData.${n}`, [])
                .filter(d => !oldKeys.includes(d.defKey))
                .map(d => _.omit(d, '__key'));
            tempDataSource = _.set(tempDataSource, n, _.get(tempDataSource, n, []).concat(newData));
          });
        } else if (name === 'dbConnect') {
          if (new Set((tempData.dbConn || [])
              .filter(d => !!d.defName)
              .map(d => d.defName)).size !== (tempData.dbConn || []).length) {
            Modal.error({
              title: FormatMessage.string({id: 'optFail'}),
              message: FormatMessage.string({id: 'dbConnect.validateDb'}),
            });
            return;
          }
        } else if (name === 'config') {
          if ('lang' in tempData && tempData.lang !== lang) {
            // the built-in names of the project follow the language
            tempDataSource = localizeProject(tempDataSource, tempData.lang);
          }
          const userData = _.pick(tempData, filterData);
          if (Object.keys(userData).length > 0) {
            restProps?.saveUserData(userData);
          }
        }
        if ('dictSQLTemplate' in tempData) {
          const path = 'profile.codeTemplates';
          const codeTemplates = _.get(tempDataSource, path, []);
          if (codeTemplates.findIndex(c => c.applyFor === 'dictSQLTemplate') < 0) {
            codeTemplates.push(emptyDictSQLTemplate);
          }
          tempDataSource = _.set(tempDataSource, path, codeTemplates
              .map((c) => {
                if (c.applyFor === 'dictSQLTemplate') {
                  return {
                    ...c,
                    content: tempData.dictSQLTemplate || '',
                  };
                }
                return c;
              }));
        }
        const freeze = tempData.freeze;
        filterData.splice(0, 0, 'dictSQLTemplate', 'freeze');
        let needSave = false;
        Object.keys(tempData).filter(f => !filterData.includes(f)).forEach((f) => {
          needSave = true;
          tempDataSource = _.set(tempDataSource, f, tempData[f]);
        });
        const conn = defaultConn(tempDataSource);
        if (name === 'dbConnect' && conn
            && (conn.defKey !== connBefore?.defKey || conn.type !== connBefore?.type)) {
          tempDataSource = followConn(tempDataSource, conn);
        }
        if ('profile.headers' in tempData) {
          tempDataSource = {
            ...tempDataSource,
            entities: (tempDataSource.entities || []).map(e => ({
              ...e,
              headers: resetHeader(tempDataSource, e, freeze),
            })),
          };
          refreshTabHeaders(tempDataSource, freeze);
        }
        if (name === 'config' && (needSave || 'dictSQLTemplate' in tempData)) {
          needSave = true;
          shareSettings(tempDataSource);
        }
        needSave &&
        restProps?.save(tempDataSource, FormatMessage.string({id: 'saveProject'}), !projectInfoRef.current); // 配置项内容在关闭弹窗后自动保存
      }
      modal && modal.close();
    };
    const onCancel = () => {
      modal && modal.close();
    };
    if (name === 'config'){
      Com = Config;
      title = FormatMessage.string({id: 'config.title'});
    } else {
      Com = DbConnect;
      title = FormatMessage.string({id: 'dbConnect.title'});
    }
    const dataChange = (value, fieldName) => {
      tempData[fieldName] = value;
    };
    modal = openModal(<Com
      active={active}
      config={config}
      lang={config.lang}
      dataChange={dataChange}
      prefix={prefix}
      getDataSource={getDataSource}
      dataSource={restProps?.dataSource}
      updateDataSource={restProps.update}
    />, {
      bodyStyle: { width: '80%' },
      title,
      buttons: [<Button type='primary' key='ok' onClick={() => onOk(modal)}>
        <FormatMessage id='button.ok'/>
      </Button>,
        <Button key='cancel' onClick={() => onCancel(modal)}>
          <FormatMessage id='button.cancel'/>
        </Button>],
    });
  };
  // The "generate test data" window; `entityIds` are ticked when it opens. It closes
  // itself (after asking while a run is at work), so it brings its own buttons.
  const openTestData = (entityIds) => {
    let modal;
    let guard = null;
    const tryClose = () => (guard ? guard(() => modal && modal.close()) : modal && modal.close());
    modal = openModal(<TestData
      onCloseGuard={(fn) => { guard = fn; }}
      onClose={tryClose}
      dataSource={dataSourceRef.current}
      getDataSource={getDataSource}
      updateDataSource={restProps.update}
      config={configRef.current}
      projectFile={projectInfoRef.current}
      entityIds={entityIds}
      openConnSettings={() => _openModal('dbConnect')}
    />, {
      bodyStyle: { width: '90%' },
      beforeClose: tryClose,
      title: FormatMessage.string({id: 'testData.title'}),
    });
  };
  const openSqlConsole = () => {
    const type = 'sqlConsole';
    const shown = tabsRef.current.filter(t => t.type === type).map(t => t.menuKey);
    const kept = openDrafts(draftDir(userDataDir(), projectInfoRef.current || '')).ids();
    if (!['1', '2', '6'].includes(menuType)) {
      setMenuType('1');
    }
    _onMenuClick(draftToOpen(kept, shown), type, null, toolTab(type).icon);
  };
  const _jumpDetail = (d, key) => {
    if (key === 'standardFields') {
      standardFieldRef.current?.openEdit(d);
    } else if (key === 'glossary') {
      _onMenuClick(GLOSSARY_TAB, GLOSSARY_TAB, null, GLOSSARY_ICON, {defKey: d.id});
    } else {
      let type = groupTypeRef.current;
      if (!d.groups || d.groups.length === 0) {
        type = 'modalAll';
        updateGroupType(type);
      }
      setMenuType('1');
      menuModelRef.current?.jumpDetail(d, key, type);
    }
  };
  const copyFromProject = ({path, dataSource: source, selection}) => {
    const histories = config?.data?.[0]?.projectHistories || [];
    const nameOf = (p, fallback) => histories.find(h => h.path === p)?.name || fallback || p;
    openTransfer({
      prefix,
      target: dataSourceRef.current,
      source,
      sourceName: nameOf(path, source?.name),
      targetName: nameOf(projectInfo, dataSourceRef.current?.name),
      selection,
      lang,
      host: {openLoading: restProps.openLoading, closeLoading: restProps.closeLoading, update: restProps.update},
    });
  };
  const openExplorerItem = (category, id) => {
    if (category === 'reportTemplates') {
      openExtTool('report');
    } else if (category === 'glossary') {
      _onMenuClick(GLOSSARY_TAB, GLOSSARY_TAB, null, GLOSSARY_ICON, {defKey: id});
    } else {
      const { tabType, icon } = categoryOf(category);
      _onMenuClick(id, tabType, null, icon);
    }
  };
  const openGlossaryField = (item) => {
    const refName = item.entityType === 'entity' ? 'refEntities' : 'refLogicEntities';
    const groups = (dataSourceRef.current?.viewGroups || [])
        .filter(g => g[refName]?.includes(item.entityId));
    _jumpDetail({id: item.fieldId, entity: item.entityId, type: refName, groups}, 'fields');
  };
  const toolShell = {
    dataSource: restProps?.dataSource,
    getDataSource,
    updateDataSource: restProps?.update,
    getConfig,
    projectFile: projectInfo || '',
    activeKey,
    hasRender,
    hasDestroy,
    openGlossaryField,
    openConnSettings: () => _openModal('dbConnect'),
  };
  const getTabComponent = (t) => {
    const tool = toolTab(t.type);
    if (tool) {
      return tool.render(t, toolShell);
    }
    const type = t.type;
    const key = t.menuKey;
    let group = [];
    if (type === 'entity' || type === 'logicEntity' || type === 'view'  || type === 'diagram' || type === 'dict') {
      // 需要计算分组信息
      // eslint-disable-next-line no-nested-ternary
      const tempType = type === 'entity' ? 'entities' : (type === 'logicEntity' ? 'logicEntities' : `${type}s`);
      const groupRefKey = [`ref${firstUp(tempType)}`];
      group = restProps?.dataSource?.viewGroups?.filter(v => v[groupRefKey]?.includes(key)) || [];
    }
    if (type === 'entity') {
      return (
        <Entity
          openConfig={() => _openModal('config', 'EntityInit.3')}
          saveUserData={restProps.saveUserData}
          getConfig={getConfig}
          type={type}
          getDataSource={getDataSource}
          hasRender={instance => hasRender(t.tabKey, instance)}
          hasDestory={() => hasDestroy(t.tabKey)}
          param={t.param}
          tabKey={t.tabKey}
          common={common}
          updateDataSource={restProps?.update}
          dataSource={restProps?.dataSource}
          openDict={_onMenuClick}
          entity={key}
          group={group}
          setMenuType={setMenuType}
          openCheckRuleConfig={openCheckRuleConfig}
          tabDataChange={data => tabDataChange(data, t)}
          jumpDetail={_jumpDetail}
          />);
    } else if (type === 'logicEntity') {
      return (
        <LogicEntity
          jumpDetail={_jumpDetail}
          saveUserData={restProps.saveUserData}
          getConfig={getConfig}
          type={type}
          getDataSource={getDataSource}
          hasRender={instance => hasRender(t.tabKey, instance)}
          hasDestory={() => hasDestroy(t.tabKey)}
          param={t.param}
          tabKey={t.tabKey}
          common={common}
          updateDataSource={restProps?.update}
          dataSource={restProps?.dataSource}
          openDict={_onMenuClick}
          entity={key}
          group={group}
          tabDataChange={data => tabDataChange(data, t)}
          setMenuType={setMenuType}
          openCheckRuleConfig={openCheckRuleConfig}
        />);
    } else if (type === 'view') {
      return <View
        saveUserData={restProps.saveUserData}
        getConfig={getConfig}
        type={type}
        getDataSource={getDataSource}
        updateDataSource={restProps?.update}
        hasRender={instance => hasRender(t.tabKey, instance)}
        hasDestory={() => hasDestroy(t.tabKey)}
        param={t.param}
        tabKey={t.tabKey}
        common={common}
        dataSource={restProps?.dataSource}
        openDict={_onMenuClick}
        entity={key}
        group={group}
        tabDataChange={data => tabDataChange(data, t)}
      />;
    } else if (type === 'diagram') {
      return <Relation
        openLoading={restProps.openLoading}
        closeLoading={restProps.closeLoading}
        jumpEntity={jumpEntity}
        selectionChanged={selectionChanged}
        openDict={_onMenuClick}
        getDataSource={getDataSource}
        common={common}
        save={otherTabSave}
        activeKey={activeKey}
        validateTableStatus={validateTableStatus}
        tabKey={t.tabKey}
        diagramKey={key}
        group={group}
        openEntity={_onMenuClick}
        updateDataSource={restProps?.update}
        dataSource={restProps?.dataSource}
        renderReady={cav => renderReady(cav, t.tabKey)}
        tabDataChange={(data, tab) => tabDataChange(data, tab || t)}
        autoSave={restProps.autoSave}
      />;
    } else if (type === 'dict') {
      return <Dict
        param={t.param}
        hasRender={instance => hasRender(t.tabKey, instance)}
        hasDestory={() => hasDestroy(t.tabKey)}
        tabKey={t.tabKey}
        dictKey={key}
        dataSource={restProps?.dataSource}
        tabDataChange={data => tabDataChange(data, t)}
      />;
    }
    return '';
  };
  const domainGetName = (m) => {
    const dataTypeSupports = _.get(dataSourceRef.current, 'profile.dataTypeSupports', []);
    const defaultDb = _.get(dataSourceRef.current, 'profile.default.db', dataTypeSupports[0]?.id);
    if (defaultDb === m.id) {
      return `${m.defName || m.defKey}(${FormatMessage.string({id: 'project.default'})})`;
    }
    return m.defName || m.defKey;
  };
  const getName = (m) => {
    if (m.defKey !== m.defName) {
      if (m.type === 'groups'){
        return `${m.defKey}${(m.defName !== m.defKey && m.defName) ? `-${m.defName}` : ''}`;
      } else if (m.type === 'entity' || m.type === 'logicEntity' || m.type === 'view' || m.type === 'diagram' || m.type === 'dict'){
        if (m.defName) {
          const tempDisplayMode = m.sysProps?.nameTemplate || '{defKey}[{defName}]';
          return tempDisplayMode.replace(/\{(\w+)\}/g, (match, word) => {
            return m[word] || m.defKey || '';
          });
        }
        return m.defKey;
      }
      return m.defName;
    }
    return m.defName;
  };
  const iconClick = (e, key) => {
    switch (key) {
      case 'save': saveProject();break;
      case 'refresh': refreshProject();break;
      case 'saveAs': saveProject(true);break;
      case 'pdman': importFromPDMan('pdman');break;
      case 'importDDL': importDDL();break;
      case 'excel': importFromExcel();break;
      case 'chiner': importFromPDMan('chiner');break;
      case 'PDManer': importFromPDMan('PDManer');break;
      case 'powerdesigner': importFromPdm();break;
      case 'exportPdm': exportPdm();break;
      case 'db': importFromDb();break;
      case 'dbToPdm': importFromDb(true);break;
      case 'domains': importDomains('dbDDL');break;
      case 'exportDomains': exportDomains('dbDDL');break;
      case 'appCodes': importDomains('appCode');break;
      case 'exportAppCodes': exportDomains('appCode');break;
      case 'importConfig': importConfig();break;
      case 'importDicts': importDicts();break;
      case 'exportConfig': exportConfig();break;
      case 'exportDicts': exportDicts();break;
      case 'png':
      case 'svg': exportImg(key); break;
      case 'export-excel': exportExcel(); break;
      case 'word': exportWord(); break;
      case 'html':
      case 'markdown': generateSimpleFile(key, dataSourceRef.current, projectInfoRef.current); break;
      case 'sql': exportSql('sql'); break;
      case 'dict': exportSql('dict'); break;
      case 'empty': createEmptyTable(e, null, 'entity');break;
      case 'logic': createEmptyTable(e, null, 'logicEntity');break;
      case 'round': createNode(e, 'round');break;
      case 'circle': createCircleNode(e);break;
      case 'rect': createNode(e, 'rect');break;
      case 'mind': createTopicNode(e);break;
      case 'compareDb': quickCompareDb();break;
      case 'compareTable': quickCompareTable();break;
      case 'impactAnalysis':
      case 'modelCompare':
      case 'dbObject':
      case 'report':
      case 'entityTemplate': openExtTool(key);break;
      case 'modelEdit': openExtTool(key);break;
      // eslint-disable-next-line no-use-before-define
      case 'testData': openTestData();break;
      case 'testDataRules': openExtTool(key);break;
      case 'sqlConsole': openSqlConsole();break;
      case 'polygon': createPolygonNode(e);break;
      case 'group': createGroupNode(e);break;
      case 'alignLeft':
      case 'alignRight':
      case 'alignTop':
      case 'verticalCenter':
      case 'alignBottom':
      case 'alignRow':
      case 'alignColumn':
      case 'horizontalCenter': alignment(key);break;
      case 'toggleCase': toggleCase();break;
      case 'theme': themeChange();break;
      case 'history': showHistory();break;
      default: break;
    }
  };
  // 在过滤为空的数据
  const tempMenu = useMemo(() => sortNav(menus[groupType], navSort), [menus[groupType], navSort]);
  const currentPrefix = getPrefix(prefix);
  const getTabTitle = (t) => {
    if (t.menuKey === 'home-cover') {
      return {
        title: FormatMessage.string({id: 'project.homeCover'}),
        tooltip: FormatMessage.string({id: 'project.homeCover'}),
      };
    }
    const tool = toolTab(t.type);
    if (tool) {
      const title = tool.title(t);
      return { title, tooltip: title };
    }
    const currentType = allType.filter(a => a.type === t.type)[0];
    const currentData = restProps?.dataSource[currentType.name]
    .filter(d => d.id === t.menuKey)[0];
    const tempDisplayMode = currentData?.nameTemplate || '{defKey}[{defName}]';
    return {
      title: currentData?.defName || currentData?.defKey,
      tooltip: tempDisplayMode.replace(/\{(\w+)\}/g, (match, word) => {
        return currentData?.[word] || currentData?.defKey || '';
      }),
    };
  };
  const standardFieldMemo = useMemo(() => {
    return <StandardField
      config={config}
      ref={standardFieldRef}
      activeKey={activeKey}
      dataSource={restProps.dataSource}
      updateDataSource={restProps.update}
      openLoading={restProps.openLoading}
      closeLoading={restProps.closeLoading}
      projectInfo={projectInfo}
      dealExportFile={dealExportFile}
    />;
  }, [restProps.dataSource, activeKey]);
  const dropDownMenus = useMemo(() => ([
    {key: 'closeCurrent', name: FormatMessage.string({id: 'closeCurrent'})},
    {key: 'closeOthers', name: FormatMessage.string({id: 'closeOthers'})},
    {key: 'closeAll', name: FormatMessage.string({id: 'closeAll'})},
  ]),[]);
  const dropDownMenuClick = (m, e, c) => {
    switch (m.key){
      case 'closeCurrent':
        _tabClose(c.key);
        break;
      case 'closeOthers':
        _tabCloseOther(c.key);
        break;
      case 'closeAll':
        _tabCloseAll();
        break;
      default: break;
    }
  };
  const _menuTypeChange = (key) => {
    const updateMenuType = () => {
      if (key === '1') {
        currentMenu.current = menuModelRef.current;
      } else if (key === '2') {
        currentMenu.current = menuDomainRef.current;
      }
      setMenuType(key);
      setFolded(false);
    };
    if(checkRuleRef.current && (menuType === '5') && (key !== '5')) {
      checkRuleRef.current?.checkLeave(() => {
        updateMenuType();
      });
    } else {
      updateMenuType();
    }
  };
  const _jumpPosition = (d, key) => {
    let type = groupTypeRef.current;
    if (!d.groups || d.groups.length === 0) {
      type = 'modalAll';
      updateGroupType(type);
    }
    setMenuType('1');
    menuModelRef.current?.jumpPosition(d, key, type);
  };
  const onMouseDown = (e) => {
    isResize.current = {
      status: true,
      width: resizeContainer.current.getBoundingClientRect().width,
      x: e.clientX,
    };
  };
  const onMouseMove = (e) => {
    if (isResize.current.status) {
      const width = isResize.current.width + (e.clientX - isResize.current.x);
      if (width < (window.innerWidth - 10) && width > menuContainerWidth) {
        resizeContainer.current.style.width = `${width}px`;
      }
    }
  };
  const onMouseUp = () => {
    if (isResize.current.status) {
      restProps?.save({
        ...dataSourceRef.current,
        profile: {
          ...dataSourceRef.current.profile,
          menuWidth: `${resizeContainer.current.getBoundingClientRect().width - menuWidthOffset}px`,
        },
      }, FormatMessage.string({id: 'saveProject'}), !projectInfoRef.current);
    }
    isResize.current.status = false;
  };
  useEffect(() => {
    const id = Math.uuid();
    addBodyEvent('onmousemove', id, onMouseMove);
    addBodyEvent('onmouseup', id, onMouseUp);
    addBodyEvent('onmouseleave', id,  onMouseUp);
    return () => {
      removeBodyEvent('onmousemove', id);
      removeBodyEvent('onmouseup', id);
      removeBodyEvent('onmouseleave', id);
    };
  }, []);
  useEffect(() => {
    const diff = restProps.sharedSettingsDiff || [];
    if (diff.length === 0) {
      return;
    }
    const t = id => FormatMessage.string({id: `sharedSettings.${id}`});
    let modal;
    const done = fn => () => {
      modal && modal.close();
      fn();
    };
    const apply = () => {
      const shared = getSharedSettings();
      if (shared) {
        const next = applySettings(dataSourceRef.current, shared);
        restProps.update(next);
        refreshTabHeaders(next, false);
        Message.success({title: t('applied')});
      }
    };
    const keepProject = () => {
      shareSettings(dataSourceRef.current);
      Message.success({title: t('replaced')});
    };
    modal = openModal(<div className={`${getPrefix(prefix)}-shared-settings-diff`}>
      <div>{t('diffIntro')}</div>
      <ul>{diff.map(key => <li key={key}>{sharedSettingName(key)}</li>)}</ul>
      <div>{t('diffApplyNote')}</div>
    </div>, {
      small: true,
      plain: true,
      title: t('diffTitle'),
      buttons: [
        <Button type='primary' key='apply' onClick={done(apply)}>{t('apply')}</Button>,
        <Button key='keep' onClick={done(keepProject)}>{t('keepProject')}</Button>,
        <Button key='later' onClick={done(() => {})}>{t('later')}</Button>,
      ],
    });
  }, []);
  useEffect(() => {
    const clear = () => {
      if (autoSaveRef.current) {
        clearInterval(autoSaveRef.current);
      }
    };
    clear();
    if (config.autoSave && projectInfoRef.current) {
      // 开始执行自动保存任务
      autoSaveRef.current = setInterval(() => {
        // a question about leaving is open, and its own save is about to write
        if(!isLeaving() && validateNeedSave(dataSourceRef.current)) {
          console.log('autoSave');
          const newData = updateAllData(dataSourceRef.current);
          if (newData.result.status) {
            restProps.autoSave(newData.dataSource);
          }
        }
      }, config.autoSave * 60 * 1000);
    }
    return () => {
      // 结束执行自动保存任务
      clear();
    };
  }, [config.autoSave]);
  useEffect(() => {
    const themeMode = restProps.dataSource?.profile?.themeMode || '';
    document.body.setAttribute('theme', themeMode);
  }, [restProps.dataSource?.profile?.themeMode]);
  const getLatelyDataSource = () => {
    return updateAllData(dataSourceRef.current);
  };
  const mergeFromMeta = (data, meta, nextDataSource) => {
    let newDataSource;
    if (meta) {
      newDataSource = mergeDataSource(dataSourceRef.current, {}, data, true);
    } else {
      newDataSource = mergeDataSource(dataSourceRef.current, nextDataSource, data, true);
    }
    injectDataSource(newDataSource);
    return newDataSource;
  };
  const openHome = () => {
    _onMenuClick('home-cover', 'diagram', null, 'icon-guanxitu');
  };
  const renderOperatingFloor = () => {
    return (
      <>
        {
          (menuType === '4') && (versionType === '1') && <VersionInfoBar
            dataSource={restProps.dataSource}
            ref={currentVersionRef}
            empty={<MessageHelp openHome={openHome} prefix={currentPrefix}/>}
            />
        }
        {
          (menuType === '4') && (versionType === '2') && <CompareList
            mergeFromMeta={mergeFromMeta}
            closeLoading={restProps.closeLoading}
            openLoading={restProps.openLoading}
            config={config}
            dataSource={restProps.dataSource}
            ref={currentMetaRef}
            calcDomain={calcDomain}
            />
        }
        {
            (menuType === '5') && <CheckRule
              ref={checkRuleRef}
              configOpen={ruleConfigOpen}
              tabDataChange={tabDataChange}
              getDataSource={getDataSource}
              save={otherTabSave}
              jumpDetail={_jumpDetail}
              jumpEntity={jumpEntity}
              openDict={_onMenuClick}
              validateTableStatus={validateTableStatus}
              updateDataSource={restProps.update}
              closeLoading={restProps.closeLoading}
              openLoading={restProps.openLoading}
              dataSource={restProps.dataSource}
              common={common}
              setMenuType={setMenuType}
            />
        }
        <AppCodeEdit
          updateDataSource={restProps.update}
          empty={<MessageHelp openHome={openHome} prefix={currentPrefix}/>}
          dataSource={restProps.dataSource}
          ref={appCodeRef}
          style={{display: menuType === '3' ? 'block' : 'none'}}
          />
        <Tab
          style={{display: (menuType === '1' || menuType === '2' || menuType === '6') ? 'block' : 'none'}}
          key={mainId}
          menuClick={dropDownMenuClick}
          dropDownMenus={dropDownMenus}
          position='top'
          activeKey={activeKey}
          closeTab={_tabClose}
          onChange={_tabChange}
          excess={standardFieldMemo}
          empty={<MessageHelp openHome={openHome} prefix={currentPrefix}/>}
          >
          {tabs.map((t) => {
              const title = getTabTitle(t);
              return (
                <TabItem
                  style={t.style}
                  key={t.tabKey}
                  title={title.title}
                  tooltip={title.tooltip}
                  icon={t.icon}
                  >
                  {getTabComponent(t)}
                </TabItem>
              );
            })}
        </Tab>
      </>
    );
  };
  const createGroupMenu = getMenu('add', '', 'groups', [], groupTypeRef.current, '');
  const createAppCodeMenu = getMenu('add', '', 'appCode', [], '', '');
  const onListDrop = (dropId, dragId) => {
    const dataTypeSupports = dataSourceRef.current?.profile?.dataTypeSupports || [];
    const dropIndex = dataTypeSupports.findIndex(d => d.id === dropId);
    const dragIndex = dataTypeSupports.findIndex(d => d.id === dragId);
    restProps.update({
      ..._.set(
          dataSourceRef.current,
          'profile.dataTypeSupports',
          moveArrayPosition(_.get(dataSourceRef.current, 'profile.dataTypeSupports'), dragIndex, dropIndex),
      ),
    });
  };
  const onDoubleClick = (id) => {
    appCodeRef.current?.getData(id);
  };
  const setCurrentVersion = (...args) => {
    currentVersionRef.current?.setVersion(...args);
  };
  const setCurrentMeta = (m, isCustomer) => {
    currentMetaRef.current?.setMeta(m, isCustomer);
  };
  const resizeContainerStyle = folded
    ? {width: foldedWidth, minWidth: foldedWidth}
    : {width: sidebarWidth};
  return <Loading visible={common.loading} title={common.title}>
    <HeaderTool
      menuType={menuType}
      isChildWindow={isChildWindow}
      mode={mode}
      dataSource={restProps.dataSource}
      ref={headerToolRef}
      currentPrefix={currentPrefix}
      close={restProps.close}
      iconClick={iconClick}
      activeTab={activeTab}
      resize={resize}
      openModal={_openModal}
      jumpPosition={_jumpPosition}
      jumpDetail={_jumpDetail}
    />
    <div className={`${currentPrefix}-home`}>
      <div
        className={`${currentPrefix}-home-resize-container`}
        ref={resizeContainer}
        style={resizeContainerStyle}>
        {folded && <div
          onClick={() => setFolded(false)}
          className={`${currentPrefix}-home-rail`}
        >
          <Icon type='fa-angle-double-right'/>
        </div>}
        <Tab
          position='sidebar'
          style={folded ? {display: 'none'} : undefined}
          activeKey={menuType}
          onChange={_menuTypeChange}
          headerExtra={<span
            onClick={() => setFolded(true)}
            className={`${currentPrefix}-home-fold`}
          >
            <Icon type='fa-angle-double-left'/>
          </span>}
        >
          <TabItem hidden={!!isChildWindow} key='6' title={FormatMessage.string({id: 'projectExplorer.title'})} icon='fa-sitemap'>
            <div
              className={`${currentPrefix}-home-menu-container`}
            >
              <ProjectExplorer
                active={menuType === '6'}
                prefix={prefix}
                config={config}
                dataSource={restProps.dataSource}
                projectInfo={projectInfo}
                saveProject={saveProject}
                close={restProps.close}
                open={open}
                updateHistory={restProps.updateHistory}
                showModel={() => _menuTypeChange('1')}
                openItem={openExplorerItem}
                openCover={openHome}
                onCopy={mode === READING ? undefined : copyFromProject}
                onRename={mode === READING ? undefined : restProps.rename}
                openCompare={filePath => openExtTool('modelCompare', {
                  initialSides: {A: {kind: 'current'}, B: {kind: 'file', filePath}},
                  // the current project is the side that can take the merge
                  initialTargetSide: 'A',
                })}
              />
            </div>
          </TabItem>
          <TabItem key='1' title={FormatMessage.string({id: 'modelTab'})} icon='model.svg'>
            <div
              className={`${currentPrefix}-home-menu-container`}
            >
              <div className={`${currentPrefix}-home-menu-header`}>
                <span className={`${currentPrefix}-home-menu-header-title`}>
                  <FormatMessage id='moduleList'/>
                </span>
                <span className={`${currentPrefix}-home-menu-header-opt`}>
                  {activeKey && <div className={`${currentPrefix}-home-menu-header-opt-position`} onClick={onLocation}>
                    <Tooltip
                      title={<div
                        className={`${currentPrefix}-home-menu-header-opt-title`}
                        >
                        <FormatMessage id='location'/>
                      </div>}
                      force
                      placement='top'
                    >
                      <Icon type='fa-crosshairs'/>
                    </Tooltip>
                  </div>}
                  <div
                    className={`${currentPrefix}-home-menu-header-opt-position`}
                    onClick={() => updateNavEmptyHide(!navEmptyHide)}
                  >
                    <Tooltip
                      title={<div
                        className={`${currentPrefix}-home-menu-header-opt-title`}
                        >
                        <FormatMessage id='navEmptyHide'/>
                      </div>}
                      force
                      placement='top'
                    >
                      <Icon type={`fa-eye${navEmptyHide ? '-slash' : ''}`}/>
                    </Tooltip>
                  </div>
                  <span onClick={_groupMenuChange}>
                    <FormatMessage id='showGroup'/>
                  </span>
                  <span>
                    <Checkbox onChange={_groupMenuChange} checked={groupType === 'modalGroup'}/>
                  </span>
                </span>
              </div>
              <div className={`${currentPrefix}-home-rooted`}>
                <Menu
                  mode={mode}
                  ref={menuModelRef}
                  prefix={prefix}
                  defaultExpands={['__ungroup', restProps.dataSource?.viewGroups?.[0]?.id]}
                  {...restProps}
                  menus={tempMenu}
                  doubleMenuClick={_onMenuClick}
                  onContextMenu={_onContextMenu}
                  contextMenus={contextMenus}
                  contextMenuClick={_contextMenuClick}
                  draggable={draggable}
                  listSorts={navSort}
                  onListSort={changeNavSort}
                  getName={getName}
                  dragTable={createEmptyTable}
                  tableNameDrag={tableNameDrag}
                  onCatalogTablesDrop={dropTable}
                  groupType={groupType}
                  header={<>
                    <div
                      onContextMenu={e => e.stopPropagation()}
                      title={restProps.dataSource?.name}
                      className={`${currentPrefix}-home-root`}
                    >
                      {restProps.dataSource?.avatar
                        ? <img src={restProps.dataSource.avatar} alt=''/>
                        : <Icon type='fa-folder-open'/>}
                      <span>{restProps.dataSource?.name}</span>
                    </div>
                    <span
                      onContextMenu={e => e.stopPropagation()}
                      onClick={openHome}
                      className={`${currentPrefix}-home-cover`}
                    >
                      <Icon type='fa-home'/>
                      <span>{FormatMessage.string({id: 'project.homeCover'})}</span>
                    </span>
                  </>}
                  emptyData={<div
                    className={`${currentPrefix}-home-menu-empty`}
                    >
                    <div>
                      <FormatMessage id='emptyGroup'/>
                    </div>
                    <div>
                      <FormatMessage id='click'/>[<a onClick={() => _contextMenuClick(null, createGroupMenu)}><FormatMessage id='createGroup'/></a>]
                    </div>
                  </div>}
                />
              </div>
            </div>
          </TabItem>
          <TabItem key='2' title={FormatMessage.string({id: 'domainTab'})} icon='data_type.svg'>
            <div
              className={`${currentPrefix}-home-menu-container`}
            >
              <div className={`${currentPrefix}-home-menu-header`}>
                <span className={`${currentPrefix}-home-menu-header-title`}>
                  <FormatMessage id='project.dataType'/>
                </span>
              </div>
              <Menu
                mode={mode}
                ref={menuDomainRef}
                prefix={prefix}
                {...restProps}
                onContextMenu={_onContextMenu}
                contextMenus={contextMenus}
                contextMenuClick={_contextMenuClick}
                menus={domainMenu}
                getName={domainGetName}
                draggable={draggable}
                dragTable={createEmptyTable}
                doubleMenuClick={(key, type, parentKey) => _contextMenuClick(null,
                      getMenu('edit', key, type, [], groupTypeRef.current, parentKey))}
              />
            </div>
          </TabItem>
          <TabItem key='3' title={FormatMessage.string({id: 'appCode'})} icon='fa-code'>
            <div
              className={`${currentPrefix}-home-menu-container`}
            >
              <div className={`${currentPrefix}-home-menu-header`}>
                <span className={`${currentPrefix}-home-menu-header-title`}>
                  <FormatMessage id='project.appCode'/>
                </span>
              </div>
              <List
                mode={mode}
                onDoubleClick={onDoubleClick}
                onDrop={onListDrop}
                ref={menuDomainRef}
                draggable
                prefix={prefix}
                {...restProps}
                onContextMenu={_onContextMenu}
                contextMenus={contextMenus}
                contextMenuClick={_contextMenuClick}
                data={appCodeMenu}
                emptyData={<div
                  className={`${currentPrefix}-home-menu-empty`}
                >
                  <div>
                    <FormatMessage id='emptyAppCode'/>
                  </div>
                  <div>
                    <FormatMessage id='click'/>[<a onClick={() => _contextMenuClick(null, createAppCodeMenu)}><FormatMessage id='createAppCode'/></a>]
                  </div>
                </div>}
              />
            </div>
          </TabItem>
          <TabItem hidden={mode === READING} key='4' title={FormatMessage.string({id: 'versionTab'})} icon='fa-history'>
            <div
              className={`${currentPrefix}-home-menu-container`}
            >
              <div className={`${currentPrefix}-home-menu-header`}>
                <span className={`${currentPrefix}-home-menu-header-version`}>
                  <span
                    className={`${currentPrefix}-home-menu-header-version-${versionType === '1' ? 'checked' : 'normal'}`}
                    onClick={() => setVersionType('1')}
                 >
                    <FormatMessage id='versionData.modelVersion'/>
                  </span>
                  <span
                    className={`${currentPrefix}-home-menu-header-version-${versionType === '2' ? 'checked' : 'normal'}`}
                    onClick={() => setVersionType('2')}
                >
                    <FormatMessage id='versionData.dbDiff'/>
                  </span>
                </span>
              </div>
              <VersionListBar
                versionType={versionType}
                menuType={menuType}
                openLoading={restProps.openLoading}
                closeLoading={restProps.closeLoading}
                projectInfo={projectInfo}
                getLatelyDataSource={getLatelyDataSource}
                dataSource={restProps.dataSource}
                updateDataSource={restProps.update}
                onSelected={versionType === '1' ? setCurrentVersion : setCurrentMeta}
              />
            </div>
          </TabItem>
          <TabItem key='5' title={FormatMessage.string({id: 'project.checkRule'})} icon='fa-flag-checkered'>
            <div className={`${currentPrefix}-home-menu-note`}>
              <FormatMessage id='projectExplorer.checkRuleNote'/>
            </div>
          </TabItem>
        </Tab>
        <div
          onMouseDown={onMouseDown}
          className={`${currentPrefix}-home-resize-container-line`}
        >
          {}
        </div>
      </div>
      <div
        className={`${currentPrefix}-home-resize-other`}
      >
        {renderOperatingFloor()}
      </div>
    </div>
  </Loading>;
});

export default Index;
