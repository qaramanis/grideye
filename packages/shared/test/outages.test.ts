import { describe, expect, it } from "vitest";
import {
  matchOutagePlace,
  normalizeName,
  type OutagePlant,
  type OutageStation,
  parseCsv,
  parseCsvRows,
} from "../src/index";

describe("CSV reader", () => {
  it("reads quoted fields with commas, doubled quotes and line breaks", () => {
    const text = 'a,b,c\n1,"x, y","say ""hi"""\n2,"two\nlines",\n';
    expect(parseCsvRows(text)).toEqual([
      ["a", "b", "c"],
      ["1", "x, y", 'say "hi"'],
      ["2", "two\nlines", ""],
    ]);
    expect(parseCsv(text)[1]).toEqual({ a: "2", b: "two\nlines", c: "" });
  });

  it("reads CRLF line ends and a byte order mark", () => {
    expect(parseCsv("﻿k,v\r\nx,1\r\n")).toEqual([{ k: "x", v: "1" }]);
  });

  it("refuses a row with a wrong field count and an open quote", () => {
    expect(() => parseCsv("a,b\n1\n")).toThrow(/row 2/);
    expect(() => parseCsvRows('a,"b\n')).toThrow(/no end/);
  });
});

// Real names from the ENTSO-E snapshot of 2026-12-10 and the plant layer of the map.
const plant = (name: string, country: string, fuel: string, mw: number): OutagePlant => ({
  name,
  country,
  fuel,
  mw,
  lon: mw / 1000,
  lat: 50,
});
const PLANTS: OutagePlant[] = [
  plant("Gravelines 1", "FR", "nuclear", 951),
  plant("Gravelines 5", "FR", "nuclear", 950),
  plant("Saint Laurent B 1", "FR", "nuclear", 915),
  plant("Gud West", "DE", "gas", 400),
  plant("Cuno Herdecke Bhkw", "DE", "gas", 417),
  plant("Niederaussem", "DE", "coal", 3109),
  plant("Hollandse Kust Zuid Wind Farm", "NL", "wind_offshore", 1520),
  plant("Neurath", "DE", "coal", 4211),
  plant("Croix De Metz Toul", "FR", "gas", 413),
  plant("Provence", "FR", "biomass", 150),
];
const STATIONS: OutageStation[] = [
  { name: "ACHENE", lon: 5.06, lat: 50.26 },
  { name: "LONNY", lon: 4.82, lat: 49.67 },
  { name: "VAN EYCK", lon: 5.7, lat: 51.1 },
];
const gen = (assetName: string, zone: string, fuel: string | null = null) =>
  matchOutagePlace(
    { kind: "generation", zone, assetName, fuel, locationText: null },
    PLANTS,
    STATIONS,
  );

describe("outage-match-v1", () => {
  it("normalizes accents, ß and punctuation", () => {
    expect(normalizeName("KW Jänschwalde Block-C")).toBe("kw janschwalde block c");
    expect(normalizeName("Niederaußem H")).toBe("niederaussem h");
  });

  it("finds the plant of a unit, with the same unit number first", () => {
    const place = gen("GRAVELINES 5", "FR");
    expect(place.method).toBe("plant_name");
    if (place.method !== "none") expect(place.matched).toEqual(["Gravelines 5"]);
    expect(gen("Niederaußem H", "DE")).toMatchObject({ matched: ["Niederaussem"] });
    expect(gen("HERDECKE_H6", "DE")).toMatchObject({ matched: ["Cuno Herdecke Bhkw"] });
  });

  it("does not match on generic words, directions or another country", () => {
    // "West" and "Saint" say nothing about the place.
    expect(gen("Amrumbank West", "DE").method).toBe("none");
    expect(gen("SAINT AVOLD 7", "FR").method).toBe("none");
    // Two different directions are two wind farms.
    expect(gen("Hollandse Kust West VI", "NL").method).toBe("none");
    expect(gen("Neurath F", "NL").method).toBe("none");
  });

  it("does not match a unit to a plant of another fuel family", () => {
    // A hydro dam is not a gas plant; coal and biomass units of one site are the same place.
    expect(gen("SAINTE CROIX", "FR", "hydro").method).toBe("none");
    expect(gen("PROVENCE 5", "FR", "coal")).toMatchObject({ matched: ["Provence"] });
  });

  it("draws a line between the two stations of a transmission outage", () => {
    const place = matchOutagePlace(
      {
        kind: "transmission",
        zone: "FR",
        assetName: "ACHEN380  19 LONNY",
        fuel: "link",
        locationText: "ACHENE (B) - LONNY (FR) 380.19",
      },
      PLANTS,
      STATIONS,
    );
    expect(place).toMatchObject({
      method: "station_names",
      matched: ["ACHENE", "LONNY"],
      geometry: { type: "LineString" },
    });
  });

  it("gives no place to a line with no known station", () => {
    const place = matchOutagePlace(
      {
        kind: "transmission",
        zone: "DE",
        assetName: "Weitmar West",
        fuel: "link",
        locationText: "Eiberg; Hattingen",
      },
      PLANTS,
      STATIONS,
    );
    expect(place.method).toBe("none");
  });
});
