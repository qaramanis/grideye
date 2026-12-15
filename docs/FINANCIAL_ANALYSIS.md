# GRIDEYE — Financial & Economic Risk Analysis (`apps/engine`)

**Workstream:** Financial & economic risk analysis (`finance-v4`, `impact-v1`, `financing-v1`, `risk-v1`, macro benchmarks)  
**Owner:** Narmin (`feat/financial-analysis`)  
**Status:** Separate module inside `apps/engine` (`engine.financial_analysis`), coexisting cleanly alongside Muhammad's `delay-v1` (`T5.1`, `T5.3`) and `delay-cost-v1` (`T5.2`).

This document explains how the financial analysis modules fit into the `qaramanis/grideye` monorepo workflow and how other developers and agents (`apps/engine`, `apps/worker`, `apps/web`) can integrate with them.

The [financial reference manifest](../data/reference/financial/MANIFEST.md) links the pinned data, mock project inputs and offline validation command. Its benchmark table distinguishes the historical Belgian VoLL used in D4 from the value set by Belgium's 2022 amendment.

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

- `scenario_spec_hash`, `event_id`, `inputs_hash`, `as_of`, `scenario_type`, and `model_versions` identify the scenario and analysis inputs. Store the full input response and resolved provenance if persisting it.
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
