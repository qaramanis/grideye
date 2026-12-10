// Data sets for the dev-only test page of the scenario panel (page.tsx). "demo" is one stored run of the
// database, as GET /api/scenarios/runs/<id> and GET .../zonal gave it on 2026-12-10, with the input rows
// of its chat. "worst" is the same run with the longest real values of all 58 stored runs, and with the
// values that the engine schema allows but no stored run has yet (a boolean assumption, a missing hourly
// series, one opened border line, a delay of one month). "empty" and "one" test the empty states and the
// counts of 1. Each value of "worst" is real or allowed by the schema: it is not random text.
import type { Assumption, ScenarioRunResponse } from "@grideye/engine-client";
import type { ScenarioInputRow } from "@grideye/shared";
import type { GeneratedScenario } from "@/components/scenario-builder/scenario-panel";
import type { ScenarioRunAnswer, ZonalRunAnswer } from "@/lib/queries/scenarios";
import demoInputs from "./demo-inputs.json";
import demoRun from "./demo-run.json";
import demoZonal from "./demo-zonal.json";

export interface PanelFixture {
  scenario: GeneratedScenario;
  /** Its number in the chat (null: one scenario only). */
  number: number | null;
  zonal: ZonalRunAnswer;
}

type LoadFlow = NonNullable<ScenarioRunResponse["load_flow"]>;
type LineFlow = LoadFlow["largest_flow_changes"][number];

const clone = <T>(value: T): T => structuredClone(value);

const DEMO_ANSWER = demoRun as unknown as ScenarioRunAnswer;
const DEMO_ZONAL = demoZonal as unknown as ZonalRunAnswer;

const demo: PanelFixture = {
  scenario: {
    answer: DEMO_ANSWER,
    version: 1,
    inputs: demoInputs as ScenarioInputRow[],
  },
  number: null,
  zonal: DEMO_ZONAL,
};

// ─── Worst case ───────────────────────────────────────────────────────────────────────────────────

const LONG_LINE = "near Frankfurt (Oder) (60 km) - near Zielona Góra (14 km)";

function flow(
  id: number,
  name: string,
  kv: number | null,
  base: number,
  risk: number,
  out = false,
): LineFlow {
  return {
    id,
    name,
    kv,
    kind: "line",
    coords: [],
    countries: ["DE", "PL"],
    from_bus: 1,
    to_bus: 2,
    rating_mw: 1700,
    base_mw: base * 17,
    risk_mw: risk * 17,
    delta_mw: (risk - base) * 17,
    base_loading_pct: base,
    risk_loading_pct: risk,
    out_of_service: out,
  };
}

/** A run id that is not in the database, so that a click on "PDF report" stores nothing. */
const FAKE_RUN = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

