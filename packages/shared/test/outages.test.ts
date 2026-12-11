import { describe, expect, it } from "vitest";
import {
  matchOutagePlace,
  normalizeName,
  outageAssetOfPsrType,
  type OutagePlant,
  type OutageStation,
  parseCsv,
  parseCsvRows,
  parseEliaUnavailabilities,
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
  { name: "ZANDVLIET", lon: 4.28, lat: 51.36 },
];
const gen = (assetName: string, zone: string, fuel: string | null = null) =>
  matchOutagePlace(
    { kind: "generation", zone, assetName, fuel, locationText: null },
    PLANTS,
    STATIONS,
  );

describe("outage-match-v2", () => {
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

  it("gives no place to a line with only one known station", () => {
    const input = {
      kind: "transmission",
      zone: "BE",
      assetName: "AUBANGE - ACHENE 380.99",
      fuel: null,
      locationText: null,
    };
    // A line needs both ends. With no asset type (the rule of v1), one station is still a point.
    expect(matchOutagePlace({ ...input, asset: "line" }, PLANTS, STATIONS)).toMatchObject({
      method: "none",
      reason: "only one end of the line is a station of the Elia list",
    });
    expect(matchOutagePlace(input, PLANTS, STATIONS)).toMatchObject({
      method: "station_names",
      matched: ["ACHENE"],
      geometry: { type: "Point" },
    });
  });

  it("puts a transformer at its station", () => {
    const place = matchOutagePlace(
      {
        kind: "transmission",
        zone: "BE",
        assetName: "PST 1 - ZANDVLIET",
        fuel: null,
        locationText: null,
        asset: "transformer",
      },
      PLANTS,
      STATIONS,
    );
    expect(place).toMatchObject({
      method: "station_names",
      matched: ["ZANDVLIET"],
      geometry: { type: "Point", coordinates: [4.28, 51.36] },
    });
  });

  it("reads the asset of an ENTSO-E asset type code", () => {
    expect(outageAssetOfPsrType("B21")).toBe("line");
    expect(outageAssetOfPsrType("B22")).toBe("line");
    expect(outageAssetOfPsrType("B24")).toBe("transformer");
    expect(outageAssetOfPsrType("B23")).toBeNull();
    expect(outageAssetOfPsrType(null)).toBeNull();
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

// Rows in the form of Elia Open Data ods203 (data/reference/elia_grid_unavailabilities_ods203.json).
const eliaRow = (over: Record<string, unknown> = {}) => ({
  id: "bc586d1d-2867-4c1c-8f1c-1392ce92f6c4",
  startdatetime: "2026-12-01T06:30:00+00:00",
  enddatetime: "2026-12-18T14:30:00+00:00",
  assetlocation: "GRAMME - LIXHE 380.11",
  assettype: "Internal line",
  unavailabilitytype: "Planned",
  assetvoltage: 380,
  outagestatus: "Active",
  outagetype: "Day & night",
  asseteic: "22T-BE-IN-LI018R",
  assetname: "GRAMM380  11 LIXHE",
  outageborder: "Internal",
  outagereason: "ScheduledWorks",
  outagecomment: "ScheduledWorks",
  version: 1,
  lastupdated: "2026-11-25T13:56:35+00:00",
  ...over,
});

describe("Elia unavailabilities (ods203)", () => {
  it("reads a line inside Belgium", () => {
    expect(parseEliaUnavailabilities([eliaRow()])).toEqual([
      {
        key: "elia-ods203:bc586d1d-2867-4c1c-8f1c-1392ce92f6c4",
        revision: 1,
        status: "active",
        outageType: "planned",
        zoneTo: null,
        assetName: "GRAMME - LIXHE 380.11",
        assetCode: "GRAMM380  11 LIXHE",
        assetEic: "22T-BE-IN-LI018R",
        asset: "line",
        startAt: new Date("2026-12-01T06:30:00Z"),
        endAt: new Date("2026-12-18T14:30:00Z"),
        reasonCode: "ScheduledWorks",
        reasonText: "Scheduled works (Day & night)",
        changedAt: new Date("2026-11-25T13:56:35Z"),
      },
    ]);
  });

  it("keeps the newest version of a notice, in each order of the rows", () => {
    const active = eliaRow();
    const cancelled = eliaRow({
      version: 2,
      outagestatus: "Cancelled",
      lastupdated: "2026-12-01T10:52:00+00:00",
    });
    for (const rows of [
      [active, cancelled],
      [cancelled, active],
    ]) {
      expect(parseEliaUnavailabilities(rows)).toMatchObject([{ revision: 2, status: "cancelled" }]);
    }
  });

  it("reads a tie line, a transformer, a forced outage and a withdrawn notice", () => {
    const [tie, pst, withdrawn] = parseEliaUnavailabilities([
      eliaRow({
        id: "a",
        assetlocation: "ACHENE (B) - LONNY (FR) 380.19",
        assettype: "Tieline",
        outageborder: "France",
        unavailabilitytype: "Forced",
        outagereason: "NonScheduledWorks",
        outagetype: "Hourly",
      }),
      eliaRow({ id: "b", assetlocation: "PST 1 - ZANDVLIET", assettype: "Transformer PST" }),
      eliaRow({ id: "c", outagestatus: "Withdraw" }),
    ]);
    expect(tie).toMatchObject({
      zoneTo: "FR",
      asset: "line",
      outageType: "forced",
      reasonText: "Works that were not scheduled (Hourly)",
    });
    expect(pst).toMatchObject({ asset: "transformer", zoneTo: null });
    expect(withdrawn).toMatchObject({ status: "cancelled" });
  });

  it("makes one notice of the rows with no id for one asset and one time window", () => {
    const old = {
      id: null,
      version: null,
      startdatetime: "2025-09-15T06:00:00+00:00",
      enddatetime: "2025-09-19T15:00:00+00:00",
    };
    const notices = parseEliaUnavailabilities([
      eliaRow({ ...old, lastupdated: "2025-09-01T08:08:00+00:00" }),
      eliaRow({ ...old, outagestatus: "Cancelled", lastupdated: "2025-09-15T09:06:00+00:00" }),
      eliaRow({ ...old, enddatetime: "2025-09-20T15:00:00+00:00" }),
    ]);
    expect(notices).toHaveLength(2);
    expect(notices[0]).toMatchObject({
      key: "elia-ods203:22T-BE-IN-LI018R:2025-09-15T06:00:00+00:00:2025-09-19T15:00:00+00:00",
      revision: 0,
      status: "cancelled",
    });
  });

  it("refuses a file that is not ods203", () => {
    expect(() => parseEliaUnavailabilities([{ id: "x" }])).toThrow();
    expect(() => parseEliaUnavailabilities({ rows: [] })).toThrow();
  });
});
