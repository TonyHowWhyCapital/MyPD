package mypd;

import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * op "outline" of mode catalog: the frame of a database (its schemas and the kinds it has) and
 * the objects of some of its schemas, each kind in its own guarded read, with the columns of
 * every table and view when the schema is of ordinary size. The wire format is in Catalog.
 */
final class CatalogOutline {
  private CatalogOutline() {
  }

  /** What is left of a limit that the whole call shares. */
  private static final class Budget {
    int left;

    Budget(int left) {
      this.left = left;
    }
  }

  /** The schemas of the frame; a null name is the one unnamed schema of a dialect without them. */
  private static final class Frame {
    final List<String> names = new ArrayList<String>();
    int current = -1;
  }

  static String run(Catalog.Session s, Map<String, Object> p) throws Exception {
    List<Object> asked = p.get("schemas") == null ? null : TestDataJson.list(p.get("schemas"), "schemas");
    Budget objects = new Budget((int) Math.max(1, Math.min(200000,
        TestDataJson.num(p, "maxObjects", Catalog.MAX_OBJECTS))));
    int columnsUpTo = (int) TestDataJson.num(p, "columnsUpTo", Catalog.COLUMNS_UP_TO);
    Budget columns = new Budget((int) Math.min(2000000,
        TestDataJson.num(p, "maxColumns", Catalog.MAX_COLUMNS)));

    String[] info = info(s);
    Frame frame = frame(s, info[1]);
    List<Integer> wanted = wanted(s, frame, asked);
    List<String> kinds = CatalogSql.kinds(s.dialect);
    String[] style = style(s);

    StringBuilder objectsJson = new StringBuilder();
    StringBuilder failures = new StringBuilder();
    StringBuilder truncated = new StringBuilder();
    StringBuilder status = new StringBuilder();
    StringBuilder cols = new StringBuilder();
    boolean noDatabase = "mysql".equals(s.dialect) && (info[0] == null || info[0].isEmpty());

    for (int index : wanted) {
      String schema = frame.names.get(index);
      Map<String, List<String[]>> tablesAndViews = new LinkedHashMap<String, List<String[]>>();
      boolean noColumns = false;
      for (String kind : kinds) {
        try {
          if (noDatabase) {
            throw new TestDataFailure("NO_DATABASE", "The connection names no database");
          }
          Catalog.Rows rows = objects(s, kind, schema, objects);
          for (String[] r : rows.list) {
            if (!Catalog.usable(r[0])) {
              continue;
            }
            objectsJson.append(objectsJson.length() > 0 ? "," : "").append('[').append(index)
                .append(',').append(Tool.json(kind)).append(',').append(Tool.json(r[0]))
                .append(',').append(Catalog.json(r[1])).append(',')
                .append(Catalog.json(Catalog.cut(r[2], Catalog.MAX_COMMENT))).append(',')
                .append(Catalog.json(r[3])).append(']');
            if ("table".equals(kind) || "view".equals(kind)) {
              tablesAndViews.computeIfAbsent(kind, k -> new ArrayList<String[]>()).add(r);
            }
          }
          objects.left -= rows.list.size();
          if (rows.more) {
            truncated.append(truncated.length() > 0 ? "," : "").append('[').append(index)
                .append(',').append(Tool.json(kind)).append(']');
          }
        } catch (Exception e) {
          failures.append(failures.length() > 0 ? "," : "").append("{\"schemaIndex\":").append(index)
              .append(",\"kind\":").append(Tool.json(kind)).append(',')
              .append(Catalog.failureJson(e)).append('}');
          noColumns = noColumns || noDatabase;
        }
      }
      status.append(status.length() > 0 ? "," : "");
      if (noColumns) {
        status.append(columnsFailed(index, new TestDataFailure("NO_DATABASE",
            "The connection names no database")));
      } else {
        status.append(columns(s, index, schema, tablesAndViews, columnsUpTo, columns, cols));
      }
    }

    StringBuilder out = new StringBuilder("{\"dialect\":").append(Tool.json(s.dialect))
        .append(",\"database\":").append(Tool.json(info[0] == null ? "" : info[0]))
        .append(",\"currentSchema\":").append(Catalog.json(
            frame.current >= 0 ? frame.names.get(frame.current) : null))
        .append(",\"style\":{\"fold\":").append(Tool.json(style[0])).append(",\"quote\":")
        .append(Tool.json(style[1])).append("},\"kinds\":[");
    for (int i = 0; i < kinds.size(); i++) {
      out.append(i > 0 ? "," : "").append(Tool.json(kinds.get(i)));
    }
    out.append("],\"schemas\":[");
    for (int i = 0; i < frame.names.size(); i++) {
      out.append(i > 0 ? "," : "").append("{\"name\":").append(Catalog.json(frame.names.get(i)))
          .append(",\"current\":").append(i == frame.current).append(",\"listed\":")
          .append(wanted.contains(i)).append('}');
    }
    return out.append("],\"objects\":[").append(objectsJson).append("],\"failures\":[")
        .append(failures).append("],\"truncated\":[").append(truncated).append("],\"columns\":[")
        .append(status).append("],\"cols\":[").append(cols).append("]}").toString();
  }

