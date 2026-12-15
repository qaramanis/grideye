// The extreme-weather forecast (wx-forecast-v1, docs/WEATHER_FORECAST.md): the calculation of the worker
// against the rules of the old app (apps/api/app/risk/weather_forecast.py). The blocks are hand-made in
// the shape of the Open-Meteo answers; the full parity check with real data is in the doc.
import { describe, expect, it } from "vitest";
import {
  buildForecast,
  dayProbs,
  floodProbs,
  memberDays,
  members,
  type OpenMeteoBlock,
  returnLevels,
} from "../src/weather/forecast";
import { POINTS, RIVERS } from "../src/weather/points";
import { classify, heatmapLevel, icingPct, roundHalfEven, wildfirePct } from "../src/weather/rules";

const DAY = "2026-12-12";
const NOW = new Date("2026-12-10T17:00:00Z");

/** One ensemble block: 24 hours of DAY, the same hourly values for each member except the gusts. */
function block(gusts: number[], extra: Partial<Record<string, number>> = {}): OpenMeteoBlock {
  const time = Array.from({ length: 24 }, (_, h) => `${DAY}T${String(h).padStart(2, "0")}:00`);
  const hourly: Record<string, (number | null)[] | string[]> = { time };
  gusts.forEach((gust, m) => {
    const suffix = m === 0 ? "" : `_member${String(m).padStart(2, "0")}`;
    hourly[`temperature_2m${suffix}`] = time.map(() => extra.temperature ?? 5);
    hourly[`relative_humidity_2m${suffix}`] = time.map(() => extra.humidity ?? 80);
    hourly[`wind_speed_10m${suffix}`] = time.map(() => 8);
    hourly[`wind_gusts_10m${suffix}`] = time.map((_, h) => (h === 12 ? gust : 10));
    hourly[`precipitation${suffix}`] = time.map(() => 0);
    hourly[`snowfall${suffix}`] = time.map(() => 0);
  });
  return { hourly };
}

describe("weather rules", () => {
  it("rounds a tie to the even number, as Python round()", () => {
    expect(roundHalfEven(64.5)).toBe(64);
    expect(roundHalfEven(65.5)).toBe(66);
    expect(roundHalfEven(2.25, 1)).toBe(2.2);
    expect(roundHalfEven(-10.46, 1)).toBe(-10.5);
  });

  it("gives the grid-hazards-v1 icing chance of one hour", () => {
    // -2 °C: base 30; RH 96: x 1.5; wind 6 m/s: x 1.1; precipitation: + 15 -> 64.5 -> 64.
    expect(icingPct(-2, 96, 6, 0.5)).toBe(64);
    expect(icingPct(0.5, 96, 6, 0)).toBeNull();
    expect(icingPct(-2, 70, 6, 0)).toBeNull();
    expect(icingPct(-0.5, 75, 0, 0)).toBe(8);
  });

  it("gives the fire-weather rule only when all three limits are met", () => {
    expect(wildfirePct(28, 30, 6)).toBe(25);
    expect(wildfirePct(34, 18, 11)).toBe(65);
    expect(wildfirePct(27.9, 20, 10)).toBeNull();
  });

  it("reads the level from part B of the rules heatmap", () => {
    const low = heatmapLevel(25, 1, "unconfirmed", 100);
    expect(low.level).toBe("Watch");
    expect(low.steps[0]?.rule).toBe(
      "Rules heatmap B: likelihood 25 (< 40), ICS 1, unconfirmed, 3-7 days",
    );
    expect(heatmapLevel(78, 2, "reported", 57.5).steps[0]?.rule).toContain(
      "confirmed or reported, 1-3 days",
    );
  });

  it("puts an item where the ensembles disagree into the noise", () => {
    const item = { kind: "storm" as const, label: "Storm gusts", day: DAY, pct: 85, ics: 3 };
    const disputed = classify({ ...item, validation: "disputed" }, NOW);
    expect(disputed.show).toBe("noise");
    expect(disputed.noiseReason).toBe("Inconsistent: the ensembles disagree (one is below 5 %)");
    const reported = classify({ ...item, validation: "reported" }, NOW);
    expect(reported.hoursToEvent).toBe(31);
    expect(reported.sop.ruleId).toBe("SOP-024");
    expect(reported.sop.firstActions.length).toBeGreaterThan(0);
  });
});

