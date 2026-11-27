/**
 * @jest-environment jsdom
 */
import '../src/lib/Math';
import shopTemplate from '../src/lib/template/电商商城.pdma.json';
import schoolTemplate from '../src/lib/template/教学管理系统.pdma.json';
import { getReportTemplates, getDefaultReportTemplates } from '../src/lib/report';

jest.mock('components', () => ({ FormatMessage: { string: ({ id }) => id } }), { virtual: true });
jest.mock('../src/lib/cache', () => ({
  getAllTabData: () => ({}), getMemoryCache: () => undefined, replaceDataByTabId: () => {},
}));
jest.mock('../src/lib/middle', () => ({}));

const { planTransfer, applyTransfer } = require('../src/lib/project_transfer');

const clone = x => JSON.parse(JSON.stringify(x));
const shop = () => clone(shopTemplate);
const school = () => clone(schoolTemplate);
const byKey = (list, defKey) => (list || []).find(x => x.defKey === defKey);
const idOf = (list, defKey) => byKey(list, defKey).id;
const keys = list => (list || []).map(x => x.defKey);
const domainKey = (ds, id) => (ds.domains.find(d => d.id === id) || {}).defKey;

const deepFreeze = (o) => {
  Object.values(o).forEach(v => (v && typeof v === 'object' ? deepFreeze(v) : v));
  return Object.freeze(o);
};

// Every reference in a project points at something the project has.
const problemsOf = (ds) => {
  const problems = [];
  const ids = list => new Set((list || []).map(x => x.id));
  const domains = ids(ds.domains);
  const dicts = ids(ds.dicts);
  const uiHints = ids(ds.profile?.uiHint);
  const mappings = ids(ds.dataTypeMapping?.mappings);
  const terms = ids(ds.glossary);
  const entities = ids(ds.entities);
  const tables = new Map([...(ds.entities || []), ...(ds.logicEntities || [])]
    .map(e => [e.id, new Set((e.fields || []).map(f => f.id))]));
  const check = (ok, what) => { if (!ok) problems.push(what); };
  const hasField = (entityId, fieldId) => tables.has(entityId) && tables.get(entityId).has(fieldId);
  const checkEntities = (kind, list) => (list || []).forEach((e) => {
    const own = tables.get(e.id) || new Set((e.fields || []).map(f => f.id));
    (e.fields || []).forEach((f) => {
      const at = `${kind} ${e.defKey}.${f.defKey}`;
      check(!f.domain || domains.has(f.domain), `${at} domain`);
      check(!f.refDict || dicts.has(f.refDict), `${at} refDict`);
      check(!f.uiHint || uiHints.has(f.uiHint), `${at} uiHint`);
      check(!f.baseType || mappings.has(f.baseType), `${at} baseType`);
      (f.glossaryRefs || []).concat(f.glossaryIgnore || []).forEach(id => check(terms.has(id), `${at} term link`));
      if (f.refEntity) {
        check(tables.has(f.refEntity), `${at} refEntity`);
        check(!f.refEntityField || hasField(f.refEntity, f.refEntityField), `${at} refEntityField`);
      }
    });
    (e.correlations || []).forEach((c) => {
      check(own.has(c.myField), `${kind} ${e.defKey} correlation myField`);
      check(hasField(c.refEntity, c.refField), `${kind} ${e.defKey} correlation ref`);
    });
    (e.indexes || []).forEach(i => (i.fields || [])
      .forEach(f => check(own.has(f.fieldDefKey), `${kind} ${e.defKey} index field`)));
  });
  checkEntities('entity', ds.entities);
  checkEntities('logic', ds.logicEntities);
  checkEntities('view', ds.views);
  (ds.views || []).forEach(v => (v.refEntities || [])
    .forEach(id => check(entities.has(id), `view ${v.defKey} refEntities`)));
  (ds.diagrams || []).forEach((d) => {
    const cells = new Map((d.canvasData?.cells || []).map(c => [c.id, c]));
    cells.forEach((c) => {
      if (c.shape === 'table') check(tables.has(c.originKey), `diagram ${d.defKey} cell originKey`);
      if (c.shape === 'erdRelation') {
        [c.source, c.target].forEach((end) => {
          const cell = cells.get(end.cell);
          check(!!cell, `diagram ${d.defKey} relation cell`);
          const [fieldId, ...rest] = String(end.port || '').split('%');
          if (cell && cell.shape === 'table' && rest.length) {
            check(hasField(cell.originKey, fieldId), `diagram ${d.defKey} relation port`);
          }
        });
      }
    });
  });
  const groupRefs = {
    refEntities: entities,
    refViews: ids(ds.views),
    refDiagrams: ids(ds.diagrams),
    refDicts: dicts,
    refLogicEntities: ids(ds.logicEntities),
  };
  (ds.viewGroups || []).forEach(g => Object.keys(groupRefs)
    .forEach(ref => (g[ref] || []).forEach(id => check(groupRefs[ref].has(id), `group ${g.defKey} ${ref}`))));
  (ds.glossary || []).forEach(t => (t.related || [])
    .forEach(id => check(terms.has(id), `term ${t.defName} related`)));
  (ds.domains || []).forEach(d => check(!d.applyFor || mappings.has(d.applyFor), `domain ${d.defKey} applyFor`));
  return problems;
};

