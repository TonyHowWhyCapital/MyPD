/**
 * @jest-environment jsdom
 */
// What opening a project does to its templates: localizeProject(transformationData(data), lang)
import { transformationData } from '../src/lib/datasource_util';
import { localizeProject } from '../src/lib/locale/project';
import { toTW } from '../src/lib/locale/zhtw';
import builtinProject from '../src/lib/template/empty.json';
import samples from '../src/lib/template/index';
import earlier from './fixtures/sqlserver_templates_1.2.5.json';

jest.mock('components', () => ({ FormatMessage: { string: ({ id }) => id } }), { virtual: true });
jest.mock('electron', () => ({ ipcRenderer: {}, shell: {} }), { virtual: true });
jest.mock('@electron/remote', () => ({ app: { getPath: () => '' }, dialog: {} }), { virtual: true });
jest.mock('../src/lib/cache', () => ({
  getAllTabData: () => ({}), getMemoryCache: () => undefined, replaceDataByTabId: () => {},
}));
jest.mock('../src/lib/middle', () => ({}));

const sqlServer = ds => ds.profile.codeTemplates
  .find(t => t.applyFor === ds.profile.dataTypeSupports.find(s => s.defKey === 'SQLServer').id);
const current = sqlServer(builtinProject);
// the built-in project as release 1.2.5 wrote it
const released = () => {
  const ds = JSON.parse(JSON.stringify(builtinProject));
  Object.assign(sqlServer(ds), earlier);
  return ds;
};

test('a project of the earlier release opens with the current SQL Server templates in Traditional Chinese', () => {
  const opened = sqlServer(localizeProject(transformationData(released()), 'zhTW'));
  ['createTable', 'deleteIndex', 'update'].forEach((name) => {
    expect(opened[name]).toBe(toTW(current[name]));
  });
  expect(opened.update).not.toBe(current.update);
});

test('a project of the earlier release opens with them in Simplified Chinese', () => {
  expect(sqlServer(localizeProject(transformationData(released()), 'zh')).update).toBe(current.update);
});

test('a sample project opens with the current SQL Server templates', () => {
  Object.values(samples).forEach((sample) => {
    const opened = sqlServer(localizeProject(transformationData(sample), 'zhTW', { known: true }));
    expect(opened.createTable).toBe(toTW(current.createTable));
    expect(opened.update).toBe(toTW(current.update));
  });
});
