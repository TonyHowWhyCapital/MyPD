const {
  remarkSetting, splitRemark, namedByRemark, joinRemark, parseSeparator, buildSeparator,
} = require('../src/lib/remark');
const { _getTemplateString } = require('../src/lib/utils');

const project = (sql) => ({ profile: { sql } });

describe('remark setting', () => {
  test('defaults to the legacy rule, split on semicolon', () => {
    expect(remarkSetting({})).toEqual({ split: true, separator: ';' });
    expect(remarkSetting(project({ remarkSplit: false, remarkSeparator: '|' })))
      .toEqual({ split: false, separator: '|' });
  });
});

describe('database remark to name and comment', () => {
  const pipe = { split: true, separator: '|' };

  test('splits at the first separator and keeps other symbols in the comment', () => {
    expect(splitRemark('案件編號|為主要鍵值,前兩碼為年月', pipe))
      .toEqual({ defName: '案件編號', comment: '為主要鍵值,前兩碼為年月' });
    expect(splitRemark('a|b|c', pipe)).toEqual({ defName: 'a', comment: 'b|c' });
  });

  test('every character of the setting is a separator', () => {
    const many = { split: true, separator: ',| ' };
    expect(splitRemark('案件編號,說明', many)).toEqual({ defName: '案件編號', comment: '說明' });
    expect(splitRemark('案件編號|說明', many)).toEqual({ defName: '案件編號', comment: '說明' });
    expect(splitRemark('案件編號 說明', many)).toEqual({ defName: '案件編號', comment: '說明' });
    expect(splitRemark('案件編號, 說明|其他', many)).toEqual({ defName: '案件編號', comment: '說明|其他' });
    expect(splitRemark('  案件編號  ', many)).toEqual({ defName: '案件編號', comment: '' });
    expect(splitRemark('案件編號;說明', many)).toEqual({ defName: '案件編號;說明', comment: '' });
  });

  test('a separator of several characters written before still splits where it did', () => {
    expect(splitRemark('案件編號--說明', { split: true, separator: '--' }))
      .toEqual({ defName: '案件編號', comment: '說明' });
  });

  test('remarks are joined with the first separator', () => {
    expect(joinRemark('案件編號', '說明', ',| ')).toBe('案件編號,說明');
  });

  test('keeps the whole remark as the name without a separator or with split off', () => {
    expect(splitRemark('案件編號', pipe)).toEqual({ defName: '案件編號', comment: '' });
    expect(splitRemark('案件編號|說明', { split: false, separator: '|' }))
      .toEqual({ defName: '案件編號|說明', comment: '' });
    expect(splitRemark(undefined, pipe)).toEqual({ defName: '', comment: '' });
  });

  test('an explicit comment wins over the split one', () => {
    expect(namedByRemark({ defName: 'n|c', comment: 'own' }, pipe))
      .toEqual({ defName: 'n', comment: 'own' });
  });
});

describe('name and comment to database remark', () => {
  test('joins with the separator and round-trips', () => {
    const remark = joinRemark('案件編號', '為主要鍵值,前兩碼為年月', '|');
    expect(remark).toBe('案件編號|為主要鍵值,前兩碼為年月');
    expect(splitRemark(remark, { split: true, separator: '|' }).defName).toBe('案件編號');
  });

  test('emits one part when the other is blank or identical', () => {
    expect(joinRemark('n', '', '|')).toBe('n');
    expect(joinRemark('', 'c', '|')).toBe('c');
    expect(joinRemark('same', 'same', '|')).toBe('same');
  });

  test('DDL templates use the project separator for name and comment only', () => {
    const tpl = "{{=it.func.join(it.entity.defName,it.entity.comment,';')}} {{=it.func.join('a','b',',')}}";
    const entity = { defName: '案件', comment: '說明' };
    expect(_getTemplateString(tpl, { entity, remarkSeparator: '|' })).toBe('案件|說明 a,b');
    expect(_getTemplateString(tpl, { entity })).toBe('案件;說明 a,b');
  });

  test('full project DDL for SQL Server merges name and comment into one remark', () => {
    const { _getAllDataSQLByFilter } = require('../src/lib/utils');
    const shop = JSON.parse(JSON.stringify(require('../src/lib/template/电商商城.pdma.json')));
    const sqlServer = shop.profile.dataTypeSupports.find(s => s.defKey === 'SQLServer').id;
    const entity = shop.entities[0];
    entity.defName = '案件';
    entity.comment = '案件主檔';
    entity.fields[0].defName = '案件編號';
    entity.fields[0].comment = '為主要鍵值,前兩碼為年月';
    const ddl = sep => _getAllDataSQLByFilter(
      { ...shop, profile: { ...shop.profile, sql: { ...shop.profile.sql, remarkSeparator: sep } } },
      sqlServer, ['createTable'], { entities: [entity.id] });
    expect(ddl('|')).toContain("'MS_Description', '案件|案件主檔'");
    expect(ddl('|')).toContain("'MS_Description', '案件編號|為主要鍵值,前兩碼為年月'");
    expect(ddl(undefined)).toContain("'MS_Description', '案件編號;為主要鍵值,前兩碼為年月'");
  });
});

