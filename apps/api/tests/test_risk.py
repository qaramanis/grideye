"""Security Risk Intelligence: risk taxonomy, project delay radar, threats near assets and the siting screen."""

from __future__ import annotations

from datetime import timedelta

from sqlalchemy import select

from app.core.clock import utcnow
from app.core.models import Event, Organization
from app.risk import taxonomy


def test_taxonomy_tags_multilingual_permit_and_security_items():
    nl = taxonomy.tag("Raad voor Vergunningsbetwistingen schorst vergunning hoogspanningsstation Gezelle: beschermde soorten onvoldoende onderzocht")
    assert {"permit_legal", "environment"} <= set(nl) and all(nl.values())
    assert taxonomy.permit_stage("De vergunning werd geschorst, de werken zijn stilgelegd") == "suspended"
    assert taxonomy.permit_stage("Drie gemeenten trekken samen in beroep tegen Ventilus") == "appeal_filed"
    assert taxonomy.permit_stage("Le permis a été octroyé par le ministre") == "permit_granted"
    de = taxonomy.tag("Brandanschlag auf Strommast: Polizei ermittelt wegen Sabotage")
    assert "sabotage_physical" in de
    assert "cyber_hybrid" in taxonomy.tag("Drones spotted over Doel nuclear plant")
    assert taxonomy.tag("Elia publishes quarterly results") == {}


def _event(db, title: str, status: str = "confirmed", days_ago: int = 3, **kw) -> Event:
    org = db.scalar(select(Organization).order_by(Organization.id))
    e = Event(org_id=org.id, title=title, summary=kw.pop("summary", ""), event_type="general", status=status, priority="P2", data_origin="live",
              first_published_at=utcnow() - timedelta(days=days_ago), independent_source_count=2, **kw)
    db.add(e)
    db.commit()
    return e


def test_radar_ranks_project_with_suspension_and_explains_it(db, client, as_user):
    _event(db, "Permit council suspends Ventilus permit for Gezelle substation over protected species; works halted")
    _event(db, "Mayors file appeal against Ventilus line", status="unverified", days_ago=20)
    r = client.get("/v1/risk/radar?days=90", headers=as_user("pieter.claes"))
    assert r.status_code == 200
    body = r.json()
    assert body["version"] == "risk-radar-v1" and "not a probability" in body["definition"]
    v = next(p for p in body["projects"] if p["key"] == "ventilus")
    assert v["risk_index"]["value"] > 0 and v["risk_index"]["reason"]
    assert v["permit_stage"]["value"] == "suspended"
    assert all(s["reason"] and s["status"] for s in v["signals"])
    confirmed = next(s for s in v["signals"] if s["status"] == "confirmed")
    unverified = next(s for s in v["signals"] if s["status"] == "unverified")
    assert confirmed["weight"] > unverified["weight"]
    assert any(p["key"] == "suedostlink" and p["operator"].startswith("50Hertz") for p in body["projects"])


def test_threats_and_siting(db, client, as_user):
    _event(db, "Arson attack on power pylons near Bruges substation", lat=51.21, lon=3.22, geo_precision="city", country="BE")
    h = as_user("pieter.claes")
    t = client.get("/v1/risk/threats", headers=h).json()
    hit = next(x for x in t["threats"] if "Bruges" in x["title"])
    assert "sabotage_physical" in hit["security_categories"] and hit["near_substation"]["distance_km"] >= 0
    s = client.post("/v1/risk/siting", json={"route": [{"lat": 51.21, "lon": 3.22}, {"lat": 50.5, "lon": 5.5}]}, headers=h).json()
    assert s["version"] == "siting-v1" and s["points"][0]["score"]["value"] > s["points"][1]["score"]["value"] >= 0
    assert s["layers"]["natura2000"] == "not connected yet"


def test_reddit_keeps_community_not_user_and_social_never_corroborates(monkeypatch):
    from app.ingestion.adapters import RedditAdapter, parse_reddit
    from app.intel.scoring import EvidenceDoc, evidence

    payload = {"data": {"children": [
        {"data": {"title": "Protest tonight against the new high-voltage line", "permalink": "/r/belgium/comments/x/", "subreddit": "belgium", "author": "someone",
                  "created_utc": 1764950400, "selftext": "", "score": 12, "num_comments": 4}},
        {"data": {"title": "nsfw", "permalink": "/r/x/", "over_18": True}},
    ]}}
    items = parse_reddit(payload)
    assert len(items) == 1 and items[0].publisher == "r/belgium" and items[0].author is None and "someone" not in repr(items[0])
    log: list = []
    monkeypatch.setattr("app.ingestion.adapters.get_settings", lambda: type("S", (), {"reddit_client_id": None, "reddit_client_secret": None})())
    assert RedditAdapter("belgium|Elia").fetch(log) == [] and "Not connected" in log[0]["note"]

    social = [EvidenceDoc(publisher=f"r/{s}", trust_tier=4, category="social", is_independent=True, publisher_is_subject=False) for s in ("belgium", "brussels", "Flanders")]
    status, _, n, expl = evidence(social, ["assert"] * 3)
    assert status == "unverified" and n == 0 and "never corroborate" in expl["social"]["reason"]