  /** (database, current schema) as the server names them; either may be null. */
  private static String[] info(Catalog.Session s) {
    if ("generic".equals(s.dialect)) {
      return new String[] {CatalogMeta.catalogOf(s), CatalogMeta.schemaOf(s)};
    }
    String sql = CatalogSql.INFO.get(s.dialect);
    if (sql == null) {
      return new String[] {"", null};
    }
    try {
      Catalog.Rows r = Catalog.guarded(s.conn, () -> Catalog.query(s.conn, sql, new String[0], 2, 1));
      return r.list.isEmpty() ? new String[] {"", null} : r.list.get(0);
    } catch (Exception e) {
      // the frame is still worth showing without them
      return new String[] {"", null};
    }
  }

  /** The schemas of the database. A failed read fails the whole call: there is no frame without it. */
  private static Frame frame(Catalog.Session s, String currentSchema) throws Exception {
    Frame f = new Frame();
    List<String> names = null;
    if ("generic".equals(s.dialect)) {
      names = CatalogMeta.schemas(s);
    } else {
      CatalogSql.Alt[] alts = CatalogSql.SCHEMAS.get(s.dialect);
      if (alts != null) {
        names = new ArrayList<String>();
        for (String[] r : Catalog.lookup(s, alts, new Catalog.Ref("schema", null, null), 1, 0).list) {
          names.add(r[0]);
        }
      }
    }
    if (names == null || names.isEmpty()) {
      f.names.add(null);
      f.current = 0;
      return f;
    }
    for (String n : names) {
      if (Catalog.usable(n)) {
        f.names.add(n);
      }
    }
    f.current = f.names.indexOf(currentSchema);
    return f;
  }

  /** Indexes of the schemas whose objects this answer holds. */
  private static List<Integer> wanted(Catalog.Session s, Frame f, List<Object> asked) {
    List<Integer> out = new ArrayList<Integer>();
    if (asked != null) {
      Set<Integer> set = new LinkedHashSet<Integer>();
      for (Object o : asked) {
        int i = f.names.indexOf(o == null ? null : String.valueOf(o));
        if (i >= 0) {
          set.add(i);
        }
      }
      out.addAll(set);
      return out;
    }
    boolean all = "mssql".equals(s.dialect) || "postgresql".equals(s.dialect);
    for (int i = 0; i < f.names.size(); i++) {
      if (all || i == f.current || (f.current < 0 && i == 0)) {
        out.add(i);
      }
    }
    return out;
  }

  private static String[] style(Catalog.Session s) {
    switch (s.dialect) {
      case "mssql": return new String[] {"none", "["};
      case "mysql": return new String[] {"none", "`"};
      case "postgresql": return new String[] {"lower", "\""};
      case "oracle": return new String[] {"upper", "\""};
      case "sqlite": return new String[] {"none", "\""};
      default: break;
    }
    String fold = "none";
    String quote = "\"";
    try {
      fold = s.meta.storesUpperCaseIdentifiers() ? "upper"
          : s.meta.storesLowerCaseIdentifiers() ? "lower" : "none";
      String q = s.meta.getIdentifierQuoteString();
      if (q != null && (q.trim().equals("`") || q.trim().equals("["))) {
        quote = q.trim();
      }
    } catch (SQLException e) {
      // the defaults stand
    }
    return new String[] {fold, quote};
  }

