package mypd;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * op "details" of mode catalog: everything about up to MAX_DETAILS objects, one answer per ref,
 * in order, each between its own savepoint so that one object that cannot be read does not lose
 * the others:
 *
 *   {"objects":[{"status":"ok","details":D} | {"status":"failed","code":..., "message":...}]}
 *   D table   {kind:"table", columns:[[name, type, nullable, key, comment]],
 *             indexes:[[name, unique, [column]]],
 *             keys:[[name, "primary"|"foreign", [column], refSchema, refTable, [refColumn]]]}
 *     view    {kind:"view", columns}
 *     routine {kind:"routine", params:[[name, type, "in"|"out"|"inout"]], returns:"scalar"|"table"|"none"}
 *   key of a column is "primary", "foreign" (it is in a foreign key and in no primary one) or null.
 *   The columns are read by the statements of the outline (CatalogSql.COLUMNS_OF), so a type is
 *   written the same way in both. Keys and indexes come from DatabaseMetaData, with
 *   approximate = true (ojdbc analyses the table otherwise), except Oracle's indexes, which
 *   come from ALL_INDEXES and need neither that nor a valid-name check of the driver.
 *   A routine is found by schema and name, and on PostgreSQL by its identity arguments too (the
 *   `specific` of the ref); its parameters come from the catalog of each database.
 *   Failure codes: OBJECT_MISSING (the object is not there any more), BAD_KIND (details are for
 *   tables, views, procedures and functions) and the usual codes of a database error.
 */
final class CatalogDetail {
  private CatalogDetail() {
  }

  static String run(Catalog.Session s, List<Object> refs) throws Exception {
    if (refs.isEmpty() || refs.size() > Catalog.MAX_DETAILS) {
      throw new TestDataFailure("BAD_PARAMS", "A details call takes 1 to " + Catalog.MAX_DETAILS + " objects");
    }
    StringBuilder out = new StringBuilder("{\"objects\":[");
    for (int i = 0; i < refs.size(); i++) {
      out.append(i > 0 ? "," : "");
      try {
        Catalog.Ref ref = new Catalog.Ref(TestDataJson.object(refs.get(i), "A ref"));
        String details = Catalog.guarded(s.conn, () -> one(s, ref));
        out.append("{\"status\":\"ok\",\"details\":").append(details).append('}');
      } catch (Exception e) {
        out.append("{\"status\":\"failed\",").append(Catalog.failureJson(e)).append('}');
      }
    }
    return out.append("]}").toString();
  }

  private static String one(Catalog.Session s, Catalog.Ref ref) throws Exception {
    if ("table".equals(ref.kind) || "view".equals(ref.kind)) {
      return relation(s, ref);
    }
    if (("procedure".equals(ref.kind) || "function".equals(ref.kind)) && !"generic".equals(s.dialect)
        && CatalogRoutine.PARAMS.get(s.dialect) != null) {
      return CatalogRoutine.details(s, ref);
    }
    throw new TestDataFailure("BAD_KIND", "There are no details to read for a " + ref.kind
        + " in this database");
  }

  // ------------------------------------------------------------------ tables and views

