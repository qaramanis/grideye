# GRIDEYE — Financial & Economic Risk Analysis (`apps/engine`)

**Workstream:** Financial & economic risk analysis (`finance-v4`, `impact-v1`, `financing-v1`, `risk-v1`, macro benchmarks)  
**Owner:** Narmin (`feat/finance-sensitivity-reporting`)\
**Status:** Separate module inside `apps/engine` (`engine.financial_analysis`), coexisting cleanly alongside Muhammad's `delay-v1` (`T5.1`, `T5.3`) and `delay-cost-v1` (`T5.2`).

This document explains how the financial analysis modules fit into the `qaramanis/grideye` monorepo workflow and how other developers and agents (`apps/engine`, `apps/worker`, `apps/web`) can integrate with them.

The [financial reference manifest](../data/reference/financial/MANIFEST.md) links the pinned data, mock project inputs and offline validation command. Its benchmark table distinguishes the historical Belgian VoLL used in D4 from the value set by Belgium's 2022 amendment.

## Financial relevance and reassessment

Import the typed contracts from `engine.financial_analysis.relevance`. The app can call these
functions from its server-side integration once it has mapped its event and scenario records.
The existing HTTP endpoints and OpenAPI contracts are used for their existing calculations.

1. **Intelligence and application API.** Pass an `AssessmentContext` with the available record IDs
   and independent event and scenario origins. Supply one or more `ImpactLink` values with the
   exposed project, asset or business activity, its potential consequence and the source of the
   linkage. A plausible but unconfirmed link goes to analyst review. A scenario spec can also
   identify a project delay, a named outage or another explicit technical stress. An event with no
   identified pathway can remain in the intelligence queue.
2. **Financial eligibility.** Call `assess_financial_eligibility(EligibilityRequest(...))` before
   paying for any additional analysis. It returns a readiness state, applicable model versions,
   resolved input provenance and gaps. `eligible_ready` describes input readiness for the selected
   pathway, and the actual model still validates and executes the calculation. An existing grid
   screen can satisfy the operational screening input. Matched economics have additional input
   requirements. Pass project assumptions in `ProjectProfile` or `ProjectInputs`. A compatible
   mock can be offered without using it. Select it explicitly or use a scenario whose project key
   already identifies a mock.
3. **Application API and reporting.** Call `assess_financial_materiality(MaterialityRequest(...))`
   with the exact engine run and its Cost of Disruption result. The same binding used for
   departmental reports checks the event, scenario and run identity. With no analysis, coverage
   is `unknown`. When available, a `MatchedSystemImpact` can carry the existing
   `SystemImpactResponse`, run hash, scope and input provenance. The caller verifies the link to
   the underlying matched technical runs and the VoLL geography before attaching it. Its
   non-shedding system cost and societal reliability valuation are separate metrics. Cost of
   Disruption gaps still describe that calculator's own screening coverage.
4. **Frontend.** Use `filter_materiality` for the coverage filter, including unassessed rows.
   To sort values, supply a `MetricComparison` matching metric ID, perspective, unit, horizon,
   scope, source, basis, scenario/event origins and illustrative flag. Set a common
   `comparison_scope` only for assessments with a comparable exposure and calculation basis.
   Operator line items and geographic reliability estimates retain their own scopes. Use the
   signed value convention of the displayed metric, such as positive for adverse `npv_loss`.
   The supported models price in EUR. No currency conversion is provided. Render null or absent
   metrics as unavailable and render numeric zero as zero. Use `departments` to link interested
   audiences to the result. The alert service retains its own severity, urgency, confidence and
   notification priority.
5. **Application API reassessment.** Capture `financial_assessment_snapshot` when you retain the
   result, including available dataset versions and any bound matched system result. Put external
   calculation inputs such as a commissioning date in the applicable input group and descriptive
   edits in `metadata`. Compare old and new snapshots using
   `assess_financial_reassessment(previous, updated)`. Keep stable event and scenario record IDs.
   The result reports changed values and recalculation categories. A numeric change has a direction
   and absolute magnitude in the original unit. A change in the source class from mock to approved
   project inputs can matter even when the value is identical. The caller decides when to schedule
   work and which previously assessed case to update.

Example response excerpts follow.

```json
{
  "context": {"event_id": "permit-example", "event_origin": "historical"},
  "status": "eligible_partial",
  "models": ["finance-v4"],
  "missing_inputs": ["remaining_capex_m_eur", "annual_revenue_m_eur"],
  "mock_assumptions_available": true,
  "analyst_confirmation_required": false
}
```

```json
{
  "context": {"event_origin": "synthetic", "scenario_origin": "synthetic"},
  "coverage": "partial",
  "illustrative": true,
  "metrics": [
    {"id": "system_resource_cost", "perspective": "system_economic", "value": 0.3,
     "currency": "EUR", "unit": "EUR million", "horizon": {"basis": "period", "hours": 24}},
    {"id": "incremental_unserved_energy", "perspective": "societal", "value": -100,
     "currency": null, "unit": "MWh", "horizon": {"basis": "period", "hours": 24}}
  ]
}
```

```json
{
  "current": false,
  "reassessment_recommended": true,
  "changes": [
    {"group": "financial", "field": "delay_months", "previous": 6, "updated": 8,
     "direction": "increased", "magnitude": 2}
  ],
  "recalculation": ["financial"]
}
```

