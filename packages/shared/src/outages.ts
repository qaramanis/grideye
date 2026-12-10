// ENTSO-E outages on the live map (TASKS.md T3.9): the place rule `outage-match-v1` and the answer of
// GET /api/outages/map (`outage-layer-v1`). ENTSO-E gives no coordinates for an outage, so code finds
// its place from the names: a generation unit goes to a plant of the map's plant layer (fleet-ppm-v1),
// and a line goes between two stations of Elia Open Data (ods121). An outage with no match has no place.
import { z } from "zod";

export const OUTAGE_MATCH_VERSION = "outage-match-v1";
export const OUTAGE_LAYER_VERSION = "outage-layer-v1";

// ─── Place rule (outage-match-v1) ─────────────────────────────────────────────────────────────────

/** A plant of the plant layer of the map (apps/web/public/grid/plants.geojson). */
export interface OutagePlant {
  name: string;
  country: string;
  fuel: string;
  mw: number;
  lon: number;
  lat: number;
}

/** A station of Elia Open Data (data/reference/elia_grid_stations_ods121.json). */
export interface OutageStation {
  name: string;
  lon: number;
  lat: number;
}

export interface OutageMatchInput {
  /** generation or transmission. */
  kind: string;
  /** The bidding zone, an ISO country code (DE, FR, NL). */
  zone: string;
  assetName: string;
  /** The fuel group of troullos (coal, gas, nuclear, storage_discharge, ...), or null. */
  fuel: string | null;
  /** The place text of ENTSO-E: a region, or the two ends of a line. */
  locationText: string | null;
}

export type OutageGeometry =
  | { type: "Point"; coordinates: [number, number] }
  | { type: "LineString"; coordinates: [number, number][] };

export type OutagePlace =
  | {
      method: "plant_name" | "station_names";
      geometry: OutageGeometry;
      /** The names of the plant, or of the stations at the ends of the line. */
      matched: string[];
      rule: typeof OUTAGE_MATCH_VERSION;
    }
  | { method: "none"; reason: string; rule: typeof OUTAGE_MATCH_VERSION };

/** Words of unit names that say nothing about the place: kinds of plants, units and owners. */
const GENERIC_WORDS = new Set([
  "kraftwerk",
  "heizkraftwerk",
  "block",
  "gesamt",
  "centrale",
  "cogeneration",
  "train",
  "unit",
  "power",
  "plant",
  "station",
  "energie",
  "energy",
  "saint",
  "sainte",
  "super",
  "grand",
  "bess",
  "wind",
  "farm",
  "park",
  "windpark",
  "offshore",
  "model",
  "phase",
  "compagnie",
  "electrique",
  "bretagne",
]);

/**
 * The fuel family of a fuel of ENTSO-E (troullos groups) or of the plant layer. A unit and a plant of two
 * different families are two places (a hydro dam is not a gas plant). `other` and unknown fuels: no check.
 */
const FUEL_FAMILIES: Record<string, string> = {
  coal: "thermal",
  gas: "thermal",
  oil: "thermal",
  biomass: "thermal",
  waste: "thermal",
  geothermal: "thermal",
  hydro: "hydro",
  storage: "hydro",
  storage_discharge: "hydro",
  storage_charge: "hydro",
  nuclear: "nuclear",
  wind: "wind",
  wind_onshore: "wind",
  wind_offshore: "wind",
  solar: "solar",
};

function sameFuelFamily(a: string | null, b: string): boolean {
  const familyA = a ? FUEL_FAMILIES[a] : undefined;
  const familyB = FUEL_FAMILIES[b];
  return !familyA || !familyB || familyA === familyB;
}

/** Direction words. Two names with different directions are two places (Hollandse Kust West ≠ Zuid). */
const DIRECTION_WORDS = new Set([
  "west",
  "east",
  "ost",
  "nord",
  "north",
  "noord",
  "sued",
  "sud",
  "south",
  "zuid",
  "mitte",
]);

