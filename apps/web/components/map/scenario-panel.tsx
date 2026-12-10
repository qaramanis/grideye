"use client";

// The panel of a simulation on the live map (`map-scenario-v4`): the column at the right. Its head says
// what plays and that it is model output. Its body is the chapter of the playhead: first what the
// chapter is, then its facts as rows of a name and a value. A row with a mark at its left is also the
// legend of that mark on the map. The last chapter gives the result and the ranked actions of the
// engine (`actions-v2`): the owning team, the time horizon, the euros at stake and the evidence gate.
// The panel shows the numbers of the engine. It calculates no grid value.
// Plain text: no badges, no meters, no stat tiles (CLAUDE.md §10).
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { useMap } from "react-map-gl/maplibre";
import { ReportButton } from "@/components/scenario-builder/report-button";
import { type PlaybackClock, usePlayback } from "./playback";
import { FrequencyChart, PriceChart } from "./scenario-charts";
import {
  conditionsLabel,
  countryTitle,
  durationLabel,
  formatCount,
  formatEur,
  formatEurAmount,
  formatMw,
  formatMwChange,
  formatMwh,
  formatPct,
  plural,
} from "./scenario-format";
import {
  type ChapterId,
  chapterIndexAt,
  marketHourAt,
  progressIn,
  type SimLine,
  type SimulationScenario,
} from "./scenario-model";

type Point = [number, number];

// ─── Parts ──────────────────────────────────────────────────────────────────────────────────────

/** The mark of a row: the same shape and colour as on the map. */
type MarkKind =
  | "line-blue"
  | "line-quiet"
  | "line-grey"
  | "line-orange"
  | "line-red"
  | "line-out"
  | "dot-lost"
  | "dot-cut"
  | "square"
  | "square-hollow"
  | "link";

function Mark({ kind }: { kind: MarkKind }) {
  const line: Partial<Record<MarkKind, string>> = {
    "line-blue": "bg-map-grid h-[3px]",
    "line-quiet": "bg-map-grid-minor h-0.5",
    "line-grey": "bg-map-partner h-0.5",
    "line-orange": "bg-warning h-[3px]",
    "line-red": "bg-critical h-[3px]",
    link: "bg-model h-[3px]",
  };
  let shape: ReactNode;
  if (kind in line) shape = <span className={`w-4 rounded-full ${line[kind]}`} />;
  else if (kind === "line-out") {
    shape = (
      <span className="flex w-4 gap-[3px]">
        <span className="h-[3px] flex-1 bg-critical" />
        <span className="h-[3px] flex-1 bg-critical" />
        <span className="h-[3px] flex-1 bg-critical" />
      </span>
    );
  } else if (kind === "dot-lost") {
    shape = (
      <span className="size-2.5 rounded-full border-[1.5px] border-map-act-edge bg-critical" />
    );
  } else if (kind === "dot-cut") {
    shape = <span className="size-2.5 rounded-full border-2 border-warning bg-card" />;
  } else if (kind === "square") shape = <span className="size-2.5 bg-map-plant" />;
  else shape = <span className="size-2.5 border-2 border-map-plant bg-card" />;
  return (
    <span aria-hidden="true" className="grid w-4 shrink-0 place-items-center">
      {shape}
    </span>
  );
}

function Rows({ children }: { children: ReactNode }) {
  return <dl className="divide-y divide-border border-y border-border text-xs">{children}</dl>;
}

