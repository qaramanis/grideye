"""Live PyPSA zonal model (`zonal-pypsa-v1`)."""

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from engine.grid import zonal
from engine.scenario.run import ScenarioRunRequest
from engine.scenario.spec import validate_spec
from engine.scenario.zonal import to_request


def test_losing_both_belgian_nuclear_units_raises_cost_and_belgian_price() -> None:
    result = zonal.run(
        zonal.ZonalRequest(
            live_load_mw={"BE": 9500},
            risk=zonal.ZonalCaseInput(plants_out=["DOEL 4", "TIHANGE 3"]),
        )
    )

    assert result.model_version == "zonal-pypsa-v1"
    assert result.hours == 24
    assert result.applied == ["plants out: DOEL 4, TIHANGE 3"]
    assert result.baseline.unserved_mwh == 0
    assert result.system_cost_change_eur > 0
    be = next(c for c in result.changes if c.zone == "BE")
    assert be.avg_price_change_eur_mwh >= 0
    assert be.net_import_change_mwh > 0
    base_be = next(z for z in result.baseline.zones if z.zone == "BE")
    assert 30 < base_be.avg_price_eur_mwh < 200
    assert len(base_be.hourly_price_eur_mwh) == 24
    nemo = next(link for link in result.risk.links if link.key == "BE-GB")
    assert len(nemo.hourly_flow_mw) == 24


def test_an_interconnector_out_closes_its_link() -> None:
    result = zonal.run(
        zonal.ZonalRequest(hours=24, risk=zonal.ZonalCaseInput(interconnectors_out=["Nemo"]))
    )

    nemo = next(link for link in result.risk.links if link.key == "BE-GB")
    assert nemo.capacity_mw == 0
    assert abs(nemo.avg_flow_mw) <= 1


def test_unknown_inputs_are_refused() -> None:
    with pytest.raises(ValueError, match="Unknown interconnector"):
        zonal.run(zonal.ZonalRequest(risk=zonal.ZonalCaseInput(interconnectors_out=["Nope"])))
    with pytest.raises(ValueError, match="Unknown plant"):
        zonal.run(zonal.ZonalRequest(risk=zonal.ZonalCaseInput(plants_out=["No such plant"])))


def test_specs_map_to_zonal_cases() -> None:
    def req(spec: dict[str, object]) -> ScenarioRunRequest:
        return ScenarioRunRequest(spec=validate_spec(spec))

    delay, why = to_request(
        req(
            {
                "type": "project_delay",
                "title": "Ventilus late",
                "params": {"project_key": "ventilus", "delay_years": 2},
            }
        )
    )
    assert delay is None
    assert why
    winter, _ = to_request(
        req(
            {
                "type": "winter_stress",
                "title": "Cold spell",
                "duration_hours": 72,
                "params": {"plants_out": ["DOEL 4"], "demand_factor": 1.2, "wind_factor": 0.2},
            }
        )
    )
    assert winter is not None
    assert winter.hours == 72
    assert winter.risk.plants_out == ["DOEL 4"]
    assert winter.risk.availability_factors == {"Wind": 0.2}

    # The duration of the person is the truth: each hour, up to one week.
    def hours(duration: float) -> int | None:
        spec = {
            "type": "price_policy",
            "title": "CO2",
            "duration_hours": duration,
            "params": {"co2_eur_t": 100},
        }
        case, _ = to_request(req(spec))
        return case.hours if case is not None else None

    assert hours(4) == 4
    assert hours(4.5) == 5
    assert hours(168) == 168
    assert hours(8760) == 168
    no_price, why_not = to_request(
        req({"type": "price_policy", "title": "Policy", "params": {"legal_stage": "adopted"}})
    )
    assert no_price is None
    assert why_not


def test_http_scenario_zonal(client: TestClient) -> None:
    body = {
        "spec": {
            "type": "outage",
            "title": "Doel 4 trips",
            "params": {"disruption": "plant_outage", "plant_name": "DOEL 4"},
        },
        "grid": {"live_load_mw": {"BE": 9500}},
    }
    res = client.post("/v1/scenario/zonal", json=body)

    assert res.status_code == 200
    data = res.json()
    assert data["data_origin"] == "model"
    assert data["result"]["model_version"] == "zonal-pypsa-v1"
    assert data["request"]["risk"]["plants_out"] == ["DOEL 4"]
    assert all(a["source"] for a in data["assumptions"])


def _forecast(temp: float, wind: float, hours: int = 24) -> zonal.WeatherForecast:
    sun = [max(0.0, 600 * __import__("math").sin((h - 6) / 12 * 3.14159)) for h in range(hours)]
    return zonal.WeatherForecast(
        start=datetime(2026, 12, 10, 0, tzinfo=UTC),
        source="test forecast",
        zones=[
            zonal.ZoneWeather(
                zone=z,
                temperature_c=[temp] * hours,
                wind_speed_100m_ms=[wind] * hours,
                shortwave_radiation_wm2=sun,
            )
            for z in zonal.ZONES
        ],
    )


def test_a_cold_still_forecast_drives_load_up_and_wind_down() -> None:
    cold = zonal.run(zonal.ZonalRequest(weather=_forecast(temp=-5.0, wind=3.5)))
    mild = zonal.run(zonal.ZonalRequest(weather=_forecast(temp=12.0, wind=11.0)))

    assert cold.weather is not None
    assert cold.weather.startswith("weather-drive-v1: test forecast")
    assert cold.hourly_time[0] == datetime(2026, 12, 10, 0, tzinfo=UTC)
    cold_be = next(z for z in cold.baseline.zones if z.zone == "BE")
    mild_be = next(z for z in mild.baseline.zones if z.zone == "BE")
    # 16 degC colder x 133 MW/degC against the typical 11 degC load.
    assert cold_be.load_mwh - 24 * 9300 == pytest.approx(24 * 16 * 133, rel=0.01)
    assert sum(cold_be.hourly_wind_mw) < sum(mild_be.hourly_wind_mw)
    assert cold_be.avg_price_eur_mwh > mild_be.avg_price_eur_mwh
    assert max(cold_be.hourly_solar_mw) > 0
    assert cold_be.hourly_solar_mw[0] == 0


def test_wind_power_curve() -> None:
    import numpy as np

    cf = zonal.wind_cf(np.array([0.0, 3.0, 12.5, 20.0, 26.0]))
    assert cf[0] == 0
    assert cf[2] == pytest.approx(zonal.WIND_FLEET_FACTOR)
    assert cf[4] == 0
