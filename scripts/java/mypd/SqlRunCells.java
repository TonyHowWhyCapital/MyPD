package mypd;

import java.io.IOException;
import java.io.InputStream;
import java.io.Reader;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Types;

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
 * The large types are read as streams, so a value of a gigabyte is counted, not held.
 */
final class SqlRunCells {
  static final int MAX_CHARS = 32768;
  static final int MAX_BYTES = 4096;

  private SqlRunCells() {
  }

  static String json(TestDataDb db, ResultSet rs, int column, int jdbcType) throws SQLException {
    // SQLite values carry their own type whatever the column was declared as
    if (!"sqlite".equals(db.dialect)) {
      switch (jdbcType) {
        case Types.LONGVARCHAR: case Types.LONGNVARCHAR: case Types.CLOB: case Types.NCLOB:
        case Types.SQLXML:
          return streamedText(db, rs, column, jdbcType);
        case Types.LONGVARBINARY: case Types.BLOB:
          return streamedBytes(db, rs, column, jdbcType);
        default:
          break;
      }
    }
    return whole(db, rs, column, jdbcType);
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
    } catch (SQLException e) {
      // a driver that has no stream for this type still has the value
      return whole(db, rs, column, jdbcType);
    } catch (RuntimeException e) {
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
    } catch (SQLException e) {
      return whole(db, rs, column, jdbcType);
    } catch (RuntimeException e) {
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
