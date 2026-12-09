# GRIDEYE — Financial & Economic Risk Analysis (`apps/engine`)

**Workstream:** Financial & economic risk analysis (`finance-v4`, `impact-v1`, `financing-v1`, `risk-v1`, macro benchmarks)  
**Owner:** Narmin (`feat/financial-analysis`)  
**Status:** Separate module inside `apps/engine` (`engine.financial_analysis`), coexisting cleanly alongside Muhammad's `delay-v1` (`T5.1`, `T5.3`) and `delay-cost-v1` (`T5.2`).

This document explains how the financial analysis modules fit into the `qaramanis/grideye` monorepo workflow and how other developers and agents (`apps/engine`, `apps/worker`, `apps/web`) can integrate with them.

The [financial reference manifest](../data/reference/financial/MANIFEST.md) links the pinned data, mock project inputs and offline validation command. Its benchmark table distinguishes the historical Belgian VoLL used in D4 from the value set by Belgium's 2022 amendment.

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
