package mypd;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.SQLWarning;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * sql mode of TestData: the query tab. Runs units, already cut by the caller (a SQL Server
 * batch, one statement elsewhere), in their order on one connection with auto-commit, and
 * starts no unit after one the database refused. Never through TestDataSqlCheck: the user
 * means to write.
 *
 * Parameters, beside the connection: "units":[{"sql":..., "serverCap":bool}], "maxRows":n,
 * "spool":&lt;directory&gt;, "progress":&lt;file&gt;.
 *
 * Every unit that was begun is written to the spool (see SqlRunFile) before the next one
 * starts. Progress after each: {"done":k,"total":n}. Result: {"end":"completed|failed|cancelled"}.
 * Failing to connect fails the tool as in every other mode.
 *
 * The caller stops a run by closing this process's standard input, which also happens by
 * itself when the caller dies: the statement at work is cancelled on the server, its unit is
 * written with what it had, and no further unit starts.
 *
 * Nothing here prints SQL or values. Messages of the database pass TestDataDb.clean.
 */
final class SqlRun {
  /** Errors reported of one SQL Server batch, which goes on after a statement fails. */
  private static final int MAX_ERRORS = 20;
  /** Row text read in one run, in characters; what comes after is not read. */
  private static final long ROW_TEXT_BUDGET = 64L * 1024 * 1024;
  private static final int MAX_ROWS = 100000;
  private static final long CANCEL_AGAIN_MS = 1000;

  private static volatile Statement atWork;
  private static volatile boolean stopped;

  private final TestDataDb db;
  private final int maxRows;
  private final Path spool;
  private long budget = ROW_TEXT_BUDGET;
  private int results;

  private SqlRun(TestDataDb db, int maxRows, Path spool) {
    this.db = db;
    this.maxRows = maxRows;
    this.spool = spool;
  }

  private static final class Unit {
    final String sql;
    final boolean serverCap;

    Unit(String sql, boolean serverCap) {
      this.sql = sql;
      this.serverCap = serverCap;
    }
  }

  static String run(Map<String, Object> p) throws Exception {
    List<Unit> units = new ArrayList<Unit>();
    for (Object o : TestDataJson.list(p.get("units"), "units")) {
      Map<String, Object> u = TestDataJson.object(o, "A unit");
      units.add(new Unit(TestDataJson.str(u, "sql"), Boolean.TRUE.equals(u.get("serverCap"))));
    }
    Path spool = Paths.get(TestDataJson.str(p, "spool"));
    if (units.isEmpty() || !Files.isDirectory(spool)) {
      throw new TestDataFailure("BAD_PARAMS", "No units to run, or no directory for their results");
    }
    long rows = TestDataJson.num(p, "maxRows", 1000);
    String progress = TestDataJson.str(p, "progress");
    // before the login, which may take long: a stop asked for meanwhile is not lost
    listenForStop();
    try (TestDataDb db = TestDataDb.open(p)) {
      db.conn.setAutoCommit(true);
      SqlRun run = new SqlRun(db, (int) Math.max(1, Math.min(MAX_ROWS, rows)), spool);
      String end = "completed";
      for (int i = 0; i < units.size() && "completed".equals(end); i++) {
        if (stopped) {
          end = "cancelled";
        } else {
          end = run.unit(i, units.get(i));
          Tool.progress(progress, "{\"done\":" + (i + 1) + ",\"total\":" + units.size() + "}");
        }
      }
      return "{\"end\":" + Tool.json(end) + "}";
    }
  }

  private static void listenForStop() {
    Runtime.getRuntime().addShutdownHook(new Thread(() -> {
      stopped = true;
      cancelAtWork();
    }));
    Thread listener = new Thread(() -> {
      try {
        while (System.in.read() >= 0) {
          // nothing is ever sent: only the end counts
        }
      } catch (IOException e) {
        // the input is gone, which is its end too
      }
      stopped = true;
      // again and again: a cancel that arrives before the statement has started is lost
      while (true) {
        cancelAtWork();
        try {
          Thread.sleep(CANCEL_AGAIN_MS);
        } catch (InterruptedException e) {
          return;
        }
      }
    }, "mypd-sql-stop");
    listener.setDaemon(true);
    listener.start();
  }

  private static void cancelAtWork() {
    Statement st = atWork;
    if (st != null) {
      try {
        st.cancel();
      } catch (Throwable e) {
        // it ended meanwhile, or the driver cannot cancel: the caller ends this process then
      }
    }
  }

  /** Runs one unit and writes its file. Returns how the run goes on: completed, failed, cancelled. */
  private String unit(int index, Unit unit) throws IOException {
    long start = System.nanoTime();
    try (SqlRunFile file = new SqlRunFile(spool, index)) {
      boolean interrupted = false;
      Statement st = null;
      try {
        st = db.conn.createStatement();
        limit(st, unit.serverCap);
        atWork = st;
        interrupted = walk(st, unit.sql, file);
      } catch (SQLException | RuntimeException e) {
        file.error(failure(e, unit.sql));
      } finally {
        atWork = null;
        close(st);
      }
      file.finish((System.nanoTime() - start) / 1000000, interrupted);
      return file.errors() > 0 ? "failed" : (interrupted ? "cancelled" : "completed");
    }
  }

