import en from './en';
import zh from './zh';
import zhTW from './zhTW';
import impact from './ext/impact';
import modelCompare from './ext/modelCompare';
import dbObject from './ext/dbObject';
import report from './ext/report';
import entityTemplate from './ext/entityTemplate';
import pdm from './ext/pdm';
import dbConnImport from './ext/dbConnImport';
import modelEdit from './ext/modelEdit';
import gridView from './ext/gridView';
import dbDatabase from './ext/dbDatabase';
import groupNew from './ext/groupNew';
import guard from './ext/guard';
import testDataRule from './ext/testDataRule';
import testDataRuleEn from './ext/testDataRuleEn';
import testData from './ext/testData';
import testDataEn from './ext/testDataEn';
import testDataQuery from './ext/testDataQuery';
import testDataQueryEn from './ext/testDataQueryEn';
import glossary from './ext/glossary';
import projectExplorer from './ext/projectExplorer';
import sharedSettings from './ext/sharedSettings';
import ddlImport from './ext/ddlImport';
import sqlConsole from './ext/sqlConsole';
import closeGuard from './ext/closeGuard';
import resultGrid from './ext/resultGrid';
import tableDrop from './ext/tableDrop';

// 每个扩展功能的语言包独占一个顶层命名空间
const ext = [impact, modelCompare, dbObject, report, entityTemplate, pdm, dbConnImport, modelEdit,
  gridView, dbDatabase, groupNew, guard, testDataRule, testDataRuleEn, testData, testDataEn,
  testDataQuery, testDataQueryEn, glossary, projectExplorer, sharedSettings, ddlImport, sqlConsole,
  closeGuard, resultGrid, tableDrop];
const merge = (base, lang) => ext.reduce((p, n) => ({...p, ...n[lang]}), base);

export default {
    en: merge(en, 'en'),
    zh: merge(zh, 'zh'),
    zhTW,
};
