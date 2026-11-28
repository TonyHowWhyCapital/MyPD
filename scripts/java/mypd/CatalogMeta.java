package mypd;

import java.sql.DatabaseMetaData;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * What DatabaseMetaData gives, for the one database this tool has no catalog queries for
 * (`generic`) and for the parts of every dialect that the driver reads well: keys and indexes.
 * Rows come in the shapes the catalog queries have (see CatalogSql), so the callers do not
 * tell the two paths apart.
 */
final class CatalogMeta {
  private CatalogMeta() {
  }

  static String catalogOf(Catalog.Session s) {
    try {
      return s.conn.getCatalog();
    } catch (Throwable e) {
      return null;
    }
  }

  static String schemaOf(Catalog.Session s) {
    try {
      return s.conn.getSchema();
    } catch (Throwable e) {
      return null;
    }
  }

  /** The schemas the driver lists; empty when it has none. */
  static List<String> schemas(Catalog.Session s) throws SQLException {
    List<String> out = new ArrayList<String>();
    try (ResultSet rs = s.meta.getSchemas()) {
      while (rs.next()) {
        out.add(rs.getString(1));
      }
    }
    return out;
  }

  /** `_` and `%` of a name escaped, for the calls that take a pattern. */
  static String pattern(Catalog.Session s, String name) {
    if (name == null) {
      return null;
    }
    String escape;
    try {
      escape = s.meta.getSearchStringEscape();
    } catch (SQLException e) {
      escape = null;
    }
    if (escape == null || escape.isEmpty()) {
      return name;
    }
    return name.replace(escape, escape + escape).replace("_", escape + "_").replace("%", escape + "%");
  }

  private static boolean isView(String type) {
    return type != null && type.toUpperCase(Locale.ROOT).contains("VIEW");
  }

  private static boolean isTable(String type) {
    String t = type == null ? "" : type.toUpperCase(Locale.ROOT);
    return t.equals("TABLE") || t.equals("BASE TABLE") || t.equals("PARTITIONED TABLE")
        || t.equals("FOREIGN TABLE") || t.equals("USER TABLE");
  }

  /** Tables or views of a schema as (name, null, comment, null), at most `limit`. */
  static Catalog.Rows objects(Catalog.Session s, String schema, String kind, int limit)
      throws SQLException {
    boolean views = "view".equals(kind);
    String cat = catalogOf(s);
    // the schema is a pattern to the driver: `a_b` unescaped also reads the schema `axb`
    String like = pattern(s, schema);
    ResultSet rs;
    try {
      rs = s.meta.getTables(cat, like, "%", views ? new String[] {"VIEW", "MATERIALIZED VIEW"}
          : new String[] {"TABLE", "BASE TABLE", "PARTITIONED TABLE", "FOREIGN TABLE"});
    } catch (SQLException e) {
      rs = s.meta.getTables(cat, like, "%", null);
    }
    Catalog.Rows out = new Catalog.Rows();
    try {
      while (rs.next()) {
        String type = rs.getString(4);
        if (type != null && !(views ? isView(type) : isTable(type))) {
          continue;
        }
        if (out.list.size() >= limit) {
          out.more = true;
          break;
        }
        out.list.add(new String[] {rs.getString(3), null, rs.getString(5), null});
      }
    } finally {
      rs.close();
    }
    out.list.sort((a, b) -> String.valueOf(a[0]).compareTo(String.valueOf(b[0])));
    return out;
  }

  /**
   * The columns of the tables and views of a schema, or of one object when `name` is given:
   * (object, column, type, nullable, primary, comment) in the order of the object, then of the
   * column; `limit` caps the rows. A mark of primary needs a call per table, so it is read
   * for the tables the caller names (`marks`).
   */
  static Catalog.Rows columns(Catalog.Session s, String schema, String name, int limit,
      List<String> marks) throws SQLException {
    String cat = catalogOf(s);
    Catalog.Rows out = new Catalog.Rows();
    try (ResultSet rs = s.meta.getColumns(cat, pattern(s, schema), name == null ? "%" : pattern(s, name),
        "%")) {
      while (rs.next()) {
        String table = rs.getString(3);
        if (name != null && !name.equals(table)) {
          continue;
        }
        if (limit > 0 && out.list.size() >= limit) {
          out.more = true;
          break;
        }
        out.list.add(new String[] {table, rs.getString(4),
            typeText(rs.getString(6), rs.getInt(5), rs.getInt(7), rs.getInt(9)),
            rs.getInt(11) == DatabaseMetaData.columnNoNulls ? "0" : "1", "0", rs.getString(12)});
      }
    }
    out.list.sort((a, b) -> {
      int c = String.valueOf(a[0]).compareTo(String.valueOf(b[0]));
      return c;
    });
    for (String table : marks) {
      markPrimary(s, cat, schema, table, out.list);
    }
    return out;
  }

  private static void markPrimary(Catalog.Session s, String cat, String schema, String table,
      List<String[]> rows) {
    List<String> keys = new ArrayList<String>();
    try (ResultSet rs = s.meta.getPrimaryKeys(cat, schema, table)) {
      while (rs.next()) {
        keys.add(rs.getString(4));
      }
    } catch (SQLException e) {
      return;
    }
    for (String[] row : rows) {
      if (table.equals(row[0]) && keys.contains(row[1])) {
        row[4] = "1";
      }
    }
  }

  /** TYPE_NAME with its size where the size is part of how a person writes the type. */
  static String typeText(String typeName, int jdbcType, int size, int digits) {
    String name = typeName == null ? "" : typeName;
    switch (jdbcType) {
      case Types.CHAR: case Types.VARCHAR: case Types.NCHAR: case Types.NVARCHAR:
      case Types.BINARY: case Types.VARBINARY:
        return size > 0 && size < 1 << 30 && name.indexOf('(') < 0 ? name + "(" + size + ")" : name;
      case Types.DECIMAL: case Types.NUMERIC:
        return size > 0 && name.indexOf('(') < 0
            ? name + "(" + size + (digits > 0 ? "," + digits : "") + ")" : name;
      default:
        return name;
    }
  }
}