  /**
   * mssql-jdbc limits rows with SET ROWCOUNT, which also limits the rows an UPDATE or a DELETE
   * touches: the caller allows it (serverCap) only for a batch that reads and nothing else.
   * A unit without it is read to the limit and closed. One row more than is kept tells that
   * the result was cut.
   */
  private void limit(Statement st, boolean serverCap) {
    try {
      if (serverCap) {
        st.setMaxRows(maxRows + 1);
      }
      st.setFetchSize(Math.min(maxRows + 1, 500));
    } catch (SQLException e) {
      // a driver without these still has its rows counted while they are read
    }
  }

  /**
   * One execute and everything it returns, in the order it arrives: result sets, update counts,
   * and the warnings (PRINT, NOTICE) that came with each step. SQL Server goes on with a batch
   * after a statement fails, so its walk goes on too and tells all the batch did; every other
   * database ends the unit at its first error.
   *
   * @return whether a stop ended the walk before the unit did
   */
  private boolean walk(Statement st, String sql, SqlRunFile file) throws IOException {
    boolean batch = "mssql".equals(db.dialect);
    boolean first = true;
    TestDataFailure last = null;
    while (!stopped) {
      try {
        boolean rows = first ? st.execute(sql) : st.getMoreResults();
        first = false;
        warnings(st, file);
        if (rows) {
          read(st, file);
        } else {
          int count = st.getUpdateCount();
          if (count < 0) {
            return false;
          }
          file.count(count);
        }
      } catch (SQLException e) {
        first = false;
        warnings(st, file);
        if (stopped) {
          return true;
        }
        TestDataFailure f = failure(e, sql);
        file.error(f);
        if (!batch || file.errors() >= MAX_ERRORS || same(last, f) || closed()) {
          return false;
        }
        last = f;
      }
    }
    return true;
  }

  private void read(Statement st, SqlRunFile file) throws SQLException, IOException {
    try (ResultSet rs = st.getResultSet()) {
      if (file.full()) {
        file.skippedResult();
        return;
      }
      ResultSetMetaData md = rs.getMetaData();
      int width = md.getColumnCount();
      int[] types = new int[width];
      StringBuilder columns = new StringBuilder("[");
      for (int i = 0; i < width; i++) {
        types[i] = md.getColumnType(i + 1);
        String type = md.getColumnTypeName(i + 1);
        columns.append(i > 0 ? "," : "").append("{\"name\":")
            .append(Tool.json(String.valueOf(md.getColumnLabel(i + 1))))
            .append(",\"typeName\":").append(Tool.json(type == null ? "" : type))
            .append(",\"jdbcType\":").append(types[i]).append('}');
      }
      results++;
      file.beginRows(results, columns.append(']').toString());
      String cut = null;
      try {
        int kept = 0;
        while (!stopped && cut == null && rs.next()) {
          if (budget <= 0) {
            cut = "budget";
          } else if (kept >= maxRows) {
            cut = "rows";
          } else {
            StringBuilder row = new StringBuilder("[");
            for (int i = 0; i < width; i++) {
              row.append(i > 0 ? "," : "").append(SqlRunCells.json(db, rs, i + 1, types[i]));
            }
            budget -= row.length();
            file.row(row.append(']'));
            kept++;
          }
        }
      } finally {
        file.endRows(cut);
      }
    }
  }

  private void warnings(Statement st, SqlRunFile file) throws IOException {
    try {
      for (SQLWarning w = st.getWarnings(); w != null; w = w.getNextWarning()) {
        file.message(TestDataDb.clean(String.valueOf(w.getMessage())), w.getSQLState(),
            w.getErrorCode());
      }
      st.clearWarnings();
    } catch (SQLException e) {
      // warnings are a courtesy; what the statement did is told by its results
    }
  }

  private TestDataFailure failure(Exception e, String sql) {
    return TestDataDiagnose.failure(e, db.dialect, TestDataSqlCheck.Checked.verbatim(sql), null);
  }

  /** A driver that cannot move on throws the same thing at every step. */
  private static boolean same(TestDataFailure a, TestDataFailure b) {
    return a != null && a.dbCode == b.dbCode && a.line == b.line
        && String.valueOf(a.getMessage()).equals(String.valueOf(b.getMessage()));
  }

  private boolean closed() {
    try {
      return db.conn.isClosed();
    } catch (SQLException e) {
      return true;
    }
  }

  private static void close(Statement st) {
    if (st != null) {
      try {
        st.close();
      } catch (SQLException e) {
        // the connection is closed with the run
      }
    }
  }
}