def test_scenario_builder_and_baseline_vs_risk_run(db, client, as_user):
    h = as_user("pieter.claes")
    parsed = client.post("/v1/risk/scenario/parse", json={"text": "Zeebrugge substation out for 3 days with low wind"}, headers=h).json()
    assert parsed["params"]["disruption"] == "substation_outage" and parsed["params"]["duration_hours"] == 72 and parsed["params"]["conditions"] == "low_wind"
    assert not parsed["missing"] and parsed["why"]["bus_id"].startswith("substation named")
    run = client.post("/v1/risk/scenario/run", json=parsed["params"], headers=h).json()
    assert run["engine"] == "dcflow-gridkit-v2" and run["data_origin"] == "model" and run["assumptions"] and run["limitations"]
    assert run["disruption"]["lost_substations"][0]["name"] == "Zeebrugge" and abs(run["risk"]["unserved_mwh"] - run["risk"]["unserved_mw"] * 72) < 10
    assert run["risk"]["value_of_lost_load"][0]["voll_eur_mwh"] == 16033.0 and "2022/639" in run["risk"]["value_of_lost_load"][0]["source"]
    assert run["impact"]["headline"] and all("coords" in r for r in run["impact"]["largest_flow_changes"])

    trip = client.post("/v1/risk/scenario/parse", json={"text": "Cyber attack trips 3.5 GW of solar inverters in Germany"}, headers=h).json()["params"]
    assert trip == trip | {"disruption": "generation_trip", "mw": 3500.0, "country": "DE"}
    r = client.post("/v1/risk/scenario/run", json=trip, headers=h).json()
    assert r["generation_trip"]["exceeds_reference_incident"] is True and "3,000 MW" in r["impact"]["headline"]
    assert client.post("/v1/risk/scenario/run", json={"disruption": "line_outage", "line_id": -5}, headers=h).status_code == 400


def test_exposure_proposes_what_if_scenarios_for_a_located_event(db, client, as_user):
    e = _event(db, "Arson attack at substation near Zeebrugge", lat=51.33, lon=3.2, geo_precision="city", country="BE")
    x = client.get(f"/v1/risk/exposure?event_id={e.id}&radius_km=15", headers=as_user("pieter.claes")).json()
    assert x["substations"] and "not failure" in x["note"]
    assert x["proposals"][0]["disruption"] == "substation_outage" and "sabotage_physical" in x["event"]["categories"]
    hyp = client.get("/v1/risk/exposure?lat=50.5&lon=4.4&radius_km=30", headers=as_user("pieter.claes")).json()
    assert hyp["event"]["title"] == "Hypothetical point"


def test_pypsa_confirmation_is_queued_with_a_zonal_translation(db, client, as_user):
    from app.core.models import SimRequest
    from app.infra.network import network

    h = as_user("pieter.claes")
    r = client.post("/v1/risk/scenario/pypsa", json={"disruption": "generation_trip", "country": "DE", "mw": 3500, "duration_hours": 6, "title": "Inverter trip DE"}, headers=h)
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "queued" and body["changes"] == [{"type": "zone_generation_loss", "zone": "DE", "mw": 3500.0, "hours": 6.0}] and body["dispatch"].startswith("queued")
    assert client.get(f"/v1/risk/scenario/pypsa/{body['id']}", headers=h).json()["mapping_note"]
    assert db.get(SimRequest, body["id"]).org_id

    net = network()
    inner = next(br[1] for br in net.branches if br[0] == "line" and len(net.branch_info(net.line_pos[br[1]])["countries"]) == 1)
    assert client.post("/v1/risk/scenario/pypsa", json={"disruption": "line_outage", "line_id": inner}, headers=h).status_code == 422