const expectValid = ds => expect(problemsOf(ds)).toEqual([]);

// A problem the target already had is not the transfer's.
const transfer = (target, source, selection, options) => {
  const result = applyTransfer(target, source, selection, options);
  const before = problemsOf(target);
  expect(problemsOf(result).filter(p => !before.includes(p))).toEqual([]);
  return result;
};

// The plan names what apply then does.
const expectPlanHolds = (target, source, selection, options) => {
  const plan = planTransfer(target, source, selection, options);
  const result = transfer(target, source, selection, options);
  const replace = options?.onExisting === 'replace';
  const ci = s => String(s).toLowerCase();
  const sameKey = (list, k) => (list || []).filter(x => ci(x.defKey) === ci(k));
  [['entities', 'entities'], ['logicEntities', 'logicEntities']].forEach(([kind, prop]) => {
    plan[kind].added.concat(plan.dependencies[kind].filter(d => !d.existing)).forEach((i) => {
      expect(sameKey(target[prop], i.defKey)).toHaveLength(0);
      expect(sameKey(result[prop], i.defKey)).toHaveLength(1);
    });
    plan[kind].existing.concat(plan.dependencies[kind].filter(d => d.existing)).forEach((i) => {
      const [own] = sameKey(target[prop], i.defKey);
      const [after] = sameKey(result[prop], i.defKey);
      expect(after.id).toBe(own.id);
      if (!replace) expect(after).toEqual(own);
    });
  });
  const addedCount = kind => plan[kind].added.length + plan.dependencies[kind].filter(d => !d.existing).length;
  expect(result.entities.length).toBe(target.entities.length + addedCount('entities'));
  expect((result.logicEntities || []).length)
    .toBe((target.logicEntities || []).length + addedCount('logicEntities'));
  ['views', 'diagrams'].forEach((kind) => {
    const fresh = result[kind].slice((target[kind] || []).length);
    expect(keys(fresh)).toEqual([...plan[kind].added.map(i => i.defKey), ...plan[kind].renamed.map(i => i.as)].sort(
      (a, b) => keys(fresh).indexOf(a) - keys(fresh).indexOf(b),
    ));
    expect(fresh).toHaveLength(plan[kind].added.length + plan[kind].renamed.length);
  });
  plan.dicts.added.concat(plan.dependencies.dicts.filter(d => !d.existing)).forEach((i) => {
    expect(byKey(target.dicts, i.defKey)).toBeUndefined();
    expect(byKey(result.dicts, i.defKey)).toBeDefined();
  });
  plan.dicts.existing.concat(plan.dependencies.dicts.filter(d => d.existing)).forEach((i) => {
    expect(byKey(result.dicts, i.defKey).id).toBe(byKey(target.dicts, i.defKey).id);
  });
  expect(result.dicts.length).toBe(target.dicts.length + addedCount('dicts'));
  expect(result.domains.length).toBe(target.domains.length
    + plan.dependencies.domains.filter(d => !d.existing).length);
  expect((result.glossary || []).length).toBe((target.glossary || []).length + plan.terms.added.length);
  const names = getReportTemplates(result).map(t => t.defName);
  plan.reportTemplates.added.forEach(i => expect(names).toContain(i.defName));
  plan.reportTemplates.renamed.forEach(i => expect(names).toContain(i.as));
  return { plan, result };
};