| Rule | Existing support | Financial addition and remaining integration | Coverage |
|---|---|---|---|
| **61 · Scenario analysis trigger** | Scenario Builder and analyst-driven run/confirmation | Eligibility exposes a potential consequence and missing technical input. The application owns the scenario trigger and consent to run. | Financial support |
| **62 · Financial analysis trigger** | Existing calculators and project input resolver | Deterministic exposure and feasibility assessment. Intelligence/API must supply identified exposure and invoke it. | Financial side implemented |
| **63 · Financial materiality** | Cost of Disruption and financial/economic outputs | Signed, scoped metrics, coverage and comparable sorting. Application must attach the assessment to the analyst workflow. | Financial side implemented |
| **64 · Material change** | Scenario spec/run and financial input hashes | Field-level comparison with provenance transitions. Application must capture changed inputs and decide whether to alert. | Financial side implemented |
| **65 · Financial data availability** | Model validation and structured missing inputs | Pre-run readiness, mock availability and post-run coverage. The app supplies project and simulation fields and displays gaps. | Financial side implemented |
| **66 · Financial data provenance** | Input sources, observation dates, mock labels and pinned references | Event and scenario origin kept alongside financial assumptions. The app provides origin from the event record and the scenario workflow. | Financial side implemented |
| **67 · Financial uncertainty** | One-way ranges, tornado, two-way points and explicit weighted cases | Reuse calculated sensitivity and available alternatives. The UI presents caveats and weighted results only with their supplied probabilities. | Financial side implemented |
| **68 · Cost classification** | Departmental metric definitions and lenses for project, operator, system and societal cost | Per-metric departments and comparison basis, with financing identified separately and matched non-shedding cost kept distinct. System and operator integration still depends on scoped outputs. | Financial side implemented |
| **69 · Financial reassessment** | Run identity and reusable calculation requests | Snapshot comparison recommends which inputs to recalculate. Persistence and rerun decisions remain application responsibilities. | Financial side implemented |

## Saved Scenario Builder demo handoff

The demo target is `apps/web`. Its server already stores the engine's full
`ScenarioRunResponse` in `sim_run.outputs`. Reuse it through
`apps/web/lib/server/scenarios.ts::getScenarioRun`; keep the returned `runId` for the
application and `scenario_run_hash` for finance binding. The technical solver runs only
when the user runs or changes the scenario.

### Reusable demonstration fixtures

Each JSON fixture contains the scenario request, exact stored-engine response shape,
finance inputs, Cost of Disruption response, departmental report, eligibility and
materiality. These are offline exports. To rehearse the real saved-run flow, submit the
fixture's `scenario_request.spec` through the existing Builder and use the database run
ID that it returns. Use the resulting stored response for the finance call.

| Fixture | Inputs and verified outputs | Analyst decision and limits |
|---|---|---|
| [Project delay](../apps/engine/tests/fixtures/financial-demo/project-delay.json) | Six months, explicit `mock_onshore_line` profile, scenario NPV **€369.2m**, signed ΔNPV **−€42.9m**, incremental CAPEX **€9.6m**, net additional expenditure **€19.2m**. Funding **€11.52m debt / €7.68m non-debt** and **€3.43752m** incremental interest. At a discount rate one percentage point above the central value, NPV is **€278.76m**. Finance report. | Compare schedule recovery against carrying and deferred revenue. A residual NPV loss is needed to price a mitigation alternative. |
| [Project delay and equipment shock](../apps/engine/tests/fixtures/financial-demo/project-delay-and-equipment-shock.json) | Same profile and delay, plus explicit **+10%** equipment price override on **€189m** exposed spend. Equipment uplift **€18.9m**, incremental CAPEX **€28.5m**, net additional expenditure **€38.1m**, scenario NPV **€350.9m** and signed ΔNPV **−€61.2m**. Funding **€22.86m debt / €15.24m non-debt** and **€4.01586m** incremental interest. At a discount rate one percentage point above central, NPV is **€260.52m**. Finance report. | Validate which procurement packages remain exposed. Compare an indexed bid or earlier procurement using approved assumptions and a separate residual-loss case. |
| [Substation outage](../apps/engine/tests/fixtures/financial-demo/substation-outage.json) | Hypothetical 24-hour Belgian 380 kV outage on a real modelled asset, Drogenbos, from `dcflow-gridkit-v3`. **11,818.4 MWh** screened Belgian unserved energy and **€151.65938m** societal reliability proxy at **€12,832.48/MWh**. The redispatch screening item is **€0**. Changing the VoLL benchmark by ±20% gives **€121.33m–€181.99m**. Economics and System Planning report. | Review duration and backfeed assumptions and request matched dispatch before pricing system impact. CAPEX, project NPV, funding and interest are inapplicable here. Matched system costs, zonal baseline/scenario shedding and embedded penalties are missing. |

Both project cases are `eligible_ready` and `assessed` on illustrative inputs. They use
the same **€412.2m** on-schedule NPV. The engine rounds the baseline, case and signed
delta independently. In both cases carrying cost is **€19.2m**, of which **€9.6m** is
capitalised. The remaining carrying cost adds to cash expenditure. The cases use a
generic mock profile and pinned macro benchmarks, with an explicit user-input price
shock in the second case. Risk and report calculations retain the unrounded NPV losses
of approximately **€42.919017m** and **€61.242256m**. The outage is `eligible_ready`
for screening and `partial` for materiality. Its reliability value is societal and
conditional. All three are
hypothetical scenarios and have no source event. The full exports retain per-input
origin, sensitivity status, method limitations and missing inputs.