def test_simulation_uses_load_allocation():
    from app.infra import load_allocation as la
    from app.infra.network import network
    from app.risk.simulate import run

    net = network()
    # The OSM network has no station names in Brussels: take the 380 kV bus nearest Drogenbos (50.796 N, 4.316 E).
    bus = min((b for b in net.bus_ids if net.buses[b].get("country") == "BE"), key=lambda b: (net.buses[b]["lat"] - 50.796) ** 2 + (net.buses[b]["lon"] - 4.316) ** 2)
    out = run({"disruption": "substation_outage", "bus_id": bus, "duration_hours": 1})
    assert out["load_model"]["version"] == la.VERSION and out["baseline"]["countries"]["BE"]["load_allocation"] == la.VERSION
    # Brussels' substation carries far more than an equal share of Belgian demand, so its outage cuts off more than an equal split would.
    be = out["baseline"]["countries"]["BE"]["demand_mw"]
    assert out["risk"]["unserved_mw"] > 2 * be / len(la.shares("BE"))


def test_delay_impact_and_scenario_compare_endpoints(db, client, as_user):
    _event(db, "Permit council suspends Ventilus permit; HV cable contractor lead time delays reported")
    h = as_user("pieter.claes")
    r = client.get("/v1/risk/delay-impact/ventilus?days=90", headers=h)
    assert r.status_code == 200
    body = r.json()
    assert body["version"] == "delay-v1" and body["finance_version"] == "delay-cost-v1"
    assert body["assumptions_origin"] == "illustrative_screening_default"
    assert body["delay_estimate"]["delay_months"]["stressed"] >= 15
    assert body["financial_impact"]["delta_risk_vs_baseline"]["npv_m_eur"] < 0
    assert body["weighted_exposure"]["expected_delta_npv_m_eur"] < 0

    custom = client.post(
        "/v1/risk/delay-impact",
        json={"project_key": "ventilus", "capex_m_eur": 800, "delay_months": 12, "equipment_price_shock_pct": 20, "mitigation_cost_m_eur": 25, "case_weights": [0.4, 0.4, 0.2]},
        headers=h,
    )
    assert custom.status_code == 200
    cb = custom.json()
    assert cb["assumptions_origin"] == "user_override" and cb["financial_impact"]["capex_breakdown_m_eur"]["baseline_capex_m_eur"] == 800.0
    assert client.post("/v1/risk/delay-impact", json={"project_key": "ventilus", "case_weights": [0.5, 0.5, 0.5]}, headers=h).status_code == 400
    assert client.get("/v1/risk/delay-impact/nonexistent", headers=h).status_code == 400

    cmp = client.post(
        "/v1/scenarios/compare",
        json={
            "scenarios": [
                {"name": "Base", "assumptions": {"capex_m_eur": 600, "annual_revenue_m_eur": 80, "opex_m_eur_per_year": 10}},
                {"name": "Shock", "assumptions": {"capex_m_eur": 600, "annual_revenue_m_eur": 80, "opex_m_eur_per_year": 10, "equipment_share_pct": 45, "equipment_price_shock_pct": 20}},
            ]
        },
        headers=h,
    )
    assert cmp.status_code == 200 and cmp.json()["engine_version"] == "finance-v2" and cmp.json()["scenarios"][1]["delta_vs_first"]["npv_m_eur"] < 0


def test_social_pulse_tracks_opposition_chatter_without_corroborating(db, client, as_user):
    from app.core.models import Source, SourceDocument

    org = db.scalar(select(Organization).order_by(Organization.id))
    src = db.scalar(select(Source).where(Source.org_id == org.id, Source.category == "social"))
    if src is None:
        src = Source(org_id=org.id, key="test-reddit-social", name="Reddit BE", publisher="Reddit", category="social", adapter="reddit", trust_tier=4)
        db.add(src)
        db.flush()

    now = utcnow()
    for i, title in enumerate([
        "Residents organize protest and petition against Ventilus high-voltage corridor",
        "Local action group discusses new Ventilus permit appeal in West Flanders",
    ]):
        db.add(
            SourceDocument(
                org_id=org.id,
                source_id=src.id,
                url=f"https://www.reddit.com/r/belgium/comments/socialtest{i}/",
                canonical_url=f"https://www.reddit.com/r/belgium/comments/socialtest{i}/",
                title=title,
                summary="Community discussion thread",
                content=title,
                publisher="r/belgium",
                author=None,
                language="en",
                published_at=now - timedelta(days=i + 1),
                content_hash=f"socialpulsehash{i:049d}",
                is_independent=True,
                trust_tier=4,
                category="social",
                data_origin="live",
            )
        )
    db.commit()

    h = as_user("pieter.claes")
    res = client.get("/v1/risk/social-pulse?days=90", headers=h)
    assert res.status_code == 200
    body = res.json()
    assert body["version"] == "social-pulse-v1" and body["data_origin"] == "social_unverified"
    assert len(body["impact_channels"]) == 5
    v = next(p for p in body["projects"] if p["project_key"] == "ventilus")
    assert v["corroborates"] is False and v["post_count"] >= 2 and v["recent_14d_count"] >= 2
    assert "r/belgium" in v["communities"] and v["pulse_index"]["value"] > 0
    assert v["suggested_stress_test"] is not None and v["suggested_stress_test"]["extra_delay_months"] >= 6

    # Radar surfaces social_pulse alongside verified signals without treating social as confirmed evidence.
    rad = client.get("/v1/risk/radar?days=90", headers=h).json()
    rv = next(p for p in rad["projects"] if p["key"] == "ventilus")
    assert rv["social_pulse"]["corroborates"] is False and rv["social_pulse"]["post_count"] >= 2


