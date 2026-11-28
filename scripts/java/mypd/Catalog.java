package mypd;

import java.io.IOException;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Savepoint;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Mode "catalog" of TestData: reads what a database holds, never what is in it, and never
 * changes anything. Three operations, one JVM each. src/lib/sqlconsole/catalog/read.js is the
 * only reader of this wire format; this comment is the only place that writes it down.
 *
 *   op "outline"  "schemas": null | [name|null], "maxObjects": 20000, "columnsUpTo": 2000,
 *                 "maxColumns": 60000
 *     {dialect, database, currentSchema, style:{fold, quote}, kinds:[kind],
 *      schemas:[{name, current, listed}],
 *      objects:[[schemaIndex, kind, name, specific, comment, parent]],
 *      failures:[{schemaIndex, kind, code, message}],
 *      truncated:[[schemaIndex, kind]],
 *      columns:[{schemaIndex, status:"ok"} | {schemaIndex, status:"left_out", reason, code?, message?}],
 *      cols:[[schemaIndex, kind, name, [[column, type, nullable, key, comment]]]]}
 *     key is "primary" or null here (a foreign key mark needs details).
 *     schemas null: the whole frame, and the objects of the eager schemas (every schema on SQL
 *     Server and PostgreSQL, the connected one on Oracle and generic, the one unnamed schema on
 *     MySQL and SQLite). Otherwise the same frame, and the objects of the schemas named only
 *     (a name the database does not list is ignored). "listed" marks the schemas whose objects
 *     this answer holds. A (schema, kind) is in "objects" or in "failures", never in both.
 *     "columns" says, for each listed schema, whether "cols" holds the columns of all its
 *     tables and views: "left_out" with reason TOO_MANY_OBJECTS (more tables and views than
 *     columnsUpTo, none was read), TOO_MANY_COLUMNS (more columns than maxColumns) or FAILED
 *     (the read failed: code and message). They are left out, not cut: a table has either all
 *     its columns here or none. A zero or lower limit leaves the columns out altogether.
 *   op "details"  "objects":[ref], at most MAX_DETAILS     see CatalogDetail
 *   op "source"   "object":ref, "maxChars":n               see CatalogSource
 *   ref = {kind, schema, name, parent, specific}
 *   "refuse":[dialect] (any op): the databases the renderer holds the tree back on. A server of
 *   one of them is refused with NOT_OFFERED before any catalog statement.
 *   "as":"generic" (any op): read through DatabaseMetaData only, as for a database this tool
 *   does not know. "major":n (any op): the server version the statements are chosen for, where
 *   the driver reports none or a wrong one. Both are for tests too: with a version older than
 *   the server's, a statement the server does not know fails for real, inside the transaction.
 *
 * Read-only, in three layers: the connection is set read-only (a driver that refuses is ignored,
 * as TestData.select does), auto-commit is off and everything ends in a rollback; every
 * statement is a constant of CatalogSql, CatalogDetail or CatalogSource with names bound as
 * parameters (the one exception, MySQL's SHOW CREATE, takes a name quoted by TestDataDb.quote);
 * getIndexInfo is always called with approximate = true (with false, ojdbc runs ANALYZE, which
 * writes statistics).
 *
 * One failing kind does not lose the others: each (schema, kind) query, and each alternative of
 * a version-dependent query, runs between a savepoint and, on failure, a rollback to it
 * (PostgreSQL refuses every statement after an error until then). Only a failure to connect or
 * to read the schema list fails the whole call.
 *
 * Limits: maxObjects over the whole outline (a group stops at what is left and is reported in
 * "truncated"); comments cut at 256 characters; names of 512 characters or more left out; a
 * query timeout of 60 s per statement.
 *
 * Cancel: TestData starts watchInput() before connecting; when standard input ends (runTool's
 * cancel, or the app going away) the process halts with status 3 at once. Nothing is lost:
 * nothing was written.
 */
final class Catalog {
  /** Must equal KINDS in src/lib/sqlconsole/catalog/kinds.js (a node test compares them). */
  static final String[] KINDS = {
      "table", "view", "procedure", "function", "sequence", "trigger", "synonym"};
  static final int MAX_OBJECTS = 20000;
  static final int MAX_DETAILS = 50;
  static final int MAX_SOURCE = 1048576;
  static final int MAX_COMMENT = 256;
  static final int MAX_NAME = 512;
  static final int COLUMNS_UP_TO = 2000;
  static final int MAX_COLUMNS = 60000;
  static final int TIMEOUT = 60;

  private Catalog() {
  }

  /** What every operation works on. */
  static final class Session {
    final TestDataDb db;
    final Connection conn;
    final DatabaseMetaData meta;
    final String dialect;
    /** 0 when the driver does not tell. */
    final int major;

    Session(TestDataDb db, Map<String, Object> p) throws SQLException {
      this.db = db;
      this.conn = db.conn;
      this.meta = db.conn.getMetaData();
      this.dialect = "generic".equals(TestDataJson.str(p, "as")) ? "generic" : db.dialect;
      int m = (int) TestDataJson.num(p, "major", 0);
      if (m <= 0) {
        try {
          m = meta.getDatabaseMajorVersion();
        } catch (Throwable e) {
          m = 0;
        }
      }
      this.major = m;
    }
  }

  /** The identity of one object, as the renderer sends it. */
  static final class Ref {
    final String kind;
    final String schema;
    final String name;
    final String parent;
    final String specific;

    Ref(Map<String, Object> m) {
      this.kind = TestDataJson.str(m, "kind");
      this.schema = m.get("schema") == null ? null : TestDataJson.str(m, "schema");
      this.name = TestDataJson.str(m, "name");
      this.parent = m.get("parent") == null ? null : TestDataJson.str(m, "parent");
      this.specific = m.get("specific") == null ? null : TestDataJson.str(m, "specific");
    }

    Ref(String kind, String schema, String name) {
      this.kind = kind;
      this.schema = schema;
      this.name = name;
      this.parent = null;
      this.specific = null;
    }
  }

  /** The entry from TestData.run, inside its try-with-resources on the TestDataDb. */
  static String run(TestDataDb db, Map<String, Object> p) throws Exception {
    // Before anything is read: a wrapped URL or a wrong connection type hides from the renderer
    // what the server says it is here
    Object refuse = p.get("refuse");
    if (refuse != null && TestDataJson.list(refuse, "refuse").contains(db.dialect)) {
      throw new TestDataFailure("NOT_OFFERED",
          "The database tree is not offered on " + db.dialect + " yet");
    }
    Session s = new Session(db, p);
    try {
      db.conn.setReadOnly(true);
    } catch (SQLException e) {
      // some drivers (SQLite) only take this when the connection is opened
    }
    db.conn.setAutoCommit(false);
    try {
      String op = TestDataJson.str(p, "op");
      if ("outline".equals(op)) {
        return CatalogOutline.run(s, p);
      }
      if ("details".equals(op)) {
        return CatalogDetail.run(s, TestDataJson.list(p.get("objects"), "objects"));
      }
      if ("source".equals(op)) {
        return CatalogSource.run(s, TestDataJson.object(p.get("object"), "The object"),
            (int) TestDataJson.num(p, "maxChars", MAX_SOURCE));
      }
      throw new TestDataFailure("BAD_PARAMS", "Unknown catalog operation: " + op);
    } finally {
      try {
        db.conn.rollback();
      } catch (SQLException e) {
        // nothing was changed anyway
      }
    }
  }

  /**
   * What the catalog mode adds to the properties a connection is opened with. SQLite gets
   * SQLITE_OPEN_READONLY: read only from the open on, and a path that is not there is a failure,
   * where the default makes an empty database file of it. setReadOnly comes too late for that
   * driver.
   */
  static void openToRead(Map<String, Object> p, String url, java.util.Properties props) {
    if ("catalog".equals(TestDataJson.str(p, "mode"))
        && url.toLowerCase(Locale.ROOT).startsWith("jdbc:sqlite:")) {
      props.setProperty("open_mode", "1");
    }
  }

  /** Daemon thread: reads standard input to its end, then halts the JVM. */
  static void watchInput() {
    Thread listener = new Thread(() -> {
      try {
        while (System.in.read() >= 0) {
          // nothing is ever sent: only the end counts
        }
      } catch (IOException e) {
        // the input is gone, which is its end too
      }
      Runtime.getRuntime().halt(3);
    }, "mypd-catalog-stop");
    listener.setDaemon(true);
    listener.start();
  }

  // ------------------------------------------------------------------ running statements

  /** The rows of one statement, and whether the statement had more than the limit. */
  static final class Rows {
    final List<String[]> list = new ArrayList<String[]>();
    boolean more;
  }

  interface Work<T> {
    T run() throws Exception;
  }

  /** `columns` text columns of each row, at most `limit` rows (0: all). */
  static Rows query(Connection conn, String sql, String[] binds, int columns, int limit)
      throws SQLException {
    Rows out = new Rows();
    try (PreparedStatement ps = conn.prepareStatement(sql)) {
      for (int i = 0; i < binds.length; i++) {
        ps.setString(i + 1, binds[i]);
      }
      try {
        ps.setQueryTimeout(TIMEOUT);
      } catch (SQLException e) {
        // not every driver has a timeout
      }
      if (limit > 0) {
        ps.setMaxRows(limit + 1);
      }
      try (ResultSet rs = ps.executeQuery()) {
        while (rs.next()) {
          if (limit > 0 && out.list.size() >= limit) {
            out.more = true;
            break;
          }
          String[] row = new String[columns];
          for (int i = 0; i < columns; i++) {
            row[i] = rs.getString(i + 1);
          }
          out.list.add(row);
        }
      }
    }
    return out;
  }

  /**
   * Runs `work` between a savepoint and, when it throws, a rollback to it: PostgreSQL refuses
   * every statement after an error until then. A driver without savepoints is run without.
   */
  static <T> T guarded(Connection conn, Work<T> work) throws Exception {
    Savepoint sp = null;
    try {
      sp = conn.setSavepoint();
    } catch (SQLException | UnsupportedOperationException e) {
      sp = null;
    }
    try {
      T value = work.run();
      if (sp != null) {
        try {
          conn.releaseSavepoint(sp);
        } catch (SQLException ignored) {
          // the work is done
        }
      }
      return value;
    } catch (Exception e) {
      if (sp != null) {
        try {
          conn.rollback(sp);
        } catch (SQLException ignored) {
          // the next statement will tell
        }
      }
      throw e;
    }
  }

  /**
   * The first alternative the server accepts, each between its own savepoint: the best one for
   * the server version first, an older form after it. The error of the last is the error of the
   * lookup. Rows hold `columns` text columns; `ref` supplies the binds.
   */
  static Rows lookup(Session s, CatalogSql.Alt[] alts, Ref ref, int columns, int limit)
      throws Exception {
    Exception last = null;
    for (CatalogSql.Alt alt : alts) {
      if (s.major > 0 && alt.minMajor > s.major) {
        continue;
      }
      try {
        return guarded(s.conn, () -> query(s.conn, alt.sql, alt.bind(ref), columns, limit));
      } catch (SQLException e) {
        last = e;
      }
    }
    if (last == null) {
      throw new TestDataFailure("NOT_SUPPORTED", "This server version has no such catalog");
    }
    throw last;
  }

  // ------------------------------------------------------------------ shared small things

  /** null stays null; cut at max characters without splitting a surrogate pair. */
  static String cut(String text, int max) {
    if (text == null || text.length() <= max) {
      return text;
    }
    int end = Character.isHighSurrogate(text.charAt(max - 1)) ? max - 1 : max;
    return text.substring(0, end);
  }

  /** JSON text of a string or null. */
  static String json(String text) {
    return text == null ? "null" : Tool.json(text);
  }

  /** What the renderer would drop: names it cannot show or key. */
  static boolean usable(String name) {
    return name != null && !name.isEmpty() && name.length() < MAX_NAME && name.indexOf('\u0000') < 0;
  }

  /** {"code":..., "message":...} of a failure, the message cleaned and cut. */
  static String failureJson(Throwable e) {
    TestDataFailure f = TestDataDb.failure(e);
    return "\"code\":" + Tool.json(f.code) + ",\"message\":"
        + Tool.json(cut(TestDataDb.clean(f.getMessage()), 600));
  }

  static String lower(String text) {
    return text == null ? "" : text.toLowerCase(Locale.ROOT);
  }
}