/** Lower case, no accents, ß as ss, and only letters and digits, with single spaces. */
export function normalizeName(text: string): string {
  return text
    .replaceAll("ß", "ss")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

interface NameParts {
  /** Words of at least 4 letters with no digit, not generic, not a direction. */
  words: Set<string>;
  directions: Set<string>;
  /** Words of digits only: a unit number. */
  numbers: Set<string>;
}

function nameParts(name: string): NameParts {
  const parts: NameParts = { words: new Set(), directions: new Set(), numbers: new Set() };
  for (const word of normalizeName(name).split(" ")) {
    if (/^\d+$/.test(word)) parts.numbers.add(word);
    else if (DIRECTION_WORDS.has(word)) parts.directions.add(word);
    else if (word.length >= 4 && !/\d/.test(word) && !GENERIC_WORDS.has(word))
      parts.words.add(word);
  }
  return parts;
}

function shared<T>(a: Set<T>, b: Set<T>): number {
  let count = 0;
  for (const item of a) if (b.has(item)) count++;
  return count;
}

/**
 * The plant of a generation unit: a plant of the same country and fuel family that shares at least one
 * name word.
 * The most shared words win, then the same unit number (Gravelines 5), then the larger plant.
 */
function matchPlant(input: OutageMatchInput, plants: readonly OutagePlant[]): OutagePlace {
  const unit = nameParts(input.assetName);
  if (unit.words.size === 0) {
    return {
      method: "none",
      reason: "the unit name has no place word",
      rule: OUTAGE_MATCH_VERSION,
    };
  }
  let best: { plant: OutagePlant; score: number; sameNumber: boolean } | null = null;
  for (const plant of plants) {
    if (plant.country !== input.zone || !sameFuelFamily(input.fuel, plant.fuel)) continue;
    const parts = nameParts(plant.name);
    const score = shared(unit.words, parts.words);
    if (score === 0) continue;
    const bothDirections = unit.directions.size > 0 && parts.directions.size > 0;
    if (bothDirections && shared(unit.directions, parts.directions) === 0) continue;
    const sameNumber = shared(unit.numbers, parts.numbers) > 0;
    const better =
      !best ||
      score > best.score ||
      (score === best.score && sameNumber && !best.sameNumber) ||
      (score === best.score && sameNumber === best.sameNumber && plant.mw > best.plant.mw);
    if (better) best = { plant, score, sameNumber };
  }
  if (!best) {
    return {
      method: "none",
      reason: "no plant of the map has this name",
      rule: OUTAGE_MATCH_VERSION,
    };
  }
  return {
    method: "plant_name",
    geometry: { type: "Point", coordinates: [best.plant.lon, best.plant.lat] },
    matched: [best.plant.name],
    rule: OUTAGE_MATCH_VERSION,
  };
}

/** The stations of a line: the station names in the unit name and the place text, in their order. */
function matchStations(input: OutageMatchInput, stations: readonly OutageStation[]): OutagePlace {
  const text = ` ${normalizeName(`${input.locationText ?? ""} ${input.assetName}`)} `;
  const found = stations
    .map((station) => ({ station, at: text.indexOf(` ${normalizeName(station.name)} `) }))
    .filter((hit) => hit.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((hit) => hit.station);
  const [first, second] = found;
  if (!first) {
    return { method: "none", reason: "no Elia station has this name", rule: OUTAGE_MATCH_VERSION };
  }
  return {
    method: "station_names",
    geometry: second
      ? {
          type: "LineString",
          coordinates: [
            [first.lon, first.lat],
            [second.lon, second.lat],
          ],
        }
      : { type: "Point", coordinates: [first.lon, first.lat] },
    matched: second ? [first.name, second.name] : [first.name],
    rule: OUTAGE_MATCH_VERSION,
  };
}

const plantLayerSchema = z.object({
  features: z.array(
    z.object({
      geometry: z.object({
        type: z.literal("Point"),
        coordinates: z.tuple([z.number(), z.number()]),
      }),
      properties: z.object({
        name: z.string(),
        country: z.string(),
        fuel: z.string(),
        mw: z.number(),
      }),
    }),
  ),
});

/** The plants of the map's plant layer (apps/web/public/grid/plants.geojson, grid-layers-v1). */
export function outagePlantsFromLayer(raw: unknown): OutagePlant[] {
  return plantLayerSchema.parse(raw).features.map(({ geometry, properties }) => ({
    ...properties,
    lon: geometry.coordinates[0],
    lat: geometry.coordinates[1],
  }));
}

const eliaStationsSchema = z.array(
  z.object({
    assetname: z.string(),
    geo_point_2d: z.object({ lon: z.number(), lat: z.number() }),
  }),
);

/** The stations of Elia Open Data (data/reference/elia_grid_stations_ods121.json). */
export function outageStationsFromElia(raw: unknown): OutageStation[] {
  return eliaStationsSchema.parse(raw).map((row) => ({
    name: row.assetname,
    lon: row.geo_point_2d.lon,
    lat: row.geo_point_2d.lat,
  }));
}

/** The place of one outage on the map (outage-match-v1). */
export function matchOutagePlace(
  input: OutageMatchInput,
  plants: readonly OutagePlant[],
  stations: readonly OutageStation[],
): OutagePlace {
  if (input.kind === "transmission") return matchStations(input, stations);
  if (input.kind === "generation") return matchPlant(input, plants);
  return { method: "none", reason: `unknown kind ${input.kind}`, rule: OUTAGE_MATCH_VERSION };
}

// ─── Answer of GET /api/outages/map (outage-layer-v1) ────────────────────────────────────────────

const lonLat = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

export const outageGeometrySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("Point"), coordinates: lonLat }),
  z.object({ type: z.literal("LineString"), coordinates: z.array(lonLat).min(2) }),
]);

