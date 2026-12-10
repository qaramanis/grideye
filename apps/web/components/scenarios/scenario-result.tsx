// The result of one calculated scenario (TASKS.md T7.13). It is text to read, in the order in which a
// person decides: what happens, what it costs, what to do, then how the model made the numbers and what
// its limits are. No stat tiles and no badges; the one label is the data origin, because each number
// here is model output and not a measurement (CLAUDE.md §10, §11).
import type {
  CostItem,
  DelayFinance,
  LineFlow,
  LoadFlowResult,
  RecommendedAction,
  ScenarioRunResponse,
} from "@grideye/engine-client";
import Link from "next/link";
import type { ReactNode } from "react";
import { DataOriginBadge } from "@/components/data-origin-badge";
import { formatUtc } from "@/lib/format";
import type { ScenarioRunAnswer } from "@/lib/queries/scenarios";
import {
  formatDuration,
  formatEur,
  formatMillionEur,
  formatNumber,
  formatSigned,
  inputsSentence,
  joinList,
  lineCount,
} from "./scenario-text";

const LINK =
  "underline decoration-primary-border underline-offset-[3px] transition-colors duration-150 hover:text-primary hover:decoration-primary";

const COST_KIND: Record<CostItem["kind"], string> = {
  operating: "operating cost",
  capex: "one-off capex",
  tariff: "tariff effect",
};

const PROJECT_KIND: Record<DelayFinance["project_kind"], string> = {
  offshore_hub: "offshore hub",
  onshore_line: "onshore line",
  interconnector: "interconnector",
  onshore_hvdc: "onshore HVDC link",
};