def test_redispatch_and_grid_validation_endpoints(db, client, as_user):
    h = as_user("pieter.claes")
    r = client.post("/v1/risk/scenario/redispatch", json={"disruption": "generation_trip", "country": "BE", "mw": 1000, "duration_hours": 24}, headers=h)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["engine"] == "redispatch-v2" and body["data_origin"] == "model" and body["headline"] and body["assumptions"]
    v = client.get("/v1/risk/grid-model/validation?hours=1", headers=h).json()
    assert v["data_origin"] == "model" and v["hours"] and "lines_over_rating_after_redispatch" in v["hours"][0]
    assert client.get("/v1/risk/grid-model/validation").status_code == 401


def test_redispatch_physics_backfeed_frequency_and_cables():
    from app.risk import redispatch

    sub = redispatch.run({"disruption": "substation_outage", "bus_id": 853, "duration_hours": 6})  # Brussels 380 kV (Drogenbos)
    u = sub["physics"]["unserved_mw"]
    assert u["without_backfeed"] > u["with_backfeed"] >= 0 and u["backfed_mw"] > 0
    f = sub["physics"]["frequency"]
    assert 49.8 < f["quasi_steady_hz"] < 50.0 and f["within_reference_incident"] is True
    assert sub["physics"]["n1_margin"]["lines_above_pct"] == 70.0
    nemo = redispatch.run({"disruption": "interconnector_outage", "interconnector": "Nemo", "duration_hours": 1})
    assert abs(nemo["physics"]["frequency"]["infeed_loss_mw"] - 1000) < 1 and "worst case" in " ".join(nemo["notes"])
    plant = redispatch.run({"disruption": "plant_outage", "plant_name": "Drogenbos", "duration_hours": 1})
    assert plant["physics"]["frequency"]["infeed_loss_mw"] > 0
    import pytest

    with pytest.raises(ValueError):
        redispatch.run({"disruption": "interconnector_outage", "interconnector": "Atlantis"})


def test_frequency_timeline_and_time_simulation_export(db, client, as_user):
    from app.risk import dynamics

    # Physics sanity: a bigger loss gives a deeper nadir; frequency recovers once aFRR has replaced the loss.
    small = dynamics.simulate(500, 1.4e6, 120_000)
    big = dynamics.simulate(3000, 1.4e6, 120_000)
    assert big["nadir_hz"] < small["nadir_hz"] < 50 and big["rocof_hz_s"] < small["rocof_hz_s"] < 0
    assert abs(big["series"][-1]["f_hz"] - 50) < 0.01 and not big["ufls_risk"]
    h = as_user("pieter.claes")
    r = client.post("/v1/risk/scenario/redispatch", json={"disruption": "interconnector_outage", "interconnector": "Nemo", "duration_hours": 1}, headers=h)
    assert r.status_code == 200, r.text
    ft = r.json()["physics"]["frequency_timeline"]
    assert ft["version"] == "freq-timeline-v1" and 49.8 < ft["nadir_hz"] < 50 and len(ft["series"]) > 800
    x = client.post("/v1/risk/scenario/export", json={"disruption": "substation_outage", "bus_id": 853, "duration_hours": 1}, headers=h)
    assert x.status_code == 200, x.text
    pack = x.json()
    assert pack["contract"] == "grid-timeline-input-v1" and pack["event"]["lost_bus_indices"]
    nb, ng = len(pack["network"]["buses"]), len(pack["generators"])
    hr = pack["hours"][0]
    assert len(hr["base"]["load_mw"]) == nb and len(hr["scenario"]["p_market_mw"]) == ng
    assert len(hr["scenario"]["flow_mw"]) == len(pack["network"]["branches"]) and pack["reserves"]["fcr_mw"] == 3000
