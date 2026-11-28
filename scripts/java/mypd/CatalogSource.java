package mypd;

import java.util.Map;

/** op "source" of mode catalog. */
final class CatalogSource {
  private CatalogSource() {
  }

  static String run(Catalog.Session s, Map<String, Object> ref, int maxChars) throws Exception {
    throw new TestDataFailure("NOT_SUPPORTED", "source is not built yet");
  }
}
