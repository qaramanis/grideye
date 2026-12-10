// The stored outages of the live map (TASKS.md T3.9), from two reference files of data/reference/:
// - ENTSO-E outages of DE, FR and NL: a snapshot of the GridEye app of troullos (table grid_outages),
//   taken on 2026-12-10;
// - the unavailabilities of the Belgian 380 and 220 kV grid elements (lines, tie lines, phase-shifting
//   transformers) from Elia Open Data, dataset ods203, fetched on 2026-12-09.
// Each row gets its place on the map from the names (`outage-match-v2`, @grideye/shared): a plant of the
// map's plant layer, the line between two Elia stations, or the station of a transformer. The rows are
// `reference` data, not live data. The seed writes them again on each run (upsert by key), so a new
// match rule moves the places at the next seed.
import {
  ELIA_OUTAGE_SOURCE,
  ENTSOE_OUTAGE_SOURCE,
  matchOutagePlace,
  outageAssetOfPsrType,
  outagePlantsFromLayer,
  outageStationsFromElia,
  parseCsv,
  parseEliaUnavailabilities,
} from "@grideye/shared";
import { type SQL, sql } from "drizzle-orm";
import type { Db } from "../index";
import { gridOutage } from "../schema";
import { optionalText, parseOptionalNumber, parsePgTime, readRepoFile } from "./reference-files";

const OUTAGES_FILE = "data/reference/entsoe_outages_de_fr_nl_2026-12-10.csv";
const ELIA_FILE = "data/reference/elia_grid_unavailabilities_ods203.json";
const PLANTS_FILE = "apps/web/public/grid/plants.geojson";
const STATIONS_FILE = "data/reference/elia_grid_stations_ods121.json";
const LICENCE =
  "Source: ENTSO-E Transparency Platform (unavailability of production units and grid elements). " +
  "The ENTSO-E terms of use are not checked yet (source entsoe-transparency, TASKS.md T1.8). " +
  "Snapshot of the GridEye app of troullos (table grid_outages), taken on 2026-12-10.";
// data/reference/LICENCES.md gives the licence and the attribution text of the file.
const ELIA_LICENCE =
  "Source: Elia Open Data (opendata.elia.be, dataset ods203). Elia Open Data Licence (CC BY 4.0). " +
  "A file of the dataset, fetched on 2026-12-09: not a live feed.";
const BATCH = 500;

/** One row to insert. The place is SQL text: PostGIS reads the GeoJSON of the match. */
type OutageRow = Omit<typeof gridOutage.$inferInsert, "location"> & { location: SQL | null };

/** The ENTSO-E snapshot and the Elia file. Returns the count of rows. */
export async function seedGridOutages(db: Db): Promise<number> {
  const stations = outageStationsFromElia(JSON.parse(readRepoFile(STATIONS_FILE)));
  const values = [...entsoeOutages(stations), ...eliaUnavailabilities(stations)];
  await upsertOutages(db, values);
  return values.length;
}

/** The place of a match as the two columns `location` and `location_match`. */
function placeColumns(place: ReturnType<typeof matchOutagePlace>) {
  const { geometry, ...match } = place.method === "none" ? { geometry: null, ...place } : place;
  return {
    location: geometry
      ? sql`ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(geometry)}), 4326)`
      : null,
    locationMatch: match,
  };
}

/** The unavailabilities of Elia Open Data ods203: each notice in its newest version. */
function eliaUnavailabilities(stations: ReturnType<typeof outageStationsFromElia>): OutageRow[] {
  const notices = parseEliaUnavailabilities(JSON.parse(readRepoFile(ELIA_FILE)));
  // The file has no fetch time. The newest change of a notice is the state of the file.
  const newestChange = notices.reduce(
    (latest, notice) => (notice.changedAt > latest ? notice.changedAt : latest),
    new Date(0),
  );
  return notices.map((notice) => ({
    key: notice.key,
    revision: notice.revision,
    kind: "transmission",
    documentType: null,
    status: notice.status,
    outageType: notice.outageType,
    zone: "BE",
    zoneTo: notice.zoneTo,
    assetName: notice.assetName,
    assetEic: notice.assetEic,
    // The ENTSO-E code of a transformer. Elia does not say if a line is an AC or a DC link.
    psrType: notice.asset === "transformer" ? "B24" : null,
    fuel: null,
    locationText: notice.assetCode,
    // Elia gives no MW for a grid element.
    nominalMw: null,
    minAvailableMw: null,
    startAt: notice.startAt,
    endAt: notice.endAt,
    periods: [],
    reasonCode: notice.reasonCode,
    reasonText: notice.reasonText,
    ...placeColumns(
      matchOutagePlace(
        {
          kind: "transmission",
          zone: "BE",
          assetName: notice.assetName,
          fuel: null,
          locationText: null,
          asset: notice.asset,
        },
        [],
        stations,
      ),
    ),
    source: ELIA_OUTAGE_SOURCE,
    fetchedAt: newestChange,
    licenceNote: ELIA_LICENCE,
    dataOrigin: "reference" as const,
  }));
}

/** The ENTSO-E snapshot of DE, FR and NL. */
function entsoeOutages(stations: ReturnType<typeof outageStationsFromElia>): OutageRow[] {
  const rows = parseCsv(readRepoFile(OUTAGES_FILE));
  const plants = outagePlantsFromLayer(JSON.parse(readRepoFile(PLANTS_FILE)));

  return rows.map((row) => {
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
        asset: outageAssetOfPsrType(optionalText(row.psr_type)),
      },
      plants,
      stations,
    );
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
      ...placeColumns(place),
      source: row.source || ENTSOE_OUTAGE_SOURCE,
      fetchedAt: parsePgTime(row.updated_at ?? ""),
      licenceNote: LICENCE,
      dataOrigin: "reference" as const,
    };
  });
}

async function upsertOutages(db: Db, values: OutageRow[]): Promise<void> {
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
}
