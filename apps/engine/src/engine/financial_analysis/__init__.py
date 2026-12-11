"""Financial & economic risk analysis (`finance-v4`, `impact-v1`, `financing-v1`, `risk-v1`).

Separate financial-analysis workstream kept independent from `engine.delay` (`delay-v1`)
and `engine.finance` (`delay-cost-v1`) so both teams can iterate cleanly and integrate
later via well-defined Pydantic/OpenAPI and Python interfaces.
"""

from engine.financial_analysis.interface import (
    calculate_capex_exposure,
    calculate_deferred_benefits,
    calculate_funding_requirements,
    calculate_interest_exposure,
    calculate_risk_exposure,
    calculate_system_impact,
    cash_flow_schedule,
    cash_flows,
    compare_mitigation,
    escalate_amount,
    evaluate_financing_with_macro_data,
    evaluate_scenario_assumptions,
    evaluate_with_macro_data,
    get_construction_inflation,
    get_corporate_borrowing_rate,
    get_current_inflation,
    get_ecb_interest_rate,
    get_inflation_forecast,
    irr,
    npv,
    payback_year,
    project_operating_amounts,
    sensitivity,
)

__all__ = [
    "calculate_capex_exposure",
    "calculate_deferred_benefits",
    "calculate_funding_requirements",
    "calculate_interest_exposure",
    "calculate_risk_exposure",
    "calculate_system_impact",
    "cash_flow_schedule",
    "cash_flows",
    "compare_mitigation",
    "escalate_amount",
    "evaluate_financing_with_macro_data",
    "evaluate_scenario_assumptions",
    "evaluate_with_macro_data",
    "get_construction_inflation",
    "get_corporate_borrowing_rate",
    "get_current_inflation",
    "get_ecb_interest_rate",
    "get_inflation_forecast",
    "irr",
    "npv",
    "payback_year",
    "project_operating_amounts",
    "sensitivity",
]