describe('separator setting as checkboxes', () => {
  const sorted = (s) => Array.from(s).sort().join('');

  test('parses a string into checked presets, custom characters and the join character', () => {
    expect(parseSeparator(';')).toEqual({ presets: ['semicolon'], custom: '', join: ';' });
    expect(parseSeparator(',| ')).toEqual({ presets: ['comma', 'bar', 'space'], custom: '', join: ',' });
    expect(parseSeparator('；,')).toEqual({ presets: ['comma'], custom: '；', join: '；' });
    expect(parseSeparator('\u3000').presets).toEqual(['space']);
  });

  test('empty or missing setting is the default semicolon', () => {
    expect(parseSeparator(undefined)).toEqual({ presets: ['semicolon'], custom: '', join: ';' });
    expect(parseSeparator('')).toEqual({ presets: ['semicolon'], custom: '', join: ';' });
  });

  test('builds presets in table order, then custom, with the join character first', () => {
    expect(buildSeparator({ presets: ['bar', 'semicolon'], custom: '；', join: ';' })).toBe(';|；');
    expect(buildSeparator({ presets: ['bar', 'semicolon'], custom: '；', join: '；' })).toBe('；;|');
    expect(buildSeparator({ presets: ['space'], custom: '', join: ' ' })).toBe(' \u3000');
  });

  test('nothing chosen gives the default', () => {
    expect(buildSeparator({ presets: [], custom: '', join: ',' })).toBe(';');
    expect(buildSeparator({ presets: [], custom: ' \t', join: ' ' })).toBe(';');
  });

  test('a join character that is not chosen falls to the first one', () => {
    expect(buildSeparator({ presets: ['comma', 'bar'], custom: '', join: ';' })).toBe(',|');
  });

  test('whitespace and characters a checked preset covers are dropped from custom', () => {
    expect(buildSeparator({ presets: ['comma'], custom: ' ；\t,；', join: ',' })).toBe(',；');
  });

  test('round trip keeps the first character and the set of characters (space covers both widths)', () => {
    ['|', ',| \u3000', '；,', ' \u3000', '\u3000 ;', ':；，|'].forEach((s) => {
      const back = buildSeparator(parseSeparator(s));
      expect(Array.from(back)[0]).toBe(Array.from(s)[0]);
      expect(sorted(back)).toBe(sorted(s));
    });
  });

  test('a setting built from only the space preset splits on both spaces and joins with a half-width one', () => {
    const separator = buildSeparator({ presets: ['space'], custom: '', join: ' ' });
    const setting = { split: true, separator };
    expect(splitRemark('案件編號 說明', setting)).toEqual({ defName: '案件編號', comment: '說明' });
    expect(splitRemark('案件編號\u3000說明', setting)).toEqual({ defName: '案件編號', comment: '說明' });
    expect(joinRemark('案件編號', '說明', separator)).toBe('案件編號 說明');
  });
});

describe('an opening bracket as separator', () => {
  const setting = { split: true, separator: ';（(：' };

  test('stays in the comment, so the brackets of the comment still pair', () => {
    expect(splitRemark('交易日（yyyyMMdd，主鍵之一）；取 MQ06', setting))
      .toEqual({ defName: '交易日', comment: '（yyyyMMdd，主鍵之一）；取 MQ06' });
    expect(splitRemark('amount (TWD) net', setting)).toEqual({ defName: 'amount', comment: '(TWD) net' });
  });

  test('is kept after another separator too, and other separators still go', () => {
    expect(splitRemark('交易日;（yyyyMMdd）', setting)).toEqual({ defName: '交易日', comment: '（yyyyMMdd）' });
    expect(splitRemark('交易日：yyyyMMdd', setting)).toEqual({ defName: '交易日', comment: 'yyyyMMdd' });
  });

  test('a remark joined from the parts splits into the same parts', () => {
    const parts = splitRemark('交易日（yyyyMMdd）；取 MQ06', setting);
    expect(splitRemark(joinRemark(parts.defName, parts.comment, setting.separator), setting)).toEqual(parts);
  });

  test('a comment that starts with the bracket is not split again', () => {
    const { hasSplittableComment } = require('../src/lib/remark');
    expect(hasSplittableComment([{ defName: '交易日', comment: '（yyyyMMdd）；取', fields: [] }], setting))
      .toBe(false);
  });
});

