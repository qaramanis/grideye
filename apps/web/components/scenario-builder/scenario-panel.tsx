"use client";

// The column at the right of the scenario chat (TASKS.md T7.14, user request 2026-12-10; the right column
// of a Claude project page is the reference). At the top, the generated scenario: its title, its main
// result, the button "Run in map", which plays the stored run on the live grid map (the pipeline of
// TASKS.md T7.15), and the PDF report of the run (report-button.tsx). Below it, one row for each part
// of the details: inputs, grid impact, cost for Elia, market model, actions, assumptions and limits.
// Each row opens its own dialog (user request, 2026-12-10), so the column keeps its height and the
// scenario stays in view: the column does not scroll. The chat does not show the details. Each number
// is model output of the engine: the column says so one time, and each dialog says so again.
import type { LoadFlowResult, ScenarioRunResponse } from "@grideye/engine-client";
import type { ScenarioInputRow } from "@grideye/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BookOpen,
  ChartLine,
  ChevronRight,
  Coins,
  ListChecks,
  type LucideIcon,
  Play,
  SlidersHorizontal,
  Zap,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Actions, CostItems } from "@/components/scenarios/scenario-result";
import {
  formatDuration,
  formatEur,
  formatMillionEur,
  formatNumber,
  formatSigned,
  inputsSentence,
  lineCount,
} from "@/components/scenarios/scenario-text";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { countWord, plural } from "@/lib/format";
import {
  type ScenarioRunAnswer,
  scenarioApi,
  scenarioQueries,
  type ZonalRunAnswer,
} from "@/lib/queries/scenarios";
import { cn } from "@/lib/utils";
import { ReportButton } from "./report-button";
import { Thinking } from "./thinking";

