import crypto from 'crypto';
import isEqual from 'lodash/isEqual';
import { execFileSync } from 'child_process';
import { upgradeTemplates } from '../src/lib/template_upgrade';
import { localizeProject } from '../src/lib/locale/project';
import { toTW } from '../src/lib/locale/zhtw';
import builtinProject from '../src/lib/template/empty.json';
import samples from '../src/lib/template/index';
import builtinHashes from './fixtures/builtin_templates.json';

const clone = value => JSON.parse(JSON.stringify(value));
const supportOf = (ds, defKey) => ds.profile.dataTypeSupports
  .find(s => s.defKey.toLowerCase() === defKey.toLowerCase());
const templateOf = (ds, defKey) => ds.profile.codeTemplates
  .find(t => t.type === 'dbDDL' && t.applyFor === supportOf(ds, defKey).id);
const builtin = defKey => templateOf(builtinProject, defKey);
const SQL_SERVER = ['createTable', 'deleteIndex', 'update'];
const pick = (template, names) => names.reduce((p, n) => ({ ...p, [n]: template[n] }), {});

// the built-in project as the release before this one wrote it, with ids of its own
const releasedProject = () => {
  const ds = JSON.parse(execFileSync('git', ['show', '5d36a77:src/lib/template/empty.json'])
    .toString());
  const ids = Object.fromEntries(ds.profile.dataTypeSupports.map(s => [s.id, `id-${s.defKey}`]));
  ds.profile.dataTypeSupports = ds.profile.dataTypeSupports
    .map(s => ({ ...s, id: ids[s.id], defKey: s.defKey.toUpperCase() }));
  ds.profile.codeTemplates = ds.profile.codeTemplates
    .map(t => ({ ...t, applyFor: ids[t.applyFor] || t.applyFor }));
  return ds;
};

describe('built-in templates of an earlier release', () => {
  test('become the current SQL Server templates', () => {
    const upgraded = upgradeTemplates(releasedProject());
    expect(pick(templateOf(upgraded, 'SQLServer'), SQL_SERVER)).toEqual(pick(builtin('SQLServer'), SQL_SERVER));
    expect(templateOf(upgraded, 'SQLServer').applyFor).toBe('id-SQLServer');
  });

  test('in their Traditional Chinese form are recognised as well', () => {
    const old = releasedProject();
    const template = templateOf(old, 'SQLServer');
    SQL_SERVER.forEach((name) => { template[name] = toTW(template[name]); });
    expect(template.update).not.toBe(templateOf(releasedProject(), 'SQLServer').update);
    const upgraded = upgradeTemplates(old);
    expect(pick(templateOf(upgraded, 'SQLServer'), SQL_SERVER)).toEqual(pick(builtin('SQLServer'), SQL_SERVER));
  });

  test('a missing deleteIndex counts as the old one', () => {
    const old = releasedProject();
    delete templateOf(old, 'SQLServer').deleteIndex;
    expect(templateOf(upgradeTemplates(old), 'SQLServer').deleteIndex).toBe(builtin('SQLServer').deleteIndex);
  });

  test('then follow the interface language', () => {
    const opened = localizeProject(upgradeTemplates(releasedProject()), 'zhTW');
    expect(templateOf(opened, 'SQLServer').update).toBe(toTW(builtin('SQLServer').update));
    expect(templateOf(opened, 'SQLServer').update).toMatch(/修改欄位/);
  });

  test('the other databases are left as they were', () => {
    const old = releasedProject();
    const upgraded = upgradeTemplates(old);
    old.profile.dataTypeSupports.filter(s => s.defKey !== 'SQLSERVER').forEach((s) => {
      expect(templateOf(upgraded, s.defKey)).toBe(templateOf(old, s.defKey));
    });
  });

  test('the bundled sample projects get the current SQL Server templates', () => {
    Object.values(samples).forEach((sample) => {
      const upgraded = upgradeTemplates(clone(sample));
      expect(pick(templateOf(upgraded, 'SQLServer'), SQL_SERVER)).toEqual(pick(builtin('SQLServer'), SQL_SERVER));
    });
  });
});

describe('a template the user edited', () => {
  test('is kept, the untouched ones of the same database are replaced', () => {
    const old = releasedProject();
    const template = templateOf(old, 'SQLServer');
    template.createTable = `-- 我們的版本\n${template.createTable}\nGO`;
    const upgraded = upgradeTemplates(old);
    expect(templateOf(upgraded, 'SQLServer').createTable).toBe(template.createTable);
    expect(templateOf(upgraded, 'SQLServer').update).toBe(builtin('SQLServer').update);
  });
});

test('the current templates and a second run change nothing', () => {
  const current = clone(builtinProject);
  expect(upgradeTemplates(current)).toBe(current);
  const once = upgradeTemplates(releasedProject());
  expect(upgradeTemplates(once)).toBe(once);
  const tw = localizeProject(once, 'zhTW');
  expect(upgradeTemplates(tw)).toBe(tw);
});

test('a project without templates is returned as it is', () => {
  const ds = { name: 'p', profile: {} };
  expect(upgradeTemplates(ds)).toBe(ds);
  expect(upgradeTemplates(null)).toBe(null);
});

test('a changed built-in DDL template is recorded as superseded', () => {
  const sha = text => crypto.createHash('sha256').update(`${text}`).digest('hex');
  const hashes = builtinProject.profile.dataTypeSupports.reduce((all, s) => {
    const template = builtinProject.profile.codeTemplates.find(t => t.type === 'dbDDL' && t.applyFor === s.id);
    if (!template) {
      return all;
    }
    const names = Object.keys(template).filter(k => k !== 'applyFor' && k !== 'type');
    return { ...all, [s.defKey]: names.reduce((p, n) => ({ ...p, [n]: sha(template[n]) }), {}) };
  }, {});
  const message = 'A built-in DDL template in src/lib/template/empty.json changed. Projects that hold '
    + 'the earlier text only get the new one when that text is in superseded.json: run '
    + '`node scripts/supersede-templates.js <the revision before the change>`, which also '
    + 'regenerates tests/fixtures/builtin_templates.json, and commit both files.';
  if (!isEqual(hashes, builtinHashes)) {
    throw new Error(message);
  }
});