/** One unit or line that is out now, with its notice that takes away the most MW. */
export const outageUnitSchema = z.object({
  name: z.string(),
  outageType: z.enum(["planned", "forced"]),
  /** Nominal MW minus the lowest available MW of the notice. Null when ENTSO-E gives no MW. */
  unavailableMw: z.number().min(0).nullable(),
  nominalMw: z.number().nullable(),
  startAt: z.iso.datetime({ offset: true }),
  endAt: z.iso.datetime({ offset: true }),
  reason: z.string().nullable(),
});
export type OutageUnit = z.infer<typeof outageUnitSchema>;

/** One place on the map: a plant with its units that are out, or a line between two stations. */
export const outageMapItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  country: z.string(),
  kind: z.enum(["generation", "transmission"]),
  /** The fuel of the units (the map's fuel groups), null for a line. */
  fuel: z.string().nullable(),
  geometry: outageGeometrySchema,
  /** True when at least one unit of the place has a forced (not planned) outage. */
  forced: z.boolean(),
  /** Sum of the unavailable MW of the units. Null when no unit gives MW. */
  unavailableMw: z.number().min(0).nullable(),
  units: z.array(outageUnitSchema).min(1),
  match: z.object({
    method: z.enum(["plant_name", "station_names"]),
    matched: z.array(z.string()),
  }),
});
export type OutageMapItem = z.infer<typeof outageMapItemSchema>;

export const outageMapResponseSchema = z.object({
  version: z.literal(OUTAGE_LAYER_VERSION),
  /** The time of the filter: an outage is on the map when it is not cancelled and covers this time. */
  at: z.iso.datetime({ offset: true }),
  /** The newest fetch time of the stored outages: the age of the data. */
  asOf: z.iso.datetime({ offset: true }).nullable(),
  /** The stored outages are a snapshot, not a live feed (CLAUDE.md §10). */
  dataOrigin: z.enum(["live", "reference"]),
  attribution: z.string(),
  items: z.array(outageMapItemSchema),
  /** Outages of this time with no place: the map cannot show them, and it says how many there are. */
  unplaced: z.number().int().min(0),
});
export type OutageMapResponse = z.infer<typeof outageMapResponseSchema>;