/** The generated scenario of the conversation: the newest version that the engine calculated. */
export interface GeneratedScenario {
  answer: ScenarioRunAnswer;
  version: number;
  /** The engine's rows of the spec, each with its source. */
  inputs: ScenarioInputRow[];
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The engine's headline starts with the title of the scenario. The title is above it, so cut it. */
function summaryOf(result: ScenarioRunResponse): string {
  const prefix = `${result.title}: `;
  const text = result.headline.startsWith(prefix)
    ? result.headline.slice(prefix.length)
    : result.headline;
  return capital(text);
}

const lineName = (line: { name: string; kv: number | null }) =>
  line.kv ? `${line.name} (${line.kv} kV)` : line.name;

/** The live map draws a result with a load flow or with new sites (TASKS.md T7.15). */
const onTheMap = (result: ScenarioRunResponse) =>
  result.load_flow !== null || result.sites.length > 0;

// ─── The generated scenario ─────────────────────────────────────────────────────────────────────

function ScenarioCard({
  scenario,
  number,
  calculating,
  working,
}: {
  scenario: GeneratedScenario | null;
  /** Its number in the chat. Null: the chat has only one scenario, or none. */
  number: number | null;
  /** A create or an update call runs in the engine now. */
  calculating: "create" | "update" | null;
  /** Claude answers now. */
  working: boolean;
}) {
  if (!scenario) {
    return (
      <section
        aria-label="Generated scenario"
        aria-busy={working}
        className="rounded-xl border bg-card p-5"
      >
        <p className="text-xs leading-5 font-medium text-muted-foreground">Generated scenario</p>
        {working ? (
          <>
            <Skeleton className="mt-2 h-5 w-4/5" />
            <Skeleton className="mt-2 h-4 w-3/5" />
            <Thinking
              className="mt-4"
              label={
                calculating ? "The engine calculates the scenario" : "Claude drafts the scenario"
              }
            />
          </>
        ) : (
          <p className="mt-1.5 text-sm leading-6 text-pretty text-foreground-soft">
            No scenario yet. Describe a what-if on the grid, and Claude makes one for the engine to
            calculate.
          </p>
        )}
      </section>
    );
  }

  const { answer, version } = scenario;
  const { result } = answer;
  const mappable = onTheMap(result);
  return (
    <section
      aria-label="Generated scenario"
      aria-busy={calculating !== null}
      className="rounded-xl border bg-card p-5"
    >
      {/* A new version comes in with a short fade, so the change of the card is visible. */}
      <div
        key={answer.runId}
        className="transition-[opacity,translate] duration-200 ease-out-strong starting:translate-y-1 starting:opacity-0 motion-reduce:starting:translate-y-0"
      >
        <p className="text-xs leading-5 font-medium text-muted-foreground">
          {number === null ? "Generated scenario" : `Scenario ${number}`}
          {version > 1 ? (
            <>
              <span aria-hidden="true"> · </span>version {version}
            </>
          ) : null}
        </p>
        <h2 className="mt-1 text-base leading-6 font-semibold tracking-[-0.011em] text-balance">
          {result.title}
        </h2>
        <p className="mt-1.5 text-sm leading-6 text-pretty text-foreground-soft">
          {summaryOf(result)}
        </p>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
        {mappable && calculating === null ? (
          <Link
            href={`/monitoring/live-grid-map?scenario=${answer.runId}`}
            className={buttonVariants({ size: "lg" })}
          >
            <Play data-icon="inline-start" aria-hidden="true" />
            Run in map
          </Link>
        ) : (
          <Button type="button" size="lg" disabled>
            <Play data-icon="inline-start" aria-hidden="true" />
            Run in map
          </Button>
        )}
        {/* The PDF report of this version: made once, then stored for the run. */}
        <ReportButton key={answer.runId} runId={answer.runId} disabled={calculating !== null} />
        {calculating ? (
          <Thinking
            label={
              calculating === "update"
                ? `Calculating version ${version + 1}`
                : "Calculating a new scenario"
            }
          />
        ) : null}
      </div>
      {!mappable ? (
        <p className="mt-2 text-[0.8125rem] leading-5 text-pretty text-muted-foreground">
          The live map shows a scenario with a load flow or with new sites. This one has neither.
        </p>
      ) : null}
    </section>
  );
}

// ─── The sections ───────────────────────────────────────────────────────────────────────────────

/** The rows come in one after the other when the first scenario arrives (once in a chat). */
const ROW_STAGGER_MS = 40;

/**
 * One part of the details: a row with an icon, a name and a short value, which opens its own dialog.
 * `version` keys the value: a new version fades it in, so the person sees which values changed. An open
 * dialog stays open across versions, and its content changes to the new version. `scenarioName` (the
 * title and the version) is under the title of the dialog, so the dialog says which scenario it shows.
 */
function Section({
  icon: Icon,
  title,
  meta,
  index,
  version,
  scenarioName,
  wide = false,
  children,
}: {
  icon: LucideIcon;
  title: string;
  meta: string;
  index: number;
  version: string;
  scenarioName: string;
  /** A wider dialog, for a table. */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <Dialog>
      <div
        className="border-b transition-[opacity,translate] duration-200 ease-out-strong starting:translate-y-1 starting:opacity-0 motion-reduce:starting:translate-y-0"
        style={{ transitionDelay: `${index * ROW_STAGGER_MS}ms` }}
      >
        <DialogTrigger className="group flex w-full cursor-pointer items-center gap-3 rounded-md py-2.5 text-left outline-none transition-colors duration-150 focus-visible:ring-3 focus-visible:ring-ring-soft">
          <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 text-sm leading-5 font-medium">{title}</span>
          <span
            key={version}
            className="shrink-0 text-[0.8125rem] leading-5 text-muted-foreground transition-[color,opacity] duration-200 ease-out-strong group-hover:text-foreground starting:opacity-0"
          >
            {meta}
          </span>
          <ChevronRight
            aria-hidden="true"
            className="size-4 shrink-0 text-muted-foreground transition-[color,translate] duration-150 ease-out-strong group-hover:translate-x-0.5 group-hover:text-foreground motion-reduce:transition-colors motion-reduce:group-hover:translate-x-0"
          />
        </DialogTrigger>
      </div>
      <DialogContent className={cn("gap-0 overflow-hidden p-0", wide ? "max-w-2xl" : "max-w-xl")}>
        <div className="border-b py-4 pr-12 pl-5">
          <DialogTitle className="flex items-center gap-2 text-[0.9375rem] leading-6 font-semibold">
            <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            {title}
          </DialogTitle>
          <DialogDescription className="mt-0.5 text-[0.8125rem] leading-5 text-pretty">
            {scenarioName}
          </DialogDescription>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 [scrollbar-width:thin]">
          {children}
        </div>
        <p className="border-t px-5 py-2.5 text-xs leading-5 text-pretty text-muted-foreground">
          Model output of the GRIDEYE engine for screening, not a forecast and not a measurement.
        </p>
      </DialogContent>
    </Dialog>
  );
}

/** One fact in a section: the name above the value, because the column is narrow. */
function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs leading-5 text-muted-foreground">{label}</dt>
      <dd className="text-sm leading-6 text-pretty">{children}</dd>
    </div>
  );
}

