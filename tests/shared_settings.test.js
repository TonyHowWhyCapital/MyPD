/**
 * @jest-environment jsdom
 */
import '../src/lib/Math';
import shopTemplate from '../src/lib/template/电商商城.pdma.json';
import schoolTemplate from '../src/lib/template/教学管理系统.pdma.json';

jest.mock('components', () => ({ FormatMessage: { string: ({ id }) => id } }), { virtual: true });
jest.mock('../src/lib/cache', () => ({
  getAllTabData: () => ({}), getMemoryCache: () => undefined, replaceDataByTabId: () => {},
}));
jest.mock('../src/lib/middle', () => ({}));

const {
  SHARED_FIELDS, portableSettings, applySettings, diffSettings,
} = require('../src/lib/shared_settings');

const clone = x => JSON.parse(JSON.stringify(x));
const shop = () => clone(shopTemplate);
const school = () => clone(schoolTemplate);
const deepFreeze = (o) => {
  Object.values(o).forEach(v => (v && typeof v === 'object' ? deepFreeze(v) : v));
  return Object.freeze(o);
};
const dictTemplate = ds => ds.profile.codeTemplates.find(t => t.applyFor === 'dictSQLTemplate');
const initField = (ds, defKey) => ds.profile.default.entityInitFields.find(f => f.defKey === defKey);

// every field reference to a domain, dict, UI hint or data type points at an item of the project
const danglingOf = (ds) => {
  const ids = list => new Set((list || []).map(x => x.id));
  const refs = {
    domain: ids(ds.domains),
    refDict: ids(ds.dicts),
    uiHint: ids(ds.profile.uiHint),
    baseType: ids(ds.dataTypeMapping.mappings),
  };
  const fields = [
    ...ds.profile.default.entityInitFields.map(f => ['entityInitFields', f]),
    ...(ds.entities || []).flatMap(e => e.fields.map(f => [e.defKey, f])),
    ...(ds.domains || []).map(d => ['domains', { uiHint: d.uiHint }]),
  ];
  return fields.flatMap(([where, f]) => Object.keys(refs)
    .filter(r => f[r] && !refs[r].has(f[r]))
    .map(r => `${where}.${f.defKey}.${r}=${f[r]}`));
};

