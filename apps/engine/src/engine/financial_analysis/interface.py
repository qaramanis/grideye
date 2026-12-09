"""Central public Python interface for GRIDEYE financial & economic risk analysis.

Preserves the 23-function public interface from the prototype (`finance-v4`,
`impact-v1`, `financing-v1`, `risk-v1`, and `macro_data`) so scripts and future
integrations can import a single stable module.

Conventions:
- Monetary amounts are in EUR million unless explicitly named EUR/MWh or MWh.
- Rates ending in `_pct` are percentages (6 for 6%), except `npv` and `irr` rates (0.06 for 6%).
- Rate shocks ending in `_pp` are percentage points.
- Positive losses represent adverse financial impacts.
- Missing data must not be silently replaced with zero.
"""

from engine.financial_analysis.financing import (
    calculate_funding_requirements,
    calculate_interest_exposure,
    evaluate_financing_with_macro_data,
)
from engine.financial_analysis.impact import (
    calculate_deferred_benefits,
    calculate_system_impact,
)
from engine.financial_analysis.macro_data import (
    evaluate_with_macro_data,
    get_construction_inflation,
    get_corporate_borrowing_rate,
    get_current_inflation,
    get_ecb_interest_rate,
    get_inflation_forecast,
)
from engine.financial_analysis.risk import (
    calculate_risk_exposure,
    compare_mitigation,
)
from engine.financial_analysis.valuation import (
    calculate_capex_exposure,
    cash_flow_schedule,
    cash_flows,
    escalate_amount,
    evaluate_scenario_assumptions,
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