  /** The objects of one kind in one schema, at most what the outline may still hold. */
  private static Catalog.Rows objects(Catalog.Session s, String kind, String schema, Budget budget)
      throws Exception {
    // With nothing left to list, one row is asked for: the kind is cut off when it holds
    // something, and a kind that is empty is not.
    int limit = Math.max(budget.left, 1);
    Catalog.Rows rows = "generic".equals(s.dialect)
        ? Catalog.guarded(s.conn, () -> CatalogMeta.objects(s, schema, kind, limit))
        : Catalog.lookup(s, CatalogSql.objects(s.dialect, kind), new Catalog.Ref(kind, schema, null),
            4, limit);
    if (budget.left <= 0) {
      Catalog.Rows none = new Catalog.Rows();
      none.more = !rows.list.isEmpty();
      return none;
    }
    return rows;
  }

  // ------------------------------------------------------------------ columns

  private static String columnsFailed(int index, Throwable e) {
    return "{\"schemaIndex\":" + index + ",\"status\":\"left_out\",\"reason\":\"FAILED\","
        + Catalog.failureJson(e) + "}";
  }

  /**
   * The columns of the tables and views of one schema into `out`, and the status object of the
   * schema. They are left out, never cut: a table has either all its columns or none.
   */
  private static String columns(Catalog.Session s, int index, String schema,
      Map<String, List<String[]>> tablesAndViews, int upTo, Budget budget, StringBuilder out) {
    int count = 0;
    for (List<String[]> list : tablesAndViews.values()) {
      count += list.size();
    }
    if (count > upTo) {
      return "{\"schemaIndex\":" + index + ",\"status\":\"left_out\",\"reason\":\"TOO_MANY_OBJECTS\"}";
    }
    if (count == 0) {
      return "{\"schemaIndex\":" + index + ",\"status\":\"ok\"}";
    }
    if (budget.left <= 0) {
      return "{\"schemaIndex\":" + index + ",\"status\":\"left_out\",\"reason\":\"TOO_MANY_COLUMNS\"}";
    }
    Catalog.Rows rows;
    try {
      if ("generic".equals(s.dialect)) {
        List<String> marks = new ArrayList<String>();
        List<String[]> tables = tablesAndViews.get("table");
        for (String[] t : tables == null ? new ArrayList<String[]>() : tables) {
          marks.add(t[0]);
        }
        rows = Catalog.guarded(s.conn, () -> CatalogMeta.columns(s, schema, null, budget.left, marks));
      } else {
        rows = Catalog.lookup(s, CatalogSql.COLUMNS.get(s.dialect),
            new Catalog.Ref("table", schema, null), 6, budget.left);
      }
    } catch (Exception e) {
      return columnsFailed(index, e);
    }
    if (rows.more) {
      return "{\"schemaIndex\":" + index + ",\"status\":\"left_out\",\"reason\":\"TOO_MANY_COLUMNS\"}";
    }
    budget.left -= rows.list.size();
    Map<String, List<String[]>> byObject = new LinkedHashMap<String, List<String[]>>();
    for (String[] r : rows.list) {
      byObject.computeIfAbsent(r[0], k -> new ArrayList<String[]>()).add(r);
    }
    for (Map.Entry<String, List<String[]>> kind : tablesAndViews.entrySet()) {
      for (String[] object : kind.getValue()) {
        if (!Catalog.usable(object[0])) {
          continue;
        }
        out.append(out.length() > 0 ? "," : "").append('[').append(index).append(',')
            .append(Tool.json(kind.getKey())).append(',').append(Tool.json(object[0])).append(',');
        columnList(byObject.get(object[0]), out);
        out.append(']');
      }
    }
    return "{\"schemaIndex\":" + index + ",\"status\":\"ok\"}";
  }

  /** [[column, type, nullable, "primary"|null, comment]] of rows (object, column, type, nullable, primary, comment). */
  static void columnList(List<String[]> rows, StringBuilder out) {
    out.append('[');
    boolean first = true;
    for (String[] r : rows == null ? new ArrayList<String[]>() : rows) {
      if (!Catalog.usable(r[1])) {
        continue;
      }
      out.append(first ? "" : ",").append('[').append(Tool.json(r[1])).append(',')
          .append(Catalog.json(r[2] == null ? "" : r[2])).append(',').append("1".equals(r[3]))
          .append(',').append("1".equals(r[4]) ? "\"primary\"" : "null").append(',')
          .append(Catalog.json(Catalog.cut(r[5], Catalog.MAX_COMMENT))).append(']');
      first = false;
    }
    out.append(']');
  }
}
