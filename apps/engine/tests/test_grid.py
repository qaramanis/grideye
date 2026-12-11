"""Grid model and DC load flow (`ptdf-gridkit-v1`, `load-allocation-v1`, `dcflow-gridkit-v2`).

The expected numbers of the parity tests come from the reference project's own code
(`risk/simulate.py` at `origin/main` bbee715), run with the same inputs and no database.
"""

import numpy as np
import pytest

from engine.grid import dcflow, load_allocation
from engine.grid.network import hosting_ranking, network, station_buses
from engine.grid.places import resolve_place
from engine.grid.plants import (
    FLEET_2026_MW,
    REST_BUS,
    attached_plants,
    fleet_plants,
    plant_names,
)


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

    assert result.model_version == "dcflow-gridkit-v4"
    assert result.baseline_overloaded_lines == 34
    assert result.risk_overloaded_lines == 34
    assert result.islanded_substations == 8
    # backfeed-v1: the 25 MW of the Zeebrugge site can be fed from substations within 30 km.
    assert result.unserved_mw == 0.0
    assert result.value_of_lost_load == []
    assert "fed from substations within 30 km" in result.headline
    assert upper.unserved_mw == 25.2
    assert upper.unserved_mwh == 604.2
    assert [(v.country, v.eur, v.voll_eur_mwh) for v in upper.value_of_lost_load] == [
        ("BE", 9687800, 16033.0)
    ]
    assert upper.value_of_lost_load[0].source
    assert len(result.lost_substations) == len(station_buses(_zeebrugge()) & set(network().idx))
    assert "cut off from the modelled grid" in upper.headline


def test_drogenbos_outage_leaves_load_that_backfeed_cannot_carry() -> None:
    result = dcflow.run(dcflow.FlowCase(disruption="substation_outage", bus_id=_drogenbos()))

    assert result.unserved_mw == 493.2
    assert result.unserved_mwh == 11838.0
    assert [(v.country, v.eur) for v in result.value_of_lost_load] == [("BE", 189797905)]
    assert "without it, 778 MW would be unserved" in result.headline


def test_plant_outage_is_replaced_in_merit_order() -> None:
    result = dcflow.run(dcflow.FlowCase(disruption="plant_outage", plant_name="DOEL 4"))

    assert result.risk_overloaded_lines == 34
    assert result.new_overloads == []
    assert [(r.id, r.base_mw, r.risk_mw) for r in result.largest_flow_changes[:2]] == [
        (11201, 374.9, 832.9),
        (4639, -471.2, -164.2),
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
    # v4: the Belgian units cover the trip, each up to its nominal power: no new overload.
    assert result.risk_overloaded_lines == 34
    assert result.new_overloads == []
    assert result.shortage_mw == 0.0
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
        (4633, -132.7, -1030.8)
    ]
    assert winter.baseline_overloaded_lines == 54
    assert winter_rating.baseline_overloaded_lines == 42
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


def test_the_upper_limit_of_a_plant_is_its_nominal_power() -> None:
    """`fleet-calibration-v2` (user decision, 2026-12-10): no plant has more capacity than its
    nominal power, and the 2026 fleet that the list does not name is an entry of its own."""
    fleet = fleet_plants()
    assert all(p.mw <= p.nominal_mw for p in fleet)
    assert attached_plants() == tuple(p for p in fleet if p.listed)
    by_name = {p.name: p for p in fleet}
    # v1 gave this 465 MW gas plant 823 MW.
    assert (by_name["DROGENBOS TGV"].mw, by_name["DROGENBOS TGV"].nominal_mw) == (465.0, 465.0)
    # A site with closed units: the capacity in service, and the list has 2,910 MW for Doel 1-4.
    assert by_name["DOEL 4"].mw == 1038.0
    # Closures: the list has more biomass than the 2026 fleet, so each plant is scaled down.
    assert by_name["RODENHUIZE 4"].mw < by_name["RODENHUIZE 4"].nominal_mw
    rest = by_name["Other gas units (BE)"]
    assert (rest.listed, rest.bus, rest.mw) == (False, REST_BUS, 2797.0)
    assert "Other gas units (BE)" not in plant_names()
    # The fleet keeps the 2026 totals of each country and fuel.
    for cc, fuels in FLEET_2026_MW.items():
        for fuel, total in fuels.items():
            group = [q for q in fleet if q.country == cc and q.fuel == fuel]
            assert sum(q.mw for q in group) == pytest.approx(total, abs=0.05 * len(group) + 0.1)


@pytest.mark.parametrize(
    "case",
    [
        dcflow.FlowCase(),
        dcflow.FlowCase(
            disruption="generation_trip",
            country="BE",
            mw=3000,
            conditions="high_demand",
            live_load_mw={"DE": 72199, "FR": 67551, "NL": 17284},
        ),
        dcflow.FlowCase(disruption="plant_outage", plant_name="DOEL 4", conditions="low_wind"),
        dcflow.FlowCase(disruption="substation_outage", bus_id=5103),
        dcflow.FlowCase(disruption="interconnector_outage", interconnector="Nemo"),
        dcflow.FlowCase(disruption="generation_trip", country="BE", mw=250000),
    ],
)
def test_no_unit_runs_above_its_nominal_power(case: dcflow.FlowCase) -> None:
    """`merit-order-response-v2`: in the baseline and in the risk case, each unit is at or below
    its capacity in service, and the injections of the model add up to zero."""
    capture: list[dcflow.FlowCapture] = []
    dcflow.run(case, capture=capture)
    cap = capture[0]
    limit = np.array([p.mw for p in cap.d0.plants])
    for d in (cap.d0, cap.d1):
        assert float((d.out - limit).max()) <= 1e-6
        assert float(d.out.min()) >= -1e-6
        assert float((d.out + d.head - limit).max()) <= 1e-6
    assert float(cap.d0.injections().sum()) == pytest.approx(0.0, abs=1e-3)
    assert float(cap.inj1.sum()) == pytest.approx(0.0, abs=1e-3)


def test_load_that_no_unit_can_supply_is_a_shortage() -> None:
    """v1 raised every running unit above its limit. Now the load is not supplied."""
    capture: list[dcflow.FlowCapture] = []
    dcflow.run(dcflow.FlowCase(), capture=capture)
    free = float(capture[0].d0.head.sum())  # the free capacity of all units of the model

    fits = dcflow.run(dcflow.FlowCase(disruption="generation_trip", country="BE", mw=free - 500))
    short = dcflow.run(dcflow.FlowCase(disruption="generation_trip", country="BE", mw=free + 800))

    assert fits.shortage_mw == 0.0
    assert "not supplied" not in fits.headline
    assert short.shortage_mw == pytest.approx(800.0, abs=0.2)
    assert short.baseline_shortage_mw == 0.0
    assert "800 MW of load is not supplied" in short.headline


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
