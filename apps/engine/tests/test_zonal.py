"""Live PyPSA zonal model (`zonal-pypsa-v1`)."""

from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from engine.grid import zonal
from engine.grid.plants import fleet_plants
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
    assert cold.weather.startswith("weather-drive-v2: test forecast")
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


def test_wind_has_no_output_below_the_cut_in_and_above_the_shutdown_speed() -> None:
    """User decision of 2026-12-10: cut-in at 3 m/s, shutdown above 25 m/s."""
    import numpy as np

    cf = zonal.wind_cf(np.array([0.0, 2.99, 3.0, 3.5, 12.5, 25.0, 25.01, 40.0]))
    assert list(cf[:3]) == [0.0, 0.0, 0.0]
    assert 0 < cf[3] < cf[4]
    assert cf[4] == cf[5] == pytest.approx(zonal.WIND_FLEET_FACTOR)
    assert list(cf[6:]) == [0.0, 0.0]
    assert float(cf.max()) <= 1.0  # never above the nominal power


def test_solar_output_is_the_clear_sky_output_times_the_cloud_rule() -> None:
    """User decision of 2026-12-10: p = clear-sky output x (1 - 0.75 x C^3), C = cloud cover."""
    import numpy as np
    import pandas as pd  # type: ignore[import-untyped]

    clear = np.array([0.0, 0.5, 1.0, 0.8])
    assert list(zonal.solar_cf_cloud(np.array([0.0, 0.0, 0.0, 0.0]), clear)) == list(clear)
    overcast = zonal.solar_cf_cloud(np.array([100.0] * 4), clear)
    assert list(overcast) == pytest.approx(list(clear * 0.25))
    half = zonal.solar_cf_cloud(np.array([50.0] * 4), clear)
    assert list(half) == pytest.approx(list(clear * (1 - 0.75 * 0.5**3)))
    # Values out of range are cut to 0 % and 100 %, and the output is never above nominal.
    assert list(zonal.solar_cf_cloud(np.array([-20.0, 300.0]), np.array([1.0, 1.0]))) == [1.0, 0.25]

    # The clear-sky output follows the sun: Belgium on 10 December and on 21 June (UTC hours).
    winter = zonal.clear_sky_share(pd.date_range("2026-12-10", periods=24, freq="h"), 50.64, 4.67)
    summer = zonal.clear_sky_share(pd.date_range("2026-06-21", periods=24, freq="h"), 50.64, 4.67)
    assert (winter[0], winter[23], summer[0]) == (0, 0, 0)  # night: no output
    assert int(np.argmax(winter)) in (11, 12)  # the sun is highest near 11:40 UTC
    assert 0.15 < float(winter.max()) < 0.35  # sun height about 16 degrees at noon
    assert 0.80 < float(summer.max()) <= 1.0  # sun height about 63 degrees at noon
    assert int((winter > 0).sum()) < int((summer > 0).sum())


def test_a_forecast_with_cloud_cover_uses_the_cloud_rule() -> None:
    hours = 24
    base: dict[str, object] = {
        "zone": "BE",
        "temperature_c": [5.0] * hours,
        "wind_speed_100m_ms": [8.0] * hours,
        # The older rule would give 600 W/m2 x 0.8 / 1000 = 0.48 in every hour, also at night.
        "shortwave_radiation_wm2": [600.0] * hours,
    }

    def zone(**more: object) -> zonal.ZoneWeather:
        return zonal.ZoneWeather.model_validate({**base, **more})

    idx = zonal.WeatherForecast(
        start=datetime(2026, 12, 10, 0, tzinfo=UTC),
        source="test",
        zones=[zone()],
    ).hours_utc(hours)

    old_rule = zone().solar_cf(idx)
    clear = zone(cloud_cover_pct=[0.0] * hours).solar_cf(idx)
    overcast = zone(cloud_cover_pct=[100.0] * hours).solar_cf(idx)
    moved = zone(cloud_cover_pct=[0.0] * hours, latitude=40.0, longitude=4.67).solar_cf(idx)

    assert list(old_rule) == pytest.approx([0.48] * hours)
    assert clear[0] == 0  # night
    assert clear[12] > 0  # noon
    assert list(overcast) == pytest.approx(list(clear * 0.25))
    assert float(moved.max()) > float(clear.max())  # the sun is higher at 40 degrees north
    assert zone(cloud_cover_pct=[0.0] * 6).series_hours() == 6


def test_the_market_model_takes_the_solar_output_from_the_cloud_cover() -> None:
    def forecast(cloud: float) -> zonal.WeatherForecast:
        return zonal.WeatherForecast(
            start=datetime(2026, 6, 21, 0, tzinfo=UTC),
            source="test forecast",
            zones=[
                zonal.ZoneWeather(
                    zone=z,
                    temperature_c=[15.0] * 24,
                    wind_speed_100m_ms=[6.0] * 24,
                    shortwave_radiation_wm2=[0.0] * 24,
                    cloud_cover_pct=[cloud] * 24,
                )
                for z in zonal.ZONES
            ],
        )

    clear = zonal.run(zonal.ZonalRequest(weather=forecast(0.0)))
    overcast = zonal.run(zonal.ZonalRequest(weather=forecast(100.0)))
    clear_be = next(z for z in clear.baseline.zones if z.zone == "BE")
    overcast_be = next(z for z in overcast.baseline.zones if z.zone == "BE")

    assert clear_be.hourly_solar_mw[0] == 0  # night
    assert max(clear_be.hourly_solar_mw) > 0  # not the radiation series, which is all zero
    # Overcast: a quarter of the clear-sky output in each hour, unless the model curtails it.
    assert sum(overcast_be.hourly_solar_mw) == pytest.approx(
        0.25 * sum(clear_be.hourly_solar_mw), rel=0.02
    )
    solar_be = sum(p.mw for p in fleet_plants() if p.country == "BE" and p.fuel == "Solar")
    assert max(clear_be.hourly_solar_mw) <= solar_be + 0.5  # never above the nominal power
