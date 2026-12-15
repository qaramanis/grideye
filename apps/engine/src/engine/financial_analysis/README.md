# `engine.financial_analysis`

Stateless financial and economic risk analysis package for GRIDEYE (`finance-v4`, `impact-v1`, `financing-v1`, `risk-v1`).

See [docs/FINANCIAL_ANALYSIS.md](../../../../docs/FINANCIAL_ANALYSIS.md) for the full team collaboration guide, integration map with `delay-cost-v1` (`T5.2`) and `grid/screen` (`T5.4`), and unit conventions.

## Files

- `valuation.py` (`finance-v4`): `full_project` and `forward_looking` DCF valuation, budget exposure, exact fractional-year schedules, operating projections, and one-at-a-time sensitivity.
- `impact.py` (`impact-v1`): PyPSA electricity-system cost adjustment (stripping embedded penalty before applying external VoLL) and PV of deferred societal benefits.
- `financing.py` (`financing-v1`): Additional debt/non-debt funding split and fixed/floating/new debt interest exposure with volume vs rate drivers.
- `risk.py` (`risk-v1`): Multi-scenario loss range, explicit-probability expected loss, mitigation BCR, and break-even probability.
- `macro_data.py`: ECB Data Portal (`HICP`, `SPF`, `FM`, `MIR`) and Eurostat (`sts_copi_q`) retrieval using an in-memory TTL cache (no local disk state) plus `macro_overrides` injection for stateless callers.
- `interface.py`: Stable 23-function Python import surface.
- `router.py`: Typed FastAPI endpoints under `/v1/financial-analysis/*` returning `EngineResponse` (`engine_version`, `data_origin="model"`, `assumptions`).

## Checks

```bash
cd apps/engine
uv run ruff check
uv run mypy .
uv run pytest
uv run python scripts/export_openapi.py --check
```
