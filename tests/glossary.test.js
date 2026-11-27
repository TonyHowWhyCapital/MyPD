import {
  emptyTerm, TERM_STATUS, splitList, aliasesOf, tokenize, buildMatcher, fieldTerms, termUsage,
  removeTermRefs, validateTermName, uniqueTermName, addTerm, deleteTerms, termsOf,
} from '../src/lib/glossary';

const term = (id, defName, extra = {}) => ({ ...emptyTerm(), id, defName, ...extra });
const f = extra => ({
  id: 'f', defKey: '', defName: '', comment: '', ...extra,
});
const hits = (terms, field) => fieldTerms(field, buildMatcher(terms), terms);
const ids = (terms, field) => hits(terms, field).map(h => h.termId);

test('empty term and status list', () => {
  const t = emptyTerm();
  expect(t.id).toBeTruthy();
  expect(t.status).toBe('draft');
  expect(t.groups).toEqual([]);
  expect(TERM_STATUS).toEqual(['draft', 'approved', 'retired']);
});

test('splitList splits on every separator and drops empties', () => {
  expect(splitList('a, b，c、d;e；f\ng\r\n h ,, ')).toEqual(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']);
  expect(splitList(undefined)).toEqual([]);
});

test('aliases are deduped case-insensitively and short ones dropped', () => {
  const t = term('1', '交易所代號', { english: 'MIC, mic、X', synonyms: '交易所代號;場所碼' });
  expect(aliasesOf(t)).toEqual(['交易所代號', 'MIC', '場所碼']);
});

test('key tokenizer', () => {
  expect(tokenize('ExchangeSCode')).toEqual(['exchange', 's', 'code']);
  expect(tokenize('MICCode')).toEqual(['mic', 'code']);
  expect(tokenize('market_open_time')).toEqual(['market', 'open', 'time']);
  expect(tokenize('addr2-line')).toEqual(['addr', '2', 'line']);
  expect(tokenize('交易所')).toEqual([]);
});

test('Chinese alias matches as a substring of name and comment', () => {
  const terms = [term('t', '交易所')];
  expect(hits(terms, f({ defName: '上市交易所名稱' }))).toEqual([
    {
      termId: 't', manual: false, auto: true, ignored: false, via: ['defName'],
    }]);
  expect(hits(terms, f({ comment: '所屬交易所' }))[0].via).toEqual(['comment']);
  expect(ids(terms, f({ defName: '市場' }))).toEqual([]);
});

test('ASCII alias needs word boundaries: MIC matches, Code does not match Codec', () => {
  const mic = [term('m', '交易所代號', { english: 'MIC' })];
  expect(ids(mic, f({ comment: '交易所代號,MIC ISO 10383' }))).toEqual(['m']);
  expect(ids(mic, f({ comment: 'mic' }))).toEqual(['m']);
  expect(ids(mic, f({ comment: 'MICROSOFT' }))).toEqual([]);
  const code = [term('c', '代碼', { english: 'Code' })];
  expect(ids(code, f({ comment: 'Codec type' }))).toEqual([]);
  expect(ids(code, f({ comment: 'the Code.' }))).toEqual(['c']);
  expect(ids(code, f({ comment: '代碼Code值' }))).toEqual(['c']);
  expect(ids(code, f({ comment: 'Code2' }))).toEqual([]);
});

test('defKey matches by tokens', () => {
  const terms = [term('e', '交易所', { english: 'Exchange' }), term('m', '代號', { english: 'MIC' }),
    term('ec', '交易所代碼', { english: 'Exchange Code' })];
  const key = k => ids(terms, f({ defKey: k }));
  expect(key('ExchangeSCode')).toEqual(['e']);
  expect(key('ExchangeCode')).toEqual(['e', 'ec']);
  expect(key('MICCode')).toEqual(['m']);
  expect(key('exchange_code')).toEqual(['e', 'ec']);
  expect(key('Exchanger')).toEqual([]);
  expect(key('code_exchange')).toEqual(['e']);
  expect(hits(terms, f({ defKey: 'MIC_CODE' }))[0].via).toEqual(['defKey']);
});

test('non-ASCII aliases are not matched against defKey', () => {
  expect(ids([term('t', '交易所')], f({ defKey: '交易所' }))).toEqual([]);
});

test('overlapping matches are all kept', () => {
  const terms = [term('a', '交易所'), term('b', '交易所代號')];
  expect(ids(terms, f({ defName: '交易所代號' }))).toEqual(['a', 'b']);
});

test('via lists every place that matched', () => {
  const terms = [term('t', '帳戶', { english: 'Account' })];
  const [h] = hits(terms, f({ defName: '帳戶', comment: '主帳戶', defKey: 'account_no' }));
  expect(h.via).toEqual(['defName', 'comment', 'defKey']);
});

test('retired terms are not auto matched but stay linkable', () => {
  const terms = [term('r', '舊詞', { status: 'retired' })];
  expect(ids(terms, f({ defName: '舊詞' }))).toEqual([]);
  expect(hits(terms, f({ defName: '舊詞', glossaryRefs: ['r'] }))).toEqual([
    {
      termId: 'r', manual: true, auto: false, ignored: false, via: [],
    }]);
});

test('manual refs come first, deleted refs are dropped', () => {
  const terms = [term('a', '帳戶'), term('b', '客戶')];
  const res = hits(terms, f({ defName: '帳戶', glossaryRefs: ['b', 'gone', 'a'] }));
  expect(res.map(r => [r.termId, r.manual, r.auto])).toEqual([['b', true, false], ['a', true, true]]);
});

test('ignored auto matches are returned flagged', () => {
  const terms = [term('a', '帳戶'), term('b', '客戶')];
  const res = hits(terms, f({ defName: '客戶帳戶', glossaryIgnore: ['a'] }));
  expect(res.map(r => [r.termId, r.ignored])).toEqual([['a', true], ['b', false]]);
  expect(hits(terms, f({ defName: '客戶', glossaryIgnore: ['a'] })).map(r => r.termId)).toEqual(['b']);
});

const ds = () => ({
  entities: [{
    id: 'e1',
    defKey: 'ACCT',
    defName: '帳戶表',
    fields: [
      f({ id: 'f1', defKey: 'account_no', defName: '帳戶編號' }),
      f({
        id: 'f2', defKey: 'name', defName: '名稱', glossaryRefs: ['a'],
      }),
      f({
        id: 'f3', defKey: 'x', defName: '帳戶', glossaryIgnore: ['a'],
      }),
    ],
  }],
  logicEntities: [{
    id: 'l1', defKey: 'L', defName: '邏輯', fields: [f({ id: 'g1', defName: '帳戶' })],
  }],
});
const gl = [{ ...term('a', '帳戶', { english: 'Account' }), related: ['b'] }, term('b', '客戶')];

test('termUsage lists fields of entities and logic entities, without ignored ones', () => {
  const usage = termUsage(ds(), buildMatcher(gl));
  const rows = usage.get('a');
  expect(rows.map(r => [r.entityType, r.fieldId, r.manual, r.auto])).toEqual([
    ['entity', 'f1', false, true], ['entity', 'f2', true, false], ['logicEntity', 'g1', false, true]]);
  expect(rows[0]).toMatchObject({
    entityId: 'e1', entityDefKey: 'ACCT', entityDefName: '帳戶表', fieldDefKey: 'account_no', via: ['defName', 'defKey'],
  });
  expect(usage.has('b')).toBe(false);
});

test('removeTermRefs cleans fields, entities and related lists', () => {
  const src = ds();
  src.entities[0].fields[1].glossaryRefs = ['a', 'b'];
  src.glossary = gl;
  const next = removeTermRefs(src, ['a']);
  expect(next.entities[0].fields[1].glossaryRefs).toEqual(['b']);
  expect(next.entities[0].fields[2].glossaryIgnore).toEqual([]);
  expect(next.entities[0].fields[0]).toBe(src.entities[0].fields[0]);
  expect(removeTermRefs(src, ['b']).glossary[0].related).toEqual([]);
  expect(src.entities[0].fields[1].glossaryRefs).toEqual(['a', 'b']);
});

test('performance: 10k fields against 1000 terms', () => {
  const terms = Array.from({ length: 1000 }, (_, i) => term(`t${i}`, `詞彙${i}項`, {
    english: `Term${i}, Abbr${i}`, synonyms: `別名${i}`,
  }));
  const fields = Array.from({ length: 10000 }, (_, i) => f({
    id: `f${i}`,
    defKey: `term${i % 1000}_code_${i}`,
    defName: `欄位${i}`,
    comment: `說明 詞彙${i % 1000}項 與 abbr${(i + 7) % 1000}`,
  }));
  const data = {
    entities: Array.from({ length: 100 }, (_, e) => ({
      id: `e${e}`, fields: fields.slice(e * 100, e * 100 + 100),
    })),
  };
  const t0 = Date.now();
  const matcher = buildMatcher(terms);
  const usage = termUsage(data, matcher);
  const ms = Date.now() - t0;
  console.log(`glossary perf: ${ms} ms for 10000 fields x 1000 terms`);
  expect(usage.get('t5').length).toBeGreaterThan(0);
  expect(ms).toBeLessThan(2000);
});

test('term names are unique case-insensitively and never empty', () => {
  const terms = [term('a', 'Account'), term('b', '客戶')];
  expect(validateTermName(terms, 'c', ' account ')).toBe('repeat');
  expect(validateTermName(terms, 'a', 'ACCOUNT')).toBe('');
  expect(validateTermName(terms, 'a', '   ')).toBe('empty');
  expect(uniqueTermName(terms, '客戶')).toBe('客戶2');
  expect(uniqueTermName(terms, '新詞彙')).toBe('新詞彙');
});

test('adding and deleting terms keeps the rest of the project', () => {
  const src = { ...ds(), glossary: gl };
  const added = addTerm(src, term('n', '新'));
  expect(termsOf(added).map(t => t.id)).toEqual(['a', 'b', 'n']);
  expect(termsOf({})).toEqual([]);
  const next = deleteTerms({ ...added, glossary: termsOf(added).map(t => (t.id === 'a' ? { ...t, related: ['b'] } : t)) }, ['b']);
  expect(next.glossary.map(t => t.id)).toEqual(['a', 'n']);
  expect(next.glossary[0].related).toEqual([]);
  expect(next.entities).toEqual(src.entities);
});

describe('the term links of a column are no change of the table', () => {
  /* eslint-disable global-require */
  jest.mock('../src/lib/dbobject_util', () => ({ getDbObjectDDL: () => '' }), { virtual: true });
  const demo = require('../src/lib/template/教学管理系统.pdma.json');
  const { packageChanges } = require('../src/lib/datasource_version_util');
  /* eslint-enable global-require */
  const linked = (refs, ignore) => {
    const next = JSON.parse(JSON.stringify(demo));
    Object.assign(next.entities[0].fields[1], { glossaryRefs: refs, glossaryIgnore: ignore });
    return next;
  };

  test('linking, excluding and unlinking terms gives no version change, a rename does', () => {
    const before = linked(undefined, undefined);
    const after = linked(['t1', 't2'], ['t3']);
    expect(packageChanges(after, before)).toEqual([]);
    expect(packageChanges(before, after)).toEqual([]);
    const renamed = linked(['t1'], []);
    renamed.entities[0].fields[1].defName = 'renamed';
    expect(packageChanges(renamed, before)).not.toEqual([]);
  });
});
