// The settings of the map (TASKS.md T7.8).

/** The id of the map in `MapProvider`. */
export const MAP_ID = "gridMap";

/**
 * The first view of the map: the Elia Group area. Belgium with its North Sea zone (Princess
 * Elisabeth Island), and the 50Hertz control area in north-east Germany. [west, south, east,
 * north], in degrees (WGS 84).
 */
export const ELIA_GROUP_BOUNDS = [2.3, 49.4, 15.1, 55.0] as const;

/**
 * The basemap: the OpenFreeMap "positron" style (OpenMapTiles vector tiles, OpenStreetMap data).
 * It needs no API key. Its grey land and water keep the data layers and the palette readable.
 * The attribution control of the map shows the attribution of the style.
 */
export const BASEMAP_STYLE = "https://tiles.openfreemap.org/styles/positron";
