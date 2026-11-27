import { importTerms, mapColumns, templateMatrix, COLUMNS } from '../src/lib/glossary_import';
import { emptyTerm } from '../src/lib/glossary';
import { toXlsx } from '../src/lib/grid_export';
import { readXlsx } from '../src/lib/xlsx_read';

const existing = (id, defName, extra = {}) => ({ ...emptyTerm(), id, defName, ...extra });
const project = () => ({
  viewGroups: [{ id: 'g1', defKey: 'TRADE', defName: '交易' }, { id: 'g2', defKey: 'RISK', defName: '風控' }],
  glossary: [existing('a', '交易所', { definition: '舊定義', status: 'approved', groups: ['g2'] })],
});
const header = ['名稱', '英文／縮寫', '同義詞', '定義', '範例', '來源／負責人', '狀態', '主題領域', '相關詞彙'];

describe('the columns of a sheet', () => {
  test('are found by title in Traditional Chinese, Simplified Chinese and English', () => {
    expect(mapColumns(header)).toEqual({
      defName: 0,
      english: 1,
      synonyms: 2,
      definition: 3,
      examples: 4,
      source: 5,
      status: 6,
      groups: 7,
      related: 8,
    });
    expect(mapColumns([...header, '範圍'])).toMatchObject({ scope: 9 });
    expect(mapColumns(['名称', '英文/缩写', '同义词', '定义', '范例', '来源／负责人', '状态',
      '所属主题领域', '相关词汇'])).toEqual(mapColumns(header));
    expect(mapColumns(['Name', 'English / abbreviation', 'Synonyms', 'Definition', 'Examples',
      'Source / owner', 'Status', 'Subject areas', 'Related terms'])).toEqual(mapColumns(header));
    expect(mapColumns(['備註', ' 名稱 ', '定義'])).toEqual({ defName: 1, definition: 2 });
  });

  test('the template has them all and reads back as a sheet with only the heading', () => {
    const label = c => ({ defName: '名稱', english: '英文／縮寫' }[c] || c);
    const matrix = templateMatrix(label);
    expect(matrix).toHaveLength(1);
    expect(matrix[0]).toHaveLength(COLUMNS.length);
    expect(readXlsx(toXlsx(matrix, 'x'))).toEqual(matrix);
  });
});