// a small project; `extra` overrides top-level keys
const mini = (extra = {}) => ({
  profile: {
    default: { db: 'db1' },
    dataTypeSupports: [{ id: 'db1', defKey: 'MYSQL' }],
    codeTemplates: [],
    uiHint: [{ id: 'u1', defKey: 'Input', defName: 'Input' }],
  },
  dataTypeMapping: { mappings: [{ id: 'm1', defKey: 'string', defName: 'String', db1: 'VARCHAR' }] },
  domains: [{ id: 'd1', defKey: 'Name', defName: 'Name', applyFor: 'm1', len: 90, scale: '' }],
  dicts: [],
  entities: [],
  views: [],
  diagrams: [],
  viewGroups: [],
  glossary: [],
  ...extra,
});

const field = (id, defKey, more = {}) => ({
  id, defKey, defName: defKey, domain: 'd1', baseType: 'm1', uiHint: '', refDict: '', ...more,
});

describe('copying tables', () => {
  test('a table brings the domains and dicts its fields use, and nothing else', () => {
    const source = shop();
    const user = byKey(source.entities, 'BUYR_USER');
    const usedDomains = new Set(user.fields.map(f => domainKey(source, f.domain)));
    const unused = source.domains.find(d => !usedDomains.has(d.defKey)).defKey;
    const target = school();
    target.domains = target.domains.filter(d => !['Money', unused].includes(d.defKey));
    const { plan, result } = expectPlanHolds(target, source, { entities: [user.id] });

    expect(plan.entities.added.map(i => i.defKey)).toEqual(['BUYR_USER']);
    expect(plan.dependencies.domains.filter(d => !d.existing).map(d => d.defKey)).toEqual(['Money']);
    expect(plan.dependencies.dicts.map(d => d.defKey)).toEqual(['UserStatus']);
    const copied = byKey(result.entities, 'BUYR_USER');
    expect(copied.id).not.toBe(user.id);
    expect(keys(copied.fields)).toEqual(keys(user.fields));
    expect(byKey(result.domains, 'Money')).toBeDefined();
    expect(byKey(result.domains, unused)).toBeUndefined();
    // a domain the target already has is the target's own
    expect(byKey(copied.fields, 'USER_ID').domain).toBe(idOf(target.domains, 'IdOrKey'));
    expect(byKey(copied.fields, 'USER_STATUS').refDict).toBe(idOf(result.dicts, 'UserStatus'));
    expect(byKey(result.dicts, 'PayMethod')).toBeUndefined();
    expect(copied.sysProps.nameTemplate).toBe(user.sysProps.nameTemplate);
  });

  test('a field keeps pointing at a dict the target already has', () => {
    const source = shop();
    const target = school();
    target.dicts.push({ ...clone(byKey(source.dicts, 'UserStatus')), id: 'own-dict', items: [] });
    const result = transfer(target, source, { entities: [idOf(source.entities, 'BUYR_USER')] });
    expect(byKey(byKey(result.entities, 'BUYR_USER').fields, 'USER_STATUS').refDict).toBe('own-dict');
    expect(byKey(result.dicts, 'UserStatus')).toEqual(byKey(target.dicts, 'UserStatus'));
  });

  test('an existing table is left alone with skip and overwritten with replace', () => {
    const target = shop();
    const source = shop();
    const user = byKey(source.entities, 'BUYR_USER');
    byKey(user.fields, 'NICK_NAME').defName = 'Nickname';
    user.fields.push({ ...clone(byKey(user.fields, 'EMAIL')), id: 'new-field', defKey: 'WECHAT' });
    user.fields = user.fields.filter(f => f.defKey !== 'AVATAR');
    user.defName = 'Shopper';
    const selection = { entities: [user.id] };

    const plan = planTransfer(target, source, selection);
    expect(plan.entities.existing.map(i => i.defKey)).toEqual(['BUYR_USER']);
    expect(transfer(target, source, selection)).toEqual(target);

    const { result } = expectPlanHolds(target, source, selection, { onExisting: 'replace' });
    const own = byKey(target.entities, 'BUYR_USER');
    const after = byKey(result.entities, 'BUYR_USER');
    expect(after.id).toBe(own.id);
    expect(after.defName).toBe('Shopper');
    expect(byKey(after.fields, 'NICK_NAME').defName).toBe('Nickname');
    expect(byKey(after.fields, 'NICK_NAME').id).toBe(byKey(own.fields, 'NICK_NAME').id);
    expect(byKey(after.fields, 'WECHAT')).toBeDefined();
    // the merge of the import feature: a field only the target has stays
    expect(byKey(after.fields, 'AVATAR')).toEqual(byKey(own.fields, 'AVATAR'));
    expect(result.entities).toHaveLength(target.entities.length);
  });

  test('defKeys match ignoring case', () => {
    const target = shop();
    byKey(target.entities, 'BUYR_USER').defKey = 'buyr_user';
    const source = shop();
    const plan = planTransfer(target, source, { entities: [idOf(source.entities, 'BUYR_USER')] });
    expect(plan.entities.existing.map(i => i.defKey)).toEqual(['BUYR_USER']);
  });
});

