// Reading tables out of a database into entities, outside the wizard of 從資料庫導入: what the
// drop of a table on the model tree runs. The wizard and this share reverse_entities.js (the
// entities) and `carryDomains` (the column domains).
import { connectDB, listColumnDomains } from './middle';
import { connProperties } from './db_database';
import { canCarryDomains, applyColumnDomains } from './column_domain';
import { remarkSetting } from './remark';
import { reverseEntities } from './reverse_entities';

/**
 * Marks the columns of reversed entities with the domain the database records for them. The
 * domains are read once, on the first call, and a failure to read them does not fail the
 * reverse: `onFail` is told and the entities come back as they were.
 * @param {Object} dataSource
 * @param {Object} config
 * @param {Object} properties   the connection's, as connProperties gives them
 * @param {() => void} [onFail]
 * @returns {(entities: Object[]) => Promise<Object[]>}
 */
export const carryDomains = (dataSource, config, properties, onFail) => {
  let rows;
  return (entities) => {
    if (!canCarryDomains(properties.url)) {
      return Promise.resolve(entities);
    }
    rows = rows || listColumnDomains(dataSource, config, properties).catch(() => {
      onFail && onFail();
      return [];
    });
    return rows.then(read => applyColumnDomains(entities, read));
  };
};

/**
 * The entities of the named tables, read by the engine from the connection's default schema
 * (it takes bare names): what the wizard makes of them with the case of the database and its
 * default choices. A name the engine does not return is missing from the result.
 * @param {Object} args
 * @param {Object} args.dataSource
 * @param {Object} args.config
 * @param {Object} args.conn       an entry of dataSource.dbConn
 * @param {string} args.database   '' = the one of the connection's url
 * @param {string[]} args.names
 * @param {() => void} [args.onDomainFail]
 * @returns {Promise<Object[]>}    rejects with the engine's own text when it fails
 */
export const reverseTables = ({
  dataSource, config, conn, database, names, onDomainFail,
}) => {
  const properties = connProperties(conn, database);
  return new Promise((resolve, reject) => {
    connectDB(dataSource, config, { ...properties, tables: names.join(',') },
      'DBReverseGetTableDDL', (data) => {
        if (data.status === 'FAILED') {
          reject(new Error(data.body || ''));
          return;
        }
        resolve(reverseEntities(data.body, names.map(name => ({ originDefKey: name })), {
          url: properties.url, flag: 'DEFAULT', remark: remarkSetting(dataSource),
        }));
      });
  }).then(carryDomains(dataSource, config, properties, onDomainFail));
};
