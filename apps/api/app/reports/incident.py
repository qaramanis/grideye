"""Incident report (``incident-report-v1``): one 2-page A4 report per alert or per scenario, filled from GridEye data.

The layout is the team template ``GridEye_Incident_Report_Template.pdf`` (``build_incident_report.py``). This module
builds the report *content* as a plain dict (also served as JSON, for the dev team and for tests); ``pdf.py`` draws it.

Every value comes from an existing rule or model, never from free text:

* alert: ``event_alerts.report`` (likelihood-v1, routing-v2, dcflow grid impact, event-cost-v1);
* scenario: a saved scenario-builder result card (scenario-engine, elia-cost, actions-v1);
* escalation level and SOP: ``sop.py`` (``sop-v1``, from GridEye_SOP_Rulebook.xlsx).
"""

from __future__ import annotations

import hashlib
import math
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from . import sop

VERSION = "incident-report-v1"
BRUSSELS = ZoneInfo("Europe/Brussels")
LEVEL_COLOUR = {"Watch": "#6f767a", "Prepare": "#e8a317", "Act": "#f36410", "Emergency": "#d7261e"}

# Roles alerted at each level (escalation matrix of the rulebook), with their duty in the incident.
ROLES = {
    "analyst": ("Security analyst", "Monitor sources, log evidence, re-score every 4 h"),
    "sec_manager": ("Security manager", "Incident lead; calls the police zone"),
    "site": ("Site / asset manager", "Fencing, guards, CCTV, gates"),
    "grid_ops": ("Grid ops (control centre)", "N-1 study with the asset out, switching plan, reserves"),
    "police": ("Police local zone", "Patrols, joint risk assessment"),
    "comms": ("Communications", "Holding statement on stand-by"),
    "dso": ("DSO + fire brigade", "Briefed on exposed feeds and site access"),
    "crisis": ("Crisis cell (management)", "Decide measures and budget"),
}
LEVEL_ROLES = {
    "Watch": ["analyst"],
    "Prepare": ["analyst", "sec_manager", "site"],
    "Act": ["analyst", "sec_manager", "site", "grid_ops", "police", "comms", "dso"],
    "Emergency": ["analyst", "sec_manager", "crisis", "site", "grid_ops", "police", "dso", "comms"],
}
# event_alerts routing party -> role key
PARTY_ROLE = {"security_ops": "sec_manager", "control_room": "grid_ops", "site_team": "site", "police_liaison": "police", "executives": "crisis"}
CHANNEL_TEXT = {"call": "Auto call", "whatsapp": "WhatsApp message", "email": "Email", "sms": "SMS"}


def _local(dt: datetime) -> datetime:
    return (dt if dt.tzinfo else dt.replace(tzinfo=UTC)).astimezone(BRUSSELS)


def _fmt(dt: datetime) -> str:
    return _local(dt).strftime("%d %b %H:%M")


def _report_id(kind: str, key: str, now: datetime) -> str:
    h = int(hashlib.sha1(f"{kind}:{key}".encode()).hexdigest()[:6], 16) % 10000
    return f"GE-{now.year}-{'S' if kind == 'scenario' else ''}{h:04d}"


def _t_minus(hours: float | None) -> str:
    if hours is None:
        return ""
    if hours < 0:
        return "ongoing"
    if hours < 48:
        return f"T-{hours:.0f} h"
    return f"T-{hours / 24:.0f} days"


def _km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    k = math.cos(math.radians((lat1 + lat2) / 2))
    return math.hypot((lat2 - lat1) * 111.32, (lon2 - lon1) * 111.32 * k)


def _short(s: str, n: int = 70) -> str:
    s = " ".join(str(s).split())
    return s if len(s) <= n else s[: n - 1].rsplit(" ", 1)[0] + "…"


def _eur(v: float | None) -> str:
    if v is None:
        return "–"
    a = abs(v)
    if a >= 1e6:
        return f"€ {v / 1e6:,.1f} M"
    if a >= 1e3:
        return f"€ {v / 1e3:,.0f} k"
    return f"€ {v:,.0f}"


