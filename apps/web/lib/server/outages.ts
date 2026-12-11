// Read model of the outages on the live map (TASKS.md T3.9, `outage-layer-v2`): the ENTSO-E outages
// of DE, FR and NL and the unavailabilities of Elia Open Data (ods203) for Belgium. An outage is on the
// map when it is not cancelled, it covers the time of the request, and it has a place
// (`outage-match-v2`). The units of one place (a plant, the line between two stations, or the
// transformers of a station) are one item. A line across a border has a notice from each of its two
// operators: it is one item. For each unit, the notice that takes away the most MW counts; with the
// same MW (or none), the notice of Elia counts, then the notice with the later end. Code calculates
// every MW value.
import "server-only";
import { gridOutage } from "@grideye/db";
import {
  ELIA_OUTAGE_SOURCE,
  ENTSOE_OUTAGE_SOURCE,
  OUTAGE_LAYER_VERSION,
  type OutageMapItem,
  type OutageMapResponse,
  type OutageUnit,
  outageGeometrySchema,
  outageMapResponseSchema,
} from "@grideye/shared";
import { and, gt, lte, max, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "./db";

/** The name of each source in the attribution of the map and in the panel of an outage. */
const SOURCE_NAMES: Record<string, { name: string; attribution: string }> = {
  [ENTSOE_OUTAGE_SOURCE]: { name: "ENTSO-E", attribution: "ENTSO-E Transparency Platform" },
  [ELIA_OUTAGE_SOURCE]: { name: "Elia Open Data", attribution: "Elia Open Data" },
};

/** The fuel group of the map's plant colours (europe-grid-layers.tsx) for a fuel of ENTSO-E. */
const MAP_FUEL: Record<string, string> = {
  storage_discharge: "storage",
  storage_charge: "storage",
  wind: "wind_offshore",
};

const placeMatchSchema = z.object({
  method: z.enum(["plant_name", "station_names"]),
  matched: z.array(z.string()).min(1),
});

/** Nominal MW minus the lowest available MW, or null when ENTSO-E gives no MW. */
function unavailableMw(nominal: number | null, minAvailable: number | null): number | null {
  if (nominal === null || minAvailable === null) return null;
  return Math.max(0, nominal - minAvailable);
}

/**
 * True when the notice `a` counts for a unit and not the notice `b`: more unavailable MW; then the
 * notice of Elia (the operator of the grid element says it, not the operator at the other end of a
 * line); then the later end.
 */
function counts(
  a: { unit: OutageUnit; source: string },
  b: { unit: OutageUnit; source: string },
): boolean {
  const mw = (a.unit.unavailableMw ?? -1) - (b.unit.unavailableMw ?? -1);
  if (mw !== 0) return mw > 0;
  const elia = Number(a.source === ELIA_OUTAGE_SOURCE) - Number(b.source === ELIA_OUTAGE_SOURCE);
  if (elia !== 0) return elia > 0;
  return a.unit.endAt > b.unit.endAt;
}

export async function listMapOutages(at: Date = new Date()): Promise<OutageMapResponse> {
  const db = getDb();
  const rows = await db
    .select({
      kind: gridOutage.kind,
      outageType: gridOutage.outageType,
      zone: gridOutage.zone,
      assetName: gridOutage.assetName,
      assetEic: gridOutage.assetEic,
      fuel: gridOutage.fuel,
      nominalMw: gridOutage.nominalMw,
      minAvailableMw: gridOutage.minAvailableMw,
      startAt: gridOutage.startAt,
      endAt: gridOutage.endAt,
      reasonText: gridOutage.reasonText,
      psrType: gridOutage.psrType,
      source: gridOutage.source,
      match: gridOutage.locationMatch,
      geometry: sql<string | null>`ST_AsGeoJSON(${gridOutage.location}, 4)`,
    })
    .from(gridOutage)
    .where(
      and(
        ne(gridOutage.status, "cancelled"),
        lte(gridOutage.startAt, at),
        gt(gridOutage.endAt, at),
      ),
    );

  // The sources of all stored outages, with the age of their data.
  const stored = await db
    .select({
      id: gridOutage.source,
      asOf: max(gridOutage.fetchedAt),
      live: sql<boolean>`coalesce(bool_or(${gridOutage.dataOrigin} = 'live'), false)`,
    })
    .from(gridOutage)
    .groupBy(gridOutage.source)
    .orderBy(gridOutage.source);
  const sources = stored.map((source) => ({
    id: source.id,
    name: SOURCE_NAMES[source.id]?.name ?? source.id,
    asOf: source.asOf ? source.asOf.toISOString() : null,
    dataOrigin: source.live ? ("live" as const) : ("reference" as const),
  }));
  const newest = sources
    .flatMap((source) => (source.asOf ? [source.asOf] : []))
    .sort()
    .at(-1);

  // One item for each place; in it, one unit for each asset, with its notice of the most MW.
  const places = new Map<
    string,
    {
      item: Omit<OutageMapItem, "units" | "unavailableMw" | "forced" | "sources">;
      units: Map<string, { unit: OutageUnit; source: string }>;
      sources: Set<string>;
    }
  >();
  let unplaced = 0;
  for (const row of rows) {
    const match = placeMatchSchema.safeParse(row.match);
    if (!row.geometry || !match.success) {
      unplaced++;
      continue;
    }
    const kind = row.kind === "transmission" ? "transmission" : "generation";
    const geometry = outageGeometrySchema.parse(JSON.parse(row.geometry));
    const asset =
      kind === "generation"
        ? "plant"
        : geometry.type === "LineString"
          ? "line"
          : row.psrType === "B24"
            ? "transformer"
            : "station";
    // A line is the same line from each of its ends, and in the notices of each of its two operators.
    const id =
      asset === "line"
        ? `line:${[...match.data.matched].sort().join("|")}`
        : `${asset}:${row.zone}:${match.data.matched.join("|")}`;
    let place = places.get(id);
    if (!place) {
      place = {
        item: {
          id,
          name: match.data.matched.join(" – "),
          country: row.zone,
          kind,
          asset,
          fuel: kind === "transmission" || !row.fuel ? null : (MAP_FUEL[row.fuel] ?? row.fuel),
          geometry,
          match: match.data,
        },
        units: new Map(),
        sources: new Set(),
      };
      places.set(id, place);
    }
    place.sources.add(row.source);
    const unit: OutageUnit = {
      name: row.assetName,
      outageType: row.outageType === "forced" ? "forced" : "planned",
      unavailableMw: unavailableMw(row.nominalMw, row.minAvailableMw),
      nominalMw: row.nominalMw,
      startAt: row.startAt.toISOString(),
      endAt: row.endAt.toISOString(),
      reason: row.reasonText,
    };
    const unitKey = row.assetEic ?? row.assetName;
    const before = place.units.get(unitKey);
    if (!before || counts({ unit, source: row.source }, before)) {
      place.units.set(unitKey, { unit, source: row.source });
    }
  }

  const items: OutageMapItem[] = [...places.values()].map(({ item, units, sources: from }) => {
    const list = [...units.values()]
      .map((entry) => entry.unit)
      .sort(
        (a, b) => (b.unavailableMw ?? -1) - (a.unavailableMw ?? -1) || a.name.localeCompare(b.name),
      );
    const known = list.flatMap((unit) => (unit.unavailableMw === null ? [] : [unit.unavailableMw]));
    return {
      ...item,
      forced: list.some((unit) => unit.outageType === "forced"),
      unavailableMw: known.length > 0 ? known.reduce((sum, mw) => sum + mw, 0) : null,
      units: list,
      sources: [...from].sort(),
    };
  });
  // The largest first, so that the map draws the small rings above the large ones.
  items.sort((a, b) => (b.unavailableMw ?? -1) - (a.unavailableMw ?? -1));

  return outageMapResponseSchema.parse({
    version: OUTAGE_LAYER_VERSION,
    at: at.toISOString(),
    asOf: newest ?? null,
    dataOrigin: sources.some((source) => source.dataOrigin === "live") ? "live" : "reference",
    attribution: `Outages: ${sources.map((source) => SOURCE_NAMES[source.id]?.attribution ?? source.name).join(", ") || "none stored"}`,
    sources,
    items,
    unplaced,
  });
}
