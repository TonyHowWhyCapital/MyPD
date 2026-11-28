import fs from 'fs';
import path from 'path';
import { WIRE_KINDS } from '../src/lib/sqlconsole/catalog/read';

// The kinds read.js knows and the kinds Java writes are two lists that must be one
describe('the kinds of the wire', () => {
  it('are the KINDS of Catalog.java, in its order', () => {
    const java = fs.readFileSync(path.resolve(__dirname, '../scripts/java/mypd/Catalog.java'), 'utf8');
    const text = (/static final String\[\] KINDS = \{([^}]*)\}/.exec(java) || [])[1] || '';
    const kinds = (text.match(/"([a-z]+)"/g) || []).map(k => k.replace(/"/g, ''));
    expect(kinds.length).toBeGreaterThan(0);
    expect(WIRE_KINDS).toEqual(kinds);
  });
});
