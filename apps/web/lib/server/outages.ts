// Read model of the ENTSO-E outages on the live map (TASKS.md T3.9, `outage-layer-v1`). An outage is on
// the map when it is not cancelled, it covers the time of the request, and it has a place
// (`outage-match-v1`). The units of one place (a plant, or the line between two stations) are one item.
// For each unit, the notice that takes away the most MW counts. Code calculates every MW value.
import "server-only";
import { gridOutage } from "@grideye/db";
import {
  OUTAGE_LAYER_VERSION,
  type OutageMapItem,
  type OutageMapResponse,
  type OutageUnit,
  outageGeometrySchema,
  outageMapResponseSchema,
} from "@grideye/shared";
import { and, gt, lte, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "./db";

const ATTRIBUTION = "Outages: ENTSO-E Transparency Platform";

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

  const [meta] = await db
    .select({
      asOf: sql<Date | null>`max(${gridOutage.fetchedAt})`,
      live: sql<boolean>`coalesce(bool_or(${gridOutage.dataOrigin} = 'live'), false)`,
    })
    .from(gridOutage);

  // One item for each place; in it, one unit for each asset, with its notice of the most MW.
  const places = new Map<
    string,
    {
      item: Omit<OutageMapItem, "units" | "unavailableMw" | "forced">;
      units: Map<string, OutageUnit>;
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
    const id = `${kind}:${row.zone}:${match.data.matched.join("|")}`;
    let place = places.get(id);
    if (!place) {
      place = {
        item: {
          id,
          name: match.data.matched.join(" – "),
          country: row.zone,
          kind,
          fuel: kind === "transmission" || !row.fuel ? null : (MAP_FUEL[row.fuel] ?? row.fuel),
          geometry: outageGeometrySchema.parse(JSON.parse(row.geometry)),
          match: match.data,
        },
        units: new Map(),
      };
      places.set(id, place);
    }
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
    if (!before || (unit.unavailableMw ?? -1) > (before.unavailableMw ?? -1)) {
      place.units.set(unitKey, unit);
    }
  }

  const items: OutageMapItem[] = [...places.values()].map(({ item, units }) => {
    const list = [...units.values()].sort(
      (a, b) => (b.unavailableMw ?? -1) - (a.unavailableMw ?? -1) || a.name.localeCompare(b.name),
    );
    const known = list.flatMap((unit) => (unit.unavailableMw === null ? [] : [unit.unavailableMw]));
    return {
      ...item,
      forced: list.some((unit) => unit.outageType === "forced"),
      unavailableMw: known.length > 0 ? known.reduce((sum, mw) => sum + mw, 0) : null,
      units: list,
    };
  });
  // The largest first, so that the map draws the small rings above the large ones.
  items.sort((a, b) => (b.unavailableMw ?? -1) - (a.unavailableMw ?? -1));

  return outageMapResponseSchema.parse({
    version: OUTAGE_LAYER_VERSION,
    at: at.toISOString(),
    asOf: meta?.asOf ? new Date(meta.asOf).toISOString() : null,
    dataOrigin: meta?.live ? "live" : "reference",
    attribution: ATTRIBUTION,
    items,
    unplaced,
  });
}