describe('copying diagrams and views', () => {
  test('a diagram brings its tables and points at a table the target already has', () => {
    const source = shop();
    const diagram = byKey(source.diagrams, 'KeyEntities');
    const target = transfer(school(), source, { entities: [idOf(source.entities, 'BUYR_USER')] });
    const { plan, result } = expectPlanHolds(target, source, { diagrams: [diagram.id] });

    expect(plan.diagrams.added.map(i => i.defKey)).toEqual(['KeyEntities']);
    const deps = plan.dependencies.entities;
    expect(deps.map(d => d.defKey).sort()).toEqual(['BUYR_ADDRESS', 'BUYR_CART', 'BUYR_ITEM', 'BUYR_ORDER', 'BUYR_USER']);
    expect(deps.find(d => d.defKey === 'BUYR_USER').existing).toBe(true);
    expect(byKey(result.entities, 'BUYR_USER')).toEqual(byKey(target.entities, 'BUYR_USER'));

    const copied = byKey(result.diagrams, 'KeyEntities');
    const tableOf = id => result.entities.find(e => e.id === id).defKey;
    const sourceTableOf = id => source.entities.find(e => e.id === id).defKey;
    const tables = cells => cells.filter(c => c.shape === 'table');
    expect(tables(copied.canvasData.cells).map(c => tableOf(c.originKey)))
      .toEqual(tables(diagram.canvasData.cells).map(c => sourceTableOf(c.originKey)));
    expect(tables(copied.canvasData.cells).find(c => tableOf(c.originKey) === 'BUYR_USER').originKey)
      .toBe(idOf(target.entities, 'BUYR_USER'));
    const relations = cells => cells.filter(c => c.shape === 'erdRelation').length;
    expect(relations(copied.canvasData.cells)).toBe(relations(diagram.canvasData.cells));

    const again = planTransfer(result, source, { diagrams: [diagram.id] });
    expect(again.diagrams.renamed).toEqual([{ ...again.diagrams.renamed[0], defKey: 'KeyEntities', as: 'KeyEntities_1' }]);
  });

  test('replace overwrites what was selected, never what only comes along', () => {
    const source = shop();
    const diagram = byKey(source.diagrams, 'KeyEntities');
    const target = school();
    const ownTable = { ...clone(byKey(source.entities, 'BUYR_USER')), id: 'own-table', defName: 'mine' };
    ownTable.fields = ownTable.fields.slice(0, 2);
    target.entities.push(ownTable);
    target.dicts.push({ ...clone(byKey(source.dicts, 'UserStatus')), id: 'own-dict', items: [] });
    const options = { onExisting: 'replace' };

    const viaDiagram = transfer(target, source, { diagrams: [diagram.id] }, options);
    expect(byKey(viaDiagram.entities, 'BUYR_USER')).toEqual(ownTable);
    expect(byKey(viaDiagram.dicts, 'UserStatus').items).toEqual([]);

    const selected = transfer(target, source, { entities: [idOf(source.entities, 'BUYR_USER')] }, options);
    expect(byKey(selected.entities, 'BUYR_USER').defName).toBe(byKey(source.entities, 'BUYR_USER').defName);
    expect(byKey(selected.entities, 'BUYR_USER').id).toBe('own-table');
    expect(byKey(selected.dicts, 'UserStatus').items).toEqual([]);
  });

  test('a diagram drops a relation to a field the skipped table does not have', () => {
    const source = shop();
    const diagram = byKey(source.diagrams, 'KeyEntities');
    const target = transfer(school(), source, { entities: [idOf(source.entities, 'BUYR_USER')] });
    const user = byKey(target.entities, 'BUYR_USER');
    const linked = new Set(diagram.canvasData.cells.filter(c => c.shape === 'erdRelation')
      .flatMap(c => [c.source.port, c.target.port]).map(p => p.split('%')[0]));
    const sourceUser = byKey(source.entities, 'BUYR_USER');
    const gone = sourceUser.fields.find(f => linked.has(f.id));
    user.fields = user.fields.filter(f => f.defKey !== gone.defKey);
    const result = transfer(target, source, { diagrams: [diagram.id] });
    const relations = cells => cells.filter(c => c.shape === 'erdRelation').length;
    expect(relations(byKey(result.diagrams, 'KeyEntities').canvasData.cells))
      .toBeLessThan(relations(diagram.canvasData.cells));
  });

  test('a diagram with logic entities brings them along', () => {
    const source = school();
    const diagram = byKey(source.diagrams, 'C.G02');
    const target = shop();
    const { plan, result } = expectPlanHolds(target, source, { diagrams: [diagram.id] });
    const logicKeys = diagram.canvasData.cells.filter(c => c.shape === 'table')
      .map(c => (source.logicEntities.find(e => e.id === c.originKey) || {}).defKey).filter(Boolean);
    expect(logicKeys.length).toBeGreaterThan(0);
    expect(plan.dependencies.logicEntities.map(d => d.defKey).sort()).toEqual([...logicKeys].sort());
    const copied = byKey(result.diagrams, 'C.G02');
    const logicCells = copied.canvasData.cells.filter(c => c.shape === 'table'
      && result.logicEntities.some(e => e.id === c.originKey));
    expect(logicCells).toHaveLength(logicKeys.length);
  });

  test('a view brings its tables and its fields point at them', () => {
    const source = school();
    const view = byKey(source.views, 'V_CLASS_STUDENT');
    const target = shop();
    const { plan, result } = expectPlanHolds(target, source, { views: [view.id] });
    expect(plan.views.added.map(i => i.defKey)).toEqual(['V_CLASS_STUDENT']);
    const copied = byKey(result.views, 'V_CLASS_STUDENT');
    const refKeys = ids => ids.map(id => result.entities.find(e => e.id === id).defKey);
    expect(refKeys(copied.refEntities))
      .toEqual(view.refEntities.map(id => source.entities.find(e => e.id === id).defKey));
    const linked = copied.fields.filter(f => f.refEntity);
    expect(linked.length).toBeGreaterThan(0);
    linked.forEach((f) => {
      const table = result.entities.find(e => e.id === f.refEntity);
      expect(table.fields.find(tf => tf.id === f.refEntityField).defKey).toBe(f.defKey);
    });
    const withDomain = copied.fields.find(f => f.domain);
    expect(withDomain.domain).toBe(idOf(target.domains,
      domainKey(source, byKey(view.fields, withDomain.defKey).domain)));

    const again = expectPlanHolds(result, source, { views: [view.id] });
    expect(again.plan.views.renamed.map(i => i.as)).toEqual(['V_CLASS_STUDENT_1']);
  });
});