function Inputs({ rows }: { rows: ScenarioInputRow[] }) {
  if (rows.length === 0) {
    return <p className="text-sm leading-6 text-foreground-soft">The engine gave no input rows.</p>;
  }
  return (
    <dl className="space-y-2.5">
      {rows.map((row, index) => (
        <Fact key={`${row.key}-${index}`} label={row.label}>
          {row.value === null || row.value === ""
            ? "not set"
            : `${typeof row.value === "number" ? formatNumber(row.value) : row.value}${row.unit ? ` ${row.unit}` : ""}`}
          <span className="block text-xs leading-5 text-muted-foreground">{row.source}</span>
        </Fact>
      ))}
    </dl>
  );
}

function GridImpact({ result }: { result: ScenarioRunResponse }) {
  const { outputs } = result;
  const lines = outputs.overloaded_lines.value;
  const price = outputs.price_change_eur_mwh.value;
  const flow: LoadFlowResult | null = result.load_flow;
  return (
    <dl className="space-y-2.5">
      {lines != null ? (
        <Fact label="Overloaded lines">
          {lines.length === 0
            ? "No line is newly overloaded."
            : lines
                .map(
                  (line) =>
                    `${lineName(line)} at ${formatNumber(line.loading_pct)}% (baseline ${formatNumber(line.base_loading_pct)}%)`,
                )
                .join("; ")}
        </Fact>
      ) : null}
      {outputs.unserved_mwh.value !== null ? (
        <Fact label="Unserved energy">
          {outputs.unserved_mwh.value === 0
            ? "None: the modelled grid supplies all demand."
            : `${formatNumber(outputs.unserved_mwh.value)} MWh over ${formatDuration(result.spec.duration_hours ?? 24)}`}
        </Fact>
      ) : null}
      {price != null ? (
        <Fact label="Price change">
          {Object.entries(price)
            .map(([zone, value]) => `${zone} ${formatSigned(value)}`)
            .join(", ")}{" "}
          EUR/MWh on the day-ahead price
        </Fact>
      ) : null}
      {outputs.tariff_eur_mwh.value !== null ? (
        <Fact label="Tariff effect">
          {formatSigned(outputs.tariff_eur_mwh.value)} EUR/MWh on the Belgian transmission tariffs
        </Fact>
      ) : null}
      {result.sites.length > 0 ? (
        <Fact label="New loads">
          {result.sites
            .map(
              (site) =>
                `${site.name}: ${formatNumber(site.drawn_mw)} MW at ${site.substation} (${site.kv} kV)`,
            )
            .join("; ")}
        </Fact>
      ) : null}
      {flow ? (
        <>
          {flow.open_branches.length > 0 ? (
            <Fact label="Out of service">{flow.open_branches.map(lineName).join("; ")}</Fact>
          ) : null}
          {flow.derated_lines.length > 0 ? (
            <Fact label="Reduced rating">
              {flow.derated_lines
                .map((line) => `${lineName(line)} at ${formatNumber(line.remaining_rating_pct)}%`)
                .join("; ")}
            </Fact>
          ) : null}
          {flow.lost_substations.length > 0 ? (
            <Fact label="Substations lost">
              {flow.lost_substations.map((item) => `${item.name} (${item.kv} kV)`).join("; ")}
            </Fact>
          ) : null}
          {flow.lost_plants.length > 0 ? (
            <Fact label="Plants lost">{flow.lost_plants.join(", ")}</Fact>
          ) : null}
          {flow.generation_trip ? (
            <Fact label="Generation trip">
              {formatNumber(flow.generation_trip.mw)} MW in {flow.generation_trip.country}
            </Fact>
          ) : null}
          {flow.interconnector_outage ? (
            <Fact label="Interconnector">
              {flow.interconnector_outage.name}:{" "}
              {flow.interconnector_outage.kind === "HVDC"
                ? `${formatNumber(flow.interconnector_outage.lost_import_mw)} MW of import lost at ${flow.interconnector_outage.landing_substation ?? "its landing point"}, replaced by ${formatNumber(flow.interconnector_outage.replaced_in_country_mw)} MW in ${flow.interconnector_outage.countries[0]} and ${formatNumber(flow.interconnector_outage.replaced_from_abroad_mw)} MW from abroad`
                : `${formatNumber(flow.interconnector_outage.opened_lines)} border lines open, ${formatNumber(Math.abs(flow.interconnector_outage.lost_import_mw))} MW of border flow rerouted`}
            </Fact>
          ) : null}
          {flow.unserved_range ? (
            <Fact label="Unserved load range">
              {formatNumber(flow.unserved_range.low_mw)} MW with backfeed to{" "}
              {formatNumber(flow.unserved_range.high_mw)} MW without (
              {formatNumber(flow.unserved_range.low_mwh)} to{" "}
              {formatNumber(flow.unserved_range.high_mwh)} MWh)
            </Fact>
          ) : null}
          {flow.frequency ? (
            <Fact label="Frequency">
              Lowest {flow.frequency.nadir_hz.toFixed(3)} Hz after{" "}
              {formatNumber(flow.frequency.nadir_at_s)} s, initial change{" "}
              {flow.frequency.rocof_hz_s.toFixed(3)} Hz/s, for{" "}
              {formatNumber(flow.frequency.loss_mw)} MW lost ({flow.frequency.cause}).{" "}
              {flow.frequency.load_shedding
                ? "Automatic load shedding would start at 49.0 Hz."
                : "No automatic load shedding."}{" "}
              Back at {(flow.frequency.timeline.at(-1)?.hz ?? 50).toFixed(2)} Hz after 15 minutes.
            </Fact>
          ) : null}
          {(flow.redispatch_by_tso ?? []).length > 0 ? (
            <Fact label="Redispatch by TSO">
              {(flow.redispatch_by_tso ?? [])
                .map((item) => `${item.tso}: ${formatNumber(item.mwh)} MWh, ${formatEur(item.eur)}`)
                .join("; ")}
            </Fact>
          ) : null}
          {flow.n1_watch ? (
            <Fact label="N-1 watch (70%)">
              {capital(lineCount(flow.n1_watch.lines_above))} at 70% or more of their rating (
              {formatNumber(flow.n1_watch.baseline_lines_above)} before).
              {flow.n1_watch.new_lines.length > 0
                ? ` New: ${flow.n1_watch.new_lines
                    .slice(0, 5)
                    .map(
                      (line) =>
                        `${lineName(line)} ${formatNumber(line.base_loading_pct)}% to ${formatNumber(line.risk_loading_pct)}%`,
                    )
                    .join("; ")}.`
                : " None new."}
            </Fact>
          ) : null}
          <Fact label="Before the scenario">
            {capital(lineCount(flow.baseline_overloaded_lines))} above their typical rating. The
            result counts only the lines that the scenario adds.
          </Fact>
          {flow.largest_flow_changes.length > 0 ? (
            <Fact label="Largest flow changes">
              <ul className="space-y-0.5 text-[0.8125rem] leading-5 text-foreground-soft">
                {flow.largest_flow_changes.slice(0, 5).map((line) => (
                  <li key={line.id}>
                    {lineName(line)}:{" "}
                    {line.out_of_service
                      ? "out of service"
                      : `${formatNumber(line.base_loading_pct)}% to ${formatNumber(line.risk_loading_pct)}%`}
                  </li>
                ))}
              </ul>
            </Fact>
          ) : null}
        </>
      ) : null}
    </dl>
  );
}

