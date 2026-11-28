// The SQL the tree writes. Pure. Every name goes through catalogName (written as stored); nothing
// here quotes by hand.
//
// firstRowsSql needs no TOP, LIMIT or ROWNUM: a unit of one SELECT stops reading at the tab's row
// limit in SqlRun (setMaxRows). Whether the server also stops scanning is a thing the real run
// measures.

import { catalogName } from './catalog_name';
import { reachParts } from './model';

/**
 * The name of an object as a person writes it in a query on the connection the catalog was read
 * from: the schema left out when it is the one the connection works in.
 * @param {import('./model').ObjectRef} ref
 * @param {import('./model').Outline} outline   for the style and the schema the session works in
 * @param {{keepSchema?: boolean}} [options]
 * @returns {string}
 */
export const nameOf = (ref, outline, options) => catalogName(
  reachParts(ref, outline.currentSchema, options), outline.style);

/**
 * `SELECT * FROM <name>`, what the run of "first rows" sends.
 * @param {import('./model').ObjectRef} ref     a table or a view
 * @param {import('./model').Outline} outline
 * @returns {string}
 */
export const firstRowsSql = (ref, outline) => `SELECT * FROM ${nameOf(ref, outline)}`;
