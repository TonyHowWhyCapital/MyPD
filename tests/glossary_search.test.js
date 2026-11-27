import { getAllData } from '../src/lib/utils';

describe('the global search', () => {
  const find = (dataSource, key) => getAllData({ dataSource }).find(g => g.key === key);

  test('offers the terms of the glossary, found by name, English or synonym', () => {
    const group = find({
      glossary: [
        { id: 't1', defName: '交易所', english: 'Exchange, MIC', synonyms: '市場' },
        { id: 't2', defName: '帳戶', english: '', synonyms: '' },
      ],
    }, 'glossary');
    expect(group.data.map(d => [d.id, d.suggest])).toEqual([['t1', '交易所-Exchange, MIC'], ['t2', '帳戶']]);
    const hit = word => group.data.filter(d => new RegExp(word, 'i').test(`${d.defKey}|${d.defName}`)).map(d => d.id);
    expect(hit('mic')).toEqual(['t1']);
    expect(hit('市場')).toEqual(['t1']);
    expect(hit('帳')).toEqual(['t2']);
  });

  test('a project without a glossary has an empty group', () => {
    expect(find({}, 'glossary').data).toEqual([]);
  });
});
