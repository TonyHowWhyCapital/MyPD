// A name READ FROM THE DATABASE, written so that it reaches the object it was read from. Pure.
//
// The counterpart of writtenName (sql_dialects.js), which is for a name of the project model. A
// model name is folded the way the database folded it when the unquoted DDL ran: `Orders` reaches
// the table PostgreSQL stored as `orders`. A catalog name is already the stored name, so it is
// never folded: PostgreSQL stored `Orders` for a table created as "Orders", and written bare
// it would reach `orders` or nothing.
//
// A part is written bare only when all three hold, else quoted exactly as stored:
//   - canBeBare: the shape of a bare name of the dialect, and not reserved there;
//   - folding it the way the database folds a bare name changes nothing (`style.fold`);
//   - where the database folds, it holds no cased letter outside ASCII: whether the database
//     folds `Ü` depends on its encoding and locale, so such a part is quoted.
//
//   stored part    mssql          mysql          postgresql     oracle         sqlite/generic(")
//   orders         orders         orders         orders         "orders"       orders
//   ORDERS         ORDERS         ORDERS         "ORDERS"       ORDERS         ORDERS
//   Orders         Orders         Orders         "Orders"       "Orders"       Orders
//   order          [order]        `order`        "order"        "order"        "order"
//   ORDER          [ORDER]        `ORDER`        "ORDER"        "ORDER"        "ORDER"
//   Plan           [Plan]         Plan           Plan           Plan           Plan
//   Order Item     [Order Item]   `Order Item`   "Order Item"   "Order Item"   "Order Item"
//   a.b            [a.b]          `a.b`          "a.b"          "a.b"          "a.b"
//   x]y / x`y      [x]]y]         `x``y`         "x]y"          "x]y"          "x]y"
//   訂單            訂單            訂單            訂單            訂單            "訂單"
//   #tmp           #tmp           `#tmp`         "#tmp"         "#tmp"         "#tmp"

import { NAME_CLOSE, canBeBare } from '../../testdata/sql_dialects';

const FOLDS = {
  upper: part => part.replace(/[a-z]+/g, s => s.toUpperCase()),
  lower: part => part.replace(/[A-Z]+/g, s => s.toLowerCase()),
};

const hasCasedNonAscii = part => Array.from(part).some(
  c => c.charCodeAt(0) > 127 && c.toLowerCase() !== c.toUpperCase());

const staysAsStored = (part, fold) => fold === 'none'
  || (!hasCasedNonAscii(part) && FOLDS[fold](part) === part);

const quoted = (part, quote) => {
  const close = NAME_CLOSE[quote];
  return `${quote}${part.split(close).join(close + close)}${close}`;
};

/**
 * Parts are given, never found: `['a.b']` is one name with a dot in it. With an opener (the user
 * already typed `[`, `"` or a backtick) every part is quoted in that style, as stored. `skip`
 * leaves out leading parts the user already typed; one part always remains.
 * @param {string[]} parts    1 to 3 parts as stored, none empty
 * @param {import('./model').NameStyle} style
 * @param {{opener?: '' | '"' | '[' | '`', skip?: number}} [options]
 * @returns {string}
 */
export const catalogName = (parts, style, { opener = '', skip = 0 } = {}) => parts
  .slice(Math.min(skip, parts.length - 1))
  .map((part) => {
    if (opener) {
      return quoted(part, opener);
    }
    return canBeBare(part, style.dialect) && staysAsStored(part, style.fold)
      ? part : quoted(part, style.quote);
  })
  .join('.');
