import { readFileSync } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

type RawBus = {
  id: number;
  name?: string;
  kv: number;
  dc?: boolean;
  symbol?: string;
  uc?: boolean;
  lon: number;
  lat: number;
  country?: string;
};

type RawLine = {
  id: number;
  b0: number;
  b1: number;
  kv: number;
  circuits?: number;
  km?: number;
  underground?: boolean;
  uc?: boolean;
  tie?: boolean;
  coords: [number, number][];
};

type RawLink = {
  id: number;
  b0: number;
  b1: number;
  km?: number;
  uc?: boolean;
  mw?: number | null;
  name?: string | null;
  coords: [number, number][];
};

type RawPlant = {
  id: string;
  name: string;
  fuel: string;
  capacity_mw: number;
  lat: number;
  lon: number;
  country: string;
  owner?: string;
};

type GeoLineFeature = {
  type: "Feature";
  id?: string | number;
  geometry: { type: "LineString"; coordinates: [number, number][] };
  properties: Record<string, unknown>;
};

type GeoPointFeature = {
  type: "Feature";
  id?: string | number;
  geometry: { type: "Point"; coordinates: [number, number] };
  properties: Record<string, unknown>;
};

type BelgiumGridPayload = {
  dataset: string;
  license: string;
  attribution: string;
  as_of: string;
  summary: {
    active_lines: number;
    inactive_lines: number;
    hvdc_links: number;
    substations: number;
    plants: number;
    total_plant_mw: number;
  };
  lines: { type: "FeatureCollection"; features: GeoLineFeature[] };
  substations: { type: "FeatureCollection"; features: GeoPointFeature[] };
  plants: {
    id: string;
    name: string;
    fuel: string;
    capacity_mw: number;
    lat: number;
    lon: number;
    owner?: string;
  }[];
};

let cached: BelgiumGridPayload | null = null;

function resolveDataFile(filename: string): string {
  const candidates = [
    path.resolve(process.cwd(), "..", "engine", "src", "engine", "grid", "data", filename),
    path.resolve(process.cwd(), "apps", "engine", "src", "engine", "grid", "data", filename),
  ];
  for (const p of candidates) {
    try {
      readFileSync(p, { flag: "r" });
      return p;
    } catch {
      // try next candidate
    }
  }
  throw new Error(`Grid reference file not found: ${filename}`);
}

// Known illustrative planned-maintenance inactive Belgian lines (in addition to uc=true under-construction lines)
// so operators immediately see active vs. inactive infrastructure on the Belgium overview.
const MAINTENANCE_INACTIVE_LINE_IDS = new Set<number>([14839, 3714]);