function worstFixture(): PanelFixture {
  const answer = clone(DEMO_ANSWER);
  answer.runId = FAKE_RUN(1);
  const result = answer.result;
  result.title =
    "Physical attack on Drogenbos 380 kV substation: substation and DROGENBOS TGV lost for 1 week at high demand and low wind";
  result.headline = `${result.title}: 4 lines newly overloaded, about EUR 473.2m for Elia over 7 days, EUR 17m one-off grid capex, 29,509 MWh unserved.`;
  result.engines = [
    "dcflow-gridkit-v3",
    "weather-flow-v1",
    "zonal-pypsa-v1",
    "elia-cost-v3",
    "delay-cost-v1",
    "actions-v2",
  ];
  result.notes = [
    "Model estimate to compare scenarios. It is not a forecast of Elia's accounts.",
    "A price change stays, so its cost for Elia is for one year (grid-loss purchases). Redispatch at the new price is left out until the yearly redispatch volume of Elia has a source.",
  ];

  const { outputs } = result;
  outputs.overloaded_lines.value = [
    { id: 1, name: LONG_LINE, kv: 380, base_loading_pct: 98.2, loading_pct: 312.4, coords: [] },
    { id: 2, name: LONG_LINE, kv: 380, base_loading_pct: 97.9, loading_pct: 311.8, coords: [] },
    {
      id: 3,
      name: "near Mannheim (23 km) - near Mannheim (8 km)",
      kv: 220,
      base_loading_pct: 64,
      loading_pct: 140.2,
      coords: [],
    },
    {
      id: 4,
      name: "near Tihange (15 km) - near Liège (15 km)",
      kv: null,
      base_loading_pct: 88.5,
      loading_pct: 105.1,
      coords: [],
    },
  ];
  outputs.unserved_mwh.value = 29509.3;
  outputs.price_change_eur_mwh.value = { BE: 20.64, DE: 0.47, NL: 2.19, FR: -0.012, GB: 0 };
  outputs.price_change_eur_mwh.formula =
    "Average day-ahead price of the risk case minus the baseline, in the zonal market model (zonal-pypsa-v1) over 168 h: CO2 at 130 EUR/t";
  outputs.tariff_eur_mwh.value = 0.0123;
  outputs.elia_cost_eur.value = 473_212_000;
  outputs.elia_cost_eur.one_off_capex_eur = 17_000_000;
  outputs.elia_cost_eur.breakdown = [
    {
      item: "Redispatch",
      kind: "operating",
      unit: "EUR",
      value: 2_401_300,
      formula: "23,775 MWh above typical ratings (4 newly overloaded lines x 168 h) x 101 EUR/MWh",
      source:
        "German congestion management 2025: EUR 3,071m for 30,319 GWh (Bundesnetzagentur, provisional). Used until a Belgian value has a source.",
      url: "https://www.renewable-energy-industry.com/news/world/article-7332-grid-congestion-management-2025-power-grid-stable-costs-slightly-up-amid-strong-renewable-expansion",
    },
    {
      item: "Unserved energy at the value of lost load (Belgium)",
      kind: "operating",
      unit: "EUR",
      value: 442_662_000,
      formula: "29,509.3 MWh x 15,000 EUR/MWh",
      source:
        "https://transparency.entsoe.eu/content/static_content/Static%20content/web%20api/Guide.html",
      url: null,
    },
    {
      item: "Grid-loss purchases (26-70 kV)",
      kind: "operating",
      unit: "EUR",
      value: 28_148_700,
      formula:
        "57.1 MWh/h of grid losses (500 GWh/yr / 8,760 h) x the change of the Belgian day-ahead price in each hour of the market model (zonal-pypsa-v1), summed over 168 h",
      source:
        "ACER UIC indicators table, 4 July 2023. Search-engine extract of the ACER 2023 table, 2026-12-06 (the PDF was not opened)",
      url: "https://www.acer.europa.eu/sites/default/files/documents/Publications_annex/ACER_UIC_indicators_table.pdf",
    },
    {
      item: "Grid connection (one-off capex)",
      kind: "capex",
      unit: "EUR",
      value: 17_000_000,
      formula: "1 new GIS substation x EUR 17m (median of 8 assets)",
      source: "ACER UIC indicators table, 4 July 2023",
      url: null,
    },
    {
      item: "Tariff effect",
      kind: "tariff",
      unit: "EUR/MWh",
      value: 0.0123,
      formula: "annuity of EUR 17m / 80 TWh of Belgian offtake",
      source: "Elia tariff methodology 2024-2027",
      url: null,
    },
  ];
  result.delay_finance = {
    project_key: "princess_elisabeth_island",
    project_name: null,
    project_kind: "offshore_hub",
    delay_months: 1,
    npv_loss_m_eur: 0.4,
    capex_overrun_m_eur: 12.6,
    delay_carrying_m_eur: -0.2,
    baseline_npv_m_eur: 1240,
    unmitigated_npv_m_eur: 1239.6,
    mitigated_npv_m_eur: 1239.8,
    mitigation_benefit_cost_ratio: null,
    model_version: "delay-cost-v1",
    origin: "illustrative_screening_default",
  };
  result.sites = [
    {
      name: "Site near Doel (7 km)",
      substation: "near Doel (7 km)",
      kv: 380,
      mw: 500,
      drawn_mw: 500,
      country: "BE",
      lat: 51.3,
      lon: 4.26,
    },
    {
      name: "Site near Doel (7 km)",
      substation: "near Doel (7 km)",
      kv: 380,
      mw: 500,
      drawn_mw: 500,
      country: "BE",
      lat: 51.3,
      lon: 4.26,
    },
    {
      name: "Site near Mechelen (9 km)",
      substation: "near Mechelen (9 km)",
      kv: 380,
      mw: 1200,
      drawn_mw: 1187.5,
      country: "BE",
      lat: 51.03,
      lon: 4.48,
    },
  ];

  const lf = result.load_flow as LoadFlow;
  lf.baseline_overloaded_lines = 1;
  lf.generation_trip = {
    mw: 1000,
    country: "BE",
    reason: "1,000 MW lost at once",
    fcr_reference_mw: 3000,
    exceeds_reference_incident: false,
  };
  lf.interconnector_outage = {
    key: "BE-NL",
    name: "Belgium - Netherlands border",
    kind: "AC",
    countries: ["BE", "NL"],
    capacity_mw: null,
    lost_import_mw: -1234.5,
    import_source: "baseline flow on the border lines of the model",
    landing_substation: null,
    replaced_in_country_mw: 0,
    replaced_from_abroad_mw: 0,
    opened_lines: 1,
    frequency_event: false,
    model_version: "interconnector-outage-v1",
  };
  lf.unserved_range = {
    low_mw: 175.6,
    high_mw: 412.3,
    low_mwh: 29509.3,
    high_mwh: 69266.4,
    moved_by_backfeed_mw: 236.7,
  };
  if (lf.frequency) lf.frequency.cause = "loss of the import over Nemo Link";
  lf.redispatch_by_tso = [
    { tso: "Elia", mw: 141.5, mwh: 23775, eur: 2_401_300, eur_mwh: 101, lines: 2 },
    { tso: "50Hertz Transmission", mw: 70.2, mwh: 11794, eur: 1_191_200, eur_mwh: 101, lines: 1 },
    { tso: "TenneT TSO", mw: 12.4, mwh: 2083, eur: 210_400, eur_mwh: 101, lines: 1 },
  ];
  const branch = (id: number, name: string, kv: number | null) => ({
    id,
    name,
    kv,
    kind: "line" as const,
    coords: [],
    countries: ["BE"],
    from_bus: 1,
    to_bus: 2,
    rating_mw: 1700,
  });
  lf.open_branches = [
    branch(11, "near Zeebrugge (15 km) - Zeebrugge", 380),
    branch(12, "near Zeebrugge (15 km) - Zeebrugge", 380),
    branch(13, "near Dresden (34 km) - near Dresden (12 km)", 220),
    branch(14, LONG_LINE, 380),
    branch(15, "Drogenbos - near Brussels (4 km)", null),
    branch(16, "near Liège (16 km) - near Liège (11 km)", 220),
  ];
  lf.derated_lines = [
    {
      ...branch(21, "near Dresden (34 km) - near Dresden (12 km)", 220),
      remaining_rating_pct: 37.5,
    },
  ];
  lf.lost_substations = [
    { bus_id: 31, name: "near Dresden (12 km)", kv: 220, lat: 51, lon: 13.7 },
    { bus_id: 32, name: "Zeebrugge", kv: 380, lat: 51.3, lon: 3.2 },
  ];
  lf.lost_plants = ["HKW Dresden-Nossener Brücke", "DROGENBOS TGV"];
  lf.largest_flow_changes = [
    flow(41, LONG_LINE, 380, 98.2, 312.4),
    flow(42, "near Zeebrugge (15 km) - Zeebrugge", 380, 61, 0, true),
    flow(43, "near Zielona Góra (45 km) - near Zielona Góra (14 km)", 220, 12.5, 88.4),
    flow(44, "near Mannheim (23 km) - near Mannheim (8 km)", 220, 64, 140.2),
    flow(45, "near Tihange (15 km) - near Liège (15 km)", null, 88.5, 105.1),
    flow(46, "near Arlon (43 km) - near Tihange (15 km)", 220, 40, 108),
  ];
  lf.n1_watch = {
    threshold_pct: 70,
    lines_above: 182,
    baseline_lines_above: 171,
    new_lines: Array.from({ length: 12 }, (_, index) => ({
      ...flow(
        60 + index,
        `near Liège (${16 + index} km) - near Tihange (${9 + index} km)`,
        380,
        60,
        95 - index,
      ),
    })),
  } as LoadFlow["n1_watch"];
  lf.limitations = [
    "Plant positions come from the WRI list (data to 2021); capacities are calibrated to the 2026 fleet by country and fuel (fleet-calibration-v1), so closures such as Doel 1-3, Tihange 1-2 and the German nuclear exit are in the model, but new sites since 2021 sit at the positions of older plants of the same fuel.",
    "The base case is a stylised average hour, not the actual dispatch of today. Some baseline overloads are artefacts: compare the baseline with the risk case, not absolute values. A new overload counts only at 105 % or more, +5 points and +10 MW (materiality-v1).",
    ...lf.limitations,
  ];

  result.actions = {
    ...result.actions,
    gated: true,
    evidence_status: "unverified",
    actions: [
      {
        rank: 1,
        kind: "verify",
        action:
          "Verify the event first: it is UNVERIFIED. Get a second independent source or a field check from the asset owner.",
        owner: "Corporate Security",
        horizon: "now",
        horizon_label: "Now (within the hour)",
        eur_at_stake: null,
        eur_basis: "No engine value for this action.",
        why: ["Evidence status: unverified"],
        conditional: false,
      },
      {
        rank: 2,
        kind: "plan",
        action:
          "Prepare (do not execute yet): flag reinforcement in the connection study and offer a flexible (curtailable) connection until it is built; lines: near Arlon (43 km) - near Tihange (15 km) (220 kV, 108%), near Tihange (7 km) - near Liège (8 km) (220 kV, 102%).",
        owner: "National Control Centre",
        horizon: "24h",
        horizon_label: "Within 24 hours",
        eur_at_stake: 473_212_000,
        eur_basis:
          "Grid-loss purchases (26-70 kV): 57.1 MWh/h of grid losses (500 GWh/yr / 8,760 h) x the change of the Belgian day-ahead price in each hour of the market model (zonal-pypsa-v1), summed over 168 h",
        why: [
          "Day-ahead price change of the market model applied to the grid-loss purchases (about 500 GWh/yr) over the duration of the scenario",
          "4 lines newly overloaded",
        ],
        conditional: true,
      },
      {
        rank: 3,
        kind: "operate",
        action:
          "Prepare (do not execute yet): pre-arrange redispatch or a topology change to relieve near Liège (16 km) - near Liège (11 km) (220 kV, 140%), near Tihange (15 km) - near Liège (15 km) (220 kV, 139%) and 5 more.",
        owner: "Customer Connections",
        horizon: "weeks",
        horizon_label: "Within weeks",
        eur_at_stake: 2_401_300,
        eur_basis:
          "Reinforcement (one-off capex): 59 km of newly overloaded lines (straight line) x the unit cost for each km at their voltage (ACER median, 1 circuit)",
        why: ["4 lines newly overloaded"],
        conditional: true,
      },
    ],
  };

  const extra: Assumption[] = [
    {
      name: "overhead_line_cost_380_400_kv",
      value: 1.92,
      unit: "million EUR/km (median of 18 assets)",
      source: "ACER UIC indicators table, 4 July 2023",
    },
    {
      name: "load_allocation",
      value: "load-allocation-v1",
      unit: null,
      source:
        "Estimated load = the total load of the country, divided over its substations: 40% by population and 60% by population^1.15 (a proxy for economic activity) in the catchment of each substation (the nearest substation in the same country). Model estimate, not a measurement.",
    },
    {
      name: "load_shedding",
      value: true,
      unit: null,
      source: "freq-timeline-v1",
    },
    {
      name: "temperature_sensitivity",
      value: "BE 133, DE 667, NL 190, FR 2400",
      unit: "MW per degC colder",
      source: "weather-drive-v1",
    },
  ];
  result.assumptions = [...extra, ...result.assumptions];

  answer.inputs = {
    ...answer.inputs,
    event: {
      ...(answer.inputs.event ?? { point: "not_precise" }),
      heading:
        "Unidentified drones seen over the Drogenbos 380 kV substation and the DROGENBOS TGV gas plant south of Brussels, police investigate",
    },
  } as ScenarioRunAnswer["inputs"];

  const inputs: ScenarioInputRow[] = [
    {
      key: "duration_hours",
      label: "Duration",
      value: 168,
      unit: "h",
      source: "person's answer: 1 week (168 hours)",
    },
    {
      key: "conditions",
      label: "Conditions",
      value: "high demand",
      unit: null,
      source: "the hazard of the weather forecast item: cold spell (Act), 3 days from now",
    },
    { key: "disruption", label: "What fails", value: "line outage", unit: null, source: "default" },
    {
      key: "line_id",
      label: "Line",
      value: `${LONG_LINE} (380 kV)`,
      unit: null,
      source:
        "person's answer: the 380 kV line to Poland, the one nearest to the event; the second circuit of the same corridor stays in service, and the person wants the worst hour of the week",
    },
    {
      key: "capacity_reduction_pct",
      label: "Lost rating",
      value: 37.5,
      unit: "% of its rating",
      source: "person's answer: 37.5 %",
    },
    {
      key: "demand_factor",
      label: "Demand factor",
      value: 1.15,
      unit: "x the base load",
      source: "default: high demand",
    },
    {
      key: "wind_factor",
      label: "Wind factor",
      value: 0.05,
      unit: "x typical wind",
      source: "person's answer: almost no wind",
    },
    {
      key: "plant_name",
      label: "Plant",
      value: "HKW Dresden-Nossener Brücke",
      unit: null,
      source: "event: Moritzburg petition",
    },
    { key: "mw", label: "Lost generation", value: null, unit: "MW", source: "not asked" },
    { key: "country", label: "Country", value: "GB", unit: null, source: "default" },
  ];

  const zonal = clone(DEMO_ZONAL);
  const zonalResult = zonal.result?.result;
  if (zonalResult) {
    zonalResult.headline =
      "System cost +EUR 198.1 M over 168 h against the baseline; Belgian price +29.0 EUR/MWh on average; 3,455 MWh of demand cannot be served.";
    zonalResult.system_cost_change_eur = 198_100_000;
    // Optional in the engine schema: a solve without the hourly wind and solar series.
    for (const zone of zonalResult.risk.zones) {
      delete zone.hourly_wind_mw;
      delete zone.hourly_solar_mw;
    }
  }

  return { scenario: { answer, version: 2, inputs }, number: 3, zonal };
}

