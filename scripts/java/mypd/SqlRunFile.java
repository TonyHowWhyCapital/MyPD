package mypd;

import java.io.BufferedWriter;
import java.io.Closeable;
import java.io.IOException;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;

/**
 * What one unit of a sql run did, on its way to spool/unit-&lt;index&gt;.json:
 * <pre>
 *   {"index":i, "items":[...], "ms":n, "cancelled":bool}
 *   item: {"kind":"rows","no":k,"columns":[{"name","typeName","jdbcType","auto","readOnly"}],"rows":[[...]],
 *          "cut":null|"rows"|"budget"}
 *       | {"kind":"count","count":n}
 *       | {"kind":"message","text":...,"sqlState":...,"code":n}
 *       | {"kind":"error", code, message, sqlState, dbCode, position, lineOnly, line, ...}
 *       | {"kind":"elided","counts":n,"messages":n,"results":n}
 * </pre>
 * Items are written as they arrive, so a result never waits in memory. The file is written
 * beside its name and renamed when the unit ends: a reader sees a whole unit or none, and the
 * unfinished file tells that the unit was begun.
 */
final class SqlRunFile implements Closeable {
  /** Items kept of one unit; a loop that prints a million lines must not fill the disk. */
  static final int MAX_ITEMS = 1000;

  private final Path target;
  private final Path temp;
  private final Writer out;
  private int items;
  private int rows;
  private int errors;
  private long elidedCounts;
  private long elidedMessages;
  private long elidedResults;
  private boolean open = true;

  SqlRunFile(Path spool, int index) throws IOException {
    target = spool.resolve("unit-" + index + ".json");
    temp = spool.resolve("unit-" + index + ".json.tmp");
    out = new BufferedWriter(
        new OutputStreamWriter(Files.newOutputStream(temp), StandardCharsets.UTF_8), 1 << 16);
    out.write("{\"index\":" + index + ",\"items\":[");
  }

  /** No further count, message or result is kept: it only adds to the elided item. */
  boolean full() {
    return items >= MAX_ITEMS;
  }

  int errors() {
    return errors;
  }

  private void item(String json) throws IOException {
    out.write(items++ > 0 ? "," : "");
    out.write(json);
  }

  void count(long count) throws IOException {
    if (full()) {
      elidedCounts++;
    } else {
      item("{\"kind\":\"count\",\"count\":" + count + "}");
    }
  }

  void message(String text, String sqlState, int code) throws IOException {
    if (full()) {
      elidedMessages++;
    } else {
      item("{\"kind\":\"message\",\"text\":" + Tool.json(text) + ",\"sqlState\":"
          + Tool.json(sqlState == null ? "" : sqlState) + ",\"code\":" + code + "}");
    }
  }

  /** Always kept: the caller stops after a few. */
  void error(TestDataFailure f) throws IOException {
    errors++;
    item("{\"kind\":\"error\"," + (f.line > 0 ? "\"line\":" + f.line + "," : "")
        + f.toJson().substring(1));
  }

  /** A result that is not kept because the unit is full. */
  void skippedResult() {
    elidedResults++;
  }

  void beginRows(int no, String columns) throws IOException {
    item("{\"kind\":\"rows\",\"no\":" + no + ",\"columns\":" + columns + ",\"rows\":[");
    rows = 0;
  }

  void row(CharSequence json) throws IOException {
    out.write(rows++ > 0 ? "," : "");
    out.append(json);
  }

  void endRows(String cut) throws IOException {
    out.write("],\"cut\":" + (cut == null ? "null" : Tool.json(cut)) + "}");
  }

  /** Ends the unit and puts its file in place. */
  void finish(long ms, boolean cancelled) throws IOException {
    if (elidedCounts + elidedMessages + elidedResults > 0) {
      item("{\"kind\":\"elided\",\"counts\":" + elidedCounts + ",\"messages\":" + elidedMessages
          + ",\"results\":" + elidedResults + "}");
    }
    out.write("],\"ms\":" + ms + ",\"cancelled\":" + cancelled + "}");
    close();
    try {
      Files.move(temp, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
    } catch (IOException e) {
      Files.move(temp, target, StandardCopyOption.REPLACE_EXISTING);
    }
  }

  @Override
  public void close() throws IOException {
    if (open) {
      open = false;
      out.close();
    }
  }
}