describe('importing terms', () => {
  test('a sheet without a name column is refused', () => {
    expect(importTerms([['英文'], ['Exchange']], project())).toEqual({ error: 'noHeader' });
    expect(importTerms([], project())).toEqual({ error: 'noHeader' });
  });

  test('new terms are added and existing ones, found by name without regard to case, updated', () => {
    const result = importTerms([
      header,
      ['  交易所 ', 'Exchange, MIC', '', '買賣證券的場所', '', '', '已核定', '交易; 風控', ''],
      ['Account', 'ACCT', '帳戶、戶頭', '', '', '營運部', 'retired', 'trade', ''],
    ], project());
    expect(result).toMatchObject({ added: 1, updated: 1, skipped: 0, notes: [] });
    const [exchange, account] = result.glossary;
    expect(exchange).toMatchObject({
      id: 'a', defName: '交易所', english: 'Exchange, MIC', definition: '買賣證券的場所', status: 'approved', groups: ['g1', 'g2'],
    });
    expect(account).toMatchObject({
      defName: 'Account', english: 'ACCT', synonyms: '帳戶、戶頭', source: '營運部', status: 'retired', groups: ['g1'], related: [],
    });
    expect(account.id).toBeTruthy();
  });

  test('an empty cell keeps what the term has', () => {
    const result = importTerms([header, ['交易所', '', '', '', '', '', '', '', '']], project());
    expect(result).toMatchObject({ added: 0, updated: 0, skipped: 1, notes: [{ code: 'unchanged', row: 2 }] });
    expect(result.glossary[0]).toMatchObject({ definition: '舊定義', status: 'approved', groups: ['g2'] });
  });

  test('rows without a name and repeated names are skipped, with the row number', () => {
    const result = importTerms([
      header,
      ['', 'X', '', '', '', '', '', '', ''],
      ['', '', '', '', '', '', '', '', ''],
      ['Account', '', '', '第一個', '', '', '', '', ''],
      ['account', '', '', '第二個', '', '', '', '', ''],
    ], project());
    expect(result).toMatchObject({ added: 1, skipped: 2 });
    expect(result.notes).toEqual([{ code: 'emptyName', row: 2 }, { code: 'duplicate', row: 5 }]);
    expect(result.glossary.find(t => t.defName === 'Account').definition).toBe('第一個');
  });

  test('unknown subject areas, related terms and statuses are reported, not created', () => {
    const result = importTerms([
      header,
      ['帳戶', '', '', '', '', '', '作廢', '交易、不存在', '交易所; 帳戶; 沒有的詞'],
      ['保證金', '', '', '', '', '', '', '', '帳戶'],
    ], project());
    expect(result.notes).toEqual(expect.arrayContaining([
      { code: 'unknownStatus', row: 2, name: '作廢' },
      { code: 'unknownGroup', row: 2, name: '不存在' },
      { code: 'unknownRelated', row: 2, name: '帳戶' },
      { code: 'unknownRelated', row: 2, name: '沒有的詞' },
    ]));
    expect(result.notes).toHaveLength(4);
    const [exchange, account, margin] = result.glossary;
    expect(result.glossary).toHaveLength(3);
    expect(account).toMatchObject({ status: 'draft', groups: ['g1'], related: [exchange.id] });
    expect(margin.related).toEqual([account.id]);
  });

  test('an unknown status leaves the status of an existing term as it is', () => {
    const result = importTerms([header, ['交易所', '', '', '', '', '', '??', '', '']], project());
    expect(result.glossary[0].status).toBe('approved');
  });

  test('the project is not changed', () => {
    const source = project();
    importTerms([header, ['新', '', '', '', '', '', '', '', '']], source);
    expect(source).toEqual(project());
  });

  describe('the scope column', () => {
    const NOW = '2026-05-05T00:00:00.000Z';
    const linked = () => ({ ...project(), glossaryLink: { path: '/x/g.glossary.json', synced: [] } });
    const row = (name, scope, definition = '') => [name, '', '', definition, '', '', '', '', '', scope];
    const head = [...header, '範圍'];

    test('shares and un-shares terms, stamping updatedAt on what changed', () => {
      const result = importTerms([head, row('交易所', '共用'), row('新詞', 'shared')], linked(), NOW);
      expect(result.glossary[0]).toMatchObject({ shared: true, updatedAt: NOW, definition: '舊定義' });
      expect(result.glossary[1]).toMatchObject({ shared: true, updatedAt: NOW });
      const back = importTerms([head, row('交易所', '專案專用')], {
        ...linked(), glossary: result.glossary,
      }, '2026-06-06T00:00:00.000Z');
      expect(back.glossary[0].shared).toBe(false);
      expect(back.glossary[0].updatedAt).toBe('2026-06-06T00:00:00.000Z');
    });

    test('an absent or empty scope keeps the scope, new terms are project-only', () => {
      const ds = { ...linked(), glossary: [existing('a', '交易所', { shared: true, updatedAt: 'old' })] };
      const result = importTerms([head, row('交易所', '', '新定義'), row('新詞', '')], ds, NOW);
      expect(result.glossary[0]).toMatchObject({ shared: true, definition: '新定義', updatedAt: NOW });
      expect(result.glossary[1].shared).toBeFalsy();
      const same = importTerms([header, ['交易所', '', '', '', '', '', '', '', '']], ds, NOW);
      expect(same.glossary[0].updatedAt).toBe('old');
      expect(same.skipped).toBe(1);
    });

    test('a term cannot become shared without a linked file, an unknown value is ignored', () => {
      const result = importTerms([head, row('交易所', '共用'), row('新詞', '??')], project(), NOW);
      expect(result.glossary[0].shared).toBeFalsy();
      expect(result.notes.map(n => n.code)).toEqual(expect.arrayContaining(['needLink', 'unknownScope']));
    });
  });
});