// ─── Empty and one ────────────────────────────────────────────────────────────────────────────────

function emptyFixture(): PanelFixture {
  const answer = clone(DEMO_ANSWER);
  answer.runId = FAKE_RUN(2);
  const result = answer.result;
  result.load_flow = null;
  result.sites = [];
  result.notes = [];
  result.assumptions = [];
  result.delay_finance = null;
  result.outputs.overloaded_lines.value = null;
  result.outputs.unserved_mwh.value = null;
  result.outputs.price_change_eur_mwh.value = null;
  result.outputs.tariff_eur_mwh.value = null;
  result.outputs.elia_cost_eur.value = null;
  result.outputs.elia_cost_eur.breakdown = [];
  result.actions = { ...result.actions, gated: false, actions: [] };
  return {
    scenario: { answer, version: 1, inputs: [] },
    number: null,
    zonal: { status: "none", zonalRunId: null, error: null, result: null },
  };
}

function oneFixture(): PanelFixture {
  const answer = clone(DEMO_ANSWER);
  answer.runId = FAKE_RUN(3);
  const result = answer.result;
  result.notes = [];
  result.assumptions = result.assumptions.slice(0, 1);
  const lf = result.load_flow as LoadFlow;
  lf.limitations = [];
  lf.baseline_overloaded_lines = 1;
  lf.n1_watch = {
    threshold_pct: 70,
    lines_above: 1,
    baseline_lines_above: 1,
    new_lines: [],
  } as LoadFlow["n1_watch"];
  result.outputs.overloaded_lines.value = [
    {
      id: 1,
      name: "near Mannheim (23 km) - near Mannheim (8 km)",
      kv: 220,
      base_loading_pct: 64,
      loading_pct: 140.2,
      coords: [],
    },
  ];
  result.actions = { ...result.actions, actions: result.actions.actions.slice(0, 1) };
  const zonal = clone(DEMO_ZONAL);
  const zonalResult = zonal.result?.result;
  if (zonalResult) zonalResult.changes = zonalResult.changes.slice(0, 1);
  return {
    scenario: { answer, version: 1, inputs: (demoInputs as ScenarioInputRow[]).slice(0, 1) },
    number: null,
    zonal,
  };
}

export const FIXTURES = {
  demo: () => demo,
  worst: worstFixture,
  empty: emptyFixture,
  one: oneFixture,
} as const;

export type FixtureName = keyof typeof FIXTURES;