Regenerate from `apps/engine` with
`uv run python scripts/export_financial_demo.py --output-dir tests/fixtures/financial-demo`.
The exporter fixes the reference date and report generation time for repeatability.

### Financial validation safeguards

The scenario run hash binds an analysis to a run. It does not authenticate the financial
outputs. Keep the engine's analysis-to-report chain server-side. The application must
load the authorised saved scenario, execute Cost of Disruption, and pass the server's
analysis directly into reporting and materiality. Accept only scenario IDs, validated
assumptions and display options from the browser. Keep the engine report endpoint on
the application server's private service path. The stateless engine cannot establish
who created a supplied analysis object.

Equal simulation durations are a basic check. For confirmed operational economics,
verify the paired run identities, matched snapshots and interval weights, actual embedded
shedding penalties, unserved energy by jurisdiction, applicable dated VoLL and model and
input provenance. The operational Cost of Disruption path remains partial without these
inputs. Its pinned Belgian financial benchmark is **€12,832.48/MWh**. The legacy grid
screen can contain a separate technical benchmark. Use the financial estimate once, under
societal reliability, and keep it separate from operator expenditure.

The detailed valuation displays NPV and its change to €0.1m. Risk, expected loss and
mitigation use the unrounded valuation change. The legacy comparison uses unrounded
discounted values for mitigation decisions. Its annual delay buckets and the exclusion of
the separately applied disruption charge from legacy IRR and payback remain screening
conventions. The extended valuation is the demo path.

### Minimal proposed web contract

Implement after web ownership is agreed. Use
`POST /api/scenarios/runs/[id]/finance` in
`apps/web/app/api/scenarios/runs/[id]/finance/route.ts`. Reuse UUID validation and
the saved-run access path from `apps/web/app/api/scenarios/runs/[id]/route.ts`.
Current v1 saved-run GET has no per-user lookup. Keep the demo endpoint behind the
same application access boundary, with public reference data and a server allowlist
of mock profiles. Approved project records require the application's authorised
project lookup before they can be enabled. Do not accept client-supplied run payloads
or profile identifiers that bypass project permissions.

```ts
type DemoFinanceRequest = {
  inputs:
    | {
        kind: "mock";
        mockProjectId: "mock_onshore_line";
        overrides?: { equipment_price_shock_pct?: number };
      }
    | { kind: "operational_screen" };
  department?: "finance" | "economics_system_planning" | null;
};

type DemoFinanceResponse = {
  runId: string;
  analysis: CostOfDisruptionResponse;
  report: DepartmentReportsResponse | null;
  reportState: "available" | "not_requested" | "not_applicable" | "unavailable";
};
```

1. **Engine client.** In `packages/engine-client/src/index.ts`, export
   `CostOfDisruptionRequest`, `CostOfDisruptionResponse`,
   `DepartmentReportsRequest` and `DepartmentReportsResponse` from generated
   `components["schemas"]`. Add `costOfDisruption` and `departmentReports` to
   `ENGINE_PATHS`. Regenerate `src/schema.d.ts` from OpenAPI when the engine
   contract changes. The first demo can display existing typed HTTP outputs.
2. **Server.** In `apps/web/lib/server/scenarios.ts`, add a helper using the existing
   `getScenarioRun` and `callEngine`. Validate the request with a strict discriminated
   schema. Require an explicit compatible mock for project delay. Operational screening
   accepts no project profile or shock. Use a server-pinned `as_of` of `2026-12-09`
   for these fixtures. Send `{ scenario: run.result, as_of, mock_project_id, overrides }`
   with the project-only fields omitted for operations. Require the exact persisted
   result that passed the saved-run read checks. For an incompatible older payload,
   explain that a compatible run is needed and leave the stored result intact.
3. **Departmental report.** If the caller requests a supported department and receives
   valid analysis, call `/v1/financial-analysis/department-reports` with
   `{ scenario: run.result, analysis, department }`. Omit evidence in the fixture.
   Attach evidence in a later integration only when it matches the run. A separate
   report failure leaves analysis visible with `reportState: "unavailable"`.
4. **UI.** In `apps/web/lib/queries/scenarios.ts`, add the action as a mutation,
   keyed to the selected run in client state. In
   `apps/web/components/scenarios/scenario-result.tsx`, show **Analyse finances**,
   an explicit mock selector on project delay and an optional equipment shock.
   Disable duplicate submissions while loading. Display available metrics for
   `partial` results and list missing inputs. For `unavailable`, show the reason.
   Preserve numeric zero and signed ΔNPV. Label model output, mock assumptions,
   published benchmarks, duration and valuation date. Show operator and societal
   costs separately. The sampled reliability valuation belongs in the societal
   section. Use a 400 response for invalid bodies or IDs, 404 for an inaccessible
   or missing run, 422 for rejected finance inputs, and a retryable 503 for engine
   failure. Finance failures leave the existing scenario result available. Return
   the response with `Cache-Control: no-store`.

The demo uses one web action and the existing engine endpoints. Eligibility and
materiality are verified in the fixture exports. Live reassessment, analyst queue
sorting, incident PDF integration and matched operational economics can follow
after the scenario demo. For matched economics the simulation owner still needs
to provide matched run identity, weighted intervals, zonal shedding, embedded
penalties and relevant model/input versions.

## Wave 2 — Cost of Disruption in Scenario Lab

