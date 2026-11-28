package mypd;

import java.io.IOException;
import java.io.Reader;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * op "source" of mode catalog: the definition of one object, as text.
 *
 *   {"text":..., "origin":"database"|"assembled", "truncated":bool, "length":n|null}
 *
 * The text is read as a stream up to maxChars (a CLOB or a long procedure never sits whole in
 * memory) and `truncated` says it was cut; `length` is the whole length when nothing was cut,
 * null otherwise. "database": the text the server keeps or a function of the server gives
 * (SHOW CREATE, DBMS_METADATA.GET_DDL, sys.sql_modules, pg_get_functiondef, sqlite_master). The
 * statements that put a header before such a text (CREATE VIEW ... AS) are still "database".
 * "assembled": built here from the catalog because the database has no function that gives the
 * original: tables on SQL Server, PostgreSQL and generic, sequences on SQL Server and
 * PostgreSQL, synonyms on SQL Server. A first comment line of an assembled text says so.
 *
 * Failure codes: OBJECT_MISSING (not there any more), NO_SOURCE (the server keeps no text, or
 * does not give it to this account: an encrypted module, a routine of another user), BAD_KIND.
 */
final class CatalogSource {
  private CatalogSource() {
  }

  /**
   * One way to read a text, tried in order until one gives a row: statement, what is bound
   * (see CatalogSql.Alt), the label of the column that holds the text (null: the first), what
   * is written before it ({NAME} is the object's quoted name) and whether it joins every row.
   */
  private static final class Src {
    final String binds;
    final String sql;
    final String column;
    final String prefix;
    final boolean joinRows;
    final boolean assembled;

    Src(String binds, String sql, String column, String prefix, boolean joinRows, boolean assembled) {
      this.binds = binds;
      this.sql = sql;
      this.column = column;
      this.prefix = prefix;
      this.joinRows = joinRows;
      this.assembled = assembled;
    }
  }

  /** dialect -> kind -> ways to read. A kind that is not there has no text from the database. */
  private static final Map<String, Map<String, Src[]>> SOURCES = new HashMap<String, Map<String, Src[]>>();

  private static void put(String dialect, String kind, Src... srcs) {
    Map<String, Src[]> m = SOURCES.get(dialect);
    if (m == null) {
      m = new HashMap<String, Src[]>();
      SOURCES.put(dialect, m);
    }
    m.put(kind, srcs);
  }

  private static Src text(String binds, String sql) {
    return new Src(binds, sql, null, "", false, false);
  }

  private static Src built(String binds, String sql) {
    return new Src(binds, sql, null, "-- assembled by MyPD from the catalog\n", false, true);
  }

  private static final String MS_MODULE = "SELECT m.definition FROM sys.sql_modules m"
      + " JOIN sys.objects o ON o.object_id = m.object_id"
      + " JOIN sys.schemas s ON s.schema_id = o.schema_id WHERE s.name = ? AND o.name = ?";

  private static final String PG_PROC = "SELECT pg_catalog.pg_get_functiondef(p.oid) FROM pg_catalog.pg_proc p"
      + " JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = ? AND p.proname = ?"
      + " AND pg_catalog.pg_get_function_identity_arguments(p.oid) = ?";

  private static final String ORACLE_DDL = "SELECT DBMS_METADATA.GET_DDL(?, ?, ?) FROM dual";
  private static final String ORACLE_CODE = "SELECT text FROM all_source WHERE owner = ? AND name = ?"
      + " AND type = ? ORDER BY line";

