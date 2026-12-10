"""Export deterministic integration fixtures for the saved-scenario finance demonstration."""

import argparse
import json
from datetime import UTC, date, datetime
from pathlib import Path

from engine.financial_analysis.department_reports import (
    Department,
    DepartmentReportsRequest,
    generate_department_reports,
)
from engine.financial_analysis.disruption import (
    CostOfDisruptionRequest,
    ProjectInputs,
    analyze_cost_of_disruption,
)
from engine.financial_analysis.relevance import (
    AssessmentContext,
    EligibilityRequest,
    ImpactLink,
    MaterialityRequest,
    assess_financial_eligibility,
    assess_financial_materiality,
)
from engine.grid.network import network
from engine.scenario.run import ScenarioRunRequest, ScenarioRunResponse, run
from engine.scenario.spec import OutageParams, OutageSpec, ProjectDelayParams, ProjectDelaySpec

AS_OF = date(2026, 12, 9)
GENERATED_AT = datetime(2026, 12, 9, 12, tzinfo=UTC)
MOCK = "mock_onshore_line"


def export(output: Path) -> None:
    net = network()
    outage_bus = next(
        bus
        for bus in net.bus_ids
        if net.buses[bus]["name"] == "Drogenbos" and net.buses[bus]["kv"] == 380
    )
    cases: list[tuple[str, ScenarioRunRequest, ProjectInputs, list[ImpactLink], Department]] = [
        (
            "project-delay",
            ScenarioRunRequest(
                spec=ProjectDelaySpec(
                    title="Illustrative transmission project commissioning delay",
                    params=ProjectDelayParams(project_key=MOCK, delay_years=0.5),
                )
            ),
            ProjectInputs(),
            [],
            "finance",
        ),
        (
            "project-delay-and-equipment-shock",
            ScenarioRunRequest(
                spec=ProjectDelaySpec(
                    title="Illustrative transmission project delay and equipment price increase",
                    params=ProjectDelayParams(project_key=MOCK, delay_years=0.5),
                )
            ),
            ProjectInputs(equipment_price_shock_pct=10),
            [
                ImpactLink(
                    pathway="equipment_procurement",
                    exposure="Uncommitted equipment package in the mock profile",
                    consequence="A 10% price shock increases exposed CAPEX",
                    source="Explicit demo assumption",
                    confirmed=True,
                )
            ],
            "finance",
        ),
        (
            "substation-outage",
            ScenarioRunRequest(
                spec=OutageSpec(
                    title="Hypothetical Belgian 380 kV substation outage",
                    duration_hours=24,
                    params=OutageParams(disruption="substation_outage", bus_id=outage_bus),
                )
            ),
            ProjectInputs(),
            [],
            "economics_system_planning",
        ),
    ]
    output.mkdir(parents=True, exist_ok=True)
    for key, request, overrides, links, department in cases:
        # Match the saved-run HTTP round trip before calculating the finance binding hash.
        scenario_request = request.model_dump(mode="json")
        stored_response = run(ScenarioRunRequest.model_validate(scenario_request)).model_dump(
            mode="json"
        )
        scenario = ScenarioRunResponse.model_validate(stored_response)
        context = AssessmentContext(scenario_id=key, scenario_origin="hypothetical")
        mock_id = MOCK if scenario.type == "project_delay" else None
        finance_request = CostOfDisruptionRequest(
            scenario=scenario,
            as_of=AS_OF,
            mock_project_id=mock_id,
            overrides=overrides,
        )
        analysis = analyze_cost_of_disruption(finance_request)
        eligibility = assess_financial_eligibility(
            EligibilityRequest(
                context=context,
                scenario_run=scenario,
                as_of=AS_OF,
                links=links,
                mock_project_id=mock_id,
                overrides=overrides,
            )
        )
        report = generate_department_reports(
            DepartmentReportsRequest(scenario=scenario, analysis=analysis, department=department),
            generated_at=GENERATED_AT,
        )
        materiality = assess_financial_materiality(
            MaterialityRequest(
                context=context,
                scenario=scenario,
                analysis=analysis,
            )
        )
        # The finance request references the stored response above, so the file stores it once.
        fixture = {
            "scenario_request": scenario_request,
            "stored_engine_response": stored_response,
            "finance_inputs": finance_request.model_dump(
                mode="json",
                exclude={"scenario"},
                exclude_none=True,
            ),
            "cost_of_disruption": analysis.model_dump(mode="json"),
            "departmental_report": report.model_dump(mode="json"),
            "eligibility": eligibility.model_dump(mode="json"),
            "materiality": materiality.model_dump(mode="json"),
        }
        (output / f"{key}.json").write_text(
            json.dumps(fixture, indent=2, ensure_ascii=False, allow_nan=False) + "\n",
            encoding="utf-8",
            newline="\n",
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", required=True, type=Path)
    export(parser.parse_args().output_dir)