describe('copying dicts', () => {
  test('a dict selected on its own arrives', () => {
    const source = shop();
    const { plan, result } = expectPlanHolds(school(), source, { dicts: [idOf(source.dicts, 'PayMethod')] });
    expect(plan.dicts.added.map(i => i.defKey)).toEqual(['PayMethod']);
    const copied = byKey(result.dicts, 'PayMethod');
    expect(copied.id).not.toBe(idOf(source.dicts, 'PayMethod'));
    expect(keys(copied.items)).toEqual(keys(byKey(source.dicts, 'PayMethod').items));
  });

  test('an existing dict is kept with skip and takes the source items with replace', () => {
    const target = school();
    const source = school();
    const gender = byKey(source.dicts, 'Gender');
    gender.items = [{ id: 'x', defKey: 'X', defName: 'Other' }];
    const selection = { dicts: [gender.id] };
    expect(planTransfer(target, source, selection).dicts.existing.map(i => i.defKey)).toEqual(['Gender']);
    expect(transfer(target, source, selection)).toEqual(target);

    const { result } = expectPlanHolds(target, source, selection, { onExisting: 'replace' });
    const after = byKey(result.dicts, 'Gender');
    expect(after.id).toBe(idOf(target.dicts, 'Gender'));
    expect(keys(after.items)).toEqual(['X']);
  });
});

