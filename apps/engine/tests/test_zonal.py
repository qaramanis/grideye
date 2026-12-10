"""Live PyPSA zonal model (`zonal-pypsa-v1`)."""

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