function Cost({ result }: { result: ScenarioRunResponse }) {
  const cost = result.outputs.elia_cost_eur;
  const finance = result.delay_finance;
  return (
    <div className="space-y-4">
      {cost.value !== null ? (
        <p className="text-sm leading-6 text-pretty">
          {formatEur(cost.value)} over {formatDuration(cost.period_hours)}, as operating cost.
          {cost.one_off_capex_eur ? (
            <>
              {" "}
              One-off grid capex of {formatEur(cost.one_off_capex_eur)}, shown apart and not added
              to it.
            </>
          ) : null}
        </p>
      ) : null}
      {cost.breakdown.length > 0 ? <CostItems items={cost.breakdown} /> : null}
      {finance ? (
        <dl className="space-y-2.5">
          <Fact label="Delay of the project">
            {finance.project_name ?? finance.project_key}: {formatNumber(finance.delay_months)}{" "}
            months
          </Fact>
          <Fact label="NPV loss">{formatMillionEur(finance.npv_loss_m_eur)}</Fact>
          <Fact label="Capex overrun">{formatMillionEur(finance.capex_overrun_m_eur)}</Fact>
          <Fact label="Carrying cost">{formatMillionEur(finance.delay_carrying_m_eur)}</Fact>
          <p className="text-xs leading-5 text-pretty text-muted-foreground">
            From the delay finance model ({finance.model_version}), with illustrative defaults for
            the project kind. They are not budgets of Elia Group.
          </p>
        </dl>
      ) : null}
      {cost.value === null && !finance ? (
        <p className="text-sm leading-6 text-foreground-soft">
          No engine gives a cost for this scenario.
        </p>
      ) : null}
    </div>
  );
}

