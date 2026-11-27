import { decodeSqlBytes } from '../src/lib/ddl/decode';

const TEXT = "CREATE TABLE 客戶 (名稱 nvarchar(20)) -- 備註\r\nGO\r\n";

const utf16 = (text, littleEndian) => {
  const bytes = [];
  Array.from(text).forEach((c) => {
    const code = c.charCodeAt(0);
    bytes.push(...(littleEndian ? [code & 0xff, code >> 8] : [code >> 8, code & 0xff]));
  });
  return bytes;
};

test('UTF-16 LE with a BOM, as SSMS writes scripts', () => {
  expect(decodeSqlBytes(Buffer.from([0xff, 0xfe, ...utf16(TEXT, true)])))
    .toEqual({ text: TEXT, encoding: 'utf-16le' });
});

test('UTF-16 BE with a BOM', () => {
  expect(decodeSqlBytes(Buffer.from([0xfe, 0xff, ...utf16(TEXT, false)])))
    .toEqual({ text: TEXT, encoding: 'utf-16be' });
});

test('UTF-8 with and without a BOM', () => {
  const bytes = Buffer.from(TEXT, 'utf8');
  expect(decodeSqlBytes(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), bytes])))
    .toEqual({ text: TEXT, encoding: 'utf-8' });
  expect(decodeSqlBytes(bytes)).toEqual({ text: TEXT, encoding: 'utf-8' });
  expect(decodeSqlBytes(new Uint8Array(bytes))).toEqual({ text: TEXT, encoding: 'utf-8' });
});

test('bytes that are not UTF-8 are read as Big5', () => {
  // 「客戶」 in Big5
  const big5 = Buffer.from([0x43, 0x20, 0xab, 0xc8, 0xa4, 0xe1]);
  expect(decodeSqlBytes(big5)).toEqual({ text: 'C 客戶', encoding: 'big5' });
});

test('without a Big5 decoder the text is still read as UTF-8', () => {
  const Original = global.TextDecoder;
  global.TextDecoder = class extends Original {
    constructor(label, options) {
      if (label === 'big5') throw new RangeError('unsupported');
      super(label, options);
    }
  };
  try {
    const result = decodeSqlBytes(Buffer.from([0x41, 0xab, 0xc8]));
    expect(result.encoding).toBe('utf-8');
    expect(result.text.startsWith('A')).toBe(true);
  } finally {
    global.TextDecoder = Original;
  }
});
