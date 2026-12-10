// Builds the static Central Europe grid layers of the map (grid-layers-v1) from the grid model files of
// apps/api: the PyPSA-Eur OSM network (grid-osm-v1) and the powerplantmatching fleet (fleet-ppm-v1).
// Output: public/grid/*.geojson, served as static files (no database, no API call).
// Run from apps/web: `node scripts/build-grid-layers.mjs`. Run it again when grid.json or fleet.json changes.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const VERSION = "grid-layers-v3";
const root = path.resolve(import.meta.dirname, "..");
const dataDir = path.resolve(root, "../api/app/infra/data");
const outDir = path.join(root, "public/grid");
const grid = JSON.parse(readFileSync(path.join(dataDir, "grid.json"), "utf8"));
const fleet = JSON.parse(readFileSync(path.join(dataDir, "fleet.json"), "utf8"));

// The control area of 50Hertz Transmission GmbH (Elia Group): the states Mecklenburg-Vorpommern,
// Brandenburg, Berlin, Saxony-Anhalt, Saxony, Thuringia and Hamburg. The grid data has no operator, so
// the area is the rule: a bus or a plant in the area is 50Hertz, and a line is a 50Hertz line when one of
// its ends is in the area (so a line to a neighbour operator is also a 50Hertz line). The borders of the
// states are from Natural Earth (public domain), in fifty-hertz-area.json. Since grid-layers-v3 they
// replace a hand-drawn outline of 22 points, which gave 11 lines near Lübeck, Hamburg and Brunswick to
// 50Hertz that are in the area of TenneT.
const AREA_50HERTZ = JSON.parse(
  readFileSync(path.join(root, "scripts/fifty-hertz-area.json"), "utf8"),
).polygons;

// The old hand-drawn outline. Only the file fiftyhertz-zone.geojson uses it, and no map layer reads
// that file (map-style-v2).
const POLY_50HERTZ = [
  [9.72, 53.39],
  [9.75, 53.72],
  [10.35, 53.65],
  [10.75, 53.95],
  [11.5, 54.15],
  [12.6, 54.48],
  [13.68, 54.68],
  [14.25, 53.93],
  [14.48, 53.25],
  [14.76, 52.08],
  [15.05, 51.28],
  [14.85, 50.82],
  [13.5, 50.65],
  [12.2, 50.22],
  [11.45, 50.35],
  [10.5, 50.22],
  [9.88, 50.68],
  [9.88, 51.4],
  [10.62, 51.78],
  [10.72, 52.45],
  [10.65, 53.0],
  [10.3, 53.35],
  [9.72, 53.39],
];

function inRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i];
    const [x2, y2] = ring[i + 1];
    if (y1 > lat !== y2 > lat && lon < ((x2 - x1) * (lat - y1)) / (y2 - y1 + 1e-12) + x1) {
      inside = !inside;
    }
  }
  return inside;
}

/** True when the point is in a state of the 50Hertz control area. A polygon is [outer ring, ...holes]. */
function in50Hertz(lon, lat) {
  return AREA_50HERTZ.some(
    ([outer, ...holes]) => inRing(lon, lat, outer) && !holes.some((hole) => inRing(lon, lat, hole)),
  );
}

const COUNTRY_TSO = {
  BE: "Elia (Elia Group)",
  NL: "TenneT NL",
  FR: "RTE",
  LU: "Creos",
  DK: "Energinet",
  PL: "PSE",
  CZ: "ČEPS",
  AT: "APG",
  CH: "Swissgrid",
  GB: "National Grid ESO",
  DE: "DE TSO (TenneT / Amprion / TransnetBW)",
};

function busTso(bus) {
  if (!bus) return null;
  if (bus.country === "DE" && in50Hertz(bus.lon, bus.lat)) return "50Hertz (Elia Group)";
  return COUNTRY_TSO[bus.country] ?? (bus.country ? `${bus.country} TSO` : null);
}