describe('copying logic entities', () => {
  test('fields keep their domains by defKey and get new ids', () => {
    const source = school();
    const le = byKey(source.logicEntities, 'LE_SIMS_STUDENT');
    const target = shop();
    const { plan, result } = expectPlanHolds(target, source, { logicEntities: [le.id] });
    expect(plan.logicEntities.added.map(i => i.defKey)).toEqual(['LE_SIMS_STUDENT']);
    const copied = byKey(result.logicEntities, 'LE_SIMS_STUDENT');
    expect(copied.id).not.toBe(le.id);
    expect(copied.type).toBe('L');
    const f = byKey(copied.fields, 'COLLEGE_ID');
    expect(f.id).not.toBe(byKey(le.fields, 'COLLEGE_ID').id);
    expect(domainKey(result, f.domain)).toBe(domainKey(source, byKey(le.fields, 'COLLEGE_ID').domain));
    expect(result.dataTypeMapping.mappings.some(m => m.id === f.baseType)).toBe(true);
  });

  test('a reference the target cannot resolve is cleared', () => {
    const source = mini({
      logicEntities: [{
        id: 'le', defKey: 'LE', type: 'L', fields: [field('f1', 'A', { domain: 'gone', refDict: 'gone' })],
      }],
    });
    const result = transfer(mini(), source, { logicEntities: ['le'] });
    const f = byKey(byKey(result.logicEntities, 'LE').fields, 'A');
    expect(f.domain).toBe('');
    expect(f.refDict).toBe('');
  });

  test('an existing logic entity is skipped or replaced keeping its id', () => {
    const target = school();
    const source = school();
    const le = byKey(source.logicEntities, 'LE_SIMS_STUDENT');
    le.defName = 'Pupil';
    const selection = { logicEntities: [le.id] };
    expect(planTransfer(target, source, selection).logicEntities.existing).toHaveLength(1);
    expect(transfer(target, source, selection)).toEqual(target);
    const { result } = expectPlanHolds(target, source, selection, { onExisting: 'replace' });
    const after = byKey(result.logicEntities, 'LE_SIMS_STUDENT');
    expect(after.id).toBe(idOf(target.logicEntities, 'LE_SIMS_STUDENT'));
    expect(after.defName).toBe('Pupil');
    expect(after.fields.map(f => f.id)).toEqual(byKey(target.logicEntities, 'LE_SIMS_STUDENT').fields.map(f => f.id));
  });
});

