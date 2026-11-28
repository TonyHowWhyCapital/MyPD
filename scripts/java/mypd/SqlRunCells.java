package mypd;

import java.io.IOException;
import java.io.InputStream;
import java.io.Reader;
import java.math.BigDecimal;
import java.math.BigInteger;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.sql.Types;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Locale;
import java.util.TimeZone;

/**
 * A value of a sql run as JSON, kept small enough to show.
 * <ul>
 *   <li>text of at most {@link #MAX_CHARS} characters, numbers, booleans and dates: as
 *       TestDataDb writes them (big integers as text, dates without zone)</li>
 *   <li>longer text: {"clipped":&lt;the first characters&gt;,"length":&lt;all characters&gt;,
 *       "binary":false}</li>
 *   <li>bytes, always: {"clipped":&lt;hex of the first {@link #MAX_BYTES} bytes&gt;,
 *       "length":&lt;all bytes&gt;,"binary":true}; nothing was cut when the hex is twice as long
 *       as the length</li>
 * </ul>
 * The large types are read as streams where the driver streams them; a driver that reads a
 * whole result into memory (PostgreSQL and MySQL do by default) holds every value first.
 * Dates and times come in full, with their fraction of a second and their zone: TestDataDb
 * cuts them to the second, which generated test data wants and a query result must not show.
 * MySQL's TINYINT(1), BIT(n) and YEAR come as the numbers they hold: Connector/J calls the first
 * two BIT and reads them as a boolean (5 and -1 would be true), and calls YEAR a DATE.
 */
final class SqlRunCells {
  static final int MAX_CHARS = 32768;
  static final int MAX_BYTES = 4096;

  private SqlRunCells() {
  }

  static String json(TestDataDb db, ResultSet rs, int column, int jdbcType, String typeName)
      throws SQLException {
    String number = "mysql".equals(db.dialect) ? mysqlNumber(rs, column, jdbcType, typeName) : null;
    if (number != null) {
      return number;
    }
    // SQLite values carry their own type whatever the column was declared as
    if (!"sqlite".equals(db.dialect)) {
      switch (jdbcType) {
        case Types.LONGVARCHAR: case Types.LONGNVARCHAR: case Types.CLOB: case Types.NCLOB:
        case Types.SQLXML:
          return streamedText(db, rs, column, jdbcType);
        case Types.LONGVARBINARY: case Types.BLOB:
          return streamedBytes(db, rs, column, jdbcType);
        case Types.TIME: case Types.TIME_WITH_TIMEZONE: case Types.TIMESTAMP:
        case Types.TIMESTAMP_WITH_TIMEZONE: case -101: case -102: case -155:
          return temporal(db, rs, column, jdbcType);
        default:
          break;
      }
    }
    return whole(db, rs, column, jdbcType);
  }

  /**
   * The number a MySQL TINYINT(1), BIT(n) or YEAR holds, or null for any other column.
   * Connector/J names TINYINT(1) and BIT(n) alike (type BIT, type name BIT) and tells them apart
   * only by precision: 1 for TINYINT(1) and BIT(1), whose text is their number, n for BIT(n),
   * whose text is a signed long and whose bytes are the bits.
   */
  private static String mysqlNumber(ResultSet rs, int column, int jdbcType, String typeName)
      throws SQLException {
    String type = typeName == null ? "" : typeName.toUpperCase(Locale.ROOT);
    boolean year = type.startsWith("YEAR");
    if (!(jdbcType == Types.BIT || jdbcType == Types.BOOLEAN) && !year) {
      return null;
    }
    if (!year && rs.getMetaData().getPrecision(column) > 1) {
      byte[] b = rs.getBytes(column);
      return b == null ? "null" : TestDataDb.number(new BigDecimal(new BigInteger(1, b)));
    }
    String text = rs.getString(column);
    if (text == null) {
      return "null";
    }
    // a YEAR is read as the date 2024-01-01
    String digits = year && text.length() > 4 ? text.substring(0, 4) : text.trim();
    try {
      return TestDataDb.number(new BigDecimal(digits));
    } catch (NumberFormatException e) {
      return Tool.json(text);
    }
  }

