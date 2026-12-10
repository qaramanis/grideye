"""wx-forecast-v1: ensemble probabilities, consistency and the SOP pop-up / map / noise split. No network."""

from datetime import UTC, datetime, timedelta

from app.risk import weather_forecast as wf

NOW = datetime(2026, 12, 10, 6, tzinfo=UTC)


def _block(gusts_by_member: list[float], temp: float = 5.0, hours: int = 48, base: str = "2026-12-11T00:00") -> dict:
    """An Open-Meteo ensemble block: control run + members, constant per member over the hours."""
    t0 = datetime.fromisoformat(base)
    times = [(t0 + timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M") for h in range(hours)]
    hourly: dict = {"time": times}
    for i, g in enumerate(gusts_by_member):
        sfx = "" if i == 0 else f"_member{i:02d}"
        hourly[f"temperature_2m{sfx}"] = [temp] * hours
        hourly[f"relative_humidity_2m{sfx}"] = [80.0] * hours
        hourly[f"wind_speed_10m{sfx}"] = [g / 2] * hours
        hourly[f"wind_gusts_10m{sfx}"] = [g] * hours
        hourly[f"precipitation{sfx}"] = [0.0] * hours
        hourly[f"snowfall{sfx}"] = [0.0] * hours
    return {"hourly": hourly}


def test_members_reads_control_and_members():
    b = _block([10, 20, 30])
    assert len(wf.members(b["hourly"], "wind_gusts_10m")) == 3
    assert wf.members(b["hourly"], "wind_gusts") == []  # no prefix confusion


def test_storm_probability_and_severity():
    # 10 members: 6 over 25 m/s, 3 of them over 30 m/s
    probs = wf.day_probs(wf.member_days(_block([20, 21, 22, 23, 26, 27, 28, 31, 32, 33])))
    p = probs[("storm", "2026-12-11")]
    assert p["members"] == 10 and p["pct"] == 60 and p["severe_pct"] == 30
    assert wf.ics_for("storm", p["severe_pct"]) == 3


def test_build_agreement_and_sop_split():
    pts = len(wf.POINTS)
    calm = _block([5] * 10)
    stormy = _block([26] * 8 + [10] * 2)  # 80 % over 25 m/s, none over 30
    ens = {"ecmwf_ifs025": [stormy] + [calm] * (pts - 1), "icon_seamless": [stormy] + [calm] * (pts - 1)}
    res = wf.build(ens, None, None, NOW)
    storms = [i for i in res["items"] if i["kind"] == "storm"]
    assert len(storms) == 1  # one item per place and hazard: the worst day
    s = storms[0]
    assert s["pct"] == 80 and s["agree"] and s["validation"] == "reported" and s["ics"] == 2
    # likelihood >= 70 -> Act, ICS 2 -> Emergency per the rulebook escalation logic: a pop-up
    assert s["sop"]["level"] in ("Act", "Emergency") and s["show"] == "popup"
    assert s["sop"]["threat_type"] == "Extreme weather" and s["sop"]["rule_id"] == "SOP-024"
    assert res["data_origin"] == "model"


def _cold(n_cold: int, n: int = 10, base: str = "2026-12-11T00:00") -> dict:
    b = _block([5] * n, base=base)
    for i in range(n_cold):
        b["hourly"]["temperature_2m" + ("" if i == 0 else f"_member{i:02d}")] = [-11.0] * 48
    return b


def test_single_model_weak_signal_is_noise():
    pts = len(wf.POINTS)
    calm = _block([5] * 10)
    weak = _block([26] * 3 + [10] * 7)  # 30 % in one model only
    res = wf.build({"ecmwf_ifs025": [weak] + [calm] * (pts - 1), "icon_seamless": [calm] * pts}, None, None, NOW)
    # mean probability 15 % < 20 %: not a signal at all
    assert not [i for i in res["items"] if i["kind"] == "storm"]
    res = wf.build({"ecmwf_ifs025": [weak] + [calm] * (pts - 1)}, None, None, NOW)
    s = next(i for i in res["items"] if i["kind"] == "storm")
    # heatmap B: < 40, ICS 2, unconfirmed, 1-3 days -> Prepare (on the map, no pop-up)
    assert s["validation"] == "unconfirmed" and s["sop"]["level"] == "Prepare" and s["show"] == "map"
    res = wf.build({"ecmwf_ifs025": [_cold(3)] + [calm] * (pts - 1)}, None, None, NOW)
    c = next(i for i in res["items"] if i["kind"] == "cold")
    # heatmap B: < 40, ICS 1 -> Watch = noise
    assert c["pct"] == 30 and c["ics"] == 1 and c["show"] == "noise" and c["noise_reason"].startswith("SOP level Watch")


def test_persistence_from_previous_run_counts_as_reported():
    pts = len(wf.POINTS)
    calm = _block([5] * 10)
    weak = _block([26] * 3 + [10] * 7)
    prev = {"items": [{"point": wf.POINTS[0]["key"], "kind": "storm", "day": "2026-12-11", "pct": 40}]}
    res = wf.build({"ecmwf_ifs025": [weak] + [calm] * (pts - 1)}, None, prev, NOW)
    s = next(i for i in res["items"] if i["kind"] == "storm")
    assert s["persistent"] and s["validation"] == "reported"


def test_river_flood_return_levels():
    hist = {"daily": {"time": [f"{y}-03-01" for y in range(1991, 2021)], "river_discharge": [float(100 + y % 10 * 10) for y in range(1991, 2021)]}}
    lv = wf.return_levels(hist)
    assert lv and lv["q2"] <= lv["q5"]
    fc = {"daily": {"time": ["2026-12-11", "2026-12-12"], "river_discharge": [50, 60], **{f"river_discharge_member{i:02d}": [50, lv["q5"] + 1 if i <= 30 else 50] for i in range(1, 50)}}}
    fp = wf.flood_probs(fc, lv)
    assert fp and fp["pct"] == 60 and fp["severe_pct"] == 60 and fp["day"] == "2026-12-12"
    assert wf.ics_for("river_flood", fp["severe_pct"]) == 3


def test_icing_uses_grid_hazards_table():
    b = _block([24] * 10, temp=-2.5)  # wind 12 m/s
    for k in list(b["hourly"]):
        if k.startswith("relative_humidity_2m"):
            b["hourly"][k] = [97.0] * 48
        if k.startswith("precipitation"):
            b["hourly"][k] = [0.5] * 48
    p = wf.day_probs(wf.member_days(b))[("icing", "2026-12-11")]
    assert p["pct"] == 100  # 30 x 1.5 x 1.3 + 15 = 73 % every hour -> event and severe
    assert p["severe_pct"] == 100


def test_forecast_item_becomes_event_alert_and_report(db, client, as_user, monkeypatch):
    """A pop-up item of the daily forecast is an event alert, has a grid report and an incident report PDF; noise is not."""
    from app.core.clock import utcnow
    from app.reports import incident, pdf
    from app.risk import event_alerts as ea
    from app.risk import hazards as hz

    now = utcnow()
    day = (now + timedelta(days=1)).strftime("%Y-%m-%dT00:00")
    pts = len(wf.POINTS)
    calm, weak = _block([5] * 10, base=day), _cold(3, base=day)
    stormy = _block([26] * 8 + [10] * 2, base=day)
    res = wf.build({"ecmwf_ifs025": [stormy, weak] + [calm] * (pts - 2), "icon_seamless": [stormy, weak] + [calm] * (pts - 2)}, None, None, now)
    monkeypatch.setattr(wf, "latest", lambda db=None: res)
    monkeypatch.setattr(hz, "fetch_forecast", lambda timeout=8.0: [{} for _ in hz.REGIONS])
    monkeypatch.setattr(ea, "fetch_weather", lambda lat, lon, timeout=6.0: {"hourly": {"time": []}})
    pop = next(i for i in res["items"] if i["show"] == "popup")
    noise = next(i for i in res["items"] if i["show"] == "noise")
    board = ea.board(db, 1, 7, include_demo=False, now=now)
    ids = {a["id"] for a in board["alerts"]}
    assert pop["id"] in ids and noise["id"] not in ids
    a = next(a for a in board["alerts"] if a["id"] == pop["id"])
    assert a["hazard"]["sop"]["level"] in ("Act", "Emergency") and a["data_origin"] == "model" and a["severity"]["value"] == pop["ics"]
    alert = ea.find(db, 1, pop["id"], include_demo=False)
    m = incident.from_alert(ea.report(alert, "all", db, weather_fetcher=lambda lat, lon: {"hourly": {"time": []}}), alert)
    assert m["sop"]["id"] == "SOP-024" and pdf.render(m)[:5] == b"%PDF-"
    r = client.get("/v1/risk/weather-forecast", headers=as_user("pieter.claes"))
    assert r.status_code == 200 and r.json()["counts"]["popup"] >= 1


def test_ensembles_that_disagree_are_noise():
    pts = len(wf.POINTS)
    calm, stormy = _block([5] * 10), _block([26] * 10)
    res = wf.build({"ecmwf_ifs025": [calm] * pts, "icon_seamless": [stormy] + [calm] * (pts - 1)}, None, None, NOW)
    s = next(i for i in res["items"] if i["kind"] == "storm")
    assert s["pct"] == 50 and s["validation"] == "disputed" and s["show"] == "noise" and s["noise_reason"].startswith("Inconsistent")