describe('PDM comment to name and comment', () => {
  const { hasSplittableComment, namedByComment } = require('../src/lib/remark');
  const pipe = { split: false, separator: '|,' };
  const tables = [{
    defKey: 'CASE', defName: '', comment: '案件|主檔',
    fields: [
      { defKey: 'ID', defName: '案件編號, 主要鍵值|前兩碼為年月', comment: '案件編號, 主要鍵值|前兩碼為年月' },
      { defKey: 'MEMO', defName: '備忘', comment: '沒有分隔符號' },
      { defKey: 'END', defName: 'END', comment: '結尾|' },
      { defKey: 'NONE', defName: 'NONE' },
    ],
  }];

  test('a comment with a separator gives the name and the comment, of tables and columns', () => {
    const [table] = namedByComment(tables, pipe);
    expect(table).toMatchObject({ defKey: 'CASE', defName: '案件', comment: '主檔' });
    expect(table.fields[0]).toMatchObject({ defName: '案件編號', comment: '主要鍵值|前兩碼為年月' });
  });

  test('a comment that would leave the name or the comment empty is kept with its name', () => {
    const [table] = namedByComment(tables, pipe);
    expect(table.fields.slice(1)).toEqual(tables[0].fields.slice(1));
  });

  test('a name that holds the whole remark is split when there is no comment', () => {
    const named = [{
      defKey: 'T', defName: '圈存交換紀錄（銀行通道）', comment: '',
      fields: [
        { defKey: 'A', defName: '交易日（yyyyMMdd）；取 MQ06', comment: '' },
        { defKey: 'B', defName: '請求序號|說明' },
        { defKey: 'C', defName: '名稱|其他', comment: '已有備註' },
      ],
    }];
    const setting = { separator: '|（；' };
    const [table] = namedByComment(named, setting);
    expect(table).toMatchObject({ defName: '圈存交換紀錄', comment: '（銀行通道）' });
    expect(table.fields[0]).toMatchObject({ defName: '交易日', comment: '（yyyyMMdd）；取 MQ06' });
    expect(table.fields[1]).toMatchObject({ defName: '請求序號', comment: '說明' });
    expect(table.fields[2]).toEqual(named[0].fields[2]);
    expect(hasSplittableComment([{ defName: 'a|b', fields: [] }], setting)).toBe(true);
  });

  test('a name given on purpose is not replaced by the start of its comment', () => {
    const named = [{
      defKey: 'T', defName: '客戶', comment: '狀態|A 啟用',
      fields: [
        { defKey: 'A', defName: '交易日', comment: 'yyyyMMdd|主鍵' },
        { defKey: 'B', defName: '交易日', comment: '交易日|yyyyMMdd' },
        { defKey: 'C', defName: '', comment: '請求序號|說明' },
      ],
    }];
    const [table] = namedByComment(named, { separator: '|' });
    expect(table).toMatchObject({ defName: '客戶', comment: '狀態|A 啟用' });
    expect(table.fields[0]).toEqual(named[0].fields[0]);
    expect(table.fields[1]).toMatchObject({ defName: '交易日', comment: 'yyyyMMdd' });
    expect(table.fields[2]).toMatchObject({ defName: '請求序號', comment: '說明' });
    expect(hasSplittableComment([{ defKey: 'T', defName: '客戶', comment: '狀態|A', fields: [] }],
      { separator: '|' })).toBe(false);
  });

  test('splitting again changes nothing, also where the name is the code', () => {
    const setting = { separator: '；（ ' };
    const once = namedByComment([{
      defKey: 'T', defName: '圈存紀錄（銀行通道）；每筆一列', comment: '',
      fields: [
        { defKey: 'Hstano', defName: 'HSTANO；每家銀行 從 1 起配號', comment: '' },
        { defKey: 'IDNO', defName: 'IDNO', comment: '統一編號 最後一碼為錯號註記' },
      ],
    }], setting);
    expect(once[0].fields[0]).toMatchObject({ defName: 'HSTANO', comment: '每家銀行 從 1 起配號' });
    expect(once[0].fields[1]).toMatchObject({ defName: 'IDNO' });
    expect(hasSplittableComment(once, setting)).toBe(false);
    expect(namedByComment(once, setting)).toEqual(once);
  });

  test('the question is asked only when some comment splits', () => {
    expect(hasSplittableComment(tables, pipe)).toBe(true);
    expect(hasSplittableComment(tables, { separator: ';' })).toBe(false);
    expect(hasSplittableComment([{ comment: 'a', fields: [{ comment: 'b;c' }] }], { separator: ';' })).toBe(true);
    expect(hasSplittableComment([], pipe)).toBe(false);
  });
});