The backend adds `POST /v1/financial-analysis/cost-of-disruption` (OpenAPI operation `analyzeCostOfDisruption`). The existing `/v1/scenario/run` contract stays intact. The Scenario Lab server can send the successful **engine-produced** `ScenarioRunResponse` to the new endpoint after the scenario run. It should use the result of its own engine call or a stored run, since the financial endpoint consumes the supplied technical results without rerunning the grid solver.

Minimum request body:

```ts
const payload = { scenario: scenarioRunResponse }
```

Optional request fields are defined below.

| Field | Contract |
|---|---|
| `as_of` | ISO date. Defaults to the pinned reference vintage `2026-12-09`. Use the applicable scenario date for historical cases. The contemporary Belgian benchmark is omitted for dates before its published 2022 date. The pinned ECB snapshot is used only from its retrieval date onward. |
| `project_assumptions` | For a project delay, the server can send `{project_key, source, observation_date?, source_url?, limitation?, inputs}` from a stored project profile. The key must match the spec. The repository has no production financial profile store yet. |
| `mock_project_id` | Explicit opt-in for a pinned mock profile (`mock_onshore_line`, `mock_onshore_hvdc`, `mock_interconnector`, `mock_offshore_hub`). A scenario deliberately named with an exact mock key may also resolve that profile directly. An actual project receives no mock values by category alone. |
| `overrides` | User-supplied `ProjectInputs`. These take precedence over a project profile and a selected mock profile. An explicit `equipment_price_shock_pct` requires `exposed_equipment_m_eur`. `incremental_capex_m_eur` is separate spend excluding carrying costs, mitigation and any shock entered separately. The scenario's delay always comes from `delay_years × 12`. |
| `residual_project_npv_loss_m_eur` | Optional residual loss from a comparable case on the same detailed project NPV basis, before mitigation spend. BCR also needs `mitigation_cost_m_eur` at present value. |
| `event_probability_pct` | Optional explicit probability for the delay case against its on-schedule baseline. The complement is assigned to the on-schedule case. Leave blank for an unweighted loss range. Evidence and confidence scores do not enter these fields. |

Render the result using these keys:

- `scenario_spec_hash`, `scenario_run_hash`, `event_id`, `inputs_hash`, `as_of`, `scenario_type`, and `model_versions` identify the scenario and analysis inputs. The run hash binds the entire scenario response, including the resolved context and outputs. Store the full input response and resolved provenance if persisting it.
- `status` is `complete` when the detailed project valuation, budget, funding, interest and deferred benefits can run. `partial` means some supported results are available. `unavailable` means no new analysis is available. Sections can be `not_applicable` for the scenario, such as system economics for project delay. Unknown scenario types, mismatched specs and invalid values return HTTP 422.
- `project_financial` includes the detailed valuation with baseline and scenario NPV, IRR and payback, plus budget exposure, carrying costs, the deferred-revenue timing effect, funding, interest, risk and optional mitigation. The timing effect is already reflected in NPV. Show `sensitivity` as the existing finance-v4 sensitivity points.
- `operator_financial` carries separate expenditure, investment and tariff **proxies** with their original units, sources and formulas. `system_economic` exposes the reported shedding quantity where available and leaves adjusted system costs null until matched dispatch outputs exist. `societal` contains separately priced Belgian unserved energy in EUR million or deferred project benefits.
- `screening.outputs`, `screening.delay_finance`, and `screening.assumptions` preserve the legacy screening figures and sources. The legacy `elia_cost_eur` includes societal VoLL. Render it as legacy screening, outside the operator expenditure section.
- `illustrative`, `assumptions`, `missing_inputs` and `limitations` provide labels and provenance for each view. A missing input marked `required: false` describes an optional analysis. Always display the date and source alongside a reference assumption. Show null or absent calculations as unavailable.

Use the checked-in OpenAPI for the full request/response definitions. The backend returns results offline. A local checkout reads the pinned files from `data/reference/financial`. Compose mounts that directory read-only and sets `ENGINE_FINANCIAL_REFERENCE_DIR`. Deployments using the engine image directly can mount the same directory and set that environment variable. The financial endpoint does not change scenario run, action or technical costs. A coordinated follow-up with the scenario/grid owners is needed to update the legacy VoLL, split the legacy blended cost headline, and supply matched dispatch and zonal shedding outputs.

### Enhanced sensitivity contract

`analyzeCostOfDisruption` returns `enhanced_sensitivity` alongside the original `sensitivity` array. Existing clients can continue reading `sensitivity`. New clients should use `enhanced_sensitivity.available_parameters` to populate controls and `points` to display results or explain rejected and unavailable inputs. The scenario identifier is `scenario_spec_hash`. The top-level `inputs_hash` also distinguishes explicitly supplied sensitivity configurations.

This example requests a custom one-way sweep and an absolute two-way grid for a project delay. Pass these options with the usual `scenario` and project assumptions:

```json
{
  "sensitivity_options": {
    "parameters": [
      {"parameter": "remaining_capex_m_eur", "mode": "relative_pct", "changes": [-20, 20]},
      {"parameter": "discount_rate_pct", "mode": "percentage_points", "changes": [-1, 1]},
      {"parameter": "delay_months", "mode": "value", "changes": [0, 6, 12]}
    ],
    "two_way": {
      "delay_months": [0, 6, 12],
      "equipment_price_shock_pct": [0, 10, 20],
      "metrics": ["npv_m_eur", "npv_loss_m_eur", "additional_expenditure_m_eur"]
    }
  }
}
```

