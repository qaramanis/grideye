// ENTSO-E outages of DE, FR and NL (TASKS.md T3.9): a snapshot of the GridEye app of troullos (table
// grid_outages), taken on 2026-12-10, in data/reference/. Each row gets its place on the map from the
// names (`outage-match-v1`, @grideye/shared): a plant of the map's plant layer, or the line between two
// Elia stations. The rows are `reference` data, not live data. The seed writes them again on each run
// (upsert by key), so a new match rule moves the places at the next seed.
import {
  matchOutagePlace,
  outagePlantsFromLayer,
  outageStationsFromElia,
  parseCsv,
} from "@grideye/shared";
import { sql } from "drizzle-orm";
import type { Db } from "../index";
import { gridOutage } from "../schema";
import { optionalText, parseOptionalNumber, parsePgTime, readRepoFile } from "./reference-files";

const OUTAGES_FILE = "data/reference/entsoe_outages_de_fr_nl_2026-12-10.csv";
const PLANTS_FILE = "apps/web/public/grid/plants.geojson";
const STATIONS_FILE = "data/reference/elia_grid_stations_ods121.json";
const LICENCE =
  "Source: ENTSO-E Transparency Platform (unavailability of production units and grid elements). " +
  "The ENTSO-E terms of use are not checked yet (source entsoe-transparency, TASKS.md T1.8). " +
  "Snapshot of the GridEye app of troullos (table grid_outages), taken on 2026-12-10.";
const BATCH = 500;

export async function seedGridOutages(db: Db): Promise<number> {
  const rows = parseCsv(readRepoFile(OUTAGES_FILE));
  const plants = outagePlantsFromLayer(JSON.parse(readRepoFile(PLANTS_FILE)));
  const stations = outageStationsFromElia(JSON.parse(readRepoFile(STATIONS_FILE)));

  const values = rows.map((row) => {
    const key = row.key ?? "";
    const assetName = row.asset_name ?? "";
    if (!key || !assetName || !row.kind || !row.status || !row.outage_type || !row.zone) {
      throw new Error(
        `grid outages: row ${key || "?"} has no key, asset, kind, status, type or zone`,
      );
    }
    const place = matchOutagePlace(
      {
        kind: row.kind,
        zone: row.zone,
        assetName,
        fuel: optionalText(row.fuel),
        locationText: optionalText(row.location),
      },
      plants,
      stations,
    );
    const { geometry, ...match } = place.method === "none" ? { geometry: null, ...place } : place;
    return {
      key,
      revision: Number.parseInt(row.revision ?? "", 10),
      kind: row.kind,
      documentType: optionalText(row.document_type),
      status: row.status,
      outageType: row.outage_type,
      zone: row.zone,
      zoneTo: optionalText(row.zone_to),
      assetName,
      assetEic: optionalText(row.asset_eic),
      psrType: optionalText(row.psr_type),
      fuel: optionalText(row.fuel),
      locationText: optionalText(row.location),
      nominalMw: parseOptionalNumber(row.nominal_mw),
      minAvailableMw: parseOptionalNumber(row.min_available_mw),
      startAt: parsePgTime(row.start_at ?? ""),
      endAt: parsePgTime(row.end_at ?? ""),
      periods: JSON.parse(row.periods || "[]") as unknown,
      reasonCode: optionalText(row.reason_code),
      reasonText: optionalText(row.reason_text),
      location: geometry
        ? sql`ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(geometry)}), 4326)`
        : null,
      locationMatch: match,
      source: row.source || "entsoe-outages",
      fetchedAt: parsePgTime(row.updated_at ?? ""),
      licenceNote: LICENCE,
      dataOrigin: "reference" as const,
    };
  });

  for (let start = 0; start < values.length; start += BATCH) {
    await db
      .insert(gridOutage)
      .values(values.slice(start, start + BATCH))
      .onConflictDoUpdate({
        target: gridOutage.key,
        set: {
          revision: sql`excluded.revision`,
          kind: sql`excluded.kind`,
          documentType: sql`excluded.document_type`,
          status: sql`excluded.status`,
          outageType: sql`excluded.outage_type`,
          zone: sql`excluded.zone`,
          zoneTo: sql`excluded.zone_to`,
          assetName: sql`excluded.asset_name`,
          assetEic: sql`excluded.asset_eic`,
          psrType: sql`excluded.psr_type`,
          fuel: sql`excluded.fuel`,
          locationText: sql`excluded.location_text`,
          nominalMw: sql`excluded.nominal_mw`,
          minAvailableMw: sql`excluded.min_available_mw`,
          startAt: sql`excluded.start_at`,
          endAt: sql`excluded.end_at`,
          periods: sql`excluded.periods`,
          reasonCode: sql`excluded.reason_code`,
          reasonText: sql`excluded.reason_text`,
          location: sql`excluded.location`,
          locationMatch: sql`excluded.location_match`,
          source: sql`excluded.source`,
          fetchedAt: sql`excluded.fetched_at`,
          licenceNote: sql`excluded.licence_note`,
          dataOrigin: sql`excluded.data_origin`,
          updatedAt: sql`now()`,
        },
      });
  }
  return values.length;
}
