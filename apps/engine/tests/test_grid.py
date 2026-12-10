"""Grid model and DC load flow (`ptdf-gridkit-v1`, `load-allocation-v1`, `dcflow-gridkit-v2`).

The expected numbers of the parity tests come from the reference project's own code
(`risk/simulate.py` at `origin/main` bbee715), run with the same inputs and no database.
"""

import pytest

from engine.grid import dcflow, load_allocation
from engine.grid.network import hosting_ranking, network, station_buses
from engine.grid.places import resolve_place
from engine.grid.plants import attached_plants


def _zeebrugge() -> int:
    net = network()
    return next(k for k, v in net.buses.items() if v["name"] == "Zeebrugge" and v["kv"] == 380)


def _drogenbos() -> int:
    net = network()
    return next(k for k, v in net.buses.items() if v["name"] == "Drogenbos" and v["kv"] == 380)


def test_network_is_the_largest_synchronous_component() -> None:
    net = network()

    assert len(net.bus_ids) == 2105
    assert net.m == 2713
    assert int(net.is_line.sum()) == 2437
    assert len(attached_plants()) == 647
    assert all(not net.buses[b]["dc"] for b in net.bus_ids)


def test_load_allocation_adds_up_to_the_country_total() -> None:
    shares = load_allocation.shares("BE")
    loads = load_allocation.allocate("BE", 10_000.0)

    assert sum(shares.values()) == pytest.approx(1.0)
    assert sum(loads.values()) == pytest.approx(10_000.0)
    assert load_allocation.allocate("BE", 0.0) == {}
    assert load_allocation.shares("XX") == {}


def test_hosting_ranking_matches_the_reference() -> None:
    top = hosting_ranking("BE", limit=3)

    assert [(r.name, r.hosting_capacity_n0_mw) for r in top] == [
        ("near Tihange (9 km)", 3117),
        ("near Antwerp (17 km)", 3066),
        ("Doel", 2460),
    ]
    assert top[0].limiting_line == "near Tihange (9 km) - near Chooz (25 km)"


def test_substation_outage_is_fed_back_through_the_lower_voltage_network() -> None:
    result = dcflow.run(dcflow.FlowCase(disruption="substation_outage", bus_id=_zeebrugge()))
    upper = dcflow.run(
        dcflow.FlowCase(disruption="substation_outage", bus_id=_zeebrugge(), backfeed=False)
    )

    assert result.model_version == "dcflow-gridkit-v3"
    assert result.baseline_overloaded_lines == 67
    assert result.risk_overloaded_lines == 68
    assert result.islanded_substations == 8
    # backfeed-v1: the 25 MW of the Zeebrugge site can be fed from substations within 30 km.
    assert result.unserved_mw == 0.0
    assert result.value_of_lost_load == []
    assert "fed from substations within 30 km" in result.headline
    assert upper.unserved_mw == 25.1
    assert upper.unserved_mwh == 603.2
    assert [(v.country, v.eur, v.voll_eur_mwh) for v in upper.value_of_lost_load] == [
        ("BE", 9671788, 16033.0)
    ]
    assert upper.value_of_lost_load[0].source
    assert len(result.lost_substations) == len(station_buses(_zeebrugge()) & set(network().idx))
    assert "cut off from the modelled grid" in upper.headline


def test_drogenbos_outage_leaves_load_that_backfeed_cannot_carry() -> None:
    result = dcflow.run(dcflow.FlowCase(disruption="substation_outage", bus_id=_drogenbos()))

    assert result.unserved_mw == 492.4
    assert result.unserved_mwh == 11818.4
    assert [(v.country, v.eur) for v in result.value_of_lost_load] == [("BE", 189484208)]
    assert "without it, 776 MW would be unserved" in result.headline


def test_plant_outage_is_replaced_in_merit_order() -> None:
    result = dcflow.run(dcflow.FlowCase(disruption="plant_outage", plant_name="DOEL 4"))

    assert result.risk_overloaded_lines == 67
    assert result.new_overloads == []
    assert [(r.id, r.base_mw, r.risk_mw) for r in result.largest_flow_changes[:2]] == [
        (11201, 369.8, 903.2),
        (4639, -681.8, -374.1),
    ]
    assert result.lost_plants == ["DOEL 4"]
    assert result.unserved_mw == 0.0


def test_line_outage_in_low_wind_islands_a_bus_that_backfeed_supplies() -> None:
    result = dcflow.run(
        dcflow.FlowCase(
            disruption="line_outage", line_id=5392, duration_hours=72, conditions="low_wind"
        )
    )

    assert result.unserved_mwh == 0.0
    assert "fed from substations" in result.headline
    assert result.largest_flow_changes[0].id == 5392
    assert result.largest_flow_changes[0].out_of_service is True
    assert result.open_branches[0].coords