- Omit `parameters` for the finance-v4 defaults, including visible no-op points when a central assumption is zero. An explicit array replaces the defaults. Send `[]` for a matrix-only response. `relative_pct` multiplies by `1 + change / 100`. `percentage_points` adds to a percent-valued rate. `value` sets the parameter in its native unit. A 6.5% rate becomes 7.15% with a 10% relative move and 7.5% with a one-point move.
- Each point returns the variable, label, unit, original value and provenance, requested mode and change, finite effective value when known, status and reason. Valid points include central and adjusted values and signed changes in EUR million. NPV points also include `baseline_npv_m_eur`, `adjusted_npv_m_eur`, `npv_change_m_eur`, `absolute_npv_change_m_eur` and `npv_change_pct`. The percentage is null when the central NPV is zero or negative at finance-v4 reporting precision. Enhanced points use unrounded model values. The original list retains its original rounding.
- `tornado` ranks parameters within their metric by the largest absolute movement among valid points. Plot each side from its signed `change_m_eur`. `lower` and `upper` refer to parameter values below and above the original input, so either side can have a positive or negative effect and either side may be null. `asymmetric` compares the two endpoint changes and is null when one side is missing.
- `two_way.cells` is a flat, row-major list ordered by the supplied delay then shock axes. Each cell has the two absolute coordinates, `status`, optional `reason`, and `values_m_eur` containing the requested metrics. Invalid cells retain null metrics. NPV loss is on-schedule NPV minus case NPV, using each cell's corresponding unshocked, on-schedule counterfactual. Additional expenditure is the signed nominal CAPEX increment plus expensed carrying cost. Financing interest and mitigation spend are excluded. Equipment price shocks apply only to the same eligible expenditure used by the detailed valuation.
- CAPEX and remaining CAPEX are offered according to the valuation perspective. CAPEX escalation requires the valuation-date price basis. Financing and mitigation ranges are opt-in and need a resolved central calculation. They return incremental interest and conditional net benefit respectively. They do not change unlevered NPV.
- Operational defaults sweep `grid_duration_hours` and `belgian_voll_eur_mwh` only when the scenario supplies Belgian unserved energy and applicable VoLL. Duration scales the observed modelled unserved MW without rerunning the solver. These results belong in the societal section. Operator proxies and unavailable system economics remain separate. With no supported metric, the response explains the limitation and supplies no default points.
- Limits are 16 one-way ranges of up to 8 values each and an optional grid of up to 8 × 8 cells. Project delay axes support 0 to 72 months. Request-shape or size errors return HTTP 422. Individual unknown or invalid perturbations are returned as `rejected` points, and calculations with missing prerequisites appear as `unavailable`. Neither is plotted in the tornado.

### Departmental reporting for Scenario Lab

`POST /v1/financial-analysis/department-reports` (OpenAPI operation `generateDepartmentReports`, model `department-report-v1`) renders audience-specific reports from one paired result. It selects and labels figures already calculated by Scenario Lab, Cost of Disruption and enhanced sensitivity. It uses the Scenario Lab action rules and event evidence supplied by the existing caller. Calculations, actions, evidence and pinned observations stay traceable to their source. Report generation is stateless and deterministic apart from the generation timestamp.

Keep both full engine responses from the same run on the Scenario Lab server. Send only engine-produced payloads to the reporting endpoint, and let the browser supply a run identifier, a department and authorized assumption edits. Apply the existing access rules before loading event evidence or actual financial inputs. The SHA-256 run hash and screening field checks establish consistency between the two payloads. The hash is public and grants no trust to financial results supplied by the browser.

```ts
const scenario = await engine.post("/v1/scenario/run", scenarioRequest)
const analysis = await engine.post("/v1/financial-analysis/cost-of-disruption", {
  ...financialInputs,
  scenario,
})
const reports = await engine.post("/v1/financial-analysis/department-reports", {
  scenario,
  analysis,
  department: "treasury",
})
```

Omit `department` or send `"all"` for all applicable reports. An inapplicable department returns HTTP 200 with an empty `reports` list and its key in `not_applicable_departments`. A mismatched run, stale analysis without a run hash, or mismatched evidence returns HTTP 422. Send optional `evidence` from the existing event record, using the same `EventContext` as the scenario run and mapping the source articles to the reporting DTO. Preserve the original outlet and source name, publication date, source tier, GDELT and syndication flags. A syndicated copy provides no independent corroboration.

| Request | Required input | Optional inputs |
|---|---|---|
| `POST /v1/scenario/run` | `spec` with the selected scenario type and its parameters | `event`, `grid`, `projects` |
| `POST /v1/financial-analysis/cost-of-disruption` | Full `scenario` response | `as_of`, `sensitivity_options` and the project-only inputs listed above |
| `POST /v1/financial-analysis/department-reports` | Full `scenario` and `analysis` responses from the same run | `department`, `evidence` |

#### Workflows and error handling

