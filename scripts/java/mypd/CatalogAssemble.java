package mypd;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * A CREATE TABLE written from the catalog, for the databases that keep no such text (SQL
 * Server, PostgreSQL, and any database read through DatabaseMetaData): the columns with their
 * type and NOT NULL, the primary and foreign keys as constraints, then CREATE [UNIQUE] INDEX for
 * the indexes that are not the primary key's. It says on its first line that it was assembled;
 * it holds no default, identity, check or storage option, which this tool does not read.
 * Every name goes through TestDataDb.quote.
 */
final class CatalogAssemble {
  private CatalogAssemble() {
  }

  static String table(Catalog.Session s, Catalog.Ref ref, int max) throws Exception {
    List<String[]> columns = CatalogDetail.columns(s, ref);
    if (columns.isEmpty()) {
      throw new TestDataFailure("OBJECT_MISSING", "The table " + ref.name + " is not in the database any more");
    }
    List<CatalogDetail.Key> keys = CatalogDetail.keys(s, ref);
    Map<String, CatalogDetail.Index> indexes = CatalogDetail.indexes(s, ref);
    String name = qualified(s, ref.schema, ref.name);
    List<String> lines = new ArrayList<String>();
    // SQL Server decides by the type and by a session setting what a column without NULL or
    // NOT NULL is (sysname is NOT NULL by itself), so there a column that takes NULL says so
    String nullable = "mssql".equals(s.dialect) ? " NULL" : "";
    for (String[] c : columns) {
      lines.add(s.db.quote(c[1]) + " " + (c[2] == null || c[2].isEmpty() ? "?" : c[2])
          + ("1".equals(c[3]) ? nullable : " NOT NULL"));
    }
    CatalogDetail.Key primary = null;
    for (CatalogDetail.Key k : keys) {
      String constraint = k.name == null || k.name.isEmpty() ? "" : "CONSTRAINT " + s.db.quote(k.name) + " ";
      if (k.primary) {
        primary = k;
        lines.add(constraint + "PRIMARY KEY (" + names(s, k.columns) + ")");
      } else {
        lines.add(constraint + "FOREIGN KEY (" + names(s, k.columns) + ") REFERENCES "
            + qualified(s, k.refSchema, k.refTable) + " (" + names(s, k.refColumns) + ")");
      }
    }
    StringBuilder sb = new StringBuilder("-- assembled by MyPD from the catalog: the database keeps no CREATE TABLE text\n");
    sb.append("CREATE TABLE ").append(name).append(" (\n  ").append(CatalogSource.join(lines, ",\n  ")).append("\n);\n");
    for (Map.Entry<String, CatalogDetail.Index> e : indexes.entrySet()) {
      CatalogDetail.Index i = e.getValue();
      boolean keyIndex = primary != null && (e.getKey().equals(primary.name)
          || (i.unique && i.columns.equals(primary.columns)));
      if (!keyIndex && !i.columns.isEmpty()) {
        sb.append("CREATE ").append(i.unique ? "UNIQUE " : "").append("INDEX ").append(s.db.quote(e.getKey()))
            .append(" ON ").append(name).append(" (").append(names(s, i.columns)).append(");\n");
      }
    }
    return CatalogSource.json(sb.toString(), true, false, max);
  }

  private static String qualified(Catalog.Session s, String schema, String name) throws TestDataFailure {
    return (schema == null || schema.isEmpty() ? "" : s.db.quote(schema) + ".") + s.db.quote(name);
  }

  private static String names(Catalog.Session s, List<String> columns) throws TestDataFailure {
    List<String> out = new ArrayList<String>();
    for (String c : columns) {
      out.add(s.db.quote(c));
    }
    return CatalogSource.join(out, ", ");
  }
}
