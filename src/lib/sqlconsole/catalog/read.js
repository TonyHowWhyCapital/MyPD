// The three calls of mypd.Catalog (mode `catalog` of mypd.TestData) and the parse of their
// answers into the shapes of model.js. The only module that knows the wire format: past it
// there are only domain types.
//
// Each call is one JVM (about 1.1 s with the quick start, plus the queries). The password
// travels only in the owner-only parameter file of runTool, the tool stops when its standard
// input ends (cancel, or the app going away), and error texts come back cleaned and are
// scrubbed once more here.
//
// Seam file: the signatures and the types they name are fixed, the bodies belong to the data
// layer. The store takes these three functions as a dependency, so it is built and tested
// against fakes that answer in the same shapes.

/** @typedef {{getDataSource: () => Object, getConfig: () => Object, projectFile: string}} Shell */

/**
 * A call that is under way. `promise` resolves with the answer and rejects with a Failure
 * ({code, message}, the message cleaned). After `cancel()` it rejects with code CANCELLED.
 * It never rejects with anything else.
 * @template T
 * @typedef {{promise: Promise<T>, cancel: () => void}} Call
 */

/**
 * What an outline call gives: the frame, and the contents of every schema it read, by
 * schemaKey(name). On the first call (schemas null) the frame is whole and the contents are
 * those of the schemas read with it: every schema on SQL Server and PostgreSQL, the working
 * one on Oracle and generic, the one unnamed schema on MySQL and SQLite. On a later call
 * (schemas named) the frame is the same and the contents are those of the schemas asked for.
 * @typedef {{outline: import('./model').Outline,
 *   contents: Map<string, import('./model').SchemaContents>}} OutlineAnswer
 */

// The most a details call takes at once. The store batches up to this.
export const MAX_DETAILS = 50;

/**
 * @param {Shell} shell
 * @param {import('./target').CatalogTarget} target
 * @param {Array<string|null>|null} schemas   null: the first outline. Else only these schemas
 * @returns {Call<OutlineAnswer>}
 */
// eslint-disable-next-line no-unused-vars
export const outlineCall = (shell, target, schemas) => {
  throw new Error('not implemented');
};

/**
 * @param {Shell} shell
 * @param {import('./target').CatalogTarget} target
 * @param {import('./model').ObjectRef[]} refs   1 to MAX_DETAILS tables, views or routines
 * @returns {Call<Array<import('./model').Load<import('./model').Details>>>}
 *   one per ref, in the order of refs, each `ready` or `failed`
 */
// eslint-disable-next-line no-unused-vars
export const detailsCall = (shell, target, refs) => {
  throw new Error('not implemented');
};

/**
 * @param {Shell} shell
 * @param {import('./target').CatalogTarget} target
 * @param {import('./model').ObjectRef} ref
 * @returns {Call<import('./model').Source>}
 */
// eslint-disable-next-line no-unused-vars
export const sourceCall = (shell, target, ref) => {
  throw new Error('not implemented');
};