def _teams(level: str, routing: dict | None, likelihood: int | None, hours: float | None) -> list[dict]:
    chan = {PARTY_ROLE[d["key"]]: CHANNEL_TEXT.get(d["channel"], d["channel"]) for d in (routing or {}).get("deliveries", []) if d.get("key") in PARTY_ROLE}
    default = "Auto call + message" if (likelihood or 0) >= 70 else "Email + dashboard"
    before = "Before the event" if hours is None else ("Now" if hours < 24 else f"T-24 h ({_t_minus(hours - 24) or 'now'} from now)" if hours < 168 else "Weekly review")
    deadlines = {"Watch": "Within 24 h", "Prepare": "Ack 4 h, plan 24 h", "Act": "Ack 15 min", "Emergency": "Ack 5 min"}
    out = []
    for k in LEVEL_ROLES[level]:
        name, duty = ROLES[k]
        channel = chan.get(k, default)
        if k == "analyst":
            channel, dl = "Dashboard + " + ("message" if (likelihood or 0) >= 70 else "email"), "Continuous"
        elif k == "police":
            channel, dl = ("Direct voice call (112 / 101)" if level == "Emergency" else channel), ("Now" if level == "Emergency" else "Today")
        elif k == "crisis":
            dl = "Within 30 min"
        elif k in ("site", "grid_ops", "dso"):
            dl = before
        else:
            dl = deadlines[level]
        out.append({"team": name, "role": duty, "channel": channel, "deadline": dl})
    return out


def _columns(rule: dict | None, own: list[tuple[str, str]], cap: int = 4) -> dict:
    """Now / Next 24 h / Before event. The app's own actions first (bucketed by their deadline), then the SOP rule's."""
    cols: dict[str, list[str]] = {"now": [], "next": [], "before": []}
    for col, text in own:
        if text not in cols[col]:
            cols[col].append(text)
    if rule:
        for col, items in sop.split_actions(rule).items():
            for t in items:
                cols[col].append(sop.clean(t))
    return {k: [_short(x, 130) for x in v[:cap]] for k, v in cols.items()}


def _bucket(by: str) -> str:
    b = (by or "").lower()
    if b in ("now",) or "immediately" in b:
        return "now"
    if any(x in b for x in ("6 h", "24 h", "today", "this week", "daily", "if signals")):
        return "next"
    return "before"


def _overview(country: str | None, lat: float | None, lon: float | None) -> dict:
    """Which country outline and box the overview map shows."""
    if country == "DE" or (lon is not None and lon > 6.6):
        return {"country": "DE", "box": (5.6, 47.2, 15.3, 55.1), "cities": [("Berlin", 13.405, 52.52), ("Hamburg", 9.99, 53.55), ("Munich", 11.58, 48.14),
                                                                          ("Cologne", 6.96, 50.94), ("Leipzig", 12.37, 51.34), ("Rostock", 12.10, 54.09)]}
    return {"country": "BE", "box": (2.5, 49.45, 6.45, 51.55), "cities": [("Brussels", 4.352, 50.846), ("Antwerp", 4.402, 51.219), ("Ghent", 3.722, 51.054),
                                                                       ("Liège", 5.571, 50.633), ("Charleroi", 4.444, 50.411), ("Namur", 4.867, 50.467)]}


def _zoom_box(points: list[dict], min_km: float = 6.0) -> tuple[float, float, float, float]:
    lats = [p["lat"] for p in points]
    lons = [p["lon"] for p in points]
    clat = (min(lats) + max(lats)) / 2
    k = math.cos(math.radians(clat))
    half_lat = max((max(lats) - min(lats)) / 2 * 1.25, min_km / 111.32)
    half_lon = max((max(lons) - min(lons)) / 2 * 1.25, min_km / (111.32 * k))
    clon = (min(lons) + max(lons)) / 2
    return (clon - half_lon, clat - half_lat, clon + half_lon, clat + half_lat)


