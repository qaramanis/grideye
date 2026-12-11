// Builds apps/worker/src/score/sites-data.ts: the Elia Group sites of the alert rule `alert-v1`.
// A site is a 220-380 kV AC substation in Belgium (Elia) or in the 50Hertz control area, from the
// PyPSA-Eur OSM network `grid-osm-v1` (ODbL). The grid data has no operator, so the area is the rule, as
// in the map build (apps/web/scripts/build-grid-layers.mjs, with the same state borders of Natural Earth).
// The HQs of Elia (Brussels) and 50Hertz (Berlin) are not in the list: Brussels and Berlin have
// substations of the list inside 50 km, which is the distance of the rule.
//
// Run: node apps/worker/scripts/build-sites.mjs
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const grid = JSON.parse(
  readFileSync(path.join(repo, "data/reference/topology/grid_osm_v1.json"), "utf8"),
);
const area = JSON.parse(
  readFileSync(path.join(repo, "apps/web/scripts/fifty-hertz-area.json"), "utf8"),
).polygons;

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

const in50Hertz = (lon, lat) =>
  area.some(
    ([outer, ...holes]) => inRing(lon, lat, outer) && !holes.some((hole) => inRing(lon, lat, hole)),
  );

/** One site for each station: the highest voltage of its buses. */
const stations = new Map();
for (const bus of grid.buses) {
  if (bus.dc || bus.uc || bus.symbol !== "Substation" || bus.kv < 220) continue;
  let tso = null;
  if (bus.country === "BE") tso = "elia";
  else if (bus.country === "DE" && in50Hertz(bus.lon, bus.lat)) tso = "50hertz";
  if (!tso) continue;
  const known = stations.get(bus.station);
  if (known && known.kv >= bus.kv) continue;
  stations.set(bus.station, { name: bus.name, tso, kv: bus.kv, lon: bus.lon, lat: bus.lat });
}

const sites = [...stations.entries()]
  .sort(([a], [b]) => a - b)
  .map(([, s]) => `  [${JSON.stringify(s.name)}, "${s.tso}", ${s.kv}, ${s.lon}, ${s.lat}],`);

const out = `// Made by apps/worker/scripts/build-sites.mjs from ${grid.version} (${grid.dataset}). Do not edit by hand.
// Licence: ${grid.license}. Attribution: ${grid.attribution}
// The Elia Group sites of the alert rule \`alert-v1\`: the 220-380 kV AC substations in Belgium (Elia) and
// in the 50Hertz control area. The grid data has no operator: the area is the rule.

export const SITES_ORIGIN = "${grid.version}";

/** [name, TSO, kV, longitude, latitude] */
export const SITES: readonly (readonly [string, "elia" | "50hertz", number, number, number])[] = [
${sites.join("\n")}
];
`;
writeFileSync(path.join(repo, "apps/worker/src/score/sites-data.ts"), out);
const count = (tso) => [...stations.values()].filter((s) => s.tso === tso).length;
console.log(
  `sites-data.ts: ${stations.size} sites (Elia ${count("elia")}, 50Hertz ${count("50hertz")})`,
);