/** The meta text of the market section: the state of the PyPSA run, or its system cost change. */
/** The market model of the run in the panel: the stored answer, and a solve that this page started. */
interface ZonalView {
  answer: ZonalRunAnswer | undefined;
  /** The stored answer could not be read. */
  isError: boolean;
  /** A solve that this page started (POST) runs now. */
  solving: boolean;
  /** The text of the API when the solve that this page started failed. */
  solveError: string | null;
}

/**
 * Why the section has no model to show, in words, or null. "none": no solve started for the run (a run
 * made before engine-0.4.0, or one whose solve could not be stored).
 */
function zonalProblem({ answer, isError, solveError }: ZonalView): string | null {
  if (solveError) return `The market model did not finish. ${solveError}`;
  if (answer?.status === "failed") {
    return `The market model did not finish${answer.error ? `: ${answer.error}` : "."}`;
  }
  if (answer?.status === "none") return "The market model has not run for this scenario.";
  // A failed refetch keeps the answer that the browser has.
  if (isError && !answer) return "The market model is not available now.";
  return null;
}

function zonalMeta(view: ZonalView): string {
  const { answer, solving } = view;
  if (solving || answer?.status === "running") return "Solving";
  if (answer?.status === "none" && !view.solveError) return "Not run";
  if (zonalProblem(view)) return "Not available";
  if (!answer) return "Loading";
  const result = answer.result?.result;
  if (!result) return "No market effect";
  return `${formatSigned(result.system_cost_change_eur / 1e6)} M EUR`;
}