def _nearby_assets(lat: float, lon: float, exclude: set[int], n: int = 3, max_km: float = 30.0) -> list[dict]:
    try:
        from ..infra.network import network

        net = network()
        rows = []
        for bid, b in net.buses.items():
            if bid in exclude or b.get("lat") is None:
                continue
            d = _km(lat, lon, b["lat"], b["lon"])
            if 0.3 <= d <= max_km:  # skip the target's own busbars (same site, other voltage)
                rows.append((d, bid, b))
        rows.sort(key=lambda r: r[0])
        seen: set[str] = set()
        out = []
        for d, bid, b in rows:
            if b["name"] in seen:
                continue
            seen.add(b["name"])
            out.append({"bus_id": bid, "name": b["name"], "kv": b["kv"], "lat": b["lat"], "lon": b["lon"], "km": round(d, 1)})
            if len(out) == n:
                break
        return out
    except Exception:  # noqa: BLE001 - the map still draws without the model network
        return []


def _rekey(pts: list[dict]) -> None:
    """Target T, event P, nearby assets A1, A2, ... in order (keys are what the map and legend show)."""
    n = 0
    for p in pts:
        if p["kind"] == "asset":
            n += 1
            p["key"] = f"A{n}"
        else:
            p["key"] = "T" if p["kind"] == "target" else "P"


# ============================================================================================ affected assets (affected-v1)

AFFECTED_VERSION = "affected-v1"
FIRE_SPREAD_KMH = 2.0  # planning assumption: wind-driven vegetation fire front, km per hour
FIRE_WORDS = ("fire", "arson", "molotov", "incendiary", "burn", "brand", "wildfire")
SPREAD_RULE = {
    "human": "Sabotage by people: the next likely targets are the critical substations near the target (same group, same area, within 30 km).",
    "fire": f"Fire: assets inside the spread rings ({FIRE_SPREAD_KMH:g} km/h front, planning assumption) and lines crossing them.",
    "cyber": "Cyber: outside GridEye's physical scope; the CSIRT (NIS2) leads. Listed: substations in the same control area within 50 km (assumption: shared control systems).",
    "weather": "Weather: lines and substations in the same hazard region, exposed to the same icing, wind or heat.",
    "grid": "Grid cascade: substations cut off or taking rerouted flow in the model.",
}


def threat_mode(threat: str | None, text: str, hazard_kind: str | None) -> str:
    low = text.lower()
    if hazard_kind == "wildfire" or (threat in ("Sabotage / arson", "Accidents / dig-ins / equipment failure", "Extreme weather") and any(w in low for w in FIRE_WORDS)):
        return "fire"
    if threat == "Cyber (out of scope)":
        return "cyber"
    if threat in ("Extreme weather", "Space weather"):
        return "weather"
    if threat == "Cascading events":
        return "grid"
    return "human"


def _bus_loads(country: str | None, demand_mw: float | None) -> dict[int, float]:
    """Estimated MW per substation: the country's modelled demand x the bus share (load-allocation, model estimate)."""
    if not country or not demand_mw:
        return {}
    try:
        from ..infra import load_allocation

        return {b: v["share"] * demand_mw for b, v in load_allocation.shares(country).items()}
    except Exception:  # noqa: BLE001
        return {}


