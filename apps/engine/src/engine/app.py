"""FastAPI app factory of the GRIDEYE engine (CLAUDE.md §7).

The engine is stateless: it gets all inputs in the request and never writes to the database.
This module makes no app at import time, so `python -m engine` can validate the settings first.
"""

from fastapi import FastAPI

from engine.delay import DelayEstimateRequest, DelayEstimateResponse, estimate_delay
from engine.finance import FinanceCompareRequest, FinanceCompareResponse, compare_finance
from engine.financial_analysis.router import router as financial_analysis_router
from engine.models import HealthResponse
from engine.settings import Settings, get_settings
from engine.version import ENGINE_VERSION


def create_app(settings: Settings | None = None) -> FastAPI:
    app = FastAPI(
        title="GRIDEYE engine",
        version=ENGINE_VERSION,
        description=(
            "Stateless simulations over HTTP: delay, finance and grid screening. "
            "Results are model output (data_origin: model)."
        ),
    )
    # Reading the settings here validates them at start-up, also under `fastapi dev`.
    app.state.settings = settings if settings is not None else get_settings()

    @app.get("/health", tags=["health"], operation_id="health")
    async def health() -> HealthResponse:
        return HealthResponse(status="ok", engine_version=ENGINE_VERSION)

    @app.post(
        "/v1/delay/estimate",
        tags=["delay"],
        operation_id="estimateDelay",
        response_model=DelayEstimateResponse,
    )
    async def delay_estimate(body: DelayEstimateRequest) -> DelayEstimateResponse:
        return estimate_delay(body)

    @app.post(
        "/v1/finance/compare",
        tags=["finance"],
        operation_id="compareFinance",
        response_model=FinanceCompareResponse,
    )
    async def finance_compare(body: FinanceCompareRequest) -> FinanceCompareResponse:
        return compare_finance(body)

    app.include_router(financial_analysis_router)

    return app