- **Project delay.** Select a spec such as `{type: "project_delay", title: "Illustrative six-month delay", params: {project_key: "mock_onshore_line", delay_years: 0.5}}`. Send an explicit `mock_project_id: "mock_onshore_line"` and label the result illustrative. For an actual tracked project, pass the matching key and name in `projects` and send `project_assumptions: {project_key, source, observation_date, inputs}` in the analysis request. A forward-looking profile requires actual and remaining CAPEX and remaining construction years. A full-project profile requires total CAPEX and planned construction years. Both require annual revenue, annual OPEX, operating life and monthly carrying cost. Approved budget, financing and economic-benefit assumptions unlock their respective sections. `overrides` are explicit per-run values.
- **Operational disruption.** Select an outage spec such as `{type: "outage", title: "Station outage", params: {disruption: "substation_outage", bus_id: selectedStation.id}, duration_hours: 24}`, where the ID comes from the existing model's station selection. Send the returned scenario and an applicable `as_of` date to the financial endpoint. Render system, operator screening and societal sections separately. If reliability sensitivity is available, show the modelled duration and VoLL sweep. Missing dispatch costs still allow grid and reliability results to render.
- **Charts.** Group `enhanced_sensitivity.tornado` by `metric` and plot each available signed endpoint change from zero with the native assumption unit on its label. For `two_way`, use the supplied delay and equipment-shock arrays as ordered axes and render one selected metric from `values_m_eur`. Treat a null value as a gap and show the cell's `reason`. Reports reuse a limited set of these tornado findings. Use the original analysis for the full sweep and matrix.
- **Graceful degradation.** Show `partial` and `unavailable` results with their available figures and missing inputs. Treat HTTP 422 as invalid input, stale pairing or mismatched event evidence and show the corresponding `detail`. If a saved analysis lacks `scenario_run_hash`, rerun Cost of Disruption against the saved trusted scenario with the original assumptions. If the scenario response is also missing, rerun the scenario and then the analysis. Keep the existing scenario results visible if analysis or reporting fails, and allow retrying that step.

```ts
const evidence = {
  event: scenarioRequest.event,
  confidence: eventRecord.confidence,
  relevance: eventRecord.relevance,
  assessment: eventRecord.relevanceReason,
  categories_origin: eventRecord.categoriesOrigin,
  classify_version: eventRecord.classifyVersion,
  sources: eventRecord.sources.map(source => ({
    article_id: source.articleId,
    title: source.title,
    url: source.url,
    outlet: source.outlet,
    language: source.language,
    source_name: source.sourceName,
    published_at: source.publishedAt,
    source_tier: source.sourceTier,
    via_gdelt: source.viaGdelt,
    is_syndicated_copy: source.isSyndicatedCopy,
    is_representative: source.isRepresentative,
  })),
}
```

| Department key | Main content |
|---|---|
| `finance` | On-schedule and scenario valuation, NPV loss, IRR and payback, budget variance, CAPEX and OPEX, net expenditure and NPV drivers. Operational cases show scoped expenditure and investment proxies where available. |
| `treasury` | Additional funding, debt and non-debt shares, borrowing rates, interest and separately requested financing sensitivity. |
| `procurement` | Exposed equipment spend, explicit price shocks, equipment CAPEX change, purchase and connection proxies, pinned cost context and conditional mitigation. |
| `project_delivery` | Delay, conditional commissioning slip, carrying costs, remaining spend, deferred revenue and benefits, and relevant sensitivities. Large-load cases can show connection and reinforcement proxies. |
| `grid_operations` | Grid-model impacts, capacity deratings, islanding, unserved energy and scoped redispatch, connection and reinforcement screening. Applicable reliability sensitivities retain their societal metric label. |
| `economics_system_planning` | System economics when supplied by the analysis, Belgian reliability losses and VoLL, deferred benefits, and dated observed Elia congestion spend as historical context. |
| `security_risk` | Event classification and supporting evidence, infrastructure consequences, conditional exposure, existing actions and verification needs. Available for outage and event-linked runs. |
| `executive_management` | Material shared figures, sensitivity drivers, actions, alternatives and inputs required before a decision. |

The envelope identifies the event, scenario type, spec hash, run hash, financial inputs hash, analysis date, overall analysis status, UTC generation timestamp and model versions. It includes the engine metadata and assumptions used across the returned reports. Each report provides a stable `report_id` for the same department and inputs, `title`, `executive_summary`, `scenario_description`, `analysis_status`, `illustrative`, `metrics`, `sensitivity_findings`, evidence, recommended actions, decision alternatives, `mitigation`, `assumptions`, `missing_information` and `limitations`. Use the OpenAPI schemas for the complete types.

Render metrics with their `perspective`, `unit`, `origin`, source and `basis`. Render null values with `status: "unavailable"` and use the report's missing information to explain why. An absent metric is outside the report's available scope. A partial report can still contain usable estimates. Preserve `illustrative` on all displays and exports. Render tornado bars by `metric` because NPV, interest, mitigation and societal losses have different meanings. Show `conditional` for actions and alternatives, with `action_rank` linking an alternative to an existing action. Evidence confidence comes from the evidence assessment. Expected mitigation values only come from the financial analysis when supplied with an explicit event probability.

#### Example reports

The following response excerpts omit other report fields. The Treasury example uses the illustrative onshore-line profile, six months of delay and a 10% equipment price shock.

```json
{
  "department": "treasury",
  "analysis_status": "complete",
  "illustrative": true,
  "metrics": [
    {"id": "funding", "value": 38.1, "unit": "EUR million", "perspective": "project_financial"},
    {"id": "debt_funding", "value": 22.86, "unit": "EUR million", "perspective": "project_financial"},
    {"id": "non_debt_funding", "value": 15.24, "unit": "EUR million", "perspective": "project_financial"},
    {"id": "incremental_interest", "value": 4.01586, "unit": "EUR million", "perspective": "project_financial"}
  ]
}
```

The Economics and System Planning example uses the Zeebrugge station-outage fixture. Grid Operations receives the modelled 955.3 MWh of unserved energy, eight islanded substations and the scoped redispatch proxy. Its operational figures do not include societal VoLL.