def affected_assets(mode: str, centre: dict | None, *, target_bus: int | None, grid_subs: list[dict], country: str | None, demand_mw: float | None,
                    n: int = 6) -> dict:
    """Short list of the assets the threat can reach next, with distance, estimated load and why each matters."""
    out: dict = {"version": AFFECTED_VERSION, "mode": mode, "rule": SPREAD_RULE[mode], "items": []}
    if centre is None:
        return out
    radius = {"human": 30.0, "fire": 3 * FIRE_SPREAD_KMH * 6, "cyber": 50.0, "weather": 40.0, "grid": 60.0}[mode]
    near = _nearby_assets(centre["lat"], centre["lon"], {target_bus} if target_bus is not None else set(), n=12, max_km=radius)
    loads = _bus_loads(country, demand_mw)
    roles = {g["name"]: g.get("role") or "" for g in grid_subs}
    rows = []
    for a in near:
        mw = loads.get(a["bus_id"])
        role = roles.get(a["name"], "")
        critical = (a["kv"] or 0) >= 380 or (mw or 0) >= 150 or "cut off" in role or "out of service" in role
        why = []
        if mode == "fire":
            why.append(f"fire front in ~{max(a['km'] / FIRE_SPREAD_KMH, 0.5):.0f} h")
        if "rerouted" in role:
            why.append("takes rerouted flow" + (f" ({role.split(',')[-1].strip(' )')})" if "%" in role else ""))
        elif role:
            why.append(role)
        if mode == "cyber":
            why.append("same control area (assumption)")
        if critical and mode != "cyber":
            why.append("critical")
        rows.append({"name": a["name"], "kv": a["kv"], "km": a["km"], "load_mw": round(mw) if mw else None, "why": why, "critical": critical})
    rows.sort(key=lambda r: (not r["critical"], r["km"]))
    if mode == "grid" or any("cut off" in (g.get("role") or "") for g in grid_subs):
        for g in grid_subs:
            if "cut off" in (g.get("role") or "") and g["name"] not in {r["name"] for r in rows}:
                rows.insert(0, {"name": g["name"], "kv": g["kv"], "km": None, "load_mw": round(g["net_load_mw"]) if g.get("net_load_mw") else None,
                                "why": ["cut off in the model"], "critical": True})
    out["items"] = rows[:n]
    out["note"] = "Load = modelled demand spread by population (load-allocation-v1), a model estimate, not Elia metering."
    return out


# ============================================================================================ alert