function Row({
  label,
  value,
  mark,
  hint,
}: {
  label: string;
  value: ReactNode;
  mark?: MarkKind;
  /** The definition of the value: the tooltip of the row. */
  hint?: string;
}) {
  return (
    <div title={hint} className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className="flex min-w-0 items-center gap-2 text-muted-foreground">
        {mark ? <Mark kind={mark} /> : null}
        <span>{label}</span>
      </dt>
      <dd className="min-w-0 text-right text-foreground tabular-nums">{value}</dd>
    </div>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <h4 className="mt-4 mb-1.5 text-xs font-semibold text-foreground">{children}</h4>;
}

function Note({ children }: { children: ReactNode }) {
  return <p className="mt-2 text-[11px] leading-snug text-muted-foreground">{children}</p>;
}

/** A list of lines. A click on a line moves the map to it. */
function LineList({
  lines,
  value,
  onShow,
}: {
  lines: SimLine[];
  value: (line: SimLine) => string;
  onShow: (point: Point) => void;
}) {
  return (
    <ul className="divide-y divide-border border-y border-border text-xs">
      {lines.map((line) => (
        <li key={line.key}>
          <button
            type="button"
            onClick={() => onShow(line.mid)}
            title={`${line.name}. Show this line on the map.`}
            className="-mx-1.5 flex w-[calc(100%+0.75rem)] cursor-pointer items-baseline justify-between gap-3 rounded px-1.5 py-1.5 text-left hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Mark
                kind={
                  line.state === "out"
                    ? "line-out"
                    : line.state === "overload"
                      ? "line-red"
                      : line.state === "none"
                        ? "line-blue"
                        : "line-orange"
                }
              />
              <span className="truncate text-foreground-soft">{shortName(line.name)}</span>
            </span>
            <span className="shrink-0 text-foreground tabular-nums">{value(line)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The name of a line for a list: "near Liège (35 km) - near Tihange (9 km)" becomes "Liège – Tihange".
 * The grid model names a substation by the nearest town. The full name is the tooltip of the row.
 */
function shortName(name: string): string {
  const ends = name.split(" - ").map((end) => end.replace(/^near /, ""));
  const towns = ends.map((end) => end.replace(/ \(\d+ km\)$/, ""));
  // Two ends near the same town keep their distances: the town alone does not tell them apart.
  return (new Set(towns).size === towns.length ? towns : ends).join(" – ");
}

const pctChange = (line: SimLine) => `${formatPct(line.basePct)} → ${formatPct(line.riskPct)}`;
const mwChange = (line: SimLine) =>
  `${formatCount(Math.abs(line.baseMw))} → ${formatMw(Math.abs(line.riskMw))}`;

// ─── Chapters ───────────────────────────────────────────────────────────────────────────────────

function Before({ scenario }: { scenario: SimulationScenario }) {
  const flow = scenario.result.load_flow;
  const spec = scenario.result.spec;
  return (
    <>
      <Rows>
        <Row label={scenario.asset.kindLabel} value={scenario.asset.name} />
        <Row
          label="Conditions"
          value={flow?.weather ? "Weather forecast" : conditionsLabel(spec.conditions)}
          hint={
            flow?.weather ??
            "The conditions of the scenario set the wind, the sun and the demand of the model."
          }
        />
        <Row label="Duration" value={durationLabel(spec.duration_hours)} />
      </Rows>
      {flow ? (
        <>
          <Heading>On the map</Heading>
          <Rows>
            <Row
              mark="line-blue"
              label="Line of this scenario"
              value={formatCount(scenario.story.length)}
              hint="A line that the event takes away, puts over a limit, or whose flow changes the most. The white dashes move in the direction of the power flow."
            />
            {scenario.fullGrid ? (
              <>
                <Row
                  mark="line-quiet"
                  label="Elia Group grid, 220-380 kV"
                  value={formatCount(
                    scenario.lines.filter((line) => line.group && !line.story).length,
                  )}
                  hint="The lines of the grid model with one end in Belgium or in the 50Hertz area."
                />
                <Row
                  mark="line-grey"
                  label="Other operators"
                  value={formatCount(
                    scenario.lines.filter((line) => !line.group && !line.story).length,
                  )}
                />
              </>
            ) : null}
          </Rows>
          {scenario.fieldReason ? (
            <Note>The map shows only the lines of the stored run: {scenario.fieldReason}</Note>
          ) : null}
        </>
      ) : (
        <Note>
          This scenario type has no load flow, so the map shows no line flows.
          {scenario.market ? " The map shows the market model of the scenario." : ""}
        </Note>
      )}
    </>
  );
}

function Event({ scenario }: { scenario: SimulationScenario }) {
  const { counts, cutOff, result } = scenario;
  const flow = result.load_flow;
  const lostPlants = scenario.plants.filter((plant) => plant.lost);
  const lostSubstations = new Set(cutOff.filter((item) => item.lost).map((item) => item.name));
  const cutSubstations = new Set(
    cutOff.filter((item) => !item.lost && !lostSubstations.has(item.name)).map((item) => item.name),
  );
  const link = flow?.interconnector_outage;
  return (
    <>
      <Rows>
        <Row label={scenario.asset.kindLabel} value={scenario.asset.name} />
        <Row label="Effect" value={scenario.asset.what} />
        {counts.linesOut > 0 ? (
          <Row mark="line-out" label="Lines out of service" value={formatCount(counts.linesOut)} />
        ) : null}
        {counts.derated > 0 ? (
          <Row
            mark="line-orange"
            label="Lines with a reduced rating"
            value={formatCount(counts.derated)}
          />
        ) : null}
        {lostSubstations.size > 0 ? (
          <Row
            mark="dot-lost"
            label="Substations out of service"
            value={[...lostSubstations].join(", ")}
          />
        ) : null}
        {cutSubstations.size > 0 ? (
          <Row
            mark="dot-cut"
            label="Substations cut off"
            value={formatCount(cutSubstations.size)}
            hint="Substations with no path left to the 220-380 kV grid of the model."
          />
        ) : null}
        {lostPlants.length > 0 ? (
          <Row
            mark="square-hollow"
            label="Plants out of service"
            value={lostPlants.map((plant) => plant.name).join(", ")}
          />
        ) : null}
        {flow?.generation_trip ? (
          <Row label="Generation lost" value={formatMw(flow.generation_trip.mw)} />
        ) : null}
        {link ? (
          <Row
            label={link.lost_import_mw < 0 ? "Export lost" : "Import lost"}
            value={formatMw(Math.abs(link.lost_import_mw))}
          />
        ) : null}
        {scenario.sites.map((site) => (
          <Row key={site.name} label={`New load at ${site.substation}`} value={formatMw(site.mw)} />
        ))}
      </Rows>

      {counts.cutOffMw > 0 ? (
        <>
          <Heading>Load behind the event</Heading>
          <Rows>
            <Row
              label="Cut off from 220-380 kV"
              value={formatMw(counts.cutOffMw)}
              hint="The load of the substations that the event cuts off from the grid of the model."
            />
            <Row
              label="Fed again at 150 or 70 kV"
              value={formatMw(counts.backfedMw)}
              hint="The lower voltage grids are not in the model. The rule backfeed-v1 gives the share that they can take."
            />
            <Row label="Not served" value={formatMw(counts.unservedMw)} />
          </Rows>
        </>
      ) : null}
      {flow?.generation_trip ? <Note>{flow.generation_trip.reason}.</Note> : null}
    </>
  );
}

function Frequency({ scenario, clock }: { scenario: SimulationScenario; clock: PlaybackClock }) {
  const frequency = scenario.result.load_flow?.frequency;
  if (!frequency) return null;
  const trip = scenario.result.load_flow?.generation_trip;
  return (
    <>
      <FrequencyChart
        timeline={frequency.timeline}
        nadirHz={frequency.nadir_hz}
        nadirAtS={frequency.nadir_at_s}
        clock={clock}
        progress={(t) => progressIn(scenario, "frequency", t)}
      />
      <div className="mt-3" />
      <Rows>
        <Row label="Power lost at once" value={formatMw(frequency.loss_mw)} />
        <Row
          label="Lowest frequency"
          value={`${frequency.nadir_hz.toFixed(3)} Hz after ${Math.round(frequency.nadir_at_s)} s`}
          hint="The lowest point of the modelled frequency of the Continental Europe synchronous area."
        />
        <Row
          label="First rate of change"
          value={`${frequency.rocof_hz_s.toFixed(3)} Hz/s`}
          hint="The rate of change of the frequency at the moment of the loss."
        />
        {trip ? (
          <Row
            label="Reference incident"
            value={`${formatMw(trip.fcr_reference_mw)}${trip.exceeds_reference_incident ? " · exceeded" : ""}`}
            hint="The loss that the frequency containment reserve of Continental Europe is sized for."
          />
        ) : null}
        <Row
          label="Automatic load shedding"
          value={frequency.load_shedding ? "Starts (49.0 Hz reached)" : "No (above 49.0 Hz)"}
        />
      </Rows>
      <Note>
        One machine for all of Continental Europe (freq-timeline-v1, system inertia{" "}
        {frequency.system_inertia_h_s.toFixed(1)} s). The time axis is a square-root scale.
      </Note>
    </>
  );
}

function Flows({
  scenario,
  onShow,
}: {
  scenario: SimulationScenario;
  onShow: (point: Point) => void;
}) {
  const { counts, story, result } = scenario;
  const flow = result.load_flow;
  const overloads = story.filter((line) => line.state === "overload");
  const watch = story.filter((line) => line.state === "watch" || line.state === "derated");
  const moved = story
    .filter((line) => line.state === "none")
    .sort((a, b) => Math.abs(b.riskMw - b.baseMw) - Math.abs(a.riskMw - a.baseMw));
  const plants = scenario.plants.filter((plant) => !plant.lost && plant.deltaMw > 0);
  const redispatch = (flow?.redispatch_by_tso ?? []).filter((row) => row.mw > 0);
  const up =
    scenario.field?.countries.filter((row) => row.up_mw > 0 || row.extra_import_mw > 0) ?? [];
  return (
    <>
      <Rows>
        <Row
          mark="line-red"
          label="Lines above their rating, new"
          value={formatCount(counts.newOverloads)}
          hint="Lines above 100 % of their typical rating in the risk case that were not above it in the baseline, with a material increase (materiality-v1)."
        />
        <Row
          mark="line-orange"
          label="Lines to watch, new"
          value={formatCount(counts.newWatch)}
          hint="Lines above 70 % of their rating in the risk case that were not above it in the baseline: a second failure can put them over the rating (N-1 watch, grid-risk-v1)."
        />
        <Row
          mark="line-blue"
          label="Lines with a material flow change"
          value={formatCount(moved.length)}
        />
      </Rows>

      {overloads.length > 0 ? (
        <>
          <Heading>Above their rating</Heading>
          <LineList lines={overloads.slice(0, 6)} value={pctChange} onShow={onShow} />
        </>
      ) : null}
      {watch.length > 0 ? (
        <>
          <Heading>To watch</Heading>
          <LineList lines={watch.slice(0, 5)} value={pctChange} onShow={onShow} />
        </>
      ) : null}
      {moved.length > 0 ? (
        <>
          <Heading>Largest flow changes · MW</Heading>
          <LineList
            lines={moved.slice(0, overloads.length + watch.length > 0 ? 3 : 5)}
            value={mwChange}
            onShow={onShow}
          />
        </>
      ) : null}

      {plants.length > 0 || up.length > 0 ? (
        <>
          <Heading>
            {result.type === "large_load"
              ? "What supplies the new load"
              : "What replaces the lost power"}
          </Heading>
          <Rows>
            {plants.slice(0, 4).map((plant) => (
              <Row
                key={`${plant.name}:${plant.point[0]}`}
                mark="square"
                label={`${plant.name} · ${plant.fuel}`}
                value={formatMwChange(plant.deltaMw)}
              />
            ))}
            {up
              .filter((row) => row.extra_import_mw > 0)
              .map((row) => (
                <Row
                  key={row.country}
                  label={`More import, ${countryTitle(row.country)}`}
                  value={formatMwChange(row.extra_import_mw)}
                />
              ))}
          </Rows>
        </>
      ) : null}

      {redispatch.length > 0 ? (
        <>
          <Heading>Redispatch to clear the overloads</Heading>
          <Rows>
            {redispatch.map((row) => (
              <Row
                key={row.tso}
                label={row.tso}
                value={`${formatMw(row.mw)} · ${formatEurAmount(row.eur)}`}
                hint={`${formatCount(row.lines)} ${plural(row.lines, "line")}, ${formatMwh(row.mwh)} over the scenario, at ${formatEur(row.eur_mwh)}/MWh.`}
              />
            ))}
          </Rows>
        </>
      ) : null}
      <Note>
        One average hour of the risk case against the baseline. Loading is the flow in % of the
        typical rating of the voltage level.
      </Note>
    </>
  );
}

function Market({ scenario, clock }: { scenario: SimulationScenario; clock: PlaybackClock }) {
  const market = scenario.market;
  const hour = usePlayback(clock, (c) => marketHourAt(scenario, c.t) ?? -1);
  if (!market) return null;
  const priced = market.zones.find((zone) => zone.basePrice && zone.riskPrice);
  return (
    <>
      {priced?.basePrice && priced.riskPrice ? (
        <PriceChart
          zoneName={countryTitle(priced.zone)}
          base={priced.basePrice}
          risk={priced.riskPrice}
          times={market.times}
          hour={hour >= 0 ? hour : null}
        />
      ) : null}
      <Heading>Mean change over {durationLabel(market.hours)}</Heading>
      <Rows>
        {market.changes.map((change) => (
          <Row
            key={change.zone}
            label={countryTitle(change.zone)}
            value={`${change.priceChange >= 0 ? "+" : "−"}${formatEur(Math.abs(change.priceChange)).replace("EUR ", "")} EUR/MWh`}
            hint={`Net import change: ${formatMwh(change.importChangeMwh)}. Energy not served: ${formatMwh(change.unservedMwh)}.`}
          />
        ))}
        <Row
          label="System cost"
          value={`${market.systemCostChangeEur >= 0 ? "+" : "−"}${formatEurAmount(Math.abs(market.systemCostChangeEur))}`}
          hint="The change of the total cost of generation of the model over the hours of the scenario. It is not a cost for Elia."
        />
        {market.unservedMwh > 0 ? (
          <Row label="Energy not served" value={formatMwh(market.unservedMwh)} />
        ) : null}
      </Rows>
      <Heading>On the map</Heading>
      <Rows>
        <Row
          mark="link"
          label="Border of the market model"
          value={formatCount(market.links.length)}
          hint="One link for each border between two zones. Its width is the flow of the hour, and its dashes move in the direction of the flow."
        />
      </Rows>
      <Note>
        Zonal market model {market.modelVersion}: one node for each country, solved for each hour.
        {market.weather ? ` Weather: ${market.weather}.` : ""}
      </Note>
    </>
  );
}

function Result({ scenario }: { scenario: SimulationScenario }) {
  const { result, counts, stored, market } = scenario;
  const flow = result.load_flow;
  const cost = result.outputs.elia_cost_eur;
  // The flow field of a newer engine can give other counts than the stored run. This chapter is the
  // stored run; the note below says what the map shows.
  const differs =
    scenario.fieldEngine !== null &&
    (stored.newOverloads !== counts.newOverloads ||
      (stored.newWatch !== null && stored.newWatch !== counts.newWatch));
  const { actions } = result;
  const be = market?.changes.find((change) => change.zone === "BE");
  const range = flow?.unserved_range;
  return (
    <>
      <p className="text-sm leading-relaxed text-pretty text-foreground">{result.headline}</p>
      <div className="mt-3" />
      <Rows>
        {flow ? (
          <>
            <Row label="Lines above their rating, new" value={formatCount(stored.newOverloads)} />
            {stored.newWatch !== null ? (
              <Row label="Lines to watch, new" value={formatCount(stored.newWatch)} />
            ) : null}
            <Row
              label="Load not served"
              value={
                range && range.high_mw > range.low_mw
                  ? `${formatCount(range.low_mw)} to ${formatMw(range.high_mw)}`
                  : formatMw(counts.unservedMw)
              }
              hint="The low value is with the backfeed of the 150 and 70 kV grids, the high value is without it."
            />
          </>
        ) : null}
        {flow?.frequency ? (
          <Row label="Lowest frequency" value={`${flow.frequency.nadir_hz.toFixed(3)} Hz`} />
        ) : null}
        {be ? (
          <Row
            label="Price in Belgium, mean"
            value={`${be.priceChange >= 0 ? "+" : "−"}${formatEur(Math.abs(be.priceChange)).replace("EUR ", "")} EUR/MWh`}
          />
        ) : null}
        {cost.value !== null ? (
          <Row
            label="Operating cost for Elia"
            value={formatEurAmount(cost.value)}
            hint={`${cost.definition} Period: ${durationLabel(cost.period_hours)}.`}
          />
        ) : null}
        {cost.one_off_capex_eur ? (
          <Row label="One-off capex" value={formatEurAmount(cost.one_off_capex_eur)} />
        ) : null}
        {result.delay_finance ? (
          <Row
            label="NPV loss of the delay"
            value={`EUR ${formatCount(result.delay_finance.npv_loss_m_eur)} m`}
          />
        ) : null}
      </Rows>
      {differs ? (
        <Note>
          This is the stored run of {result.engine_version}. The map shows the same case calculated
          again with {scenario.fieldEngine}: {formatCount(counts.newOverloads)}{" "}
          {plural(counts.newOverloads, "line")} above the rating and {formatCount(counts.newWatch)}{" "}
          to watch.
        </Note>
      ) : null}

      <Heading>Actions, ranked</Heading>
      <ol className="divide-y divide-border border-y border-border">
        {actions.actions.map((action) => (
          <li key={action.rank} className="flex gap-2.5 py-2">
            <span className="w-3 shrink-0 text-xs text-muted-foreground tabular-nums">
              {action.rank}
            </span>
            <div className="min-w-0">
              <p className="text-xs leading-snug text-pretty text-foreground">{action.action}</p>
              <p className="mt-1 text-[11px] leading-snug text-muted-foreground">
                {action.owner} · {action.horizon_label}
                {action.eur_at_stake !== null
                  ? ` · ${formatEurAmount(action.eur_at_stake)} at stake`
                  : ""}
              </p>
            </div>
          </li>
        ))}
      </ol>
      <Note>
        {actions.gated
          ? `Evidence gate: the event is ${actions.evidence_status ?? "not confirmed"}, so each action starts with a check of the report. `
          : actions.evidence_status
            ? `Evidence of the event: ${actions.evidence_status}. `
            : ""}
        Screening advice from fixed rules ({actions.model_version}) on the engine outputs. It is not
        an operating instruction.
      </Note>
      <div className="mt-3">
        <ReportButton runId={scenario.id} disabled={false} />
      </div>
    </>
  );
}

// ─── The panel ──────────────────────────────────────────────────────────────────────────────────

const SHELL =
  "pointer-events-auto absolute top-3 right-3 bottom-3 z-20 flex w-(--sim-panel-w) flex-col overflow-hidden rounded-lg border border-border-strong bg-card text-card-foreground shadow-sm max-md:hidden";

function ExitButton({ onExit }: { onExit: () => void }) {
  return (
    <button
      type="button"
      onClick={onExit}
      aria-label="End the simulation"
      title="End the simulation"
      className="-mt-1 -mr-1 shrink-0 cursor-pointer rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <X className="size-3.5" />
    </button>
  );
}

/** The panel while the simulation has no data yet, or when its run did not load. */
export function ScenarioPanelState({
  title,
  state,
  error,
  onExit,
}: {
  title: string | null;
  state: "loading" | "error";
  error: Error | null;
  onExit: () => void;
}) {
  return (
    <aside aria-label="Simulation" className={SHELL}>
      <header className="flex items-start justify-between gap-3 border-b border-border p-3.5">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">Simulation</p>
          <h2 className="mt-0.5 text-sm leading-snug font-semibold text-pretty">
            {title ?? "Scenario"}
          </h2>
        </div>
        <ExitButton onExit={onExit} />
      </header>
      <div className="p-3.5 text-xs">
        {state === "loading" ? (
          <p className="text-shimmer">The engine calculates the flow of each line…</p>
        ) : (
          <>
            <p className="flex items-center gap-1.5 text-foreground">
              <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-critical" />
              The scenario did not load.
            </p>
            <p className="mt-1 text-muted-foreground">
              {error?.message ?? "Choose another scenario, or try again later."}
            </p>
          </>
        )}
      </div>
    </aside>
  );
}

export function ScenarioPanel({
  scenario,
  clock,
  onExit,
}: {
  scenario: SimulationScenario;
  clock: PlaybackClock;
  onExit: () => void;
}) {
  const maps = useMap();
  const index = usePlayback(clock, (c) => chapterIndexAt(scenario.chapters, c.t));
  const chapter = scenario.chapters[index] ?? scenario.chapters[0]!;
  const showOnMap = (point: Point) => {
    const map = maps.gridMap?.getMap();
    if (!map) return;
    map.flyTo({ center: point, zoom: Math.max(map.getZoom(), 8.4), duration: 900 });
  };
  const body: Record<ChapterId, ReactNode> = {
    before: <Before scenario={scenario} />,
    event: <Event scenario={scenario} />,
    frequency: <Frequency scenario={scenario} clock={clock} />,
    flows: <Flows scenario={scenario} onShow={showOnMap} />,
    market: <Market scenario={scenario} clock={clock} />,
    result: <Result scenario={scenario} />,
  };

  return (
    <aside aria-label="Simulation" className={SHELL}>
      <header className="border-b border-border p-3.5">
        <div className="flex items-start justify-between gap-3">
          <p className="text-xs text-muted-foreground">Simulation · {scenario.typeLabel}</p>
          <ExitButton onExit={onExit} />
        </div>
        <h2 className="mt-0.5 line-clamp-3 text-sm leading-snug font-semibold text-pretty">
          {scenario.title}
        </h2>
        <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-model">
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-model" />
          Model output, not a measurement ·{" "}
          {scenario.field?.engine_version ?? scenario.result.engine_version}
        </p>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
        {/* The chapter of the playhead. A new chapter comes in with a short fade, with no move. */}
        <div
          key={chapter.id}
          className="transition-[opacity,filter] duration-300 ease-out-strong starting:opacity-0 starting:blur-[2px] motion-reduce:starting:blur-none"
        >
          <p className="text-[11px] text-muted-foreground tabular-nums">
            {index + 1} of {scenario.chapters.length}
          </p>
          <h3 className="text-base leading-tight font-semibold text-foreground">{chapter.label}</h3>
          <p className="mt-1 mb-3 text-xs leading-snug text-pretty text-muted-foreground">
            {chapter.note}
          </p>
          {body[chapter.id]}
        </div>
      </div>

      <footer className="border-t border-border px-3.5 py-2.5 text-[11px] leading-snug text-muted-foreground">
        {scenario.result.load_flow
          ? "DC load flow on a public 220-380 kV reference grid with typical ratings. It does not replace the tools of the control room."
          : "Model estimate to compare scenarios. It does not replace the tools of the control room."}
        {scenario.fieldEngine
          ? ` The lines are calculated again with ${scenario.fieldEngine}; the stored run is from ${scenario.result.engine_version}, so a value can differ from its report.`
          : ""}
        {scenario.marketPending ? " The market model of this run is not ready yet." : ""}
      </footer>
    </aside>
  );
}
