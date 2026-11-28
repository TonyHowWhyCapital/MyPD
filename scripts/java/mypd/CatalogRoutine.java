package mypd;

import java.util.HashMap;
import java.util.Map;

/**
 * The details of a procedure or a function: its parameters and what it returns. Constants, by
 * dialect; SQLite and generic have no routines.
 *
 * A routine is found by schema and name, so a name with a dot or a bracket in it is one name.
 * On PostgreSQL the identity arguments of the ref (pg_get_function_identity_arguments) tell
 * overloads apart: the lookup by the argument types alone (to_regprocedure) refuses the names
 * identity arguments carry. On MySQL a procedure and a function may share a name, so the type
 * is bound as well.
 */
final class CatalogRoutine {
  private CatalogRoutine() {
  }

  /**
   * One row when the routine exists: SQL Server the type letter of sys.objects, PostgreSQL
   * 't' for a function that returns a set, anywhere else 1.
   */
  static final Map<String, CatalogSql.Alt> INFO = new HashMap<String, CatalogSql.Alt>();

  /** (name, type, mode IN | OUT | INOUT | RETURN, position); the RETURN row is the return value. */
  static final Map<String, CatalogSql.Alt> PARAMS = new HashMap<String, CatalogSql.Alt>();

  static {
    INFO.put("mssql", CatalogSql.alt(0, "SN", "SELECT o.type FROM sys.objects o"
        + " JOIN sys.schemas s ON s.schema_id = o.schema_id WHERE s.name = ? AND o.name = ?"
        + " AND o.type IN ('P', 'PC', 'FN', 'IF', 'TF', 'FS', 'FT')"));
    PARAMS.put("mssql", CatalogSql.alt(0, "SN", "SELECT p.name, " + CatalogSql.mssqlType("p") + ","
        + " CASE WHEN p.parameter_id = 0 THEN 'RETURN' WHEN p.is_output = 1 THEN 'INOUT' ELSE 'IN' END,"
        + " p.parameter_id FROM sys.parameters p JOIN sys.objects o ON o.object_id = p.object_id"
        + " JOIN sys.schemas s ON s.schema_id = o.schema_id WHERE s.name = ? AND o.name = ?"
        + " ORDER BY p.parameter_id"));

    INFO.put("mysql", CatalogSql.alt(0, "NT", "SELECT 1 FROM information_schema.ROUTINES"
        + " WHERE ROUTINE_SCHEMA = DATABASE() AND ROUTINE_NAME = ? AND ROUTINE_TYPE = ?"));
    // position 0, without a mode, is what a function returns
    PARAMS.put("mysql", CatalogSql.alt(0, "NT", "SELECT PARAMETER_NAME, DTD_IDENTIFIER,"
        + " COALESCE(PARAMETER_MODE, 'RETURN'), ORDINAL_POSITION FROM information_schema.PARAMETERS"
        + " WHERE SPECIFIC_SCHEMA = DATABASE() AND SPECIFIC_NAME = ? AND ROUTINE_TYPE = ?"
        + " ORDER BY ORDINAL_POSITION"));

    String pgFrom = " FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace"
        + " WHERE n.nspname = ? AND p.proname = ?"
        + " AND pg_catalog.pg_get_function_identity_arguments(p.oid) = ?";
    INFO.put("postgresql", CatalogSql.alt(0, "SNV",
        "SELECT CASE WHEN p.proretset THEN 't' ELSE 'f' END" + pgFrom));
    // proallargtypes, proargnames and proargmodes count from 1, proargtypes (an oidvector, used
    // when every argument is IN) from 0. The columns of RETURNS TABLE are modes 't': not parameters.
    PARAMS.put("postgresql", CatalogSql.alt(0, "SNV", "SELECT p.proargnames[i],"
        + " pg_catalog.format_type(COALESCE(p.proallargtypes[i], p.proargtypes[i - 1]), NULL),"
        + " CASE COALESCE(p.proargmodes[i], 'i') WHEN 'o' THEN 'OUT' WHEN 'b' THEN 'INOUT' ELSE 'IN' END, i"
        + " FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace"
        + " CROSS JOIN LATERAL generate_series(1,"
        + " COALESCE(array_length(p.proallargtypes, 1), p.pronargs)) AS i"
        + " WHERE n.nspname = ? AND p.proname = ?"
        + " AND pg_catalog.pg_get_function_identity_arguments(p.oid) = ?"
        + " AND COALESCE(p.proargmodes[i], 'i') <> 't' ORDER BY i"));

    INFO.put("oracle", CatalogSql.alt(0, "SNT", "SELECT 1 FROM all_objects"
        + " WHERE owner = ? AND object_name = ? AND object_type = ?"));
    // a routine without parameters has, on older servers, one row without a data type
    PARAMS.put("oracle", CatalogSql.alt(0, "SN", "SELECT a.argument_name, a.data_type,"
        + " CASE WHEN a.position = 0 THEN 'RETURN' WHEN a.in_out = 'IN/OUT' THEN 'INOUT' ELSE a.in_out END,"
        + " a.position FROM all_arguments a WHERE a.owner = ? AND a.object_name = ?"
        + " AND a.package_name IS NULL AND a.data_level = 0 AND a.data_type IS NOT NULL"
        + " ORDER BY a.position, a.sequence"));
  }

  static String details(Catalog.Session s, Catalog.Ref ref) throws Exception {
    Catalog.Rows info = Catalog.lookup(s, CatalogSql.of(INFO.get(s.dialect)), ref, 1, 1);
    if (info.list.isEmpty()) {
      throw new TestDataFailure("OBJECT_MISSING", "The " + ref.kind + " " + ref.name
          + " is not in the database any more");
    }
    String marker = info.list.get(0)[0] == null ? "" : info.list.get(0)[0].trim();
    String returns = "procedure".equals(ref.kind) ? "none"
        : "t".equals(marker) || "IF".equals(marker) || "TF".equals(marker) || "FT".equals(marker)
        ? "table" : "scalar";
    StringBuilder out = new StringBuilder("{\"kind\":\"routine\",\"params\":[");
    boolean first = true;
    for (String[] r : Catalog.lookup(s, CatalogSql.of(PARAMS.get(s.dialect)), ref, 4, 0).list) {
      String mode = r[2] == null ? "IN" : r[2];
      if ("RETURN".equals(mode)) {
        continue;
      }
      out.append(first ? "" : ",").append('[').append(r[0] == null || r[0].isEmpty() ? "null" : Tool.json(r[0]))
          .append(',').append(Catalog.json(r[1] == null ? "" : r[1])).append(',')
          .append(Tool.json(Catalog.lower(mode))).append(']');
      first = false;
    }
    return out.append("],\"returns\":").append(Tool.json(returns)).append('}').toString();
  }
}