  private static String relation(Catalog.Session s, Catalog.Ref ref) throws Exception {
    boolean table = "table".equals(ref.kind);
    List<String[]> columns = columns(s, ref);
    if (columns.isEmpty()) {
      throw new TestDataFailure("OBJECT_MISSING", "The " + ref.kind + " " + ref.name
          + " is not in the database any more");
    }
    List<Key> keys = table ? keys(s, ref) : new ArrayList<Key>();
    Set<String> foreign = new HashSet<String>();
    for (Key k : keys) {
      if (!k.primary) {
        foreign.addAll(k.columns);
      }
    }
    StringBuilder out = new StringBuilder("{\"kind\":").append(Tool.json(ref.kind)).append(",\"columns\":[");
    boolean first = true;
    for (String[] c : columns) {
      if (!Catalog.usable(c[1])) {
        continue;
      }
      String key = "1".equals(c[4]) ? "\"primary\"" : foreign.contains(c[1]) ? "\"foreign\"" : "null";
      out.append(first ? "" : ",").append('[').append(Tool.json(c[1])).append(',')
          .append(Catalog.json(c[2] == null ? "" : c[2])).append(',').append("1".equals(c[3])).append(',')
          .append(key).append(',').append(Catalog.json(Catalog.cut(c[5], Catalog.MAX_COMMENT))).append(']');
      first = false;
    }
    out.append(']');
    if (table) {
      out.append(",\"indexes\":[");
      boolean any = false;
      for (Map.Entry<String, Index> e : indexes(s, ref).entrySet()) {
        out.append(any ? "," : "").append('[').append(Tool.json(e.getKey())).append(',')
            .append(e.getValue().unique).append(',').append(stringList(e.getValue().columns)).append(']');
        any = true;
      }
      out.append("],\"keys\":[");
      for (int i = 0; i < keys.size(); i++) {
        Key k = keys.get(i);
        out.append(i > 0 ? "," : "").append('[').append(Tool.json(k.name)).append(',')
            .append(Tool.json(k.primary ? "primary" : "foreign")).append(',')
            .append(stringList(k.columns)).append(',').append(Catalog.json(k.refSchema)).append(',')
            .append(Catalog.json(k.refTable)).append(',').append(stringList(k.refColumns)).append(']');
      }
      out.append(']');
    }
    return out.append('}').toString();
  }

  /** (object, column, type, nullable, primary, comment) of one table or view. */
  static List<String[]> columns(Catalog.Session s, Catalog.Ref ref) throws Exception {
    if ("generic".equals(s.dialect)) {
      List<String> marks = new ArrayList<String>();
      marks.add(ref.name);
      return CatalogMeta.columns(s, ref.schema, ref.name, 0, marks).list;
    }
    return Catalog.lookup(s, CatalogSql.of(CatalogSql.COLUMNS_OF.get(s.dialect)), ref, 6, 0).list;
  }

  static String stringList(List<String> items) {
    StringBuilder sb = new StringBuilder("[");
    for (int i = 0; i < items.size(); i++) {
      sb.append(i > 0 ? "," : "").append(Catalog.json(items.get(i)));
    }
    return sb.append(']').toString();
  }

  // ------------------------------------------------------------------ keys and indexes

  /** Oracle: ALL_INDEXES with its columns, binds (owner, table). BIN$ names are the recycle bin's. */
  static final String ORACLE_INDEXES = "SELECT i.index_name, CASE WHEN i.uniqueness = 'UNIQUE' THEN 1 ELSE 0 END,"
      + " c.column_name FROM all_indexes i JOIN all_ind_columns c ON c.index_owner = i.owner"
      + " AND c.index_name = i.index_name WHERE i.table_owner = ? AND i.table_name = ?"
      + " AND i.index_name NOT LIKE 'BIN$%' ORDER BY i.index_name, c.column_position";

  static final class Key {
    String name;
    boolean primary;
    final List<String> columns = new ArrayList<String>();
    String refSchema;
    String refTable;
    final List<String> refColumns = new ArrayList<String>();
  }

  static final class Index {
    boolean unique;
    final List<String> columns = new ArrayList<String>();
  }

  /** {catalog, schema} for DatabaseMetaData calls on the schema of `ref`. */
  private static String[] scope(Catalog.Session s, Catalog.Ref ref) {
    switch (s.dialect) {
      case "mysql": return new String[] {CatalogMeta.catalogOf(s), null};
      case "mssql": case "generic": return new String[] {CatalogMeta.catalogOf(s), ref.schema};
      case "sqlite": return new String[] {null, null};
      default: return new String[] {null, ref.schema};
    }
  }