describe('copying glossary terms', () => {
  const term = (id, defName, more = {}) => ({
    id, defName, english: '', synonyms: '', definition: '', examples: '', source: '', status: 'draft', groups: [], related: [], ...more,
  });
  const projects = () => {
    const source = mini({
      glossary: [
        term('a', 'Customer', { related: ['b', 'c', 'd'], groups: ['g'], shared: true, updatedAt: '2020-01-01T00:00:00.000Z' }),
        term('b', 'Order'),
        term('c', 'Invoice'),
        term('d', 'Coupon'),
      ],
      entities: [{
        id: 'e', defKey: 'CUSTOMER', fields: [field('f', 'NAME', { glossaryRefs: ['a', 'c', 'd'], glossaryIgnore: ['d'] })],
      }],
    });
    const target = mini({
      glossary: [
        term('t-inv', ' invoice ', { shared: true, definition: 'old', updatedAt: '2020-01-01T00:00:00.000Z' }),
      ],
    });
    return { source, target };
  };

  test('copied terms get new ids, are project-only and keep links to terms the result has', () => {
    const { source, target } = projects();
    const { plan, result } = expectPlanHolds(target, source, { terms: ['a', 'b'], entities: ['e'] });
    expect(plan.terms.added.map(i => i.defName)).toEqual(['Customer', 'Order']);
    const a = result.glossary.find(t => t.defName === 'Customer');
    const b = result.glossary.find(t => t.defName === 'Order');
    expect(a.id).not.toBe('a');
    expect(a.shared).toBeUndefined();
    expect(a.groups).toEqual([]);
    expect(a.related).toEqual([b.id, 't-inv']);
    const f = byKey(byKey(result.entities, 'CUSTOMER').fields, 'NAME');
    expect(f.glossaryRefs).toEqual([a.id, 't-inv']);
    expect(f.glossaryIgnore).toEqual([]);
  });

  test('a term with the same name is skipped or replaced the way an edit would', () => {
    const { source, target } = projects();
    source.glossary.find(t => t.id === 'c').definition = 'new';
    const selection = { terms: ['c'] };
    expect(planTransfer(target, source, selection).terms.existing.map(i => i.defName)).toEqual(['Invoice']);
    expect(transfer(target, source, selection)).toEqual(target);

    const { result } = expectPlanHolds(target, source, selection, { onExisting: 'replace' });
    expect(result.glossary).toHaveLength(1);
    const [after] = result.glossary;
    expect(after.id).toBe('t-inv');
    expect(after.shared).toBe(true);
    expect(after.definition).toBe('new');
    expect(after.updatedAt > '2020-01-01T00:00:00.000Z').toBe(true);
  });
});

describe('copying report templates', () => {
  const custom = {
    id: 'tpl', defKey: 'custom', defName: 'Custom', kind: 'list',
    sections: [{ id: 's', type: 'entityList', title: '', columns: ['defKey'], options: {} }],
  };

  test('a project showing the built-in templates keeps showing them', () => {
    const source = mini({ profile: { ...mini().profile, reportTemplates: [custom] } });
    const target = mini();
    const { plan, result } = expectPlanHolds(target, source, { reportTemplates: ['tpl'] }, { lang: 'zhTW' });
    expect(plan.reportTemplates.added.map(i => i.defName)).toEqual(['Custom']);
    const shown = getReportTemplates(result, 'zhTW');
    expect(shown.map(t => t.defName))
      .toEqual([...getDefaultReportTemplates('zhTW').map(t => t.defName), 'Custom']);
    expect(shown[shown.length - 1].id).not.toBe('tpl');
  });

  test('a clashing name or key gets a numeric suffix', () => {
    const source = mini();
    const target = mini();
    const [doc] = getDefaultReportTemplates();
    const { plan, result } = expectPlanHolds(target, source, { reportTemplates: [doc.id] });
    expect(plan.reportTemplates.renamed)
      .toEqual([{ ...plan.reportTemplates.renamed[0], as: `${doc.defName}_1`, asKey: `${doc.defKey}_1` }]);
    expect(getReportTemplates(result).map(t => t.defName)).toContain(`${doc.defName}_1`);
  });
});

