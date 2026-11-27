package mypd;

/** A failure of a test data tool: a stable code for the UI plus the database's own message. */
final class TestDataFailure extends Exception {
  private static final long serialVersionUID = 1L;

  final String code;
  String table;
  long row = -1;
  String sqlState;
  int dbCode;
  /** What the database names as missing or refused (a table, a column), when it does. */
  String object;
  /** The text the database stopped near, as it quotes it. */
  String near;
  /** Offset (from 0) in the query as typed where the database stopped; -1 = not told. */
  int position = -1;
  /** Only the line of `position` is known: it is the start of that line. */
  boolean lineOnly;
  /** The line (from 1) of the statement sent that the database names; -1 = not told. */
  int line = -1;
  /** "prepare" or "execute": the step of a query check that failed. */
  String phase;
  /** JSON array of per-table results reached so far (write mode), or null. */
  String tables;
  /** ddl mode: the statement that failed (from 0), -1 = none. */
  int index = -1;
  /** ddl mode: statements that took effect and stay; -1 = not a ddl run. */
  long executed = -1;
  /** ddl mode: the statements before the failing one were undone. */
  boolean rolledBack;

  TestDataFailure(String code, String message) {
    super(message == null ? code : message);
    this.code = code;
  }

  TestDataFailure at(String tableName, long rowNumber) {
    this.table = tableName;
    this.row = rowNumber;
    return this;
  }

  String toJson() {
    StringBuilder sb = new StringBuilder("{\"code\":").append(Tool.json(code));
    sb.append(",\"message\":").append(Tool.json(TestDataDb.clean(getMessage())));
    if (table != null) {
      sb.append(",\"table\":").append(Tool.json(table));
    }
    if (row >= 0) {
      sb.append(",\"row\":").append(row);
    }
    if (sqlState != null) {
      sb.append(",\"sqlState\":").append(Tool.json(sqlState));
    }
    if (dbCode != 0) {
      sb.append(",\"dbCode\":").append(dbCode);
    }
    if (object != null && !object.isEmpty()) {
      sb.append(",\"object\":").append(Tool.json(TestDataDb.clean(object)));
    }
    if (near != null && !near.isEmpty()) {
      sb.append(",\"near\":").append(Tool.json(TestDataDb.clean(near)));
    }
    if (position >= 0) {
      sb.append(",\"position\":").append(position);
      if (lineOnly) {
        sb.append(",\"lineOnly\":true");
      }
    }
    if (phase != null) {
      sb.append(",\"phase\":").append(Tool.json(phase));
    }
    if (tables != null) {
      sb.append(",\"tables\":").append(tables);
    }
    if (index >= 0) {
      sb.append(",\"index\":").append(index);
    }
    if (executed >= 0) {
      sb.append(",\"executed\":").append(executed).append(",\"rolledBack\":").append(rolledBack);
    }
    return sb.append('}').toString();
  }
}
