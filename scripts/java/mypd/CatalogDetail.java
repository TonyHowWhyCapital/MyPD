package mypd;

import java.util.List;

/** op "details" of mode catalog. */
final class CatalogDetail {
  private CatalogDetail() {
  }

  static String run(Catalog.Session s, List<Object> refs) throws Exception {
    throw new TestDataFailure("NOT_SUPPORTED", "details are not built yet");
  }
}
