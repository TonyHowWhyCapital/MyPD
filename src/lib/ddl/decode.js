// The text of a script file from its bytes. SSMS "Generate Scripts" writes UTF-16 LE with a
// BOM by default; older Taiwanese scripts are often Big5. Pure: no dom, no fs.

const utf16 = (bytes, from, littleEndian) => {
  let text = '';
  for (let i = from; i + 1 < bytes.length; i += 2) {
    text += String.fromCharCode(littleEndian
      ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1]);
  }
  return text;
};

const decoder = (label, options) => {
  try {
    return new TextDecoder(label, options);
  } catch (e) {
    return null;
  }
};

// -> { text, encoding: 'utf-16le' | 'utf-16be' | 'utf-8' | 'big5' }
export const decodeSqlBytes = (input) => {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || []);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return { text: utf16(bytes, 2, true), encoding: 'utf-16le' };
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    return { text: utf16(bytes, 2, false), encoding: 'utf-16be' };
  }
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const body = bytes.subarray(bom);
  try {
    return { text: decoder('utf-8', { fatal: true }).decode(body), encoding: 'utf-8' };
  } catch (e) {
    const big5 = decoder('big5');
    return big5 ? { text: big5.decode(body), encoding: 'big5' }
      : { text: decoder('utf-8').decode(body), encoding: 'utf-8' };
  }
};
