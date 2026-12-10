// Parts of a calculated scenario that the scenario panel of the Scenario Builder shows (TASKS.md T7.14):
// a fact row, the cost items with formula and source, and the ranked actions. Text to read, no stat tiles
// and no badges (CLAUDE.md §10). The page /operations/scenarios of T7.13 that showed the full result here
// is removed (user request, 2026-12-10).
import type { CostItem, RecommendedAction, ScenarioRunResponse } from "@grideye/engine-client";
import type { ReactNode } from "react";
import { formatEur, formatSigned } from "./scenario-text";

const LINK =
  "underline decoration-primary-border underline-offset-[3px] transition-colors duration-150 hover:text-primary hover:decoration-primary";

const COST_KIND: Record<CostItem["kind"], string> = {
  operating: "operating cost",
  capex: "one-off capex",
  tariff: "tariff effect",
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
