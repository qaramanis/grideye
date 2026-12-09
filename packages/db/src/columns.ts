// Column types that Drizzle has no built-in type for (CLAUDE.md §5).
import { customType, timestamp } from "drizzle-orm/pg-core";

type GeometryType =
  | "Geometry"
  | "Point"
  | "LineString"
  | "Polygon"
  | "MultiPoint"
  | "MultiLineString"
  | "MultiPolygon";

/**
 * PostGIS geometry in SRID 4326. Reads give the hex EWKB that Postgres returns. Write and read shapes
 * with SQL functions (ST_GeomFromGeoJSON, ST_AsGeoJSON). For distances in metres, cast to geography.
 */
export const geometry = customType<{
  data: string;
  driverData: string;
  config: { type: GeometryType };
}>({
  dataType(config) {
    return `geometry(${config?.type ?? "Geometry"},4326)`;
  },
});

/** Raw bytes (gzip payloads). */
export const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

/** `created_at` and `updated_at`, with time zone. */
export const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};