const HOUR = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
});

/**
 * The forecast timeline of Belgium (weather-drive-v1): every 3 hours (6 hours past two days), the
 * forecast temperature, the modelled wind and solar output, and the price of the baseline and of the
 * risk case. Without a forecast the model ran on typical shapes, and the section says so.
 */
function Timeline({ response }: { response: NonNullable<ZonalRunAnswer["result"]> }) {
  const result = response.result;
  if (!result) return null;
  const base = result.baseline.zones.find((zone) => zone.zone === "BE");
  const risk = result.risk.zones.find((zone) => zone.zone === "BE");
  const weather = response.request?.weather?.zones.find((zone) => zone.zone === "BE");
  const times = result.hourly_time ?? [];
  if (!base || !risk || times.length === 0) return null;
  const step = times.length <= 48 ? 3 : 6;
  const rows = times.map((time, hour) => ({ time, hour })).filter(({ hour }) => hour % step === 0);
  return (
    <div className="space-y-2">
      <p className="text-xs leading-5 text-pretty text-muted-foreground">
        {result.weather
          ? `Belgium hour by hour, driven by the weather forecast (${result.weather}).`
          : "Belgium hour by hour, on typical load, wind and solar shapes (no forecast was available)."}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-xs leading-5 tabular-nums">
          <thead className="text-muted-foreground">
            <tr className="border-b text-left">
              <th className="py-1 pr-2 font-normal">UTC</th>
              {weather ? <th className="py-1 pr-2 text-right font-normal">°C</th> : null}
              <th className="py-1 pr-2 text-right font-normal">Wind MW</th>
              <th className="py-1 pr-2 text-right font-normal">Solar MW</th>
              <th className="py-1 pr-2 text-right font-normal">Price base</th>
              <th className="py-1 text-right font-normal">Price risk</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ time, hour }) => (
              <tr key={time} className="border-b last:border-b-0">
                <td className="py-1 pr-2 whitespace-nowrap">{HOUR.format(new Date(time))}</td>
                {weather ? (
                  <td className="py-1 pr-2 text-right">
                    {formatNumber(weather.temperature_c[hour] ?? 0)}
                  </td>
                ) : null}
                <td className="py-1 pr-2 text-right">
                  {formatNumber(risk.hourly_wind_mw?.[hour] ?? 0)}
                </td>
                <td className="py-1 pr-2 text-right">
                  {formatNumber(risk.hourly_solar_mw?.[hour] ?? 0)}
                </td>
                <td className="py-1 pr-2 text-right">
                  {formatNumber(base.hourly_price_eur_mwh[hour] ?? 0)}
                </td>
                <td className="py-1 text-right">
                  {formatNumber(risk.hourly_price_eur_mwh[hour] ?? 0)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs leading-5 text-pretty text-muted-foreground">
        Prices in EUR/MWh. Wind and solar are the modelled output of the risk case.
      </p>
    </div>
  );
}

