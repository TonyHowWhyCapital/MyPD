package fakedb;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.DatabaseMetaData;
import java.sql.DriverManager;
import java.sql.DriverPropertyInfo;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.SQLFeatureNotSupportedException;
import java.sql.SQLWarning;
import java.sql.Statement;
import java.sql.Types;
import java.util.Properties;
import java.util.logging.Logger;

/**
 * A JDBC driver for tests/sqlconsole_run_batch.test.js that plays back what its "SQL" says, the
 * way mssql-jdbc 6.2.2 hands out the results of a batch: one step for each execute() and each
 * getMoreResults(), an error thrown at the step it belongs to with the rest of the batch still
 * to come, and PRINT lines as warnings of the statement.
 *
 * The text is steps separated by `|`:
 *   ROWS n         a result set of n rows with one column
 *   COUNT n        an update count
 *   MAXROWS        an update count that is the row limit the statement was given
 *   CANCELS        an update count that is how often a statement of the connection was cancelled
 *   PRINT text     a warning
 *   ERROR n text   an error with that number
 *   STUCK n text   the same error at this step and at every step after
 *   FATAL n text   an error that closes the connection
 * The url jdbc:fake:mssql calls itself Microsoft SQL Server, any other jdbc:fake: url does not.
 */
public final class Driver implements java.sql.Driver {
  static {
    try {
      DriverManager.registerDriver(new Driver());
    } catch (SQLException e) {
      throw new ExceptionInInitializerError(e);
    }
  }

  @Override
  public Connection connect(String url, Properties info) {
    return acceptsURL(url) ? proxy(Connection.class, new Conn(url)) : null;
  }

  @Override
  public boolean acceptsURL(String url) {
    return url != null && url.startsWith("jdbc:fake:");
  }

  @Override
  public DriverPropertyInfo[] getPropertyInfo(String url, Properties info) {
    return new DriverPropertyInfo[0];
  }

  @Override
  public int getMajorVersion() {
    return 1;
  }

  @Override
  public int getMinorVersion() {
    return 0;
  }

  @Override
  public boolean jdbcCompliant() {
    return false;
  }

  @Override
  public Logger getParentLogger() throws SQLFeatureNotSupportedException {
    throw new SQLFeatureNotSupportedException();
  }

  @SuppressWarnings("unchecked")
  private static <T> T proxy(Class<T> type, InvocationHandler handler) {
    return (T) Proxy.newProxyInstance(Driver.class.getClassLoader(), new Class<?>[] {type}, handler);
  }

  private static final class Conn implements InvocationHandler {
    private final String product;
    private boolean closed;
    private int cancels;

    Conn(String url) {
      product = url.endsWith(":mssql") ? "Microsoft SQL Server" : "FakeDB";
    }

    @Override
    public Object invoke(Object self, Method method, Object[] args) throws SQLException {
      switch (method.getName()) {
        case "getMetaData":
          return proxy(DatabaseMetaData.class, (meta, m, a) -> {
            switch (m.getName()) {
              case "getDatabaseProductName":
                return product;
              case "getIdentifierQuoteString":
                return "\"";
              default:
                throw new SQLFeatureNotSupportedException(m.getName());
            }
          });
        case "createStatement":
          return proxy(Statement.class, new Stmt(this));
        case "setAutoCommit":
          return null;
        case "isClosed":
          return closed;
        case "close":
          closed = true;
          return null;
        default:
          throw new SQLFeatureNotSupportedException(method.getName());
      }
    }
  }

  private static final class Stmt implements InvocationHandler {
    private final Conn conn;
    private String[] steps = new String[0];
    private int at;
    private int maxRows;
    private int rows;
    private int count = -1;
    private SQLWarning warnings;

    Stmt(Conn conn) {
      this.conn = conn;
    }

    @Override
    public Object invoke(Object self, Method method, Object[] args) throws SQLException {
      switch (method.getName()) {
        case "setMaxRows":
          maxRows = (Integer) args[0];
          return null;
        case "execute":
          steps = String.valueOf(args[0]).split("\\|");
          at = 0;
          return next();
        case "getMoreResults":
          return next();
        case "getUpdateCount":
          return count;
        case "getResultSet":
          return proxy(ResultSet.class, new Rows(rows));
        case "getWarnings":
          return warnings;
        case "clearWarnings":
          warnings = null;
          return null;
        case "cancel":
          conn.cancels++;
          return null;
        case "setFetchSize":
        case "close":
          return null;
        default:
          throw new SQLFeatureNotSupportedException(method.getName());
      }
    }

    /** The next result of the batch: true for rows, false for a count or the end. */
    private boolean next() throws SQLException {
      count = -1;
      while (at < steps.length) {
        String[] step = steps[at++].trim().split("\\s+", 3);
        switch (step[0]) {
          case "ROWS":
            rows = Integer.parseInt(step[1]);
            return true;
          case "COUNT":
            count = Integer.parseInt(step[1]);
            return false;
          case "MAXROWS":
            count = maxRows;
            return false;
          case "CANCELS":
            count = conn.cancels;
            return false;
          case "PRINT":
            SQLWarning warning = new SQLWarning(step[1], "S0001", 0);
            if (warnings == null) {
              warnings = warning;
            } else {
              warnings.setNextWarning(warning);
            }
            break;
          case "STUCK":
            at--;
            throw new SQLException(step[2], "S0001", Integer.parseInt(step[1]));
          case "FATAL":
            conn.closed = true;
            throw new SQLException(step[2], "08S01", Integer.parseInt(step[1]));
          case "ERROR":
            throw new SQLException(step[2], "S0001", Integer.parseInt(step[1]));
          default:
            throw new IllegalArgumentException("no such step: " + step[0]);
        }
      }
      return false;
    }
  }

  private static final class Rows implements InvocationHandler {
    private final int total;
    private int row;

    Rows(int total) {
      this.total = total;
    }

    @Override
    public Object invoke(Object self, Method method, Object[] args) throws SQLException {
      switch (method.getName()) {
        case "next":
          return row++ < total;
        case "getBigDecimal":
          return BigDecimal.valueOf(row);
        case "wasNull":
          return false;
        case "close":
          return null;
        case "getMetaData":
          return proxy(ResultSetMetaData.class, (meta, m, a) -> {
            switch (m.getName()) {
              case "getColumnCount":
                return 1;
              case "getColumnType":
                return Types.INTEGER;
              case "getColumnLabel":
                return "n";
              case "getColumnTypeName":
                return "int";
              default:
                throw new SQLFeatureNotSupportedException(m.getName());
            }
          });
        default:
          throw new SQLFeatureNotSupportedException(method.getName());
      }
    }
  }
}