def test_generation_trip_above_the_reference_incident() -> None:
    result = dcflow.run(dcflow.FlowCase(disruption="generation_trip", country="be", mw=3500))

    assert result.generation_trip is not None
    assert result.generation_trip.exceeds_reference_incident is True
    assert "lowest point 49.628 Hz after 16 s" in result.generation_trip.reason
    assert result.risk_overloaded_lines == 69
    assert [(r.id, r.risk_loading_pct) for r in result.new_overloads] == [(14839, 111.2)]
    assert result.headline.startswith("3,500 MW lost at once")


def test_frequency_of_a_1000_mw_loss_matches_the_api_model() -> None:
    # Same freq-timeline-v1 equation as apps/api (Nemo Link, 1,000 MW: nadir 49.91 Hz at 11 s).
    result = dcflow.run(dcflow.FlowCase(disruption="generation_trip", country="BE", mw=1000))

    assert result.generation_trip is not None
    assert "lowest point 49.908 Hz after 11 s" in result.generation_trip.reason
    assert "load shedding" not in result.generation_trip.reason


def test_new_loads_and_winter_case_match_the_reference() -> None:
    net = network()
    a = net.nearest_bus(51.2, 4.4, min_kv=220)
    b = net.nearest_bus(50.9, 4.4, min_kv=220)
    assert a is not None
    assert b is not None

    loads = dcflow.run(dcflow.FlowCase(extra_loads=((a, 900.0), (b, 900.0))))
    winter = dcflow.run(
        dcflow.FlowCase(lost_plant_names=("DOEL 4",), conditions="high_demand", duration_hours=168)
    )
    winter_rating = dcflow.run(
        dcflow.FlowCase(
            lost_plant_names=("DOEL 4",),
            conditions="high_demand",
            duration_hours=168,
            season="winter",
        )
    )

    # Belgian gas units with free capacity supply the new loads: no material new overload.
    assert loads.new_overloads == []
    assert [(r.id, r.base_mw, r.risk_mw) for r in loads.largest_flow_changes[:1]] == [
        (4633, -200.1, -1100.1)
    ]
    assert winter.baseline_overloaded_lines == 83
    assert winter_rating.baseline_overloaded_lines == 73
    assert winter.new_overloads == []


def test_derate_changes_the_rating_and_not_the_flows() -> None:
    result = dcflow.run(
        dcflow.FlowCase(disruption="line_derate", line_id=5392, capacity_reduction_pct=60)
    )

    assert result.derated_lines[0].remaining_rating_pct == 40
    assert result.new_overloads == []
    assert "of its reduced rating" in result.headline


def test_live_load_from_the_request_scales_the_country() -> None:
    base = dcflow.run(dcflow.FlowCase())
    live = dcflow.run(dcflow.FlowCase(live_load_mw={"BE": 9000.0}))

    be_base = next(c for c in base.countries if c.country == "BE")
    be_live = next(c for c in live.countries if c.country == "BE")
    assert be_base.load_source == "balanced_to_modelled_generation"
    assert be_live.load_source == "live_total_from_request"
    assert be_live.demand_mw == 9000
    assert any(
        a.name == "live_load_be" and a.source == "request"
        for a in dcflow.assumptions(dcflow.FlowCase(live_load_mw={"BE": 9000.0}))
    )


def test_stress_factors_change_demand_and_availability() -> None:
    case = dcflow.FlowCase(demand_factor=1.25, availability_factors={"Wind": 0.05})
    result = dcflow.run(case)
    normal = dcflow.run(dcflow.FlowCase())

    be = next(c for c in result.countries if c.country == "BE")
    be_normal = next(c for c in normal.countries if c.country == "BE")
    assert be.demand_mw != be_normal.demand_mw
    by_name = {a.name: a for a in dcflow.assumptions(case)}
    assert by_name["demand_factor"].value == 1.25
    assert by_name["demand_factor"].source == "request"
    assert by_name["availability_wind"].value == pytest.approx(0.011)
    assert all(a.source for a in by_name.values())


@pytest.mark.parametrize(
    "case",
    [
        dcflow.FlowCase(disruption="line_outage", line_id=-5),
        dcflow.FlowCase(disruption="substation_outage", bus_id=-5),
        dcflow.FlowCase(disruption="plant_outage", plant_name="No such plant"),
        dcflow.FlowCase(disruption="line_derate", line_id=5392, capacity_reduction_pct=100),
        dcflow.FlowCase(disruption="generation_trip", country="XX", mw=500),
    ],
)
def test_unknown_assets_are_rejected(case: dcflow.FlowCase) -> None:
    with pytest.raises(ValueError, match=r"Unknown|100 %|generation trip"):
        dcflow.run(case)


def test_resolve_place_prefers_a_known_place() -> None:
    antwerp = resolve_place("Antwerp")

    assert antwerp is not None
    assert (antwerp.lat, antwerp.lon) == (51.22, 4.40)
    assert resolve_place("") is None
    assert resolve_place("zzzz-not-a-place") is None
