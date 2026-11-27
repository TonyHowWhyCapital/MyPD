import { canChooseDatabase } from '../../../lib/db_database';

export const urlOf = conn => ((conn || {}).properties || {}).url || '';

// The database a draft asks for counts only on the connection it was picked on: a draft that
// outlives its connection, or follows the project's default to another one, runs where the
// connection itself points.
export const databaseOf = (draft, conn) => (conn && draft.database
  && draft.connKey === conn.defKey && canChooseDatabase(urlOf(conn)) ? draft.database : '');