def from_alert(rep: dict, alert: dict, now: datetime | None = None) -> dict:
    """``rep`` = event_alerts.report(alert, 'all'); ``alert`` = event_alerts.score(...)."""
    now = now or datetime.now(UTC)
    lk = alert["likelihood"]["value"]
    ics = int(alert["severity"]["value"])
    val = alert["confirmation"]
    hours = alert["hours_to_event"]
    hz = alert.get("hazard") or {}
    text = " ".join([alert["title"], alert.get("place") or "", *[e["text"] for e in alert.get("evidence", [])]])
    esc = sop.escalation(lk, ics, val, hours, text)
    if (hz.get("sop") or {}).get("level"):  # daily weather forecast: the level the map showed (rules heatmap part B)
        esc = {**esc, "level": hz["sop"]["level"], "steps": hz["sop"].get("steps") or esc["steps"]}
    level = esc["level"]
    threat, threat_why = sop.threat_type(text, hz.get("kind"))
    m = sop.match(threat, hours=hours, likelihood=lk, ics=ics, validation=val, level=level, text=text, prefer=sop.HAZARD_RULE.get(hz.get("kind") or ""))
    rule = m["rule"] if m else None

    grid = rep["teams"].get("grid_ops", {}).get("grid") or {}
    fin = rep["teams"].get("finance", {}).get("costs") or {}
    s = alert.get("substation")
    line = hz.get("line") or {}

    # --- map points
    pts: list[dict] = []
    if line.get("coords"):
        c = line["coords"][len(line["coords"]) // 2]
        pts.append({"key": "T", "label": f"Target: line {line.get('name')} ({line.get('kv')} kV)", "lon": c[0], "lat": c[1], "kind": "target"})
    elif s:
        pts.append({"key": "T", "label": f"Target: substation {s['name']} ({s['kv']} kV)", "lon": s["lon"], "lat": s["lat"], "kind": "target"})
    if alert.get("lat") is not None:
        pts.append({"key": "P", "label": f"{'Hazard area' if hz else 'Event location'}: {_short(alert['place'], 48)}" + (" (approx.)" if alert.get("geo_precision") not in ("site", "address") else ""),
                    "lon": alert["lon"], "lat": alert["lat"], "kind": "event"})
    lines = []
    if grid.get("available"):
        for r in grid["result"].get("open_branches", [])[:12]:
            if r.get("coords"):
                lines.append({"coords": r["coords"], "kind": "out"})
        for r in grid["result"].get("new_overloads", [])[:6]:
            if r.get("coords"):
                lines.append({"coords": r["coords"], "kind": "overload"})
    if line.get("coords"):
        lines.append({"coords": line["coords"], "kind": "out"})
    centre = pts[0] if pts else None
    if centre:
        excl = {s["bus_id"]} if s else set()
        for i, a in enumerate(_nearby_assets(centre["lat"], centre["lon"], excl), 1):
            pts.append({"key": f"A{i}", "label": f"Nearby asset: {a['name']} ({a['kv']} kV, {a['km']} km)", "lon": a["lon"], "lat": a["lat"], "kind": "asset"})
    _rekey(pts)
    ov = _overview(alert.get("country"), alert.get("lat"), alert.get("lon"))
    zoom = _zoom_box(pts) if pts else None
    arrow = ("P", "T") if any(p["key"] == "P" for p in pts) and any(p["key"] == "T" for p in pts) and not hz else None

    # --- situation
    when = f"{alert['date']}{' ' + alert['time'] if alert.get('time') else ''} ({_t_minus(hours)})"
    happened = f"{alert['title']}. Place: {alert['place']}. Expected {when}. Source: {alert['source']}."
    if grid.get("available"):
        impact = f"Worst case on the grid model: {grid['result']['headline']}"
    else:
        impact = grid.get("reason") or "No grid model result for this place."
    trigger = f" The escalation rules give <b>{level}</b>" + (f" ({rule['id']})." if rule else ".")
    meaning = f"{alert['severity']['why'][:1].upper()}{alert['severity']['why'][1:]}. {impact}{trigger}"

    # --- timeline
    tl = [("Source", f"{_short(alert['source'], 60)} ({val})")]
    tl.append((_fmt(now), f"GridEye likelihood {lk}, so {level}"))
    ev_at = now + timedelta(hours=hours)
    tl.append((_fmt(ev_at), "Event window starts" if not hz else f"{hz.get('label', 'Hazard')} peak forecast"))
    tl.append((_fmt(ev_at + timedelta(hours=24)), "Earliest stand-down (window + 24 h)"))

    # --- evidence
    ev = [{"source": alert["source"] if i == 0 else "Further signal", "finding": e["text"], "label": e["label"]} for i, e in enumerate(alert.get("evidence", [])[:5])]

    # --- KPIs
    kpis = []
    if grid.get("available"):
        ld = grid.get("load") or {}
        mw = ld.get("unserved_mw") or ld.get("substation_load_mw")
        kpis.append({"value": f"{mw:,.0f} MW" if mw is not None else "–", "label": "load cut off if the asset is lost (model)"})
        al = [x for x in grid.get("affected_lines", [])]
        kv = {}
        for x in al:
            kv[x.get("kv")] = kv.get(x.get("kv"), 0) + 1
        kpis.append({"value": f"{len(al)} lines", "label": "affected: " + (", ".join(f"{n} × {k} kV" for k, n in sorted(kv.items(), key=lambda t: -(t[0] or 0)) if k) or "none")})
    else:
        kpis += [{"value": "–", "label": "MW at risk: no grid model result"}, {"value": "–", "label": "lines affected"}]
    comp = fin.get("company") or []
    soc = fin.get("societal") or []
    at_stake = sum(x["eur"] for x in comp[1:]) if comp else None
    kpis.append({"value": _eur(at_stake), "label": "company cost if the worst case happens (redispatch)"})
    kpis.append({"value": _eur(soc[0]["eur"]) if soc else (_eur(comp[0]["eur"]) if comp else "–"),
                 "label": "value of lost load (societal, separate)" if soc else "prevention cost"})
    kpi_note = (f"Prevention (security deployment) {_eur(comp[0]['eur'])}, spent whether or not the event happens. " if comp else "") + \
        "Company and societal costs are separate views of the same outage: never add them. Model output (dcflow-gridkit), not Elia measurements."

    own = [(_bucket(a["by"]), sop.clean(a["do"])) for a in alert.get("actions", [])]
    target_node = (s or {}) if not line.get("coords") else {}
    aff = affected_assets(threat_mode(threat, text, hz.get("kind")), centre, target_bus=target_node.get("bus_id"), grid_subs=grid.get("affected_substations") or [],
                          country=alert.get("country"), demand_mw=(grid.get("load") or {}).get("demand_mw"))
    return _assemble(affected=aff,
        kind="alert", key=alert["id"], now=now, title=alert["title"], data_origin=alert["data_origin"], level=level, esc=esc, ics=ics,
        likelihood=f"{lk}%", likelihood_note="uncalibrated points score", validation=val, hours=hours, threat=threat, threat_why=threat_why, match=m,
        map_={"overview": ov, "zoom_box": zoom, "points": pts, "lines": lines, "arrow": arrow, "focus": centre},
        happened=happened, meaning=meaning, timeline=tl, evidence=ev, kpis=kpis, kpi_note=kpi_note,
        teams=_teams(level, alert.get("routing"), lk, hours), actions=_columns(rule, own), source_ref=f"alert {alert['id']}",
    )


# ============================================================================================ scenario


def _scenario_ics(card: dict) -> tuple[int, str]:
    o = card.get("outputs") or {}
    un = (o.get("unserved_mwh") or {}).get("value") or 0
    over = (o.get("overloaded_lines") or {}).get("value") or []
    if un >= 10000:
        return 3, f"{un:,.0f} MWh unserved: wide-area impact"
    if un > 0:
        return 2, f"{un:,.0f} MWh unserved in the model"
    if over:
        return 1, f"{len(over)} line(s) pushed over their rating, no load lost"
    return 0, "no unserved energy and no new overload in the model"


def country_demand(db, country: str) -> float | None:
    """Modelled demand of one country (live latest hour where stored), from a baseline load flow with nothing out."""
    try:
        from ..risk import simulate

        return simulate.run({"disruption": "none", "duration_hours": 1}, db)["baseline"]["countries"].get(country, {}).get("demand_mw")
    except Exception:  # noqa: BLE001
        return None


def from_scenario(card: dict, event: dict | None = None, now: datetime | None = None, db=None) -> dict:
    """``card`` = a scenario-builder result (engine.run + saved fields); ``event`` = the triggering event, when there is one."""
    now = now or datetime.now(UTC)
    spec = card.get("spec") or {}
    params = spec.get("params") or {}
    ics, ics_why = _scenario_ics(card)
    val = (event or {}).get("evidence_label") or "what-if"
    text = " ".join([card.get("title") or "", (event or {}).get("title") or "", card.get("headline") or ""])
    esc = sop.escalation(None, ics, val if val in ("confirmed", "reported", "unconfirmed") else "", None, text)
    level = esc["level"]
    threat, threat_why = sop.threat_type(text, scenario_type=card.get("type"))
    m = sop.match(threat, hours=None, likelihood=None, ics=ics, validation=val, level=level, text=text)
    rule = m["rule"] if m else None
    o = card.get("outputs") or {}

    # --- map
    pts: list[dict] = []
    lines: list[dict] = []
    over = (o.get("overloaded_lines") or {}).get("value") or []
    for site in (card.get("extra") or {}).get("sites") or []:
        if site.get("lat") is not None:
            pts.append({"key": "T" if not pts else f"A{len(pts)}", "label": f"New load: {site['name']} ({site.get('mw', 0):,.0f} MW)", "lon": site["lon"], "lat": site["lat"],
                        "kind": "target" if not pts else "asset"})
    bus = params.get("bus_id")
    if bus is not None and not pts:
        try:
            from ..infra.network import network

            b = network().buses.get(bus)
            if b:
                pts.append({"key": "T", "label": f"Target: substation {b['name']} ({b['kv']} kV) out", "lon": b["lon"], "lat": b["lat"], "kind": "target"})
        except Exception:  # noqa: BLE001
            pass
    for r in over[:8]:
        if r.get("coords"):
            lines.append({"coords": r["coords"], "kind": "overload"})
    if not pts and lines:
        c = lines[0]["coords"][len(lines[0]["coords"]) // 2]
        pts.append({"key": "T", "label": f"Most loaded line: {over[0]['name']} ({over[0].get('kv') or '?'} kV)", "lon": c[0], "lat": c[1], "kind": "target"})
    if event and event.get("lat") is not None:
        pts.append({"key": "P", "label": f"Triggering event: {_short(event.get('title', ''), 44)}", "lon": event["lon"], "lat": event["lat"], "kind": "event"})
    centre = pts[0] if pts else None
    if centre and len([p for p in pts if p["kind"] == "asset"]) < 2:
        for i, a in enumerate(_nearby_assets(centre["lat"], centre["lon"], {bus} if bus is not None else set(), n=2), 1):
            pts.append({"key": f"A{len(pts)}", "label": f"Nearby asset: {a['name']} ({a['kv']} kV, {a['km']} km)", "lon": a["lon"], "lat": a["lat"], "kind": "asset"})
    _rekey(pts)
    near = [p for p in pts if p["kind"] != "event" or (centre and _km(p["lat"], p["lon"], centre["lat"], centre["lon"]) < 40)]
    zoom = _zoom_box(near) if near else None
    ov = _overview("DE" if (centre and centre["lon"] > 6.6) else "BE", None, None)

    # --- text
    kind_label = {"outage": "Outage", "large_load": "New large load", "price_policy": "Price or policy shock", "project_delay": "Project delay",
                  "winter_stress": "Winter stress", "solar_surplus": "Solar surplus", "asset_economics": "Asset economics"}.get(card.get("type"), card.get("type"))
    happened = f"What-if scenario ({kind_label}): {card.get('title')}." + (f" Triggered by the event “{_short(event['title'], 90)}”." if event else "")
    lf = (card.get("load_flow") or {}).get("headline")
    meaning = f"{card.get('headline') or ''} {('Load flow: ' + lf) if lf and lf not in (card.get('headline') or '') else ''} " \
              f"Severity ICS {ics}: {ics_why}. The escalation rules give <b>{level}</b>" + (f" ({rule['id']})." if rule else ".")

    created = card.get("created_at")
    try:
        created_dt = datetime.fromisoformat(created) if created else now
    except ValueError:
        created_dt = now
    tl = []
    if event and event.get("first_seen"):
        try:
            tl.append((_fmt(datetime.fromisoformat(event["first_seen"])), "Event first seen by GridEye"))
        except ValueError:
            pass
    tl.append((_fmt(created_dt), f"Scenario drafted by {card.get('drafted_by') or 'the rule drafter'}"))
    tl.append((_fmt(created_dt), f"Engines: {', '.join(card.get('engines') or [])[:90]}"))
    if card.get("pypsa_status"):
        tl.append(("PyPSA", f"Zonal confirmation {card['pypsa_status']}"))
    tl.append((_fmt(now), f"Report issued at {level}"))

    ev: list[dict] = []
    if event:
        ev.append({"source": event.get("source") or "Triggering event", "finding": _short(event.get("title", ""), 120), "label": event.get("evidence_label") or "reported"})
    ev.append({"source": "GridEye scenario engine", "finding": _short(card.get("headline") or "", 140), "label": "model"})
    for n in (card.get("notes") or [])[:2]:
        ev.append({"source": "Engine note", "finding": _short(n, 140), "label": "model"})

    cost = o.get("elia_cost_eur") or {}
    un = (o.get("unserved_mwh") or {}).get("value")
    pc = (o.get("price_change_eur_mwh") or {}).get("value")
    pc_be = pc.get("BE") if isinstance(pc, dict) else pc
    kv: dict = {}
    for x in over:
        kv[x.get("kv")] = kv.get(x.get("kv"), 0) + 1
    kpis = [
        {"value": f"{un:,.0f} MWh" if un is not None else "–", "label": "unserved energy (model)"},
        {"value": f"{len(over)} lines", "label": "over their rating: " + (", ".join(f"{n} × {k} kV" for k, n in sorted(kv.items(), key=lambda t: -(t[0] or 0)) if k) or "none")},
        {"value": _eur(cost.get("value")), "label": f"cost for Elia over {cost.get('period_hours') or spec.get('duration_hours') or '?'} h ({cost.get('unit') or 'EUR'})"},
        {"value": f"{pc_be:+.1f} €/MWh" if isinstance(pc_be, (int, float)) else "–", "label": "day-ahead price change in BE"},
    ]
    kpi_note = "What-if model output (scenario engine, elia-cost), not Elia measurements. " + (cost.get("definition") or "")

    cc = "DE" if centre and centre["lon"] > 6.6 else "BE"
    aff = affected_assets(threat_mode(threat, text, None), centre, target_bus=bus, grid_subs=[], country=cc, demand_mw=country_demand(db, cc) if centre else None)
    acts = (card.get("actions") or {}).get("actions") or []
    own = []
    for a in acts:
        h = (a.get("horizon") or "").lower()
        col = "now" if h in ("now", "immediate", "hours") else "next" if h in ("day", "days", "24h", "week") else "before"
        own.append((col, sop.clean(a["action"])))
    return _assemble(
        affected=aff, kind="scenario", key=str(card.get("id") or card.get("spec_hash") or card.get("title")), now=now, title=card.get("title") or "Scenario",
        data_origin="model", level=level, esc=esc, ics=ics, likelihood="n/a", likelihood_note="what-if: assumed to happen", validation=val, hours=None,
        threat=threat, threat_why=threat_why, match=m, map_={"overview": ov, "zoom_box": zoom, "points": pts, "lines": lines, "arrow": None, "focus": centre},
        happened=happened, meaning=meaning, timeline=tl, evidence=ev, kpis=kpis, kpi_note=kpi_note, teams=_teams(level, None, None, None),
        actions=_columns(rule, own), source_ref=f"scenario {card.get('id') or 'unsaved'}",
    )


# ============================================================================================ common


def _assemble(*, affected: dict, kind: str, key: str, now: datetime, title: str, data_origin: str, level: str, esc: dict, ics: int, likelihood: str, likelihood_note: str,
              validation: str, hours: float | None, threat: str | None, threat_why: str, match: dict | None, map_: dict, happened: str, meaning: str,
              timeline: list, evidence: list[dict], kpis: list[dict], kpi_note: str, teams: list[dict], actions: dict, source_ref: str) -> dict:
    rule = match["rule"] if match else None
    synthetic = data_origin == "synthetic"
    return {
        "version": VERSION, "sop_version": sop.VERSION, "kind": kind, "ref": source_ref, "id": _report_id(kind, key, now),
        "issued": _local(now).strftime("%d %b %H:%M"), "issued_iso": now.isoformat(), "title": title, "data_origin": data_origin,
        "banner": "WHAT-IF SCENARIO – model output, not a real event" if kind == "scenario" else None,
        "synthetic": synthetic,
        "level": level, "level_colour": LEVEL_COLOUR[level], "levels": list(sop.LEVELS), "escalation": esc,
        "ics": ics, "likelihood": likelihood, "likelihood_note": likelihood_note, "validation": validation,
        "hours_to_event": hours, "t_minus": _t_minus(hours), "threat_type": threat, "threat_why": threat_why,
        "map": map_, "situation": {"what_happened": happened, "what_it_means": meaning},
        "timeline": [{"when": a, "what": b} for a, b in timeline], "evidence": evidence,
        "kpis": kpis[:4], "kpi_note": kpi_note, "teams": teams,
        "affected": affected, "actions": actions, "before_label": "Before event (T-24 h)" if kind == "alert" else "Before it happens",
        "sop": None if not rule else {
            "id": rule["id"], "threat_type": rule["threat_type"], "situation": rule["situation"], "written_for": rule["level"], "fit": match["fit"],
            "criteria": match["criteria"], "note": match["note"], "steps": rule["steps"][:7], "stand_down": rule["stand_down"], "who": rule["who"],
        },
        "stand_down": (rule["stand_down"].rstrip(". ") if rule else "Event window passed + 24 h with no incident and police agree; or credible de-escalation")
        + ". Then downgrade one level at a time. Log each step.",
        "footer": "Prepared for Elia Group security • Restricted, internal use • Thresholds are starting assumptions",
    }


def filename(model: dict) -> str:
    return f"{model['id']}_incident_report.pdf"


__all__ = ["VERSION", "from_alert", "from_scenario", "filename"]
