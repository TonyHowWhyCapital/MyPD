package mypd;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * The catalog statements of the outline, as data: one table per kind, by dialect, each entry a
 * list of alternatives (best for the newest server first). A dialect that is not in a kind's
 * table has no such kind: Catalog derives the outline's "kinds" from these tables, so no second
 * list exists. `generic` is in none of them: it reads tables and views through
 * DatabaseMetaData (CatalogMeta).
 *
 * Every statement is a constant and every name reaches it as a bound parameter. The columns of
 * an object query are (name, specific, comment, parent): `specific` tells overloads apart
 * (PostgreSQL's identity arguments), `parent` is the table of a trigger. The schema is the
 * only bind where the dialect has a schema level; MySQL and SQLite have none.
 *
 * A comment is the description a person wrote: SQL Server's MS_Description, joined on the
 * object id (never on OBJECT_ID(name), which mixes schemas); PostgreSQL's obj_description;
 * Oracle's from ALL_TAB_COMMENTS (REMARKS is empty unless remarksReporting is set); MySQL's
 * from information_schema. Names that stay out: what the server ships (SQL Server
 * is_ms_shipped, schemas of PostgreSQL's own, Oracle's maintained users), what an extension
 * owns (PostgreSQL), what only helps another object (Oracle's nested, secondary and overflow
 * tables, a materialized view's container, the recycle bin's BIN$ names; PostgreSQL's
 * partitions and the sequences a column owns; SQLite's sqlite_ tables).
 */
final class CatalogSql {
  private CatalogSql() {
  }

  /**
   * One statement for some server versions. binds: one letter per `?`, in order, naming what
   * is bound there: S schema, N name, P parent (a trigger's table), V specific (overload),
   * K kind (as the renderer says it), T kind in upper case (Oracle's type words).
   */
  static final class Alt {
    final int minMajor;
    final String binds;
    final String sql;

    Alt(int minMajor, String binds, String sql) {
      this.minMajor = minMajor;
      this.binds = binds;
      this.sql = sql;
    }

    String[] bind(Catalog.Ref ref) {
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
  }

  static Alt alt(int minMajor, String binds, String sql) {
    return new Alt(minMajor, binds, sql);
  }

  /** Alternatives, newest first, from the given ones. */
  static Alt[] of(Alt... alts) {
    return alts;
  }

  /** kind -> dialect -> alternatives. The columns of a row: name, specific, comment, parent. */
  private static final Map<String, Map<String, Alt[]>> OBJECTS = new HashMap<String, Map<String, Alt[]>>();

  private static void put(String kind, String dialect, Alt... alts) {
    Map<String, Alt[]> m = OBJECTS.get(kind);
    if (m == null) {
      m = new HashMap<String, Alt[]>();
      OBJECTS.put(kind, m);
    }
    m.put(dialect, alts);
  }

  /** null: the dialect has no such kind (or reads it through DatabaseMetaData). */
  static Alt[] objects(String dialect, String kind) {
    Map<String, Alt[]> m = OBJECTS.get(kind);
    return m == null ? null : m.get(dialect);
  }

  /** The kinds a dialect lists, in the order of the tree. */
  static List<String> kinds(String dialect) {
    List<String> out = new ArrayList<String>();
    for (String kind : Catalog.KINDS) {
      boolean meta = "generic".equals(dialect) && ("table".equals(kind) || "view".equals(kind));
      if (meta || objects(dialect, kind) != null) {
        out.add(kind);
      }
    }
    return out;
  }

  // ---------------------------------------------------------------- frame

  /** (database, current schema) of a connection. SQLite has neither; generic asks the driver. */
  static final Map<String, String> INFO = new HashMap<String, String>();

  /** The schemas to list, one name per row, the connected one first where that is known. */
  static final Map<String, Alt[]> SCHEMAS = new HashMap<String, Alt[]>();

  static {
    INFO.put("mssql", "SELECT DB_NAME(), SCHEMA_NAME()");
    INFO.put("mysql", "SELECT DATABASE(), NULL");
    INFO.put("postgresql", "SELECT current_database(), current_schema()");
    INFO.put("oracle", "SELECT SYS_CONTEXT('USERENV', 'DB_NAME'),"
        + " SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') FROM dual");

    // 2 guest, 3 INFORMATION_SCHEMA, 4 sys hold nothing a user made; 16384-16399 are the fixed
    // database roles. The schema the session works in is listed even when empty.
    SCHEMAS.put("mssql", of(alt(0, "", "SELECT s.name FROM sys.schemas s"
        + " WHERE s.schema_id NOT BETWEEN 16384 AND 16399 AND (s.name = SCHEMA_NAME()"
        + " OR EXISTS (SELECT 1 FROM sys.objects o WHERE o.schema_id = s.schema_id"
        + " AND o.is_ms_shipped = 0)) ORDER BY s.name")));
    SCHEMAS.put("postgresql", of(alt(0, "", "SELECT n.nspname FROM pg_catalog.pg_namespace n"
        + " WHERE substr(n.nspname, 1, 3) <> 'pg_' AND n.nspname <> 'information_schema'"
        + " AND has_schema_privilege(n.oid, 'USAGE') ORDER BY n.nspname")));
    // oracle_maintained exists from 12c. The connected user first, then the others.
    SCHEMAS.put("oracle", of(
        alt(12, "", "SELECT u.username FROM all_users u"
            + " WHERE u.oracle_maintained = 'N' OR u.username = SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA')"
            + " ORDER BY CASE WHEN u.username = SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') THEN 0 ELSE 1 END,"
            + " u.username"),
        alt(0, "", "SELECT u.username FROM all_users u"
            + " ORDER BY CASE WHEN u.username = SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') THEN 0 ELSE 1 END,"
            + " u.username")));
    // mysql, sqlite: no schema level. generic: DatabaseMetaData.getSchemas.
  }

  // ---------------------------------------------------------------- tables and views

  private static final String MS_FROM = " FROM sys.objects o"
      + " JOIN sys.schemas s ON s.schema_id = o.schema_id"
      + " LEFT JOIN sys.extended_properties ep ON ep.class = 1 AND ep.major_id = o.object_id"
      + " AND ep.minor_id = 0 AND ep.name = 'MS_Description'"
      + " WHERE s.name = ? AND o.is_ms_shipped = 0";

  /** SQL Server: sql_variant, which the driver cannot read, is cast. */
  private static Alt mssql(int minMajor, String types) {
    return alt(minMajor, "S", "SELECT o.name, NULL, CAST(ep.value AS nvarchar(256)), NULL" + MS_FROM
        + " AND o.type IN (" + types + ") ORDER BY o.name");
  }

  private static Alt mssql(String types) {
    return mssql(0, types);
  }

  private static final String PG_REL = "SELECT c.relname, NULL, obj_description(c.oid, 'pg_class'), NULL"
      + " FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = ?"
      + " AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass"
      + " AND d.objid = c.oid AND d.deptype = 'e')";

  private static final String MYSQL_TABLES = "SELECT TABLE_NAME, NULL, NULLIF(TABLE_COMMENT, ''), NULL"
      + " FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = ";

  private static final String SQLITE_MASTER = "SELECT name, NULL, NULL, NULL FROM sqlite_master"
      + " WHERE substr(name, 1, 7) <> 'sqlite_' AND type = ";

  static {
    put("table", "mssql", mssql("'U'"));
    put("view", "mssql", mssql("'V'"));

    put("table", "mysql", alt(0, "", MYSQL_TABLES + "'BASE TABLE' ORDER BY TABLE_NAME"));
    // the comment of a view is the word VIEW
    put("view", "mysql", alt(0, "", "SELECT TABLE_NAME, NULL, NULL, NULL"
        + " FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'VIEW'"
        + " ORDER BY TABLE_NAME"));

    // r table, p partitioned table, f foreign table; a partition is listed with its parent only
    put("table", "postgresql",
        alt(10, "S", PG_REL + " AND c.relkind IN ('r', 'p', 'f') AND NOT c.relispartition"
            + " ORDER BY c.relname"),
        alt(0, "S", PG_REL + " AND c.relkind IN ('r', 'p', 'f') ORDER BY c.relname"));
    // v view, m materialized view
    put("view", "postgresql", alt(0, "S", PG_REL + " AND c.relkind IN ('v', 'm') ORDER BY c.relname"));

    put("table", "oracle", alt(0, "S",
        "SELECT t.table_name, NULL, c.comments, NULL FROM all_tables t"
        + " LEFT JOIN all_tab_comments c ON c.owner = t.owner AND c.table_name = t.table_name"
        + " AND c.table_type = 'TABLE'"
        + " WHERE t.owner = ? AND t.nested = 'NO' AND t.secondary = 'N' AND t.dropped = 'NO'"
        + " AND t.iot_name IS NULL AND t.table_name NOT LIKE 'BIN$%'"
        + " AND NOT EXISTS (SELECT 1 FROM all_mviews m WHERE m.owner = t.owner"
        + " AND m.mview_name = t.table_name) ORDER BY t.table_name"));
    // a materialized view is listed with the views, as PostgreSQL's is
    put("view", "oracle", alt(0, "SS",
        "SELECT v.view_name, NULL, c.comments, NULL FROM all_views v"
        + " LEFT JOIN all_tab_comments c ON c.owner = v.owner AND c.table_name = v.view_name"
        + " AND c.table_type = 'VIEW' WHERE v.owner = ? AND v.view_name NOT LIKE 'BIN$%'"
        + " UNION ALL SELECT m.mview_name, NULL, NULL, NULL FROM all_mviews m WHERE m.owner = ?"
        + " ORDER BY 1"));

    put("table", "sqlite", alt(0, "", SQLITE_MASTER + "'table' ORDER BY name"));
    put("view", "sqlite", alt(0, "", SQLITE_MASTER + "'view' ORDER BY name"));
  }

  // ---------------------------------------------------------------- the other kinds

  private static final String PG_PROC = "SELECT p.proname, pg_get_function_identity_arguments(p.oid),"
      + " obj_description(p.oid, 'pg_proc'), NULL FROM pg_proc p"
      + " JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = ?"
      + " AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass"
      + " AND d.objid = p.oid AND d.deptype = 'e')";

  private static final String MYSQL_ROUTINES = "SELECT ROUTINE_NAME, NULL, NULLIF(ROUTINE_COMMENT, ''), NULL"
      + " FROM information_schema.ROUTINES WHERE ROUTINE_SCHEMA = DATABASE() AND ROUTINE_TYPE = ";

  private static String oracleObjects(String type) {
    return "SELECT object_name, NULL, NULL, NULL FROM all_objects WHERE owner = ?"
        + " AND object_type = '" + type + "' AND object_name NOT LIKE 'BIN$%' ORDER BY object_name";
  }

  static {
    put("procedure", "mssql", mssql("'P', 'PC'"));
    put("function", "mssql", mssql("'FN', 'IF', 'TF', 'FS', 'FT'"));
    // sequences came with SQL Server 2012: on an older server this kind says so and nothing else fails
    put("sequence", "mssql", mssql(11, "'SO'"));
    // a DML trigger lives in the schema of its table
    put("trigger", "mssql", alt(0, "S", "SELECT t.name, NULL, NULL, p.name FROM sys.triggers t"
        + " JOIN sys.objects p ON p.object_id = t.parent_id"
        + " JOIN sys.schemas s ON s.schema_id = p.schema_id"
        + " WHERE s.name = ? AND t.parent_class = 1 AND t.is_ms_shipped = 0 ORDER BY t.name"));
    // what a synonym stands for is its description
    put("synonym", "mssql", alt(0, "S", "SELECT y.name, NULL, y.base_object_name, NULL FROM sys.synonyms y"
        + " JOIN sys.schemas s ON s.schema_id = y.schema_id"
        + " WHERE s.name = ? AND y.is_ms_shipped = 0 ORDER BY y.name"));

    put("procedure", "mysql", alt(0, "", MYSQL_ROUTINES + "'PROCEDURE' ORDER BY ROUTINE_NAME"));
    put("function", "mysql", alt(0, "", MYSQL_ROUTINES + "'FUNCTION' ORDER BY ROUTINE_NAME"));
    put("trigger", "mysql", alt(0, "", "SELECT TRIGGER_NAME, NULL, NULL, EVENT_OBJECT_TABLE"
        + " FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = DATABASE() ORDER BY TRIGGER_NAME"));

    // procedures came with PostgreSQL 11 (prokind): before it the kind lists nothing. Aggregates
    // stay out, pg_get_functiondef refuses them.
    put("procedure", "postgresql",
        alt(11, "S", PG_PROC + " AND p.prokind = 'p' ORDER BY p.proname, 2"),
        alt(0, "", "SELECT NULL, NULL, NULL, NULL WHERE 1 = 0"));
    put("function", "postgresql",
        alt(11, "S", PG_PROC + " AND p.prokind IN ('f', 'w') ORDER BY p.proname, 2"),
        alt(0, "S", PG_PROC + " AND NOT p.proisagg ORDER BY p.proname, 2"));
    // a sequence a column owns (serial, identity) is part of the table, not an object of its own
    put("sequence", "postgresql", alt(0, "S", PG_REL + " AND c.relkind = 'S' AND NOT EXISTS ("
        + "SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid"
        + " AND d.deptype IN ('a', 'i')) ORDER BY c.relname"));
    // PostgreSQL names a trigger per table
    // A trigger of a partitioned table is copied to each partition, and a partition is not
    // listed: the copies would be triggers of tables the tree does not show.
    String pgTrigger = "SELECT t.tgname, NULL, obj_description(t.oid, 'pg_trigger'),"
        + " c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid"
        + " JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = ? AND NOT t.tgisinternal";
    put("trigger", "postgresql",
        alt(10, "S", pgTrigger + " AND NOT c.relispartition ORDER BY t.tgname, c.relname"),
        alt(0, "S", pgTrigger + " ORDER BY t.tgname, c.relname"));

    put("procedure", "oracle", alt(0, "S", oracleObjects("PROCEDURE")));
    put("function", "oracle", alt(0, "S", oracleObjects("FUNCTION")));
    // ISEQ$$ are the sequences of identity columns
    put("sequence", "oracle", alt(0, "S", "SELECT sequence_name, NULL, NULL, NULL FROM all_sequences"
        + " WHERE sequence_owner = ? AND sequence_name NOT LIKE 'ISEQ$$%' ORDER BY sequence_name"));
    // the recycle bin keeps the triggers of a dropped table under BIN$ names; a trigger on a table of
    // another schema has no table here
    put("trigger", "oracle", alt(0, "S", "SELECT trigger_name, NULL, NULL,"
        + " CASE WHEN table_owner = owner THEN table_name END FROM all_triggers WHERE owner = ?"
        + " AND trigger_name NOT LIKE 'BIN$%' AND (table_name IS NULL OR table_name NOT LIKE 'BIN$%')"
        + " ORDER BY trigger_name"));
    put("synonym", "oracle", alt(0, "S", "SELECT synonym_name, NULL,"
        + " CASE WHEN table_owner IS NULL THEN table_name ELSE table_owner || '.' || table_name END"
        + " || CASE WHEN db_link IS NULL THEN '' ELSE '@' || db_link END, NULL FROM all_synonyms"
        + " WHERE owner = ? ORDER BY synonym_name"));

    put("trigger", "sqlite", alt(0, "", "SELECT name, NULL, NULL, tbl_name FROM sqlite_master"
        + " WHERE type = 'trigger' ORDER BY name"));
  }

  // ---------------------------------------------------------------- columns of tables and views

  /**
   * The columns of every table and view of a schema, and the same for one object: rows of
   * (object name, column, type as the database writes it, nullable 1|0, primary 1|0, comment),
   * in the order of the object, then of the column. Both read the same expressions, so a
   * details answer never writes a type another way than the outline did.
   */
  static final Map<String, Alt[]> COLUMNS = new HashMap<String, Alt[]>();
  static final Map<String, Alt> COLUMNS_OF = new HashMap<String, Alt>();

  /**
   * SQL Server's type text of a column or parameter `a` (sys.columns, sys.parameters), as the
   * server takes it back in a CREATE TABLE:
   *   - a type somebody made from another (CREATE TYPE ... FROM), sysname and the CLR types are
   *     written by their name alone, with their schema when it is not dbo: `Phone(20)` and
   *     `sysname(128)` are syntax errors;
   *   - max_length is in bytes (two per character for nchar and nvarchar) and -1 is (max);
   *   - datetime2, time and datetimeoffset carry their scale: without it the server makes (7).
   */
  static String mssqlType(String a) {
    String system = "TYPE_NAME(" + a + ".system_type_id)";
    String length = "'(' + CASE WHEN " + a + ".max_length = -1 THEN 'max' ELSE CAST(" + a + ".max_length%s"
        + " AS varchar(10)) END + ')'";
    return "ISNULL((SELECT SCHEMA_NAME(ty.schema_id) + '.' FROM sys.types ty"
        + " WHERE ty.user_type_id = " + a + ".user_type_id AND ty.is_user_defined = 1"
        + " AND SCHEMA_NAME(ty.schema_id) <> 'dbo'), '')"
        + " + TYPE_NAME(" + a + ".user_type_id) + CASE"
        + " WHEN " + a + ".user_type_id <> " + a + ".system_type_id THEN ''"
        + " WHEN " + system + " IN ('varchar', 'char', 'varbinary', 'binary') THEN " + String.format(length, "")
        + " WHEN " + system + " IN ('nvarchar', 'nchar') THEN " + String.format(length, " / 2")
        + " WHEN " + system + " IN ('decimal', 'numeric')"
        + " THEN '(' + CAST(" + a + ".precision AS varchar(10)) + ',' + CAST(" + a
        + ".scale AS varchar(10)) + ')'"
        + " WHEN " + system + " IN ('datetime2', 'time', 'datetimeoffset')"
        + " THEN '(' + CAST(" + a + ".scale AS varchar(10)) + ')'"
        + " ELSE '' END";
  }

  private static final String ORACLE_TYPE = "CASE"
      + " WHEN c.data_type IN ('VARCHAR2', 'NVARCHAR2', 'CHAR', 'NCHAR')"
      + " THEN c.data_type || '(' || c.char_length || ')'"
      + " WHEN c.data_type = 'NUMBER' AND c.data_precision IS NOT NULL THEN 'NUMBER(' || c.data_precision"
      + " || CASE WHEN c.data_scale IS NOT NULL AND c.data_scale <> 0 THEN ',' || c.data_scale END || ')'"
      + " WHEN c.data_type = 'RAW' THEN 'RAW(' || c.data_length || ')'"
      + " ELSE c.data_type END";

  private static final String ORACLE_PK = "LEFT JOIN (SELECT kc.table_name, kc.column_name"
      + " FROM all_cons_columns kc JOIN all_constraints k ON k.owner = kc.owner"
      + " AND k.constraint_name = kc.constraint_name"
      + " WHERE k.constraint_type = 'P' AND k.owner = ?%s) pk"
      + " ON pk.table_name = c.table_name AND pk.column_name = c.column_name";

  private static final String ORACLE_COLUMNS = "SELECT c.table_name, c.column_name, " + ORACLE_TYPE
      + ", CASE WHEN c.nullable = 'Y' THEN 1 ELSE 0 END,"
      + " CASE WHEN pk.column_name IS NULL THEN 0 ELSE 1 END, cc.comments FROM all_tab_columns c"
      + " LEFT JOIN all_col_comments cc ON cc.owner = c.owner AND cc.table_name = c.table_name"
      + " AND cc.column_name = c.column_name %s WHERE c.owner = ?%s ORDER BY c.table_name, c.column_id";

  private static final String SQLITE_COLUMN = "p.name, p.type,"
      + " CASE WHEN p.\"notnull\" = 0 AND p.pk = 0 THEN 1 ELSE 0 END,"
      + " CASE WHEN p.pk > 0 THEN 1 ELSE 0 END, NULL";

  static {
    String ms = "SELECT o.name, c.name, " + mssqlType("c") + ", c.is_nullable,"
        + " CASE WHEN EXISTS (SELECT 1 FROM sys.index_columns ic JOIN sys.indexes i"
        + " ON i.object_id = ic.object_id AND i.index_id = ic.index_id WHERE i.is_primary_key = 1"
        + " AND ic.object_id = c.object_id AND ic.column_id = c.column_id) THEN 1 ELSE 0 END,"
        + " CAST(ep.value AS nvarchar(256)) FROM sys.columns c"
        + " JOIN sys.objects o ON o.object_id = c.object_id"
        + " JOIN sys.schemas s ON s.schema_id = o.schema_id"
        + " LEFT JOIN sys.extended_properties ep ON ep.class = 1 AND ep.major_id = c.object_id"
        + " AND ep.minor_id = c.column_id AND ep.name = 'MS_Description'"
        + " WHERE s.name = ? AND o.type IN ('U', 'V') AND o.is_ms_shipped = 0";
    COLUMNS.put("mssql", of(alt(0, "S", ms + " ORDER BY o.name, c.column_id")));
    COLUMNS_OF.put("mssql", alt(0, "SN", ms + " AND o.name = ? ORDER BY c.column_id"));

    // COLUMN_KEY says PRI for a NOT NULL UNIQUE column too when the table has no primary key
    // (MySQL uses that index in its place), so the mark needs the constraint to exist
    String my = "SELECT c.TABLE_NAME, c.COLUMN_NAME, c.COLUMN_TYPE,"
        + " CASE WHEN c.IS_NULLABLE = 'YES' THEN 1 ELSE 0 END,"
        + " CASE WHEN c.COLUMN_KEY = 'PRI' AND tc.CONSTRAINT_NAME IS NOT NULL THEN 1 ELSE 0 END,"
        + " NULLIF(c.COLUMN_COMMENT, '') FROM information_schema.COLUMNS c"
        + " LEFT JOIN information_schema.TABLE_CONSTRAINTS tc ON tc.TABLE_SCHEMA = c.TABLE_SCHEMA"
        + " AND tc.TABLE_NAME = c.TABLE_NAME AND tc.CONSTRAINT_TYPE = 'PRIMARY KEY'"
        + " WHERE c.TABLE_SCHEMA = DATABASE()";
    COLUMNS.put("mysql", of(alt(0, "", my + " ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION")));
    COLUMNS_OF.put("mysql", alt(0, "N", my + " AND c.TABLE_NAME = ? ORDER BY c.ORDINAL_POSITION"));

    String pg = "SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod),"
        + " CASE WHEN a.attnotnull THEN 0 ELSE 1 END,"
        + " CASE WHEN EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = c.oid AND i.indisprimary"
        + " AND a.attnum = ANY (i.indkey)) THEN 1 ELSE 0 END, col_description(c.oid, a.attnum)"
        + " FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace"
        + " JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped"
        + " WHERE n.nspname = ? AND c.relkind IN ('r', 'p', 'f', 'v', 'm')";
    COLUMNS.put("postgresql", of(
        alt(10, "S", pg + " AND NOT c.relispartition ORDER BY c.relname, a.attnum"),
        alt(0, "S", pg + " ORDER BY c.relname, a.attnum")));
    COLUMNS_OF.put("postgresql", alt(0, "SN", pg + " AND c.relname = ? ORDER BY a.attnum"));

    COLUMNS.put("oracle",
        of(alt(0, "SS", String.format(ORACLE_COLUMNS, String.format(ORACLE_PK, ""), ""))));
    COLUMNS_OF.put("oracle", alt(0, "SNSN", String.format(ORACLE_COLUMNS,
        String.format(ORACLE_PK, " AND k.table_name = ?"), " AND c.table_name = ?")));

    COLUMNS.put("sqlite", of(alt(0, "", "SELECT m.name, " + SQLITE_COLUMN
        + " FROM sqlite_master m JOIN pragma_table_info(m.name) p"
        + " WHERE m.type IN ('table', 'view') AND substr(m.name, 1, 7) <> 'sqlite_'"
        + " ORDER BY m.name, p.cid")));
    COLUMNS_OF.put("sqlite", alt(0, "NN", "SELECT ?, " + SQLITE_COLUMN
        + " FROM pragma_table_info(?) p ORDER BY p.cid"));
  }
}