  private static String temporal(TestDataDb db, ResultSet rs, int column, int jdbcType)
      throws SQLException {
    boolean throughDate = ("mssql".equals(db.dialect) || "oracle".equals(db.dialect))
        && (jdbcType == Types.TIMESTAMP || jdbcType == Types.TIME);
    if (!throughDate) {
      String text = rs.getString(column);
      if (text == null) {
        return "null";
      }
      text = text.trim();
      // java.sql.Timestamp prints a whole second as ".0"
      return Tool.json(text.endsWith(".0") ? text.substring(0, text.length() - 2) : text);
    }
    // these drivers build their text through java.util.Date in the local zone: read with a UTC
    // calendar and printed in UTC the wall clock value comes out untouched (see TestDataDb)
    TimeZone zone = TimeZone.getTimeZone("UTC");
    Timestamp t = rs.getTimestamp(column, Calendar.getInstance(zone));
    if (t == null) {
      return "null";
    }
    SimpleDateFormat f = new SimpleDateFormat(
        jdbcType == Types.TIME ? "HH:mm:ss" : "yyyy-MM-dd HH:mm:ss");
    f.setTimeZone(zone);
    String fraction = String.format("%09d", t.getNanos()).replaceAll("0+$", "");
    return Tool.json(f.format(t) + (fraction.isEmpty() ? "" : "." + fraction));
  }

  private static String whole(TestDataDb db, ResultSet rs, int column, int jdbcType)
      throws SQLException {
    Object v = db.value(rs, column, jdbcType);
    if (v instanceof String) {
      String s = (String) v;
      return s.length() <= MAX_CHARS ? Tool.json(s) : clipped(s.substring(0, head(s)), s.length());
    }
    if (v instanceof byte[]) {
      byte[] b = (byte[]) v;
      return bytes(b, Math.min(b.length, MAX_BYTES), b.length);
    }
    return TestDataDb.json(v);
  }

  private static String streamedText(TestDataDb db, ResultSet rs, int column, int jdbcType)
      throws SQLException {
    Reader in;
    try {
      in = rs.getCharacterStream(column);
    } catch (SQLException | RuntimeException e) {
      // a driver that has no stream for this type still has the value
      return whole(db, rs, column, jdbcType);
    }
    if (in == null || rs.wasNull()) {
      return "null";
    }
    try {
      char[] buffer = new char[8192];
      StringBuilder kept = new StringBuilder();
      long length = 0;
      for (int n = in.read(buffer); n >= 0; n = in.read(buffer)) {
        length += n;
        kept.append(buffer, 0, Math.min(n, MAX_CHARS - kept.length()));
      }
      String s = kept.toString();
      return length <= MAX_CHARS ? Tool.json(s) : clipped(s.substring(0, head(s)), length);
    } catch (IOException e) {
      throw new SQLException(e.getMessage(), e);
    } finally {
      try {
        in.close();
      } catch (IOException e) {
        // the result set closes it with the row
      }
    }
  }

  private static String streamedBytes(TestDataDb db, ResultSet rs, int column, int jdbcType)
      throws SQLException {
    InputStream in;
    try {
      in = rs.getBinaryStream(column);
    } catch (SQLException | RuntimeException e) {
      return whole(db, rs, column, jdbcType);
    }
    if (in == null || rs.wasNull()) {
      return "null";
    }
    try {
      byte[] kept = new byte[MAX_BYTES];
      byte[] buffer = new byte[8192];
      int have = 0;
      long length = 0;
      for (int n = in.read(buffer); n >= 0; n = in.read(buffer)) {
        int take = Math.min(n, MAX_BYTES - have);
        System.arraycopy(buffer, 0, kept, have, take);
        have += take;
        length += n;
      }
      return bytes(kept, have, length);
    } catch (IOException e) {
      throw new SQLException(e.getMessage(), e);
    } finally {
      try {
        in.close();
      } catch (IOException e) {
        // the result set closes it with the row
      }
    }
  }

  /** Where to cut a long text: at the limit, but never between the two halves of one character. */
  private static int head(String s) {
    return Character.isHighSurrogate(s.charAt(MAX_CHARS - 1)) ? MAX_CHARS - 1 : MAX_CHARS;
  }

  private static String clipped(String head, long length) {
    return "{\"clipped\":" + Tool.json(head) + ",\"length\":" + length + ",\"binary\":false}";
  }

  private static String bytes(byte[] b, int shown, long length) {
    return "{\"clipped\":" + Tool.json(TestDataDb.hex(b, shown)) + ",\"length\":" + length
        + ",\"binary\":true}";
  }
}
