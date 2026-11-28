// "The database this tab points at" as a key a catalog is cached under. Pure apart from the
// hash. It takes the connection already picked: choosing it (pickConn, databaseOf) is the tab's
// rule and stays in the app layer, so lib/ imports nothing from app/.
//
// The key is a sha256 of everything that decides what the catalog holds: the project file
// (defKeys are unique only inside a project), the connection's defKey, its URL after the
// tab's database is put into it (withDatabase, as a run does), the driver class, the user
// name and the custom driver path. The password is not hashed in: a changed password reaches
// the same objects, and Refresh covers changed rights. Being a hash, the key holds nothing
// readable, so it can go into React keys, maps and test output freely.
//
// Seam file: the signatures are fixed, the bodies belong to the data layer.

/**
 * @typedef {Object} CatalogTarget
 * @property {string} key                 the hash described above, with the prefix `cat:`
 * @property {string} connKey             conn.defKey, exact: read.js finds the connection by it
 * @property {string} database            '' = the URL's own (what a RunPlan calls `database`)
 * @property {import('./model').Dialect} dialect
 * @property {{conn: string, database: string}} title   what the sidebar header shows
 */

/**
 * @param {Object} dataSource          the latest one (for the dialect of the connection type)
 * @param {Object|null} conn           an entry of dataSource.dbConn, already picked
 * @param {string} database            what databaseOf(draft, conn) gave
 * @param {string} projectFile
 * @returns {CatalogTarget | null}     null: no connection, or no URL or driver class yet
 */
// eslint-disable-next-line no-unused-vars
export const catalogTarget = (dataSource, conn, database, projectFile) => {
  throw new Error('not implemented');
};

/**
 * The connection a target was made from, found again in `dataSource` by its exact defKey, or
 * null when it is gone or now gives another key (URL, driver or user edited).
 * @param {Object} dataSource
 * @param {CatalogTarget} target
 * @param {string} projectFile
 * @returns {Object|null}
 */
// eslint-disable-next-line no-unused-vars
export const connOfTarget = (dataSource, target, projectFile) => {
  throw new Error('not implemented');
};

/**
 * The key of the target a finished run ran on, so its DDL refreshes that catalog even when the
 * tab points elsewhere by now.
 * @param {Object} dataSource
 * @param {{conn: {key: string}, database: string}} plan   a RunPlan
 * @param {string} projectFile
 * @returns {string|null}
 */
// eslint-disable-next-line no-unused-vars
export const catalogKeyOfPlan = (dataSource, plan, projectFile) => {
  throw new Error('not implemented');
};