describe('shared settings', () => {
  test('a project is unchanged by its own settings', () => {
    const a = deepFreeze(shop());
    const portable = portableSettings(a);
    expect(diffSettings(a, portable)).toEqual([]);
    expect(applySettings(a, portable)).toBe(a);
    // the stored copy survives JSON
    expect(applySettings(a, clone(portable))).toBe(a);
  });

  test('the portable copy names project items by defKey, not by id', () => {
    const portable = portableSettings(shop());
    const field = portable.profile.default.entityInitFields.find(f => f.defKey === 'TENANT_ID');
    expect(field.id).toBeUndefined();
    expect(field.domain).toBe('IdOrKey');
    expect(field.baseType).toBe('string');
    expect(portable.profile.uiHint[0]).toEqual({ defKey: 'Input', defName: '普通输入' });
    expect(portable.dictSQLTemplate).toEqual(expect.objectContaining({
      type: 'dbDDL', applyFor: 'dictSQLTemplate', content: dictTemplate(shop()).content,
    }));
  });

  test('settings of one project carried into another leave nothing different and nothing dangling', () => {
    const a = deepFreeze(shop());
    const b = deepFreeze(school());
    const portableA = portableSettings(a);
    expect(diffSettings(b, portableA).length).toBeGreaterThan(0);
    const next = applySettings(b, portableA);
    expect(diffSettings(next, portableA)).toEqual([]);
    expect(danglingOf(next)).toEqual([]);
    // fields point at the items of this project, found by defKey
    const tenant = initField(next, 'TENANT_ID');
    expect(next.domains.find(d => d.id === tenant.domain).defKey).toBe('IdOrKey');
    expect(next.domains.find(d => d.id === tenant.domain)).toBe(b.domains.find(d => d.defKey === 'IdOrKey'));
    // the project keeps its own ids for items it already had
    expect(tenant.id).toBe(initField(b, 'TENANT_ID').id);
    const input = next.profile.uiHint.find(u => u.defKey === 'Input');
    expect(input.id).toBe(b.profile.uiHint.find(u => u.defKey === 'Input').id);
    expect(input.defName).toBe('普通输入');
    // what is not a shared setting stays the project's
    expect(next.domains).toBe(b.domains);
    expect(next.dicts).toBe(b.dicts);
    expect(next.name).toBe(b.name);
  });

  test.each([
    ['remarkSeparator', 'profile.sql.remarkSeparator', ',|'],
    ['delimiter', 'profile.sql.delimiter', '$$'],
    ['domainInDdl', 'profile.sql.domainInDdl', true],
    ['remarkSplit', 'profile.sql.remarkSplit', false],
    ['relationType', 'profile.relationType', 'entity'],
    ['entityInitProperties', 'profile.default.entityInitProperties', { 'store as': 'orc' }],
    ['extProps', 'profile.extProps', { owner: 'me' }],
    ['extAttrProps', 'profile.extAttrProps', { attr1: { editType: 'DropDown', optionsData: 'a,b' } }],
  ])('a changed %s is exactly that difference and lands in the project', (key, path, value) => {
    const a = deepFreeze(shop());
    const portable = clone(portableSettings(a));
    const parts = path.split('.');
    parts.slice(0, -1).reduce((o, p) => o[p], portable)[parts[parts.length - 1]] = value;
    expect(diffSettings(a, portable)).toEqual([key]);
    const next = applySettings(a, portable);
    expect(parts.reduce((o, p) => o[p], next)).toEqual(value);
    expect(diffSettings(next, portable)).toEqual([]);
  });

  test('a changed default field is the entityInitFields difference', () => {
    const a = deepFreeze(shop());
    const portable = clone(portableSettings(a));
    portable.profile.default.entityInitFields[0].defName = '租戶';
    expect(diffSettings(a, portable)).toEqual(['entityInitFields']);
    expect(initField(applySettings(a, portable), 'TENANT_ID').defName).toBe('租戶');
  });

  test('the dict SQL template is a shared setting', () => {
    const a = deepFreeze(shop());
    const portable = clone(portableSettings(a));
    portable.dictSQLTemplate.content = '-- dict {{=it.dict.defKey}}';
    expect(diffSettings(a, portable)).toEqual(['dictSQLTemplate']);
    const next = applySettings(a, portable);
    expect(dictTemplate(next).content).toBe('-- dict {{=it.dict.defKey}}');
    expect(next.profile.codeTemplates.length).toBe(a.profile.codeTemplates.length);
    // a project without one gets one
    const none = deepFreeze({
      ...shop(),
      profile: { ...shop().profile, codeTemplates: shop().profile.codeTemplates.filter(t => t.applyFor !== 'dictSQLTemplate') },
    });
    expect(dictTemplate(applySettings(none, portable)).content).toBe('-- dict {{=it.dict.defKey}}');
  });

  test('changed columns are followed by every table', () => {
    const a = deepFreeze(shop());
    const portable = clone(portableSettings(a));
    const comment = portable.profile.headers.find(h => h.refKey === 'comment');
    comment.hideInGraph = false;
    comment.freeze = true;
    const attr1 = portable.profile.headers.find(h => h.refKey === 'attr1');
    Object.assign(attr1, { enable: true, value: '負責人' });
    expect(diffSettings(a, portable)).toEqual(['headers']);
    const next = applySettings(a, portable);
    expect(next.profile.headers.find(h => h.refKey === 'attr1')).toEqual(expect.objectContaining({ enable: true, value: '負責人' }));
    next.entities.forEach((e) => {
      expect(e.headers[0].refKey).toBe('hideInGraph');
      const header = e.headers.find(h => h.refKey === 'comment');
      expect(header).toEqual(expect.objectContaining({ hideInGraph: false, freeze: true }));
      expect(e.headers.some(h => h.refKey === 'attr1')).toBe(true);
    });
  });

  test('labels the app gives its own columns are no difference', () => {
    // 教学管理系统 stores the column names, 电商商城 does not
    const b = deepFreeze(school());
    const portable = clone(portableSettings(b));
    expect(portable.profile.headers.find(h => h.refKey === 'defKey').value).toBeUndefined();
    expect(portable.profile.headers.find(h => h.refKey === 'attr1').value).toBe('属性1');
  });

  test('references this project cannot resolve are cleared', () => {
    const a = deepFreeze(shop());
    const portable = clone(portableSettings(a));
    Object.assign(portable.profile.default.entityInitFields[0], {
      domain: 'NoSuchDomain', refDict: 'NoSuchDict', uiHint: 'NoSuchHint', baseType: 'NoSuchType',
    });
    Object.assign(portable.profile.default.entityInitFields[1], { refDict: 'UserStatus', uiHint: 'Select' });
    const next = applySettings(a, portable);
    expect(initField(next, 'TENANT_ID')).toEqual(expect.objectContaining({
      domain: '', refDict: '', uiHint: '', baseType: '',
    }));
    const revision = initField(next, 'REVISION');
    expect(revision.refDict).toBe(a.dicts.find(d => d.defKey === 'UserStatus').id);
    expect(revision.uiHint).toBe(a.profile.uiHint.find(u => u.defKey === 'Select').id);
    expect(danglingOf(next)).toEqual([]);
    // what this project cannot take is no difference that keeps coming back
    expect(diffSettings(next, portable)).toEqual([]);
  });

  test('a UI hint only this project has is kept, with the fields that point at it', () => {
    const a = clone(shop());
    const select = a.profile.uiHint.find(u => u.defKey === 'Select').id;
    a.entities[0].fields[0].uiHint = select;
    a.domains[0].uiHint = select;
    deepFreeze(a);
    const portable = clone(portableSettings(a));
    portable.profile.uiHint = portable.profile.uiHint.filter(u => u.defKey !== 'Select')
      .concat({ defKey: 'Slider', defName: '滑桿' });
    expect(diffSettings(a, portable)).toEqual(['uiHint']);
    const next = applySettings(a, portable);
    expect(next.profile.uiHint.map(u => u.defKey)).toEqual(expect.arrayContaining(['Select', 'Slider']));
    expect(next.entities[0].fields[0].uiHint).toBe(select);
    expect(next.domains[0].uiHint).toBe(select);
    expect(danglingOf(next)).toEqual([]);
    // the project now has every shared hint, its own extra one does not make it differ again
    expect(diffSettings(next, portable)).toEqual([]);
  });

  test('settings a copy does not have stay as they are', () => {
    const a = deepFreeze(shop());
    const portable = { profile: { sql: { remarkSeparator: ',' } } };
    expect(diffSettings(a, portable)).toEqual(['remarkSeparator']);
    const next = applySettings(a, portable);
    expect(next.profile.sql).toEqual({ ...a.profile.sql, remarkSeparator: ',' });
    expect(next.profile.headers).toBe(a.profile.headers);
    expect(next.profile.default).toBe(a.profile.default);
  });

  test('a file of 匯出設定 with a relation type and UI hints imports', () => {
    // importConfig treated `profile.relationType` (a string) as the UI hint list and threw
    const a = deepFreeze(shop());
    const exported = {
      profile: {
        relationType: 'entity',
        uiHint: [{ defKey: 'Input', defName: '輸入框', id: 'OTHER-PROJECT-ID' }, { defKey: 'Slider', defName: '滑桿', id: 'X' }],
        default: {
          entityInitFields: [{ ...initField(a, 'TENANT_ID'), id: 'Y', domain: 'IdOrKey', uiHint: 'Slider', baseType: 'OTHER-ID' }],
        },
      },
      dictSQLTemplate: { type: 'dbDDL', applyFor: 'dictSQLTemplate', content: 'x' },
    };
    const next = applySettings(a, exported);
    expect(next.profile.relationType).toBe('entity');
    expect(next.profile.uiHint.slice(0, 2).map(u => [u.defKey, u.defName])).toEqual([['Input', '輸入框'], ['Slider', '滑桿']]);
    expect(next.profile.uiHint.length).toBe(a.profile.uiHint.length + 1);
    expect(next.profile.uiHint[0].id).toBe(a.profile.uiHint.find(u => u.defKey === 'Input').id);
    const tenant = next.profile.default.entityInitFields[0];
    expect(tenant.uiHint).toBe(next.profile.uiHint[1].id);
    expect(tenant.id).toBe(initField(a, 'TENANT_ID').id);
    expect(tenant.baseType).toBe('');
    expect(dictTemplate(next).content).toBe('x');
    expect(danglingOf(next)).toEqual([]);
  });

  test('every setting names its place in the 設定 dialog', () => {
    const { zhTW, en } = require('../src/lang').default;
    SHARED_FIELDS.forEach(f => [zhTW, en].forEach((lang) => {
      f.place.forEach(id => expect(typeof id.split('.').reduce((o, k) => o && o[k], lang.config)).toBe('string'));
    }));
  });

  test('every setting has one key', () => {
    const keys = SHARED_FIELDS.map(f => f.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toEqual(expect.arrayContaining([
      'entityInitFields', 'entityInitProperties', 'headers', 'extAttrProps', 'uiHint', 'extProps',
      'delimiter', 'remarkSplit', 'remarkSeparator', 'domainInDdl', 'relationType', 'dictSQLTemplate',
    ]));
  });
});