function is50HertzBus(bus) {
  return Boolean(bus && bus.country === "DE" && in50Hertz(bus.lon, bus.lat));
}

// Belgium is drawn by the Belgium layers of the map (Elia data). These layers skip it, except the lines
// that cross the border.
const SKIP_COUNTRY = "BE";
// Line simplification: about 150 m, below what the map shows at zoom 10.
const TOLERANCE_DEG = 0.0015;
const r = (v) => Math.round(v * 1000) / 1000;

function simplify(coords) {
  if (coords.length < 3) return coords.map(([x, y]) => [r(x), r(y)]);
  const keep = new Uint8Array(coords.length);
  keep[0] = keep[coords.length - 1] = 1;
  const stack = [[0, coords.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = coords[a];
    const [bx, by] = coords[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1e-12;
    let maxD = 0;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = coords[i];
      const d = Math.abs(dy * px - dx * py + bx * ay - by * ax) / len;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > TOLERANCE_DEG && idx > 0) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  const out = [];
  for (let i = 0; i < coords.length; i++) {
    if (!keep[i]) continue;
    const p = [r(coords[i][0]), r(coords[i][1])];
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  return out;
}

const busById = new Map(grid.buses.map((b) => [b.id, b]));
const fc = (features) => ({ type: "FeatureCollection", features });

// Lines (220-380 kV AC).
const lines = [];
let lines50Hz = 0;
for (const l of grid.lines) {
  const b0 = busById.get(l.b0);
  const b1 = busById.get(l.b1);
  const c0 = b0?.country;
  const c1 = b1?.country;
  if (c0 === SKIP_COUNTRY && c1 === SKIP_COUNTRY) continue;
  const coords = simplify(l.coords);
  if (coords.length < 2) continue;
  const is50Hz = is50HertzBus(b0) || is50HertzBus(b1);
  if (is50Hz) lines50Hz += 1;
  const tsos = [...new Set([busTso(b0), busTso(b1)].filter(Boolean))];
  lines.push({
    type: "Feature",
    geometry: { type: "LineString", coordinates: coords },
    properties: {
      id: l.id,
      kv: l.kv,
      circuits: l.circuits ?? 1,
      km: l.km,
      mva: Math.round(l.s_nom ?? 0),
      underground: Boolean(l.underground),
      uc: Boolean(l.uc),
      tie: Boolean(l.tie),
      elia_group: is50Hz || c0 === "BE" || c1 === "BE",
      fifty_hertz: is50Hz,
      tso: tsos.join(" / "),
      from: b0?.name ?? null,
      to: b1?.name ?? null,
      countries: [...new Set([c0, c1].filter(Boolean))].join("-"),
    },
  });
}

// HVDC links: matched using both endpoints so co-located landings (e.g. NorNed vs COBRAcable at Eemshaven)
// and all 21 connected European HVDC interconnectors get their exact name, operators, and Elia Group flag.
const HVDC_CATALOG = [
  { name: "Nemo Link (BE–GB)", operators: "Elia (Elia Group) / National Grid", eliaGroup: true, a: [51.31, 1.35], b: [51.27, 3.21] },
  { name: "ALEGrO (BE–DE)", operators: "Elia (Elia Group) / Amprion", eliaGroup: true, a: [50.75, 5.67], b: [50.87, 6.45] },
  { name: "Kontek (DE–DK)", operators: "50Hertz (Elia Group) / Energinet", eliaGroup: true, a: [55.45, 12.01], b: [54.1, 12.22] },
  { name: "BritNed (NL–GB)", operators: "TenneT NL / National Grid", eliaGroup: false, a: [51.44, 0.72], b: [51.96, 4.02] },
  { name: "NorNed (NL–NO)", operators: "TenneT NL / Statnett", eliaGroup: false, a: [58.28, 6.87], b: [53.44, 6.87] },
  { name: "COBRAcable (NL–DK)", operators: "TenneT NL / Energinet", eliaGroup: false, a: [53.44, 6.87], b: [55.53, 8.7] },
  { name: "NordLink (DE–NO)", operators: "TenneT DE / Statnett", eliaGroup: false, a: [58.67, 6.75], b: [53.92, 9.34] },
  { name: "Viking Link (GB–DK)", operators: "National Grid / Energinet", eliaGroup: false, a: [52.92, -0.24], b: [55.51, 9.17] },
  { name: "Baltic Cable (DE–SE)", operators: "Statkraft / TenneT DE", eliaGroup: false, a: [53.9, 10.8], b: [55.5, 13.15] },
  { name: "SwePol Link (SE–PL)", operators: "Svenska kraftnät / PSE", eliaGroup: false, a: [56.15, 14.84], b: [54.5, 16.89] },
  { name: "Great Belt (DK1–DK2)", operators: "Energinet", eliaGroup: false, a: [55.37, 10.51], b: [55.53, 11.31] },
  { name: "Konti-Skan (DK–SE)", operators: "Energinet / Svenska kraftnät", eliaGroup: false, a: [57.06, 10.09], b: [57.61, 12.11] },
  { name: "Skagerrak (NO–DK)", operators: "Statnett / Energinet", eliaGroup: false, a: [58.26, 7.9], b: [56.48, 9.57] },
  { name: "IFA2 (FR–GB)", operators: "RTE / National Grid", eliaGroup: false, a: [50.82, -1.19], b: [49.11, -0.26] },
  { name: "IFA (FR–GB)", operators: "RTE / National Grid", eliaGroup: false, a: [51.1, 0.98], b: [50.9, 1.78], minMw: 1500 },
  { name: "ElecLink (FR–GB)", operators: "Getlink / RTE / National Grid", eliaGroup: false, a: [51.1, 1.15], b: [50.92, 1.78], maxMw: 1499 },
  { name: "INELFE (FR–ES)", operators: "RTE / Red Eléctrica", eliaGroup: false, a: [42.73, 2.8], b: [42.23, 2.94] },
  { name: "SACOI (IT–FR Corsica)", operators: "Terna / EDF", eliaGroup: false, a: [40.65, 8.71], b: [42.53, 9.45] },
  { name: "SACOI (FR Corsica–IT)", operators: "EDF / Terna", eliaGroup: false, a: [42.53, 9.45], b: [43.05, 10.69] },
];
const km = (la1, lo1, la2, lo2) =>
  Math.hypot((la2 - la1) * 111, (lo2 - lo1) * 111 * Math.cos(((la1 + la2) / 2) * (Math.PI / 180)));
const hvdc = grid.links.map((l) => {
  const [e0, e1] = [l.coords[0], l.coords[l.coords.length - 1]];
  let match = null;
  let bestScore = 80;
  for (const entry of HVDC_CATALOG) {
    if (entry.minMw && l.mw < entry.minMw) continue;
    if (entry.maxMw && l.mw > entry.maxMw) continue;
    const dForward = km(e0[1], e0[0], entry.a[0], entry.a[1]) + km(e1[1], e1[0], entry.b[0], entry.b[1]);
    const dReverse = km(e0[1], e0[0], entry.b[0], entry.b[1]) + km(e1[1], e1[0], entry.a[0], entry.a[1]);
    const score = Math.min(dForward, dReverse);
    if (score < bestScore) {
      bestScore = score;
      match = entry;
    }
  }
  return {
    type: "Feature",
    geometry: { type: "LineString", coordinates: simplify(l.coords) },
    properties: {
      id: l.id,
      name: match?.name ?? l.name ?? "HVDC link",
      operators: match?.operators ?? "European HVDC Interconnector",
      elia_group: Boolean(match?.eliaGroup),
      mw: l.mw,
      km: l.km,
      uc: Boolean(l.uc),
    },
  };
});

// Substations (one point per 220-380 kV bus; the highest voltage per station).
const stations = new Map();
for (const b of grid.buses) {
  if (b.country === SKIP_COUNTRY) continue;
  const key = `${b.station}`;
  const prev = stations.get(key);
  if (!prev || b.kv > prev.kv) stations.set(key, b);
}
let substations50Hz = 0;
const substations = [...stations.values()].map((b) => {
  const is50Hz = is50HertzBus(b);
  if (is50Hz) substations50Hz += 1;
  return {
    type: "Feature",
    geometry: { type: "Point", coordinates: [r(b.lon), r(b.lat)] },
    properties: {
      id: b.id,
      name: b.name ?? null,
      kv: b.kv,
      country: b.country,
      tso: busTso(b),
      fifty_hertz: is50Hz,
      uc: Boolean(b.uc),
    },
  };
});

// Plants (named units of the fleet).
const plants = fleet.units
  .filter((u) => u.country !== SKIP_COUNTRY && Number.isFinite(u.lat) && Number.isFinite(u.lon))
  .map((u) => {
    const is50Hz = u.country === "DE" && in50Hertz(u.lon, u.lat);
    return {
      type: "Feature",
      geometry: { type: "Point", coordinates: [r(u.lon), r(u.lat)] },
      properties: {
        name: u.name,
        fuel: u.group,
        mw: Math.round(u.mw),
        country: u.country,
        tso: is50Hz ? "50Hertz (Elia Group)" : COUNTRY_TSO[u.country] ?? u.country,
        fifty_hertz: is50Hz,
      },
    };
  })
  .sort((a, b) => b.properties.mw - a.properties.mw);

// Approximate 50Hertz control-area outline (Mecklenburg-Vorpommern, Brandenburg, Berlin,
// Saxony-Anhalt, Saxony, Thuringia, and Hamburg) for visual grouping on the map.
const fiftyHertzZone = fc([
  {
    type: "Feature",
    geometry: { type: "Polygon", coordinates: [POLY_50HERTZ] },
    properties: {
      name: "50Hertz Control Area (Elia Group)",
      tso: "50Hertz Transmission GmbH",
      country: "DE",
      approx: true,
    },
  },
]);

// Planned and permitted TYNDP projects.
const projects = grid.projects
  .filter((p) => Array.isArray(p.coords) && p.coords.length >= 2)
  .map((p) => ({
    type: "Feature",
    geometry: { type: "LineString", coordinates: p.coords.map(([x, y]) => [r(x), r(y)]) },
    properties: {
      id: p.id,
      kind: p.kind,
      status: p.status,
      kv: p.kv ?? null,
      year: p.build_year ?? null,
      url: p.url ?? null,
    },
  }));

mkdirSync(outDir, { recursive: true });
const write = (name, data) => {
  const text = JSON.stringify(data);
  writeFileSync(path.join(outDir, name), text);
  console.log(
    `${name}: ${data.features?.length ?? "-"} features, ${(text.length / 1024).toFixed(0)} KB`,
  );
};
write("lines.geojson", fc(lines));
write("hvdc.geojson", fc(hvdc));
write("substations.geojson", fc(substations));
write("plants.geojson", fc(plants));
write("projects.geojson", fc(projects));
write("fiftyhertz-zone.geojson", fiftyHertzZone);
write("meta.json", {
  version: VERSION,
  grid: grid.version,
  fleet: fleet.version,
  built: grid.built,
  area: grid.area,
  skipped_country: SKIP_COUNTRY,
  counts: {
    lines: lines.length,
    lines_50hertz: lines50Hz,
    hvdc: hvdc.length,
    substations: substations.length,
    substations_50hertz: substations50Hz,
    plants: plants.length,
    projects: projects.length,
  },
  license: {
    grid: grid.license,
    grid_attribution: grid.attribution,
    projects: grid.projects_attribution,
    fleet: `${fleet.source}. ${fleet.license}`,
  },
  data_origin: "reference",
});
