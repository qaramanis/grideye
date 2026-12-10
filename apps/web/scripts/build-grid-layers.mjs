// Builds the static Central Europe grid layers of the map (grid-layers-v1) from the grid model files of
// apps/api: the PyPSA-Eur OSM network (grid-osm-v1) and the powerplantmatching fleet (fleet-ppm-v1).
// Output: public/grid/*.geojson, served as static files (no database, no API call).
// Run from apps/web: `node scripts/build-grid-layers.mjs`. Run it again when grid.json or fleet.json changes.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const VERSION = "grid-layers-v1";
const root = path.resolve(import.meta.dirname, "..");
const dataDir = path.resolve(root, "../api/app/infra/data");
const outDir = path.join(root, "public/grid");
const grid = JSON.parse(readFileSync(path.join(dataDir, "grid.json"), "utf8"));
const fleet = JSON.parse(readFileSync(path.join(dataDir, "fleet.json"), "utf8"));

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
for (const l of grid.lines) {
  const c0 = busById.get(l.b0)?.country;
  const c1 = busById.get(l.b1)?.country;
  if (c0 === SKIP_COUNTRY && c1 === SKIP_COUNTRY) continue;
  const coords = simplify(l.coords);
  if (coords.length < 2) continue;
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
      from: busById.get(l.b0)?.name ?? null,
      to: busById.get(l.b1)?.name ?? null,
      countries: [...new Set([c0, c1].filter(Boolean))].join("-"),
    },
  });
}

// HVDC links, named after the cable landings of the redispatch model (risk/redispatch.py CABLES).
const LANDINGS = [
  ["Nemo Link", 51.263, 3.211],
  ["BritNed", 51.957, 4.03],
  ["NorNed", 53.436, 6.835],
  ["NordLink", 53.92, 9.37],
  ["Baltic Cable", 53.895, 10.8],
  ["IFA", 50.93, 1.78],
  ["IFA2", 49.14, -0.23],
  ["COBRAcable", 53.43, 6.86],
  ["Kontek", 54.07, 12.1],
];
const km = (la1, lo1, la2, lo2) =>
  Math.hypot((la2 - la1) * 111, (lo2 - lo1) * 111 * Math.cos(((la1 + la2) / 2) * (Math.PI / 180)));
const hvdc = grid.links.map((l) => {
  const ends = [l.coords[0], l.coords[l.coords.length - 1]];
  let name = l.name === "HVDC BE-DE" ? "ALEGrO" : null;
  if (!name) {
    let best = 25;
    for (const [n, la, lo] of LANDINGS) {
      for (const [x, y] of ends) {
        const d = km(y, x, la, lo);
        if (d < best) {
          best = d;
          name = n;
        }
      }
    }
  }
  return {
    type: "Feature",
    geometry: { type: "LineString", coordinates: simplify(l.coords) },
    properties: {
      id: l.id,
      name: name ?? l.name ?? "HVDC link",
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
const substations = [...stations.values()].map((b) => ({
  type: "Feature",
  geometry: { type: "Point", coordinates: [r(b.lon), r(b.lat)] },
  properties: { id: b.id, name: b.name ?? null, kv: b.kv, country: b.country, uc: Boolean(b.uc) },
}));

// Plants (named units of the fleet).
const plants = fleet.units
  .filter((u) => u.country !== SKIP_COUNTRY && Number.isFinite(u.lat) && Number.isFinite(u.lon))
  .map((u) => ({
    type: "Feature",
    geometry: { type: "Point", coordinates: [r(u.lon), r(u.lat)] },
    properties: { name: u.name, fuel: u.group, mw: Math.round(u.mw), country: u.country },
  }))
  .sort((a, b) => b.properties.mw - a.properties.mw);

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
write("meta.json", {
  version: VERSION,
  grid: grid.version,
  fleet: fleet.version,
  built: grid.built,
  area: grid.area,
  skipped_country: SKIP_COUNTRY,
  counts: {
    lines: lines.length,
    hvdc: hvdc.length,
    substations: substations.length,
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