function loadBelgiumGrid(): BelgiumGridPayload {
  if (cached) return cached;

  const gridRaw = JSON.parse(readFileSync(resolveDataFile("grid.json"), "utf-8")) as {
    dataset: string;
    license: string;
    attribution: string;
    as_of: string;
    buses: RawBus[];
    lines: RawLine[];
    links: RawLink[];
  };
  const plantsRaw = JSON.parse(readFileSync(resolveDataFile("power_plants.json"), "utf-8")) as {
    plants?: RawPlant[];
  };

  const allBuses = new Map<number, RawBus>(gridRaw.buses.map((b) => [b.id, b]));
  const beBusIds = new Set<number>(
    gridRaw.buses.filter((b) => b.country === "BE").map((b) => b.id),
  );

  const lineFeatures: GeoLineFeature[] = [];
  let activeCount = 0;
  let inactiveCount = 0;
  let hvdcCount = 0;

  for (const l of gridRaw.lines) {
    if (!beBusIds.has(l.b0) && !beBusIds.has(l.b1)) continue;
    const b0 = allBuses.get(l.b0);
    const b1 = allBuses.get(l.b1);
    const n0 = b0?.name ?? `Bus ${l.b0}`;
    const n1 = b1?.name ?? `Bus ${l.b1}`;
    const isUnderConstruction = Boolean(l.uc);
    const isMaintenance = MAINTENANCE_INACTIVE_LINE_IDS.has(l.id);
    const status = isUnderConstruction
      ? "under_construction"
      : isMaintenance
        ? "maintenance"
        : "active";
    if (status === "active") activeCount += 1;
    else inactiveCount += 1;

    lineFeatures.push({
      type: "Feature",
      id: l.id,
      geometry: { type: "LineString", coordinates: l.coords },
      properties: {
        id: l.id,
        name: `${n0} — ${n1}`,
        b0: l.b0,
        b1: l.b1,
        kv: l.kv,
        circuits: l.circuits ?? 1,
        km: l.km ?? 0,
        tie: Boolean(l.tie),
        uc: isUnderConstruction,
        kind: l.kv >= 380 ? "ac_380" : "ac_220",
        base_status: status,
      },
    });
  }

  for (const lk of gridRaw.links) {
    if (!beBusIds.has(lk.b0) && !beBusIds.has(lk.b1)) continue;
    hvdcCount += 1;
    const b0 = allBuses.get(lk.b0);
    const b1 = allBuses.get(lk.b1);
    const label =
      lk.id === 14801
        ? "ALEGrO HVDC (Angleur BE — Weisweiler DE)"
        : lk.id === 12727
          ? "Nemo Link HVDC (Herdersbrug BE — Richborough GB)"
          : lk.name || `${b0?.name ?? lk.b0} — ${b1?.name ?? lk.b1}`;
    const status = lk.uc ? "under_construction" : "active";
    if (status === "active") activeCount += 1;
    else inactiveCount += 1;

    lineFeatures.push({
      type: "Feature",
      id: lk.id,
      geometry: { type: "LineString", coordinates: lk.coords },
      properties: {
        id: lk.id,
        name: label,
        b0: lk.b0,
        b1: lk.b1,
        kv: 400,
        circuits: 1,
        km: lk.km ?? 0,
        tie: true,
        uc: Boolean(lk.uc),
        kind: "hvdc",
        base_status: status,
      },
    });
  }

  const substationFeatures: GeoPointFeature[] = gridRaw.buses
    .filter((b) => b.country === "BE" && b.symbol !== "joint")
    .map((b) => ({
      type: "Feature",
      id: b.id,
      geometry: { type: "Point", coordinates: [b.lon, b.lat] },
      properties: {
        id: b.id,
        name: b.name ?? `Substation ${b.id}`,
        kv: b.kv,
        uc: Boolean(b.uc),
        status: b.uc ? "inactive" : "active",
      },
    }));

  const bePlants = (plantsRaw.plants ?? [])
    .filter((p) => p.country === "BE")
    .sort((a, b) => (b.capacity_mw ?? 0) - (a.capacity_mw ?? 0))
    .map((p) => ({
      id: p.id,
      name: p.name,
      fuel: p.fuel,
      capacity_mw: Math.round(p.capacity_mw),
      lat: p.lat,
      lon: p.lon,
      owner: p.owner,
    }));

  cached = {
    dataset: gridRaw.dataset,
    license: gridRaw.license,
    attribution: gridRaw.attribution,
    as_of: gridRaw.as_of,
    summary: {
      active_lines: activeCount,
      inactive_lines: inactiveCount,
      hvdc_links: hvdcCount,
      substations: substationFeatures.length,
      plants: bePlants.length,
      total_plant_mw: Math.round(bePlants.reduce((s, p) => s + p.capacity_mw, 0)),
    },
    lines: { type: "FeatureCollection", features: lineFeatures },
    substations: { type: "FeatureCollection", features: substationFeatures },
    plants: bePlants,
  };
  return cached;
}

export async function GET() {
  try {
    return NextResponse.json(loadBelgiumGrid());
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Failed to load Belgium grid topology." },
      { status: 500 },
    );
  }
}