```json
{
  "department": "economics_system_planning",
  "analysis_status": "partial",
  "illustrative": false,
  "metrics": [
    {"id": "system_cost", "value": null, "status": "unavailable", "unit": "EUR million", "perspective": "system_economic"},
    {"id": "reliability_loss", "value": 12.258868144, "unit": "EUR million", "perspective": "societal", "origin": "model"},
    {"id": "voll", "value": 12832.48, "unit": "EUR/MWh", "perspective": "societal", "origin": "benchmark"},
    {"id": "historical_congestion_expenditure", "value": 26930.0, "unit": "EUR/month", "perspective": "historical_context", "origin": "observed"}
  ]
}
```

The data manifest documents the pinned sources and applicable reuse terms. Report snapshots show the observation period and source URL, and the retrieval timestamp where recorded. The material cost index uses Yahoo Finance data for non-commercial prototype use. Eurostat residential construction growth is a proxy for context, and Elia's historic monthly congestion expenditure is a separate observation. The report adds no combined disruption total. It omits the legacy VoLL amount attached to an action and preserves the recommendation text. Funding shares are components of funding, and carrying costs and deferred revenue already enter project valuation. [Financial reference manifest](../data/reference/financial/MANIFEST.md)

For direct engine-image deployment, mount `data/reference/financial` at the directory named by `ENGINE_FINANCIAL_REFERENCE_DIR` and mount `commodities_eur_panel_5y.csv` in its parent directory. Compose supplies both read-only. Scenario Lab wiring and any export or delivery workflow belong to their existing application owners. Complete operational economics still depends on matched dispatch and zonal shedding outputs. Real-project reports depend on approved project inputs, schedules and relevant vendor terms.

---

## 1. Two Complementary Financial Modules in `apps/engine`

`apps/engine` currently hosts two complementary financial modules so neither workstream blocks the other:

| Module | Endpoint(s) | Model version(s) | Primary focus | Owner |
|---|---|---|---|---|
| `engine.finance` (`T5.2`) | `POST /v1/finance/compare` | `delay-cost-v1` | Fast screening comparison (**Baseline vs Unmitigated vs Mitigated**), equipment-share price shock, weighted exposure (`Σ wᵢ × ΔNPVᵢ`), discounted mitigation BCR | Muhammad |
| `engine.financial_analysis` (`T5.2a`) | `POST /v1/financial-analysis/*` | `finance-v4`, `impact-v1`, `financing-v1`, `risk-v1` | Detailed multi-perspective analysis: **forward-looking** vs **full-project** DCF (`actual_capex_m_eur` sunk vs remaining), budget variance vs `approved_capex_m_eur`, capitalised vs expensed delay, exact fractional-year timing, operating escalation, **system/VoLL impact** (without double-counting PyPSA penalties), **deferred societal benefits**, **debt funding & interest exposure**, and **risk-exposure / break-even mitigation** | Narmin |

### Why keep them separate for now?
1. `POST /v1/delay/estimate` + `POST /v1/finance/compare` stay 100% stable for `G4` screening and `T4.6` engine triggers.
2. `POST /v1/financial-analysis/*` exposes the full multi-perspective financial & economic toolkit over OpenAPI (`apps/engine/openapi.json`) so `apps/worker`, `apps/web`, and `T5.4` (`grid/screen`) can integrate piece by piece without breaking existing contracts.

---

## 2. Monorepo Workflow & Integration Map

```
apps/worker (score / engine queue)
  ├── Screening flow:  POST /v1/delay/estimate  ──► POST /v1/finance/compare (delay-cost-v1)
  ├── Project finance: POST /v1/financial-analysis/valuation (finance-v4: forward_looking or full_project)
  │                    POST /v1/financial-analysis/capex
  ├── Grid / VoLL:     POST /v1/grid/screen (T5.4) ──► POST /v1/financial-analysis/system-impact (impact-v1)
  │                                                └──► POST /v1/financial-analysis/deferred-benefits
  ├── Financing:       POST /v1/financial-analysis/funding (financing-v1)
  │                    POST /v1/financial-analysis/interest-exposure
  └── Risk decisions:  POST /v1/financial-analysis/risk-exposure (risk-v1)
                       POST /v1/financial-analysis/mitigation

apps/web ◄── packages/engine-client (generated via `pnpm gen:engine` from `apps/engine/openapi.json`)
```

### Rules for every caller (`CLAUDE.md` §7 & §11)
- **Stateless HTTP contract:** All inputs arrive in the request; every response returns `engine_version`, `data_origin: "model"`, and explicit `assumptions` (`source: "request"` or `"illustrative_screening_default"`).
- **No LLM arithmetic:** AI agents may propose structured scenario inputs from verified records or ask the user for missing assumptions, never compute financial numbers or invent probabilities (`AI confidence != event probability`).
- **Keep perspectives separate:** Do **not** sum project NPV loss, CAPEX budget overrun, system redispatch/VoLL cost, financing interest expense, and deferred societal benefits into one number — they measure different perspectives and can overlap.
- **No local filesystem state:** Unlike the earlier `grideye-troullos` POC (`~/.cache/grideye/ecb`), `engine.financial_analysis.macro_data` uses an **in-memory** TTL cache and accepts caller-supplied `macro_overrides`. For production/worker pipelines, `apps/worker` should fetch or cache ECB/Eurostat observations in Postgres (`series` / `observation`) and pass them into engine calls as explicit values or `macro_overrides`.