/** The PyPSA zonal market model of the run (zonal-pypsa-v1), solved by the engine after the run. */
function Market({ view, onSolve }: { view: ZonalView; onSolve: () => void }) {
  const { answer } = view;
  if (view.solving || answer?.status === "running") {
    return <Thinking label="PyPSA solves the baseline and the risk case" />;
  }
  const problem = zonalProblem(view);
  if (problem) {
    // A run made before the model, or a failed or stopped solve: the person can start a solve.
    return (
      <div className="space-y-3">
        <p className="text-sm leading-6 text-pretty text-foreground-soft">{problem}</p>
        <Button type="button" variant="outline" size="sm" onClick={onSolve}>
          <Play data-icon="inline-start" aria-hidden="true" />
          {answer?.status === "none" && !view.solveError ? "Run the market model" : "Run it again"}
        </Button>
      </div>
    );
  }
  if (!answer) return <Skeleton className="h-5 w-3/5" />;
  const response = answer.result;
  const result = response?.result;
  if (!result) {
    return (
      <p className="text-sm leading-6 text-foreground-soft">
        {response?.note ?? "This scenario changes no plant, load or border of the market model."}
      </p>
    );
  }
  return (
    <div className="space-y-3">
      <p className="text-sm leading-6 text-pretty">{result.headline}</p>
      <dl className="space-y-2.5">
        {result.changes.map((change) => {
          const base = result.baseline.zones.find((zone) => zone.zone === change.zone);
          return (
            <Fact key={change.zone} label={`${change.zone}: average price, EUR/MWh`}>
              {base ? formatNumber(base.avg_price_eur_mwh) : "?"} in the baseline,{" "}
              {formatSigned(change.avg_price_change_eur_mwh)} in the risk case
              {change.unserved_mwh > 0
                ? `; ${formatNumber(change.unserved_mwh)} MWh not served`
                : ""}
            </Fact>
          );
        })}
        <Fact label="System cost change">
          {formatEur(result.system_cost_change_eur)} over {result.hours} h (generation cost of all
          zones, the sum that the model minimises)
        </Fact>
      </dl>
      <Timeline response={response} />
      <p className="text-xs leading-5 text-pretty text-muted-foreground">
        {result.model_version}: PyPSA zonal model (one node per country), solved by HiGHS in{" "}
        {formatNumber(result.solve_seconds)} s. Prices are marginal prices of the model, not
        forecasts of market prices.
      </p>
    </div>
  );
}

