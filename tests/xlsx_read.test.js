import zlib from 'zlib';
import { readXlsx, parseCsv, readTable } from '../src/lib/xlsx_read';
import { toXlsx, toCsv } from '../src/lib/grid_export';
import { crc32, utf8 } from '../src/lib/report/zip';

// A zip with deflated entries, the way Excel writes them.
const zipDeflate = (files) => {
  const parts = [];
  const central = [];
  let offset = 0;
  const u16 = (v) => {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(v);
    return b;
  };
  const u32 = (v) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(v);
    return b;
  };
  files.forEach(({ name, data }) => {
    const raw = Buffer.from(utf8(data));
    const packed = zlib.deflateRawSync(raw);
    const nameBytes = Buffer.from(utf8(name));
    const head = Buffer.concat([u32(0x04034b50), u16(20), u16(0), u16(8), u16(0), u16(0),
      u32(crc32(raw)), u32(packed.length), u32(raw.length), u16(nameBytes.length), u16(0),
      nameBytes, packed]);
    central.push(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(0), u16(8), u16(0), u16(0),
      u32(crc32(raw)), u32(packed.length), u32(raw.length), u16(nameBytes.length), u16(0),
      u16(0), u16(0), u16(0), u32(0), u32(offset), nameBytes]));
    parts.push(head);
    offset += head.length;
  });
  const dir = Buffer.concat(central);
  return new Uint8Array(Buffer.concat([...parts, dir, u32(0x06054b50), u16(0), u16(0),
    u16(files.length), u16(files.length), u32(dir.length), u32(offset), u16(0)]));
};

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';

describe('reading a workbook', () => {
  test('what the writer of the app wrote comes back', () => {
    const matrix = [['名稱', '英文'], ['交易所', 'Exchange & <Market>'], ['代號', 'a\nb'], ['', 12], ['"引號"', ' 空白 ']];
    expect(readXlsx(toXlsx(matrix, 'Terms'))).toEqual([
      ['名稱', '英文'], ['交易所', 'Exchange & <Market>'], ['代號', 'a\nb'], ['', '12'], ['"引號"', ' 空白 ']]);
  });

  test('a workbook saved by Excel: deflated parts, shared strings, gaps and the second sheet', () => {
    const bytes = zipDeflate([
      { name: 'xl/workbook.xml', data: `<workbook ${NS} xmlns:r="x"><sheets><sheet name="B" sheetId="2" r:id="rId2"/><sheet name="A" sheetId="1" r:id="rId1"/></sheets></workbook>` },
      { name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId1" Type="t/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="t/worksheet" Target="worksheets/sheet2.xml"/></Relationships>' },
      { name: 'xl/sharedStrings.xml', data: `<sst ${NS}><si><t>名稱</t></si><si><r><t>交易</t></r><r><t xml:space="preserve">所 &amp; 市場</t></r></si><si><t/></si><si><t>MIC</t><rPh><t>ignored</t></rPh></si></sst>` },
      { name: 'xl/worksheets/sheet2.xml', data: `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="s"><v>3</v></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="B2" s="3"/><c r="C2"><v>10383</v></c><c r="D2" t="b"><v>1</v></c></row><row r="4"><c r="A4" t="inlineStr"><is><t>x</t></is></c><c r="B4" t="str"><v>fx</v></c></row></sheetData></worksheet>` },
      { name: 'xl/worksheets/sheet1.xml', data: `<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row></sheetData></worksheet>` },
    ]);
    expect(readXlsx(bytes)).toEqual([
      ['名稱', '', 'MIC'],
      ['交易所 & 市場', '', '10383', 'TRUE'],
      [],
      ['x', 'fx'],
    ]);
  });

  test('a file that is no workbook is refused', () => {
    expect(() => readXlsx(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24]))).toThrow('not a zip file');
  });
});

describe('reading a csv file', () => {
  test('quotes, commas, line breaks and the byte order mark', () => {
    expect(parseCsv('﻿名稱,說明\r\n交易所,"a, b"\r\n"x ""y""","l1\nl2"\r\n')).toEqual([
      ['名稱', '說明'], ['交易所', 'a, b'], ['x "y"', 'l1\nl2']]);
    expect(parseCsv('a,b\nc')).toEqual([['a', 'b'], ['c']]);
  });

  test('the csv written by the app is read back, and the file name decides the reader', () => {
    const matrix = [['名稱', '定義'], ['帳戶', '有 "引號", 逗號']];
    const bytes = new Uint8Array(Buffer.from(toCsv(matrix)));
    expect(readTable(bytes, 'terms.CSV')).toEqual(matrix);
    expect(readTable(toXlsx(matrix, 'x'), 'terms.xlsx')).toEqual(matrix);
  });
});