---

## 3. HTTP Endpoints & Python Interface

### HTTP endpoints (`apps/engine/src/engine/financial_analysis/router.py`)
All routes are under `/v1/financial-analysis` and emit typed Pydantic v2 schemas in `apps/engine/openapi.json`:

| Endpoint | Operation ID | Model | Purpose |
|---|---|---|---|
| `POST /v1/financial-analysis/valuation` | `evaluateFinancialValuation` | `finance-v4` | Full-project or forward-looking DCF (`npv_m_eur`, `irr_pct`, `payback_years`), baseline comparison, `budget_exposure`, `capex_breakdown`, fractional `cash_flow_schedule`, `operating_projection`, one-at-a-time `sensitivity` |
| `POST /v1/financial-analysis/capex` | `calculateCapexExposure` | `finance-v4` | Approved vs actual vs remaining vs incremental CAPEX and pre-existing vs scenario budget variance |
| `POST /v1/financial-analysis/system-impact` | `calculateSystemImpact` | `impact-v1` | Compares matched baseline & disrupted PyPSA runs (`hours`, `system_cost_meur`, `shed_mwh`), strips embedded `model_penalty_eur_mwh` before applying external `voll_eur_mwh` |
| `POST /v1/financial-analysis/deferred-benefits` | `calculateDeferredBenefits` | `impact-v1` | PV loss from postponing annual societal/system benefits by `delay_months` |
| `POST /v1/financial-analysis/funding` | `calculateFundingRequirements` | `financing-v1` | Splits additional expenditure into debt vs non-debt funding |
| `POST /v1/financial-analysis/interest-exposure` | `calculateInterestExposure` | `financing-v1` | Fixed vs floating vs new debt interest cost with volume vs rate driver decomposition |
| `POST /v1/financial-analysis/risk-exposure` | `calculateRiskExposure` | `risk-v1` | Min/max/range across scenarios; `expected_loss_m_eur` only when probabilities are supplied for every scenario and sum to `100%` |
| `POST /v1/financial-analysis/mitigation` | `compareMitigation` | `risk-v1` | Conditional net benefit, BCR, break-even probability (`%`), and optional expected net benefit |

### Python interface (`engine.financial_analysis.interface`)
Python callers (such as future `T5.4` or evaluation scripts) can import any of the 23 functions directly:

```python
from engine.financial_analysis import interface as financial
```

Functions exported:
- **Valuation (`finance-v4`):** `npv`, `irr`, `payback_year`, `escalate_amount`, `calculate_capex_exposure`, `project_operating_amounts`, `cash_flows`, `cash_flow_schedule`, `evaluate_scenario_assumptions`, `sensitivity`
- **Economic impact (`impact-v1`):** `calculate_system_impact`, `calculate_deferred_benefits`
- **Financing (`financing-v1`):** `calculate_funding_requirements`, `calculate_interest_exposure`, `evaluate_financing_with_macro_data`
- **Risk (`risk-v1`):** `calculate_risk_exposure`, `compare_mitigation`
- **Macro data (ECB / Eurostat):** `get_current_inflation`, `get_inflation_forecast`, `get_ecb_interest_rate`, `get_corporate_borrowing_rate`, `get_construction_inflation`, `evaluate_with_macro_data`

---

## 4. Conventions & Units

- **Currency:** `EUR million` (`_m_eur`), except VoLL and shedding penalties which are `EUR/MWh` (`_eur_mwh`) and unserved energy in `MWh` (`_mwh`).
- **Percentages:** `_pct` fields use `6` for `6%`; `_pp` fields are percentage-point rate shocks. Only low-level `npv(rate, ...)` and `irr(...)` take decimal rates (`0.06` for `6%`).
- **Sign convention:** In `risk-v1`, positive `loss_m_eur` represents adverse impact; in `valuation` (`finance-v4`), `delta_vs_baseline.npv_m_eur` is `scenario_npv - baseline_npv` (negative when adverse).
- **Missing data:** Required inputs (including `delay_cost_m_eur_per_month` when `delay_months > 0`, or external `voll_eur_mwh`) are never silently defaulted to `0`. Unknown `voll_eur_mwh` returns `null` for `adjusted_economic_cost_m_eur`.

---

## 5. Collaboration Checklist for Teammates & Agents

1. **Before editing engine endpoints/models:** Run `uv run python scripts/export_openapi.py` in `apps/engine` and regenerate `packages/engine-client` (`pnpm gen:engine` when wired).
2. **Coordinate `T5.2` + `T5.2a` merge:** When the team decides to unify `delay-cost-v1` and `finance-v4`, keep `POST /v1/finance/compare`'s contract backwards-compatible or add a `valuation_perspective: "forward_looking"` mode and `approved_capex_m_eur` field cleanly.
3. **Wire `T5.4` (`POST /v1/grid/screen`):** Pass matched PyPSA baseline/scenario `{hours, system_cost_meur, shed_mwh}` and the model penalty into `calculate_system_impact(..., voll_eur_mwh=...)`. Select a benchmark appropriate to the scenario's jurisdiction and date from the [VoLL reference table](../data/reference/financial/benchmarks.csv). The calculator removes the internal load-shedding penalty before applying external VoLL.
4. **Verify after edits:**
   ```bash
   cd apps/engine
   uv run ruff check
   uv run mypy .
   uv run pytest
   uv run python scripts/export_openapi.py --check
   ```