function Limits({ scenario }: { scenario: GeneratedScenario }) {
  const { result, inputs, finishedAt } = scenario.answer;
  const { outputs } = result;
  const limits = [...new Set([...result.notes, ...(result.load_flow?.limitations ?? [])])];
  const definitions = [
    ["Cost for Elia", outputs.elia_cost_eur.definition],
    ["Overloaded lines", outputs.overloaded_lines.definition],
    ["Unserved energy", outputs.unserved_mwh.definition],
    ["Price change", outputs.price_change_eur_mwh.definition],
    ["Tariff effect", outputs.tariff_eur_mwh.definition],
  ] as const;
  return (
    <div className="space-y-4 text-[0.8125rem] leading-5">
      {limits.length > 0 ? (
        <ul className="list-disc space-y-1 pl-4 text-foreground-soft marker:text-border-strong">
          {limits.map((limit) => (
            <li key={limit}>{limit}</li>
          ))}
        </ul>
      ) : null}
      <div>
        <p className="font-medium text-foreground-soft">What the numbers mean</p>
        <dl className="mt-1 space-y-1.5">
          {definitions.map(([label, definition]) => (
            <div key={label}>
              <dt className="text-foreground-soft">{label}</dt>
              <dd className="text-muted-foreground">{definition}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div>
        <p className="font-medium text-foreground-soft">
          {capital(countWord(result.assumptions.length))}{" "}
          {result.assumptions.length === 1 ? "assumption" : "assumptions"}
        </p>
        <ul className="mt-1 space-y-1">
          {result.assumptions.map((item, index) => (
            <li key={`${item.name}-${index}`}>
              <span className="text-foreground-soft">
                {item.name}: {String(item.value)}
                {item.unit ? ` ${item.unit}` : null}
              </span>
              <span className="text-muted-foreground"> ({item.source})</span>
            </li>
          ))}
        </ul>
      </div>
      <p className="text-muted-foreground">
        {inputsSentence(inputs)} Made by {result.engines.join(", ")} on {result.engine_version},
        stored {new Date(finishedAt).toISOString().slice(0, 16).replace("T", " ")} UTC.
      </p>
    </div>
  );
}

// ─── The column ─────────────────────────────────────────────────────────────────────────────────

export function ScenarioPanel({
  scenario,
  number = null,
  calculating,
  working,
}: {
  scenario: GeneratedScenario | null;
  /** Its number in the chat, when the chat has two or more scenarios. */
  number?: number | null;
  /** A create or an update call runs in the engine now. */
  calculating: "create" | "update" | null;
  /** Claude answers now. */
  working: boolean;
}) {
  const result = scenario?.answer.result ?? null;
  const lines = result?.outputs.overloaded_lines.value;
  const cost = result?.outputs.elia_cost_eur.value ?? null;
  const limitCount = result
    ? new Set([...result.notes, ...(result.load_flow?.limitations ?? [])]).size +
      result.assumptions.length
    : 0;
  const runId = scenario?.answer.runId ?? "";
  // The scenario of the details, under the title of each dialog.
  const scenarioName = result
    ? `${number === null ? "" : `Scenario ${number}: `}${result.title}${scenario && scenario.version > 1 ? ` · version ${scenario.version}` : ""}`
    : "";
  const zonal = useQuery({ ...scenarioQueries.zonal(runId), enabled: Boolean(runId) });
  // A solve that the person starts (POST): for a run made before the model, or after a failed one.
  // The answer comes when the solve is done, and it replaces the stored answer of that run.
  const queryClient = useQueryClient();
  const solveZonal = useMutation({
    mutationFn: (id: string) => scenarioApi.solveZonal(id),
    onSuccess: (answer, id) => {
      queryClient.setQueryData(scenarioQueries.zonal(id).queryKey, answer);
    },
  });
  const ownSolve = runId !== "" && solveZonal.variables === runId;
  const zonalView: ZonalView = {
    answer: zonal.data,
    isError: zonal.isError,
    solving: ownSolve && solveZonal.isPending,
    solveError: ownSolve && solveZonal.isError ? solveZonal.error.message : null,
  };

  return (
    <div className="space-y-5">
      <ScenarioCard
        scenario={scenario}
        number={number}
        calculating={calculating}
        working={working}
      />
      {scenario && result ? (
        <div className="border-t">
          <Section
            icon={SlidersHorizontal}
            title="Inputs"
            index={0}
            version={scenario.answer.runId}
            scenarioName={scenarioName}
            meta={plural(scenario.inputs.length, "value", "values")}
          >
            <Inputs rows={scenario.inputs} />
          </Section>
          <Section
            icon={Zap}
            title="Grid impact"
            index={1}
            version={scenario.answer.runId}
            scenarioName={scenarioName}
            meta={lines == null ? "Not calculated" : plural(lines.length, "overload", "overloads")}
          >
            <GridImpact result={result} />
          </Section>
          <Section
            icon={Coins}
            title="Cost for Elia"
            index={2}
            version={scenario.answer.runId}
            scenarioName={scenarioName}
            meta={
              cost !== null
                ? formatEur(cost)
                : result.delay_finance
                  ? formatMillionEur(result.delay_finance.npv_loss_m_eur)
                  : "Not calculated"
            }
          >
            <Cost result={result} />
          </Section>
          <Section
            icon={ChartLine}
            title="Market model (PyPSA)"
            wide
            index={3}
            version={scenario.answer.runId}
            scenarioName={scenarioName}
            meta={zonalMeta(zonalView)}
          >
            <Market view={zonalView} onSolve={() => solveZonal.mutate(runId)} />
          </Section>
          <Section
            icon={ListChecks}
            title="Actions"
            index={4}
            version={scenario.answer.runId}
            scenarioName={scenarioName}
            meta={plural(result.actions.actions.length, "action", "actions")}
          >
            <Actions result={result} />
          </Section>
          <Section
            icon={BookOpen}
            title="Assumptions and limits"
            index={5}
            version={scenario.answer.runId}
            scenarioName={scenarioName}
            meta={plural(limitCount, "item", "items")}
          >
            <Limits scenario={scenario} />
          </Section>
        </div>
      ) : null}
      <p className={cn("text-xs leading-5 text-pretty text-muted-foreground", !scenario && "px-1")}>
        Each number is model output of the GRIDEYE engine for screening, not a forecast and not a
        measurement.
      </p>
    </div>
  );
}
