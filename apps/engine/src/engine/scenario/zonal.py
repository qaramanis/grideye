"""A scenario spec as a zonal PyPSA case (POST /v1/scenario/zonal, `zonal-pypsa-v1`).

The same body as POST /v1/scenario/run, so a caller can ask for the zonal market model of the
scenario that it just ran with the DC load flow.
"""

from __future__ import annotations

from pydantic import Field

from engine.grid import physics, zonal
from engine.scenario.run import ScenarioRunRequest


class ScenarioZonalRequest(ScenarioRunRequest):
    """Input of POST /v1/scenario/zonal: the body of /v1/scenario/run, and an optional forecast."""

    weather: zonal.WeatherForecast | None = Field(
        default=None,
        description="Hourly weather forecast for the hours of the scenario (weather-drive-v1).",
    )


NO_EFFECT = {
    "project_delay": "A project delay changes no plant, load or border in the modelled week.",
    "line_outage": "An internal line has no effect on a model with one node per country.",
    "line_derate": "An internal line has no effect on a model with one node per country.",
}


def to_request(
    body: ScenarioRunRequest | ScenarioZonalRequest,
) -> tuple[zonal.ZonalRequest | None, str | None]:
    """The zonal inputs of a spec, or (None, reason) when the spec does not change the market."""
    spec = body.spec
    hours = int(min(168, max(24, round(spec.duration_hours))))
    live = {k.upper(): v for k, v in body.grid.live_load_mw.items() if k.upper() in zonal.ZONES}
    risk = zonal.ZonalCaseInput()
    if spec.type == "outage":
        p = spec.params
        if p.disruption in NO_EFFECT:
            return None, NO_EFFECT[p.disruption]
        if p.disruption == "plant_outage" and p.plant_name:
            risk = zonal.ZonalCaseInput(plants_out=[p.plant_name])
        elif p.disruption == "substation_outage" and p.bus_id is not None:
            plants = zonal.plants_at(p.bus_id)
            if not plants:
                return None, (
                    "No plant is connected at this substation, so the market is unchanged. The "
                    "local loss of load is in the DC load flow."
                )
            risk = zonal.ZonalCaseInput(plants_out=plants)
        elif p.disruption == "interconnector_outage" and p.interconnector:
            key = physics.interconnector_key(p.interconnector)
            if key is None or key not in {k[0] for k in zonal.LINKS}:
                return None, (
                    "The zonal model has no link for this interconnector; the DC load flow "
                    "has its effect."
                )
            risk = zonal.ZonalCaseInput(interconnectors_out=[key])
        elif p.disruption == "generation_trip" and p.country and p.mw:
            if p.country.upper() not in zonal.ZONES:
                return None, f"The zonal model has no zone {p.country.upper()}."
            risk = zonal.ZonalCaseInput(
                generation_trip=zonal.ZonalTrip(
                    country=p.country.upper(), mw=p.mw, hours=min(168.0, spec.duration_hours)
                )
            )
    elif spec.type == "large_load":
        q = spec.params
        risk = zonal.ZonalCaseInput(
            extra_loads=[
                zonal.ZonalLoad(country=s.country.upper(), mw=s.mw * q.load_factor)
                for s in q.sites
                if s.country.upper() in zonal.ZONES
            ]
        )
        if not risk.extra_loads:
            return None, "No site is in a modelled zone (BE, DE, NL, FR)."
    elif spec.type == "winter_stress":
        w = spec.params
        risk = zonal.ZonalCaseInput(
            plants_out=list(w.plants_out),
            demand_factor=w.demand_factor,
            availability_factors={"Wind": w.wind_factor},
        )
    elif spec.type == "solar_surplus":
        s = spec.params
        risk = zonal.ZonalCaseInput(
            conditions="high_solar",
            demand_factor=s.demand_factor,
            availability_factors={"Solar": s.solar_factor},
        )
    elif spec.type == "price_policy":
        pp = spec.params
        risk = zonal.ZonalCaseInput(co2_eur_t=pp.co2_eur_t, gas_price_factor=pp.gas_price_factor)
    elif spec.type == "project_delay":
        return None, NO_EFFECT["project_delay"]
    return (
        zonal.ZonalRequest(
            hours=hours,
            conditions=spec.conditions,
            live_load_mw=live,
            risk=risk,
            weather=getattr(body, "weather", None),
        ),
        None,
    )


def run(body: ScenarioZonalRequest) -> zonal.ZonalResponse:
    req, reason = to_request(body)
    if req is None:
        return zonal.ZonalResponse(result=None, assumptions=[], note=reason)
    return zonal.respond(req)