describe('the whole transfer', () => {
  test('copied items land in the target group with the same defKey, others stay ungrouped', () => {
    const source = shop();
    const target = school();
    target.viewGroups.push({
      id: 'g-buyer', defKey: 'BUYER', defName: 'Buyer', refEntities: [], refViews: [], refDiagrams: [], refDicts: [],
    });
    const result = transfer(target, source, {
      entities: [idOf(source.entities, 'BUYR_USER'), idOf(source.entities, 'GDPT_ADVERT')],
      diagrams: [idOf(source.diagrams, 'KeyEntities')],
      dicts: [idOf(source.dicts, 'SellerStatus')],
    });
    const buyer = result.viewGroups.find(g => g.id === 'g-buyer');
    const name = list => id => list.find(x => x.id === id).defKey;
    expect(buyer.refEntities.map(name(result.entities)).sort())
      .toEqual(['BUYR_ADDRESS', 'BUYR_CART', 'BUYR_ITEM', 'BUYR_ORDER', 'BUYR_USER']);
    expect(buyer.refDiagrams.map(name(result.diagrams))).toEqual(['KeyEntities']);
    expect(buyer.refDicts.map(name(result.dicts)).sort()).toEqual(['CartStatus', 'OrderStatus', 'PayMethod', 'UserStatus']);
    const advert = idOf(result.entities, 'GDPT_ADVERT');
    expect(result.viewGroups.some(g => (g.refEntities || []).includes(advert))).toBe(false);
    expect(result.viewGroups.map(g => g.defKey)).toEqual(target.viewGroups.map(g => g.defKey));

    const into = shop();
    into.viewGroups.push({ id: 'g-base', defKey: 'base', defName: 'Base' });
    const logic = transfer(into, school(), { logicEntities: [idOf(schoolTemplate.logicEntities, 'LE_SIMS_STUDENT')] });
    const base = logic.viewGroups.find(g => g.id === 'g-base');
    expect(base.refLogicEntities).toEqual([idOf(logic.logicEntities, 'LE_SIMS_STUDENT')]);
  });

  test('projects cloned from one template, with equal ids everywhere, do not mix up items', () => {
    const target = shop();
    const source = shop();
    const selection = {
      diagrams: [idOf(source.diagrams, 'KeyEntities')],
      dicts: [idOf(source.dicts, 'PayMethod')],
      entities: [idOf(source.entities, 'BUYR_USER')],
    };
    ['skip', 'replace'].forEach((onExisting) => {
      const { result } = expectPlanHolds(target, source, selection, { onExisting });
      expect(keys(result.entities)).toEqual(keys(target.entities));
      expect(result.entities.map(e => e.id)).toEqual(target.entities.map(e => e.id));
      expect(keys(result.dicts)).toEqual(keys(target.dicts));
      expect(keys(result.domains)).toEqual(keys(target.domains));
      expect(keys(result.diagrams)).toEqual([...keys(target.diagrams), 'KeyEntities_1']);
      const all = [...result.entities, ...result.diagrams, ...result.dicts, ...result.domains].map(x => x.id);
      expect(new Set(all).size).toBe(all.length);
      const copy = byKey(result.diagrams, 'KeyEntities_1');
      expect(copy.canvasData.cells.filter(c => c.shape === 'table').map(c => c.originKey).sort())
        .toEqual(byKey(target.diagrams, 'KeyEntities').canvasData.cells
          .filter(c => c.shape === 'table').map(c => c.originKey).sort());
    });
  });

  test('inputs are never mutated', () => {
    const target = deepFreeze(school());
    const source = deepFreeze(shop());
    const before = clone([target, source]);
    const selection = {
      entities: source.entities.map(e => e.id),
      diagrams: source.diagrams.map(d => d.id),
      dicts: source.dicts.map(d => d.id),
      reportTemplates: ['default-document'],
    };
    ['skip', 'replace'].forEach(onExisting => transfer(target, source, selection, { onExisting }));
    const back = deepFreeze(school());
    transfer(deepFreeze(shop()), back, {
      logicEntities: back.logicEntities.map(e => e.id), views: back.views.map(v => v.id), diagrams: back.diagrams.map(d => d.id),
    });
    expect(clone([target, source])).toEqual(before);
  });

  test('an empty selection plans nothing and returns the target', () => {
    const target = school();
    [{}, { entities: ['nope'], terms: [] }].forEach((selection) => {
      expect(planTransfer(target, shop(), selection).empty).toBe(true);
      expect(applyTransfer(target, shop(), selection)).toBe(target);
    });
    expect(planTransfer(target, shop(), { dicts: [shopTemplate.dicts[0].id] }).empty).toBe(false);
  });

  test('the reference check sees the one dangling reference the school template ships with', () => {
    expectValid(shop());
    expect(problemsOf(school())).toEqual(['view SMIS_STUDENT_EXAM.EXAM_DATE refEntityField']);
  });
});