/** One row of facts, as on an event: a short label, then the value. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="sm:grid sm:grid-cols-[9.5rem_minmax(0,1fr)] sm:gap-x-4">
      <dt className="text-[0.8125rem] leading-6 text-muted-foreground">{label}</dt>
      <dd className="text-sm leading-6 text-pretty text-foreground">{children}</dd>
    </div>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-7">
      <h3 className="text-sm font-semibold tracking-[-0.006em]">{title}</h3>
      <div className="mt-2">{children}</div>
    </section>
  );
}

function More({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <details className="group mt-3 text-sm">
      <summary className="w-fit cursor-pointer rounded-sm text-[0.8125rem] text-foreground-soft underline decoration-border-strong underline-offset-[3px] outline-none transition-colors duration-150 select-none hover:text-foreground hover:decoration-foreground focus-visible:ring-3 focus-visible:ring-ring-soft">
        {summary}
      </summary>
      <div className="mt-2.5">{children}</div>
    </details>
  );
}

/** The engine's headline starts with the title of the scenario. The title is the heading, so cut it. */
function summaryOf(result: ScenarioRunResponse): string {
  const prefix = `${result.title}: `;
  const text = result.headline.startsWith(prefix)
    ? result.headline.slice(prefix.length)
    : result.headline;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function lineText(line: { name: string; kv: number | null }): string {
  return line.kv ? `${line.name} (${line.kv} kV)` : line.name;
}

function Outputs({ result }: { result: ScenarioRunResponse }) {
  const { outputs } = result;
  const cost = outputs.elia_cost_eur;
  const lines = outputs.overloaded_lines.value;
  const price = outputs.price_change_eur_mwh;
  const missing = [
    cost.value === null ? "the operating cost for Elia" : null,
    lines == null ? "the overloaded lines" : null,
    outputs.unserved_mwh.value === null ? "the unserved energy" : null,
    price.value == null ? "the price change" : null,
    outputs.tariff_eur_mwh.value === null ? "the tariff effect" : null,
  ].filter((item): item is string => item !== null);

  return (
    <dl className="mt-4 space-y-1.5">
      {cost.value !== null ? (
        <Fact label="Cost for Elia">
          {formatEur(cost.value)} over {formatDuration(cost.period_hours)}, as operating cost
          {cost.one_off_capex_eur ? (
            <>
              . One-off grid capex of {formatEur(cost.one_off_capex_eur)}, shown apart and not added
              to it
            </>
          ) : null}
          .
        </Fact>
      ) : null}
      {lines != null ? (
        <Fact label="Overloaded lines">
          {lines.length === 0 ? (
            "No line is newly overloaded."
          ) : (
            <>
              {lineCount(lines.length)} newly above 100% of the rating:{" "}
              {lines.map((line, index) => (
                <span key={line.id}>
                  {index > 0 ? "; " : null}
                  {lineText(line)} at {formatNumber(line.loading_pct)}% (baseline{" "}
                  {formatNumber(line.base_loading_pct)}%)
                </span>
              ))}
              .
            </>
          )}
        </Fact>
      ) : null}
      {outputs.unserved_mwh.value !== null ? (
        <Fact label="Unserved energy">
          {outputs.unserved_mwh.value === 0
            ? "None: the modelled grid supplies all demand."
            : `${formatNumber(outputs.unserved_mwh.value)} MWh over ${formatDuration(result.spec.duration_hours ?? 24)}.`}
          {outputs.unserved_mwh.value > 0 &&
          (result.load_flow?.value_of_lost_load ?? []).length === 0 ? (
            <span className="block text-[0.8125rem] text-muted-foreground">
              It has no cost in this result: the rules have an official value of lost load for
              Belgium only.
            </span>
          ) : null}
        </Fact>
      ) : null}
      {price.value != null ? (
        <Fact label="Price change">
          {Object.entries(price.value)
            .map(([zone, value]) => `${zone} ${formatSigned(value)}`)
            .join(", ")}{" "}
          EUR/MWh on the day-ahead price.
          {price.formula ? (
            <span className="block text-[0.8125rem] text-muted-foreground">
              Rule: {price.formula}.
            </span>
          ) : null}
        </Fact>
      ) : null}
      {outputs.tariff_eur_mwh.value !== null ? (
        <Fact label="Tariff effect">
          {formatSigned(outputs.tariff_eur_mwh.value)} EUR/MWh on the Belgian transmission tariffs.
        </Fact>
      ) : null}
      {missing.length > 0 ? (
        <Fact label="Not calculated">
          <span className="text-foreground-soft">
            No engine gives {joinList(missing)} for this scenario.
          </span>
        </Fact>
      ) : null}
    </dl>
  );
}

export function CostItems({ items }: { items: CostItem[] }) {
  return (
    <ul className="space-y-3">
      {items.map((item) => (
        <li key={`${item.kind}-${item.item}`} className="text-sm leading-6">
          <p>
            <span className="font-medium">{item.item}:</span>{" "}
            {item.unit === "EUR/MWh"
              ? `${formatSigned(item.value)} EUR/MWh`
              : formatEur(item.value)}{" "}
            <span className="text-muted-foreground">({COST_KIND[item.kind]})</span>
          </p>
          <p className="text-[0.8125rem] leading-5 text-foreground-soft">{item.formula}</p>
          <p className="text-[0.8125rem] leading-5 text-muted-foreground">
            Source:{" "}
            {item.url ? (
              <a href={item.url} target="_blank" rel="noopener noreferrer" className={LINK}>
                {item.source}
              </a>
            ) : (
              item.source
            )}
          </p>
        </li>
      ))}
    </ul>
  );
}

export function Actions({ result }: { result: ScenarioRunResponse }) {
  const { actions } = result;
  return (
    <>
      {actions.gated ? (
        <p className="mb-3 text-sm leading-6 text-foreground-soft">
          The event of this scenario is {actions.evidence_status ?? "not confirmed"}. The first
          action is to verify it. The other actions are to prepare, not to execute.
        </p>
      ) : null}
      <ol className="space-y-3.5">
        {actions.actions.map((action: RecommendedAction) => (
          <li key={action.rank} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2 text-sm">
            <span className="leading-6 text-muted-foreground tabular-nums">{action.rank}.</span>
            <div>
              <p className="leading-6 text-pretty">{action.action}</p>
              <p className="text-[0.8125rem] leading-5 text-foreground-soft">
                {action.owner} · {action.horizon_label}
                {action.eur_at_stake !== null
                  ? ` · ${formatEur(action.eur_at_stake)} at stake (${action.eur_basis})`
                  : null}
              </p>
              {action.why.length > 0 ? (
                <p className="text-[0.8125rem] leading-5 text-muted-foreground">
                  {action.why.join(" ")}
                </p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}

function DelayCost({ finance }: { finance: DelayFinance }) {
  return (
    <>
      <p className="mb-2 text-sm leading-6 text-foreground-soft">
        From the delay finance model ({finance.model_version}), with illustrative defaults for the
        budget, the revenue and the discount rate of the project kind. They are not budgets of Elia
        Group.
      </p>
      <dl className="space-y-1.5">
        <Fact label="Project">
          {finance.project_name ?? finance.project_key}, as {PROJECT_KIND[finance.project_kind]}
        </Fact>
        <Fact label="Delay">{formatNumber(finance.delay_months)} months</Fact>
        <Fact label="NPV loss">{formatMillionEur(finance.npv_loss_m_eur)}</Fact>
        <Fact label="Capex overrun">{formatMillionEur(finance.capex_overrun_m_eur)}</Fact>
        <Fact label="Carrying cost">{formatMillionEur(finance.delay_carrying_m_eur)}</Fact>
        <Fact label="NPV">
          baseline {formatMillionEur(finance.baseline_npv_m_eur)}, unmitigated{" "}
          {formatMillionEur(finance.unmitigated_npv_m_eur)}, mitigated{" "}
          {formatMillionEur(finance.mitigated_npv_m_eur)}
        </Fact>
        {finance.mitigation_benefit_cost_ratio !== null ? (
          <Fact label="Mitigation">
            benefit-cost ratio {formatNumber(finance.mitigation_benefit_cost_ratio)}
          </Fact>
        ) : null}
      </dl>
    </>
  );
}

function FlowChange({ line }: { line: LineFlow }) {
  return (
    <li className="leading-6">
      {lineText(line)}:{" "}
      {line.out_of_service
        ? `out of service (baseline ${formatNumber(line.base_mw)} MW)`
        : `${formatNumber(line.base_mw)} to ${formatNumber(line.risk_mw)} MW, loading ${formatNumber(line.base_loading_pct)}% to ${formatNumber(line.risk_loading_pct)}%`}
    </li>
  );
}

function Grid({ result, flow }: { result: ScenarioRunResponse; flow: LoadFlowResult }) {
  const trip = flow.generation_trip;
  return (
    <>
      <p className="text-sm leading-6 text-pretty text-foreground-soft">{flow.headline}</p>
      <dl className="mt-2 space-y-1.5">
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
        {flow.open_branches.length > 0 ? (
          <Fact label="Out of service">{flow.open_branches.map(lineText).join("; ")}</Fact>
        ) : null}
        {flow.derated_lines.length > 0 ? (
          <Fact label="Reduced rating">
            {flow.derated_lines
              .map((line) => `${lineText(line)} at ${formatNumber(line.remaining_rating_pct)}%`)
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
        {trip ? (
          <Fact label="Generation trip">
            {formatNumber(trip.mw)} MW in {trip.country}
            {trip.exceeds_reference_incident
              ? `, above the reference incident of ${formatNumber(trip.fcr_reference_mw)} MW`
              : null}
          </Fact>
        ) : null}
        <Fact label="Baseline">
          {lineCount(flow.baseline_overloaded_lines)} are above their typical rating before the
          scenario starts. The result counts only the lines that the scenario adds.
        </Fact>
      </dl>
      {flow.largest_flow_changes.length > 0 ? (
        <More summary="Largest flow changes">
          <ul className="space-y-0.5 text-[0.8125rem] text-foreground-soft">
            {flow.largest_flow_changes.slice(0, 8).map((line) => (
              <FlowChange key={line.id} line={line} />
            ))}
          </ul>
        </More>
      ) : null}
    </>
  );
}

export function ScenarioResult({
  run,
  headingRef,
}: {
  run: ScenarioRunAnswer;
  /** The page moves the focus to the heading when a new result arrives. */
  headingRef?: (node: HTMLHeadingElement | null) => void;
}) {
  const { result } = run;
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
    <article className="rounded-xl border bg-card px-5 py-5 sm:px-6 sm:py-6">
      <p className="text-[0.8125rem] leading-5 text-muted-foreground">
        <DataOriginBadge origin="model" className="mr-2 align-[-1px]" />
        {result.type_label}
        <span aria-hidden="true"> · </span>
        calculated {formatUtc(run.finishedAt)}
      </p>
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="mt-1.5 scroll-mt-16 text-[1.25rem] leading-[1.3] font-semibold tracking-[-0.016em] text-balance outline-none"
      >
        {result.title}
      </h2>
      <p className="mt-2 max-w-[68ch] text-[0.9375rem] leading-[1.6] text-pretty text-foreground-soft">
        {summaryOf(result)}
      </p>
      {/* The live map draws a result with a load flow or with sites (TASKS.md T7.15). */}
      {result.load_flow !== null || result.sites.length > 0 ? (
        <p className="mt-3 text-[0.875rem] leading-5">
          <Link
            href={`/monitoring/live-grid-map?scenario=${run.runId}`}
            className="font-medium text-primary hover:underline"
          >
            View simulation in live map
          </Link>
        </p>
      ) : null}

      <Outputs result={result} />
      <More summary="What the numbers mean">
        <dl className="space-y-2 text-[0.8125rem] leading-5">
          {definitions.map(([label, definition]) => (
            <div key={label}>
              <dt className="font-medium text-foreground-soft">{label}</dt>
              <dd className="text-muted-foreground">{definition}</dd>
            </div>
          ))}
        </dl>
      </More>

      {outputs.elia_cost_eur.breakdown.length > 0 ? (
        <Part title="Cost items">
          <CostItems items={outputs.elia_cost_eur.breakdown} />
        </Part>
      ) : null}

      {result.delay_finance ? (
        <Part title="Cost of the delay">
          <DelayCost finance={result.delay_finance} />
        </Part>
      ) : null}

      <Part title="What to do">
        <Actions result={result} />
      </Part>

      {result.load_flow ? (
        <Part title="Grid model">
          <Grid result={result} flow={result.load_flow} />
        </Part>
      ) : null}

      {limits.length > 0 ? (
        <Part title="Limits of this result">
          <ul className="list-disc space-y-1 pl-4 text-[0.8125rem] leading-5 text-foreground-soft marker:text-border-strong">
            {limits.map((limit) => (
              <li key={limit}>{limit}</li>
            ))}
          </ul>
        </Part>
      ) : null}

      <More summary={`Assumptions (${result.assumptions.length})`}>
        <ul className="space-y-1 text-[0.8125rem] leading-5">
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
      </More>

      <p className="mt-6 border-t pt-4 text-xs leading-relaxed text-pretty text-muted-foreground">
        {inputsSentence(run.inputs)} Made by {result.engines.join(", ")} on{" "}
        {result.engine_version ?? "the engine"}. Each number is model output for a what-if, not a
        forecast and not a measurement.
      </p>
    </article>
  );
}