  /** The primary key first, then the foreign keys in the order the driver gives them. */
  static List<Key> keys(Catalog.Session s, Catalog.Ref ref) throws SQLException {
    String[] scope = scope(s, ref);
    List<Key> out = new ArrayList<Key>();
    List<Object[]> columns = new ArrayList<Object[]>();
    String primaryName = null;
    try (ResultSet rs = s.meta.getPrimaryKeys(scope[0], scope[1], ref.name)) {
      while (rs.next()) {
        columns.add(new Object[] {rs.getInt(5), rs.getString(4)});
        primaryName = primaryName == null ? rs.getString(6) : primaryName;
      }
    }
    if (!columns.isEmpty()) {
      // KEY_SEQ orders the columns; drivers differ in the order they list them
      columns.sort((a, b) -> ((Integer) a[0]).compareTo((Integer) b[0]));
      Key primary = new Key();
      primary.primary = true;
      primary.name = primaryName == null || primaryName.isEmpty() ? "PRIMARY" : primaryName;
      for (Object[] c : columns) {
        primary.columns.add((String) c[1]);
      }
      out.add(primary);
    }
    Key current = null;
    int lastSeq = 0;
    try (ResultSet rs = s.meta.getImportedKeys(scope[0], scope[1], ref.name)) {
      while (rs.next()) {
        // MySQL has no schemas: what it names is the database, and only another one is said
        String refSchema = "mysql".equals(s.dialect) ? otherDatabase(rs.getString(1), scope[0])
            : rs.getString(2);
        String refTable = rs.getString(3);
        String name = rs.getString(12);
        int seq = rs.getInt(9);
        boolean again = current != null && seq > lastSeq && same(name, current.name)
            && same(refTable, current.refTable) && same(refSchema, current.refSchema);
        if (!again) {
          current = new Key();
          current.name = name == null ? "" : name;
          current.refSchema = refSchema;
          current.refTable = refTable;
          out.add(current);
        }
        lastSeq = seq;
        current.columns.add(rs.getString(8));
        current.refColumns.add(rs.getString(4));
      }
    }
    return out;
  }

  private static boolean same(String a, String b) {
    return a == null ? b == null : a.equals(b);
  }

  /** The database a MySQL foreign key points into, or null when it is the table's own. */
  private static String otherDatabase(String there, String here) {
    return there == null || there.equalsIgnoreCase(here) ? null : there;
  }

  /** Indexes by name, their columns in order. Oracle's come from the dictionary. */
  static Map<String, Index> indexes(Catalog.Session s, Catalog.Ref ref) throws Exception {
    Map<String, Index> out = new LinkedHashMap<String, Index>();
    if ("oracle".equals(s.dialect)) {
      for (String[] r : Catalog.query(s.conn, ORACLE_INDEXES, new String[] {ref.schema, ref.name}, 3, 0).list) {
        add(out, r[0], "1".equals(r[1]), r[2]);
      }
      return out;
    }
    String[] scope = scope(s, ref);
    List<Object[]> rows = new ArrayList<Object[]>();
    try (ResultSet rs = s.meta.getIndexInfo(scope[0], scope[1], ref.name, false, true)) {
      while (rs.next()) {
        String name = rs.getString(6);
        // a statistics row (type 0) describes the table, not an index
        if (name != null && rs.getShort(7) != java.sql.DatabaseMetaData.tableIndexStatistic) {
          rows.add(new Object[] {name, !rs.getBoolean(4), rs.getInt(8), rs.getString(9)});
        }
      }
    }
    rows.sort((a, b) -> ((Integer) a[2]).compareTo((Integer) b[2]));
    for (Object[] r : rows) {
      add(out, (String) r[0], (Boolean) r[1], (String) r[3]);
    }
    return out;
  }

  private static void add(Map<String, Index> out, String name, boolean unique, String column) {
    Index i = out.get(name);
    if (i == null) {
      i = new Index();
      i.unique = unique;
      out.put(name, i);
    }
    if (column != null) {
      i.columns.add(column);
    }
  }
}