describe("weather forecast calculation", () => {
  it("reads the control run and the members of one variable", () => {
    const hourly = { wind: [1, 2], wind_member01: [3, 4], wind_member02: [null, null], windy: [5] };
    expect(members(hourly, "wind")).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });

  it("counts the members over the storm threshold on each day", () => {
    // 10 members: 6 reach 25 m/s, 2 of them reach 30 m/s.
    const probs = dayProbs(memberDays(block([26, 27, 31, 32, 25, 25.5, 20, 22, 24, 10])));
    const storm = probs.get(`storm|${DAY}`);
    expect(storm).toMatchObject({ members: 10, over: 6, pct: 60, severePct: 20 });
    expect(storm?.extreme).toBe(32);
    // 5 °C and RH 80 %: no icing, and the cold and heat values are there.
    expect(probs.get(`icing|${DAY}`)).toMatchObject({ over: 0, pct: 0 });
    expect(probs.get(`cold|${DAY}`)?.median).toBe(5);
  });

  it("needs at least 5 members for a probability", () => {
    expect(dayProbs(memberDays(block([30, 30, 30, 30]))).size).toBe(0);
  });

  it("builds one item per place and hazard, with the validation of the two ensembles", () => {
    const strong = block([26, 27, 31, 32, 25, 25.5, 20, 22, 24, 10]);
    const weak = block([
      26, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10, 10,
    ]);
    const agree = buildForecast({
      ensembles: { ecmwf_ifs025: [strong], icon_seamless: [strong] },
      rivers: null,
      previous: new Map(),
      now: NOW,
    });
    expect(agree.items).toHaveLength(1);
    expect(agree.items[0]).toMatchObject({
      key: `wx-storm-${POINTS[0]!.key}-20261212`,
      pct: 60,
      validation: "reported",
      agree: true,
      daysOver: [DAY],
    });
    expect(agree.coverage.rivers).toBe("not fetched");

    // ICON sees 1 of 23 members over the threshold (4 %): the ensembles disagree.
    const disputed = buildForecast({
      ensembles: { ecmwf_ifs025: [strong], icon_seamless: [weak] },
      rivers: null,
      previous: new Map(),
      now: NOW,
    });
    expect(disputed.items[0]).toMatchObject({ pct: 32, validation: "disputed", show: "noise" });

    // One ensemble only: unconfirmed, unless the previous run had the same place, hazard and day.
    const single = { ensembles: { ecmwf_ifs025: [strong] }, rivers: null, now: NOW };
    expect(buildForecast({ ...single, previous: new Map() }).items[0]?.validation).toBe(
      "unconfirmed",
    );
    const previous = new Map([[`${POINTS[0]!.key}|storm|${DAY}`, 40]]);
    expect(buildForecast({ ...single, previous }).items[0]?.validation).toBe("reported");
  });

  it("drops the days before today", () => {
    const result = buildForecast({
      ensembles: { ecmwf_ifs025: [block([30, 30, 30, 30, 30])] },
      rivers: null,
      previous: new Map(),
      now: new Date("2026-12-13T00:00:00Z"),
    });
    expect(result.items).toHaveLength(0);
  });

  it("gives river flood probabilities from the 2-year and 5-year floods", () => {
    const time: string[] = [];
    const discharge: number[] = [];
    for (let year = 1991; year <= 2020; year++) {
      time.push(`${year}-01-15`, `${year}-06-15`);
      discharge.push(100 + year - 1991, 50);
    }
    const levels = returnLevels({ daily: { time, river_discharge: discharge } });
    // Annual maxima 100 ... 129: median 114.5, 80th percentile (24th of 30) 123.
    expect(levels).toEqual({ q2: 114.5, q5: 123, years: 30, meanFlow: 82.2 });

    const days = ["2026-12-11", "2026-12-12", "2026-12-13"];
    const daily: Record<string, string[] | number[]> = { time: days };
    [90, 120, 125, 130, 100, 110].forEach((peak, m) => {
      const suffix = m === 0 ? "" : `_member${String(m).padStart(2, "0")}`;
      daily[`river_discharge${suffix}`] = [80, peak, 90];
    });
    const flood = floodProbs({ daily }, levels!);
    expect(flood).toMatchObject({ members: 6, over: 3, pct: 50, severePct: 33, day: "2026-12-12" });

    const result = buildForecast({
      ensembles: {},
      rivers: [{ forecast: { daily }, levels: levels! }],
      previous: new Map(),
      now: NOW,
    });
    expect(result.coverage.rivers).toBe(`1 of ${RIVERS.length} river points`);
    expect(result.items[0]).toMatchObject({
      kind: "river_flood",
      point: RIVERS[0]!.key,
      ics: 2,
      validation: "reported",
    });
  });
});