  static {
    for (String kind : new String[] {"view", "procedure", "function"}) {
      put("mssql", kind, text("SN", MS_MODULE));
    }
    // a DML trigger lives in the schema of its table
    put("mssql", "trigger", text("SN", "SELECT m.definition FROM sys.triggers t"
        + " JOIN sys.sql_modules m ON m.object_id = t.object_id"
        + " JOIN sys.objects p ON p.object_id = t.parent_id"
        + " JOIN sys.schemas s ON s.schema_id = p.schema_id WHERE s.name = ? AND t.name = ?"));
    put("mssql", "sequence", built("SN", "SELECT 'CREATE SEQUENCE ' + QUOTENAME(s.name) + '.' + QUOTENAME(q.name)"
        + " + ' AS ' + TYPE_NAME(q.user_type_id) + ' START WITH ' + CAST(q.start_value AS nvarchar(40))"
        + " + ' INCREMENT BY ' + CAST(q.increment AS nvarchar(40))"
        + " + ' MINVALUE ' + CAST(q.minimum_value AS nvarchar(40))"
        + " + ' MAXVALUE ' + CAST(q.maximum_value AS nvarchar(40))"
        + " + CASE WHEN q.is_cycling = 1 THEN ' CYCLE' ELSE ' NO CYCLE' END"
        + " FROM sys.sequences q JOIN sys.schemas s ON s.schema_id = q.schema_id"
        + " WHERE s.name = ? AND q.name = ?"));
    put("mssql", "synonym", built("SN", "SELECT 'CREATE SYNONYM ' + QUOTENAME(s.name) + '.' + QUOTENAME(y.name)"
        + " + ' FOR ' + y.base_object_name FROM sys.synonyms y"
        + " JOIN sys.schemas s ON s.schema_id = y.schema_id WHERE s.name = ? AND y.name = ?"));

    // SHOW CREATE takes no bind: {NAME} is the name through TestDataDb.quote, nothing else
    put("mysql", "table", new Src("", "SHOW CREATE TABLE {NAME}", "Create Table", "", false, false));
    put("mysql", "view", new Src("", "SHOW CREATE VIEW {NAME}", "Create View", "", false, false));
    put("mysql", "procedure", new Src("", "SHOW CREATE PROCEDURE {NAME}", "Create Procedure", "", false, false));
    put("mysql", "function", new Src("", "SHOW CREATE FUNCTION {NAME}", "Create Function", "", false, false));
    put("mysql", "trigger", new Src("", "SHOW CREATE TRIGGER {NAME}", "SQL Original Statement", "", false, false));

    put("postgresql", "view", text("SN", "SELECT CASE c.relkind WHEN 'm' THEN 'CREATE MATERIALIZED VIEW '"
        + " ELSE 'CREATE OR REPLACE VIEW ' END || quote_ident(n.nspname) || '.' || quote_ident(c.relname)"
        + " || ' AS' || chr(10) || pg_catalog.pg_get_viewdef(c.oid, true)"
        + " FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace"
        + " WHERE n.nspname = ? AND c.relname = ? AND c.relkind IN ('v', 'm')"));
    put("postgresql", "procedure", text("SNV", PG_PROC));
    put("postgresql", "function", text("SNV", PG_PROC));
    put("postgresql", "trigger", text("SPN", "SELECT pg_catalog.pg_get_triggerdef(t.oid, true)"
        + " FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid"
        + " JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace"
        + " WHERE n.nspname = ? AND c.relname = ? AND t.tgname = ? AND NOT t.tgisinternal"));
    put("postgresql", "sequence", built("SN", "SELECT 'CREATE SEQUENCE ' || quote_ident(schemaname) || '.'"
        + " || quote_ident(sequencename) || ' AS ' || data_type::text || ' START WITH ' || start_value"
        + " || ' INCREMENT BY ' || increment_by || ' MINVALUE ' || min_value || ' MAXVALUE ' || max_value"
        + " || CASE WHEN cycle THEN ' CYCLE' ELSE ' NO CYCLE' END"
        + " FROM pg_catalog.pg_sequences WHERE schemaname = ? AND sequencename = ?"));

    // DBMS_METADATA first (a CLOB). It needs SELECT_CATALOG_ROLE for another user's objects, so
    // code and views fall back to the lines of ALL_SOURCE (which start at the word after CREATE)
    // and the LONG of ALL_VIEWS.
    for (String kind : new String[] {"procedure", "function", "trigger"}) {
      put("oracle", kind, new Src("TNS", ORACLE_DDL, null, "", false, false),
          new Src("SNT", ORACLE_CODE, null, "CREATE OR REPLACE ", true, false));
    }
    // a materialized view is told by its own word
    put("oracle", "view", new Src("SNNS", "SELECT DBMS_METADATA.GET_DDL(CASE WHEN EXISTS (SELECT 1 FROM all_mviews"
        + " WHERE owner = ? AND mview_name = ?) THEN 'MATERIALIZED_VIEW' ELSE 'VIEW' END, ?, ?) FROM dual",
        null, "", false, false),
        new Src("SN", "SELECT text FROM all_views WHERE owner = ? AND view_name = ?", null,
            "CREATE OR REPLACE VIEW {NAME} AS\n", false, false));
    for (String kind : new String[] {"table", "sequence", "synonym"}) {
      put("oracle", kind, new Src("TNS", ORACLE_DDL, null, "", false, false));
    }

    for (String kind : new String[] {"table", "view", "trigger"}) {
      put("sqlite", kind, text("KN", "SELECT sql FROM sqlite_master WHERE type = ? AND name = ?"));
    }
  }

  static String run(Catalog.Session s, Map<String, Object> refMap, int maxChars) throws Exception {
    Catalog.Ref ref = new Catalog.Ref(refMap);
    int max = Math.max(1, Math.min(Catalog.MAX_SOURCE, maxChars));
    Map<String, Src[]> byKind = SOURCES.get(s.dialect);
    Src[] srcs = byKind == null ? null : byKind.get(ref.kind);
    if (srcs == null) {
      if ("table".equals(ref.kind) && ("mssql".equals(s.dialect) || "postgresql".equals(s.dialect)
          || "generic".equals(s.dialect))) {
        return CatalogAssemble.table(s, ref, max);
      }
      throw new TestDataFailure("NO_SOURCE", "The database keeps no text for a " + ref.kind);
    }
    Exception last = null;
    for (Src src : srcs) {
      try {
        String out = Catalog.guarded(s.conn, () -> read(s, src, ref, max));
        if (out != null) {
          return out;
        }
      } catch (SQLException e) {
        // an object that is not there ends one way to read as an empty one; a real error is the answer
        // if no other way finds the object
        last = isMissing(e) ? last : e;
      }
    }
    if (last != null) {
      throw last;
    }
    throw new TestDataFailure("OBJECT_MISSING", "The " + ref.kind + " " + ref.name
        + " is not in the database any more");
  }

