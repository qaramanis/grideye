"""FastAPI app factory of the GRIDEYE engine (CLAUDE.md §7).

The engine is stateless: it gets all inputs in the request and never writes to the database.
This module makes no app at import time, so `python -m engine` can validate the settings first.
"""

from fastapi import FastAPI, HTTPException

from engine.delay import DelayEstimateRequest, DelayEstimateResponse, estimate_delay
from engine.finance import FinanceCompareRequest, FinanceCompareResponse, compare_finance
from engine.financial_analysis.router import router as financial_analysis_router
from engine.grid import zonal
from engine.models import HealthResponse
from engine.report import api as report_api
from engine.scenario import api as scenario_api
from engine.scenario import flows as scenario_flows
from engine.scenario import run as scenario_run
from engine.scenario import zonal as scenario_zonal
from engine.settings import Settings, get_settings
from engine.version import ENGINE_VERSION


def create_app(settings: Settings | None = None) -> FastAPI:
    app = FastAPI(
        title="GRIDEYE engine",
        version=ENGINE_VERSION,
        description=(
            "Stateless simulations over HTTP: delay, finance, grid screening, scenarios and "
            "scenario reports. "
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

    # The scenario endpoints are plain functions: FastAPI runs them in a thread, so a load flow
    # (about one second of NumPy work) does not stop /health.
    @app.post(
        "/v1/scenario/draft",
        tags=["scenario"],
        operation_id="draftScenarios",
        response_model=scenario_api.ScenarioDraftResponse,
    )
    def scenario_draft(
        body: scenario_api.ScenarioDraftRequest,
    ) -> scenario_api.ScenarioDraftResponse:
        try:
            return scenario_api.draft(body)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    @app.post(
        "/v1/scenario/followup",
        tags=["scenario"],
        operation_id="followUpScenario",
        response_model=scenario_api.ScenarioFollowupResponse,
    )
    def scenario_followup(
        body: scenario_api.ScenarioFollowupRequest,
    ) -> scenario_api.ScenarioFollowupResponse:
        try:
            return scenario_api.follow_up(body)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    @app.post(
        "/v1/scenario/check",
        tags=["scenario"],
        operation_id="checkScenarioDrafts",
        response_model=scenario_api.ScenarioCheckResponse,
    )
    def scenario_check(
        body: scenario_api.ScenarioCheckRequest,
    ) -> scenario_api.ScenarioCheckResponse:
        return scenario_api.check(body)

    @app.post(
        "/v1/scenario/run",
        tags=["scenario"],
        operation_id="runScenario",
        response_model=scenario_run.ScenarioRunResponse,
    )
    def scenario_run_endpoint(
        body: scenario_run.ScenarioRunRequest,
    ) -> scenario_run.ScenarioRunResponse:
        try:
            return scenario_run.run(body)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    # The zonal PyPSA model solves two linear programs (baseline and risk case): a few seconds.
    @app.post(
        "/v1/grid/zonal",
        tags=["grid"],
        operation_id="runZonalModel",
        response_model=zonal.ZonalResponse,
    )
    def grid_zonal(body: zonal.ZonalRequest) -> zonal.ZonalResponse:
        try:
            return zonal.respond(body)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    @app.post(
        "/v1/scenario/zonal",
        tags=["scenario"],
        operation_id="runScenarioZonal",
        response_model=zonal.ZonalResponse,
    )
    def scenario_zonal_endpoint(
        body: scenario_zonal.ScenarioZonalRequest,
    ) -> zonal.ZonalResponse:
        try:
            return scenario_zonal.run(body)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    # Every line of the grid model for the map (flow-field-v2): the two load flows of the run.
    @app.post(
        "/v1/scenario/flows",
        tags=["scenario"],
        operation_id="runScenarioFlows",
        response_model=scenario_flows.ScenarioFlowFieldResponse,
    )
    def scenario_flows_endpoint(
        body: scenario_flows.ScenarioFlowsRequest,
    ) -> scenario_flows.ScenarioFlowFieldResponse:
        try:
            return scenario_flows.run(body)
        except ValueError as error:
            raise HTTPException(status_code=422, detail=str(error)) from error

    # The report of one stored scenario run: the content, and the PDF (fpdf2, well under a second).
    @app.post(
        "/v1/report/scenario",
        tags=["report"],
        operation_id="scenarioReport",
        response_model=report_api.ScenarioReportResponse,
    )
    def scenario_report(
        body: report_api.ScenarioReportRequest,
    ) -> report_api.ScenarioReportResponse:
        try:
            return report_api.respond(body)
        except (KeyError, TypeError, ValueError) as error:
            raise HTTPException(
                status_code=422, detail=f"The run cannot make a report: {error}"
            ) from error

    return app
