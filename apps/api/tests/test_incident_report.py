"""Incident report PDFs (incident-report-v1) and the SOP rulebook (sop-v1): escalation logic, rule matching, alert and scenario reports."""

from __future__ import annotations

from datetime import timedelta

from app.core.clock import utcnow
from app.reports import incident, pdf, sop
from app.risk import event_alerts as ea
from app.risk import hazards as hz

WX = {"hourly": {"time": [(utcnow() + timedelta(hours=h)).strftime("%Y-%m-%dT%H:00") for h in range(48)],
                 "wind_speed_100m": [6.0] * 48, "shortwave_radiation": [200.0] * 48}}


def test_rulebook_is_complete():
    book = sop.rulebook()
    assert len(book["rules"]) == 44 and [r["level"] for r in book["escalation_matrix"]] == list(sop.LEVELS)
    assert all(r["steps"] and r["time_bands"] and r["ics"] and r["validation"] for r in book["rules"])


def test_escalation_logic_follows_read_me():
    assert sop.escalation(30, 1, "confirmed", 100)["level"] == "Watch"
    assert sop.escalation(55, 1, "confirmed", 100)["level"] == "Prepare"
    assert sop.escalation(80, 1, "confirmed", 48)["level"] == "Act"
    assert sop.escalation(80, 2, "confirmed", 48)["level"] == "Emergency"  # ICS 2-3 raises one level
    assert sop.escalation(80, 0, "confirmed", 48)["level"] == "Prepare"  # ICS 0 lowers one level
    assert sop.escalation(80, 1, "unconfirmed", 48)["level"] == "Prepare"  # unconfirmed lowers one level
    assert sop.escalation(20, 3, "unconfirmed", 48)["level"] == "Prepare"  # ...but never below Prepare with ICS 3
    assert sop.escalation(80, 1, "confirmed", 10)["level"] == "Emergency"  # under 24 h with likelihood >= 70
    assert sop.escalation(90, 2, "confirmed", 300)["level"] == "Prepare"  # more than 7 days caps at Prepare
    hard = sop.escalation(50, 1, "confirmed", 48, "posts mention molotov cocktails")
    assert hard["level"] == "Emergency" and hard["steps"][-1]["rule"].startswith("Hard rule")


def test_threat_type_and_rule_match():
    assert sop.threat_type("Group calls to burn the substation with molotov cocktails")[0] == "Sabotage / arson"
    assert sop.threat_type("Climate blockade of the port")[0] == "Protests / blockades / legal"
    assert sop.threat_type("anything", hazard_kind="icing")[0] == "Extreme weather"
    assert sop.threat_type("Gas price shock", scenario_type="price_policy")[0] is None
    m = sop.match("Sabotage / arson", hours=48, likelihood=80, ics=2, validation="confirmed", level="Emergency", text="molotov named substation")
    assert m["rule"]["id"] == "SOP-001" and m["fit"] == "exact"
    w = sop.match("Extreme weather", hours=30, likelihood=75, ics=2, validation="confirmed", level="Act", text="icing on the lines")
    assert w["rule"]["id"] == "SOP-023"
    assert sop.match(None, hours=1, likelihood=1, ics=0, validation="reported", level="Watch") is None


def test_alert_report_and_pdf(db, client, as_user, monkeypatch):
    monkeypatch.setattr(ea, "fetch_weather", lambda lat, lon, timeout=6.0: WX)
    monkeypatch.setattr(hz, "fetch_forecast", lambda timeout=8.0: [{} for _ in hz.REGIONS])
    alert = ea.find(db, 1, "demo-antwerp-blockade")
    m = incident.from_alert(ea.report(alert, "all", db, weather_fetcher=lambda lat, lon: WX), alert)
    assert m["level"] in sop.LEVELS and m["sop"]["id"].startswith("SOP-") and m["synthetic"] and m["banner"] is None
    assert m["map"]["points"][0]["key"] == "T" and any(p["key"] == "P" for p in m["map"]["points"])
    assert len(m["kpis"]) == 4 and m["teams"] and m["actions"]["now"]
    assert m["affected"]["mode"] == "human" and m["affected"]["items"] and all(i["name"] for i in m["affected"]["items"])
    body = pdf.render(m)
    assert body[:5] == b"%PDF-" and len(body) > 20_000
    h = as_user("pieter.claes")
    r = client.get("/v1/incident-reports/alert/demo-antwerp-blockade", headers=h)
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf" and r.content[:5] == b"%PDF-"
    assert r.headers["content-disposition"].startswith("inline")
    assert client.get("/v1/incident-reports/alert/demo-antwerp-blockade?download=true", headers=h).headers["content-disposition"].startswith("attachment")
    j = client.get("/v1/incident-reports/alert/demo-antwerp-blockade?format=json", headers=h).json()
    assert j["version"] == incident.VERSION and j["escalation"]["steps"]
    assert client.get("/v1/incident-reports/alert/nope", headers=h).status_code == 404
    assert len(client.get("/v1/incident-reports/sop-rules", headers=h).json()["rules"]) == 44


def test_scenario_report_from_unsaved_card(client, as_user):
    from app.infra.network import network
    from app.scenarios import engine
    from app.scenarios import spec as S

    bus = network().nearest_bus(51.25, 4.29, 50)
    card = engine.run(S.validate_spec({"type": "outage", "title": "Substation lost after sabotage", "duration_hours": 12,
                                       "params": {"disruption": "substation_outage", "bus_id": bus}}), None)
    m = incident.from_scenario(card)
    assert m["kind"] == "scenario" and m["likelihood"] == "n/a" and m["banner"].startswith("WHAT-IF") and m["threat_type"] == "Sabotage / arson"
    assert m["ics"] in (0, 1, 2, 3) and m["level"] in sop.LEVELS and pdf.render(m)[:5] == b"%PDF-"
    h = as_user("pieter.claes")
    r = client.post("/v1/incident-reports/scenario", json=card, headers=h)
    assert r.status_code == 200 and r.content[:5] == b"%PDF-"
    assert client.post("/v1/incident-reports/scenario", json={"title": "x"}, headers=h).status_code == 400