  /** The errors the databases give for an object that is not there (SHOW CREATE, GET_DDL). */
  private static boolean isMissing(SQLException e) {
    return "42S02".equals(e.getSQLState()) || e.getErrorCode() == 1146 || e.getErrorCode() == 1305
        || e.getErrorCode() == 1360 || e.getErrorCode() == 31603;
  }

  /** The body for one way to read, null when it found no row. */
  private static String read(Catalog.Session s, Src src, Catalog.Ref ref, int max) throws Exception {
    String sql = src.sql.contains("{NAME}") ? src.sql.replace("{NAME}", s.db.quote(ref.name)) : src.sql;
    String[] binds = bind(src.binds, ref);
    try (PreparedStatement ps = s.conn.prepareStatement(sql)) {
      for (int i = 0; i < binds.length; i++) {
        ps.setString(i + 1, binds[i]);
      }
      try {
        ps.setQueryTimeout(Catalog.TIMEOUT);
      } catch (SQLException e) {
        // not every driver has a timeout
      }
      String prefix = src.prefix.contains("{NAME}") ? src.prefix.replace("{NAME}", qualified(s, ref)) : src.prefix;
      int room = Math.max(0, max - prefix.length());
      StringBuilder text = new StringBuilder();
      boolean[] cut = new boolean[1];
      boolean any = false;
      try (ResultSet rs = ps.executeQuery()) {
        while (rs.next() && !cut[0]) {
          any = true;
          int column = src.column == null ? 1 : rs.findColumn(src.column);
          append(rs, column, text, room, cut);
          if (!src.joinRows) {
            break;
          }
        }
      }
      if (!any) {
        return null;
      }
      if (text.length() == 0) {
        throw new TestDataFailure("NO_SOURCE", "The database does not give the text of the "
            + ref.kind + " " + ref.name + " to this account");
      }
      return json(prefix + text, src.assembled, cut[0], max);
    }
  }

  /** What each letter of binds stands for, as in CatalogSql.Alt, plus the Oracle type word. */
  private static String[] bind(String binds, Catalog.Ref ref) {
    String[] out = new String[binds.length()];
    for (int i = 0; i < out.length; i++) {
      switch (binds.charAt(i)) {
        case 'S': out[i] = ref.schema; break;
        case 'N': out[i] = ref.name; break;
        case 'P': out[i] = ref.parent; break;
        case 'V': out[i] = ref.specific; break;
        case 'K': out[i] = ref.kind; break;
        default: out[i] = ref.kind.toUpperCase(java.util.Locale.ROOT); break;
      }
    }
    return out;
  }

  /** The characters of a column, a stream for a CLOB or a LONG, until the limit. */
  private static void append(ResultSet rs, int column, StringBuilder text, int max, boolean[] cut)
      throws SQLException, IOException {
    try (Reader in = rs.getCharacterStream(column)) {
      if (in == null) {
        return;
      }
      char[] buffer = new char[8192];
      int n;
      while ((n = in.read(buffer)) >= 0) {
        int from = 0;
        // the whitespace a server puts in front of a definition (GET_DDL starts with a line break)
        while (text.length() == 0 && from < n && Character.isWhitespace(buffer[from])) {
          from++;
        }
        int room = max - text.length();
        if (n - from > room) {
          // not between the two halves of one character
          int keep = room > 0 && Character.isHighSurrogate(buffer[from + room - 1]) ? room - 1 : room;
          text.append(buffer, from, keep);
          cut[0] = true;
          return;
        }
        text.append(buffer, from, n - from);
      }
    }
  }

  private static String qualified(Catalog.Session s, Catalog.Ref ref) throws TestDataFailure {
    return (ref.schema == null ? "" : s.db.quote(ref.schema) + ".") + s.db.quote(ref.name);
  }

  static String json(String text, boolean assembled, boolean cut, int max) {
    String body = text.length() > max ? Catalog.cut(text, max) : text;
    boolean truncated = cut || body.length() < text.length();
    return "{\"text\":" + Tool.json(body) + ",\"origin\":" + Tool.json(assembled ? "assembled" : "database")
        + ",\"truncated\":" + truncated + ",\"length\":" + (truncated ? "null" : String.valueOf(body.length())) + "}";
  }

  /** A statement text of the list `parts` joined, for the assembler. */
  static String join(List<String> parts, String separator) {
    StringBuilder sb = new StringBuilder();
    for (int i = 0; i < parts.size(); i++) {
      sb.append(i > 0 ? separator : "").append(parts.get(i));
    }
    return sb.toString();
  }
}
