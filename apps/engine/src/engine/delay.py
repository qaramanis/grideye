"""Project delay & equipment-cost screening engine (`delay-v1`, TASKS.md T5.1).

Deterministic, rule-based mapping from a project's permit stage and matched risk categories
(matching `packages/shared/src/taxonomy.ts` and `enums.ts`) into transparent base, stressed,
and severe schedule-slip ranges (months) plus equipment price-shock bounds.

Rules (CLAUDE.md §7 & §11):
* Stateless: receives all inputs in the HTTP request, never touches the database.
* No LLM arithmetic and no invented probabilities.
* Default financial screening parameters by asset kind are explicitly tagged
  ``illustrative_screening_default`` — they are never official Elia Group budgets.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from engine.models import (
    ILLUSTRATIVE_SCREENING_DEFAULT,
    SOURCE_REQUEST,
    Assumption,
    EngineResponse,
)

DELAY_MODEL_VERSION = "delay-v1"

PermitStage = Literal[
    "annulled",
    "suspended",
    "appeal_filed",
    "appeal_rejected",
    "permit_granted",
    "public_inquiry",
]

EvidenceStatus = Literal["confirmed", "corroborated", "unverified", "disputed"]

RiskCategory = Literal[
    "permit_legal",
    "opposition",
    "environment",
    "sabotage_physical",
    "cyber_hybrid",
    "weather_climate",
    "contractor_supply",
    "cost_schedule",
    "geopolitics_trade",
    "regulation_policy",
    "protest_public_order",
]

ProjectKind = Literal["offshore_hub", "onshore_line", "interconnector", "onshore_hvdc"]

#: Rule-based delay ranges (months: base, stressed, severe, reason) per permit ladder stage.
PERMIT_STAGE_DELAY_MONTHS: dict[PermitStage, tuple[int, int, int, str]] = {
    "annulled": (
        18,
        24,
        36,
        "Permit annulled: full re-permitting and environmental re-assessment required",
    ),
    "suspended": (
        10,
        15,
        24,
        "Permit suspended / works halted pending court or council ruling",
    ),
    "appeal_filed": (
        6,
        10,
        16,
        "Appeal filed at administrative council or court; review window delays works",
    ),
    "public_inquiry": (
        2,
        4,
        8,
        "Public inquiry open; conditions or routing revisions may extend schedule",
    ),
    "appeal_rejected": (
        0,
        2,
        4,
        "Appeal rejected; residual schedule contingency only",
    ),
    "permit_granted": (
        0,
        1,
        3,
        "Permit granted; residual administrative or mobilization buffer only",
    ),
}

PERMIT_STAGE_LABELS: dict[PermitStage, str] = {
    "annulled": "Permit annulled",
    "suspended": "Permit suspended / works halted",
    "appeal_filed": "Appeal filed",
    "appeal_rejected": "Appeal rejected",
    "permit_granted": "Permit granted",
    "public_inquiry": "Public inquiry / consultation",
}

#: Additive schedule slip (months: base, stressed, severe, label, reason) by risk category.
CATEGORY_DELAY_MONTHS: dict[RiskCategory, tuple[int, int, int, str, str]] = {
    "contractor_supply": (
        3,
        6,
        10,
        "Contractors and supply",
        "Contractor or HV equipment supply-chain tightness / lead-time slip",
    ),
    "environment": (
        2,
        5,
        9,
        "Nature and environment",
        "Protected species, Natura 2000, nitrogen or archaeology mitigation studies",
    ),
    "cost_schedule": (
        2,
        5,
        9,
        "Cost and schedule slip",
        "Publicly reported cost escalation or schedule slip",
    ),
    "geopolitics_trade": (
        2,
        5,
        9,
        "Geopolitics and trade",
        "Sanctions, export controls or maritime route disruption delaying HV equipment",
    ),
    "regulation_policy": (
        1,
        4,
        8,
        "Regulation and policy",
        "Policy or regulatory scope change requiring redesign or tariff approval",
    ),
    "opposition": (
        1,
        3,
        6,
        "Local opposition",
        "Local/municipal opposition driving consultation or route adjustments",
    ),
    "protest_public_order": (
        1,
        2,
        5,
        "Protests and public order",
        "Site blockades or assemblies disrupting construction access and mobilization",
    ),
    "weather_climate": (
        1,
        2,
        5,
        "Extreme weather",
        "Extreme weather, flood or offshore storm construction window loss",
    ),
    "sabotage_physical": (
        1,
        3,
        6,
        "Sabotage, theft and physical attacks",
        "Site security remediation or physical damage repair",
    ),
    "cyber_hybrid": (
        0,
        2,
        4,
        "Cyber and hybrid threats",
        "Security audit / OT hardening hold before commissioning",
    ),
}

#: Equipment price shock % (base, stressed, severe, reason) for supply/cost/trade signals.
EQUIP_SHOCK_BY_CATEGORY: dict[RiskCategory, tuple[float, float, float, str]] = {
    "contractor_supply": (
        8.0,
        18.0,
        28.0,
        "HV cable, transformer & switchgear supply tightness (EU TED procurement benchmark)",
    ),
    "geopolitics_trade": (
        6.0,
        15.0,
        25.0,
        "Tariffs, export controls or raw-material trade disruption (Grid Material Cost Index)",
    ),
    "cost_schedule": (
        5.0,
        12.0,
        22.0,
        "Reported project cost pressure and contractor re-pricing",
    ),
}

#: Illustrative screening financial defaults by project kind (NOT official Elia Group budgets).
KIND_SCREENING_DEFAULTS: dict[ProjectKind, dict[str, float]] = {
    "offshore_hub": {
        "capex_m_eur": 1200.0,
        "annual_revenue_m_eur": 155.0,
        "opex_m_eur_per_year": 24.0,
        "lifetime_years": 30.0,
        "discount_rate_pct": 6.5,
        "construction_years": 4.0,
        "delay_cost_m_eur_per_month": 5.5,
        "equipment_share_pct": 50.0,
        "mitigation_cost_m_eur": 35.0,
    },
    "onshore_line": {
        "capex_m_eur": 600.0,
        "annual_revenue_m_eur": 80.0,
        "opex_m_eur_per_year": 11.0,
        "lifetime_years": 35.0,
        "discount_rate_pct": 6.5,
        "construction_years": 3.0,
        "delay_cost_m_eur_per_month": 3.2,
        "equipment_share_pct": 42.0,
        "mitigation_cost_m_eur": 18.0,
    },
    "interconnector": {
        "capex_m_eur": 1400.0,
        "annual_revenue_m_eur": 180.0,
        "opex_m_eur_per_year": 26.0,
        "lifetime_years": 30.0,
        "discount_rate_pct": 7.0,
        "construction_years": 4.0,
        "delay_cost_m_eur_per_month": 6.0,
        "equipment_share_pct": 55.0,
        "mitigation_cost_m_eur": 40.0,
    },
    "onshore_hvdc": {
        "capex_m_eur": 1800.0,
        "annual_revenue_m_eur": 225.0,
        "opex_m_eur_per_year": 32.0,
        "lifetime_years": 35.0,
        "discount_rate_pct": 6.5,
        "construction_years": 5.0,
        "delay_cost_m_eur_per_month": 7.0,
        "equipment_share_pct": 48.0,
        "mitigation_cost_m_eur": 45.0,
    },
}

MAX_DELAY_MONTHS: tuple[int, int, int] = (30, 42, 60)


class DelayEstimateRequest(BaseModel):
    """Input payload for POST /v1/delay/estimate."""

    model_config = ConfigDict(extra="forbid")

    project_key: str | None = Field(
        default=None,
        min_length=1,
        max_length=100,
        description="Optional tracked project key (e.g. ventilus, suedostlink).",
    )
    project_kind: ProjectKind = Field(
        default="onshore_line",
        description="Asset class used only to supply illustrative screening defaults.",
    )
    permit_stage: PermitStage | None = Field(
        default=None,
        description="Latest reported permit stage from the permit ladder, if any.",
    )
    permit_evidence_status: EvidenceStatus = Field(
        default="unverified",
        description="Evidence status of the latest permit stage signal.",
    )
    risk_categories: list[RiskCategory] = Field(
        default_factory=list,
        description="Active non-noise risk categories matched for this project.",
    )


class DelayRange(BaseModel):
    """Schedule-slip range in months."""

    model_config = ConfigDict(extra="forbid")

    base: int = Field(ge=0)
    stressed: int = Field(ge=0)
    severe: int = Field(ge=0)


class EquipmentShockRange(BaseModel):
    """Equipment price-shock range in percent."""

    model_config = ConfigDict(extra="forbid")

    base: float
    stressed: float
    severe: float


class DelayDriver(BaseModel):
    """One transparent rule driver contributing to the estimated delay range."""

    model_config = ConfigDict(extra="forbid")

    driver: str
    label: str
    months: DelayRange
    reason: str


class ProjectScreeningDefaults(BaseModel):
    """Illustrative financial defaults by asset class (NOT official Elia Group budgets)."""

    model_config = ConfigDict(extra="forbid")

    capex_m_eur: float
    annual_revenue_m_eur: float
    opex_m_eur_per_year: float
    lifetime_years: float
    discount_rate_pct: float
    construction_years: float
    delay_cost_m_eur_per_month: float
    equipment_share_pct: float
    mitigation_cost_m_eur: float
    origin: Literal["illustrative_screening_default"] = "illustrative_screening_default"


class DelayEstimateResponse(EngineResponse):
    """Response of POST /v1/delay/estimate (`delay-v1`)."""

    model_config = ConfigDict(extra="forbid")

    model_version: str = Field(default=DELAY_MODEL_VERSION)
    project_key: str | None = None
    project_kind: ProjectKind
    delay_months: DelayRange
    equipment_price_shock_pct: EquipmentShockRange
    equipment_shock_reason: str
    drivers: list[DelayDriver]
    screening_defaults: ProjectScreeningDefaults
    note: str


def estimate_delay(req: DelayEstimateRequest) -> DelayEstimateResponse:
    """Deterministic `delay-v1` screening estimate from permit stage and risk categories."""
    drivers: list[DelayDriver] = []
    base_m = stressed_m = severe_m = 0

    if req.permit_stage is not None:
        b, s, v, reason = PERMIT_STAGE_DELAY_MONTHS[req.permit_stage]
        base_m += b
        stressed_m += s
        severe_m += v
        drivers.append(
            DelayDriver(
                driver=f"permit_stage:{req.permit_stage}",
                label=PERMIT_STAGE_LABELS[req.permit_stage],
                months=DelayRange(base=b, stressed=s, severe=v),
                reason=f"{reason} (evidence: {req.permit_evidence_status})",
            )
        )

    unique_cats = sorted(set(req.risk_categories))
    equip_base = equip_stressed = equip_severe = 0.0
    equip_reasons: list[str] = []

    for cat in unique_cats:
        if cat in CATEGORY_DELAY_MONTHS:
            b, s, v, label, reason = CATEGORY_DELAY_MONTHS[cat]
            base_m += b
            stressed_m += s
            severe_m += v
            drivers.append(
                DelayDriver(
                    driver=f"category:{cat}",
                    label=label,
                    months=DelayRange(base=b, stressed=s, severe=v),
                    reason=reason,
                )
            )
        if cat in EQUIP_SHOCK_BY_CATEGORY:
            eb, es, ev, ereason = EQUIP_SHOCK_BY_CATEGORY[cat]
            equip_base = max(equip_base, eb)
            equip_stressed = max(equip_stressed, es)
            equip_severe = max(equip_severe, ev)
            equip_reasons.append(ereason)

    if not drivers:
        base_m, stressed_m, severe_m = 0, 6, 12
        equip_base, equip_stressed, equip_severe = 0.0, 10.0, 20.0
        drivers.append(
            DelayDriver(
                driver="quiet_baseline",
                label="No active risk signals in window",
                months=DelayRange(base=0, stressed=6, severe=12),
                reason=(
                    "Project currently has no active risk signals; stressed/severe values "
                    "are illustrative screening stress tests."
                ),
            )
        )
        equip_reasons.append(
            "Illustrative HV equipment cost stress (+10% / +20%) when no supply signals exist."
        )

    base_m = min(base_m, MAX_DELAY_MONTHS[0])
    stressed_m = min(max(stressed_m, base_m), MAX_DELAY_MONTHS[1])
    severe_m = min(max(severe_m, stressed_m), MAX_DELAY_MONTHS[2])

    raw_defaults = KIND_SCREENING_DEFAULTS[req.project_kind]
    defaults = ProjectScreeningDefaults(
        capex_m_eur=raw_defaults["capex_m_eur"],
        annual_revenue_m_eur=raw_defaults["annual_revenue_m_eur"],
        opex_m_eur_per_year=raw_defaults["opex_m_eur_per_year"],
        lifetime_years=raw_defaults["lifetime_years"],
        discount_rate_pct=raw_defaults["discount_rate_pct"],
        construction_years=raw_defaults["construction_years"],
        delay_cost_m_eur_per_month=raw_defaults["delay_cost_m_eur_per_month"],
        equipment_share_pct=raw_defaults["equipment_share_pct"],
        mitigation_cost_m_eur=raw_defaults["mitigation_cost_m_eur"],
    )

    assumptions: list[Assumption] = [
        Assumption(name="project_kind", value=req.project_kind, unit=None, source=SOURCE_REQUEST),
        Assumption(
            name="permit_stage",
            value=req.permit_stage or "none",
            unit=None,
            source=SOURCE_REQUEST,
        ),
        Assumption(
            name="risk_categories_count",
            value=len(unique_cats),
            unit="categories",
            source=SOURCE_REQUEST,
        ),
        Assumption(
            name="default_capex_m_eur",
            value=defaults.capex_m_eur,
            unit="EUR m",
            source=ILLUSTRATIVE_SCREENING_DEFAULT,
        ),
        Assumption(
            name="default_delay_cost_m_eur_per_month",
            value=defaults.delay_cost_m_eur_per_month,
            unit="EUR m/month",
            source=ILLUSTRATIVE_SCREENING_DEFAULT,
        ),
        Assumption(
            name="default_equipment_share_pct",
            value=defaults.equipment_share_pct,
            unit="%",
            source=ILLUSTRATIVE_SCREENING_DEFAULT,
        ),
    ]

    return DelayEstimateResponse(
        project_key=req.project_key,
        project_kind=req.project_kind,
        delay_months=DelayRange(base=base_m, stressed=stressed_m, severe=severe_m),
        equipment_price_shock_pct=EquipmentShockRange(
            base=equip_base,
            stressed=equip_stressed,
            severe=equip_severe,
        ),
        equipment_shock_reason=(
            "; ".join(equip_reasons)
            if equip_reasons
            else "No equipment price shock driver matched; adjust manually for what-if screening."
        ),
        drivers=drivers,
        screening_defaults=defaults,
        assumptions=assumptions,
        note=(
            "Rule-based schedule-slip screening from permit stage and risk categories (delay-v1). "
            "Not a calibrated probability; override screening defaults with real project figures."
        ),
    )
