"""SOP rulebook as data, with the escalation logic and rule matching (``sop-v1``).

Source: ``GridEye_SOP_Rulebook.xlsx`` (44 rules, escalation matrix, read-me logic), exported to ``data/sop_rules.json`` by
``scripts/export_sop_rules.py``. Everything here is a draft of starting assumptions, not an approved Elia or 50Hertz
procedure; the report says so.

Two separate steps, both rule-based and explained:

1. :func:`escalation` turns likelihood, severity (ICS 0-3), validation and time to event into a level
   (Watch, Prepare, Act, Emergency), following the "Escalation logic" row of the rulebook's Read me tab.
2. :func:`match` picks the SOP rule that best fits the alert: same threat type first, then time band, likelihood band,
   severity, validation, the computed level and situation keywords. Every criterion is reported as met or not.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path

VERSION = "sop-v1"
LEVELS = ("Watch", "Prepare", "Act", "Emergency")
DATA = Path(__file__).with_name("data") / "sop_rules.json"


@lru_cache(maxsize=1)
def rulebook() -> dict:
    return json.loads(DATA.read_text(encoding="utf-8"))


def rules() -> list[dict]:
    return rulebook()["rules"]


def matrix_row(level: str) -> dict:
    return next(r for r in rulebook()["escalation_matrix"] if r["level"] == level)


def time_band(hours: float | None) -> str | None:
    """Rulebook bands: <24h (incl. ongoing), 1-3 days, 3-7 days, >7 days."""
    if hours is None:
        return None
    if hours < 24:
        return "<24h"
    if hours < 72:
        return "1-3d"
    if hours < 168:
        return "3-7d"
    return ">7d"


TIME_LABEL = {"<24h": "under 24 h", "1-3d": "1-3 days", "3-7d": "3-7 days", ">7d": "over 7 days"}

# --------------------------------------------------------------------------------------------- threat type

# Checked in this order: the first type with a keyword hit wins, so specific threats come before protests.
THREAT_KEYWORDS: list[tuple[str, tuple[str, ...]]] = [
    ("Cyber (out of scope)", ("cyber", "ransomware", "ddos", "malware", "hacker", "phishing")),
    ("Terrorism", ("terror", "bomb", "explosive", "suspicious object", "suspicious vehicle")),
    ("Sabotage / arson", ("sabotage", "arson", "molotov", "incendiary", "set fire", "brandanschlag", "brandstiftung", "switch off", "threat letter", "tamper")),
    ("Copper / metal theft", ("copper", "metal theft", "cable theft", "earthing wire", "koperdiefstal", "vol de cuivre", "kupferdieb", "metaldiebstahl")),
    ("Drones", ("drone", "drohne", "uav")),
    ("State / hybrid incl. subsea", ("subsea", "vessel", "anchor", "shadow fleet", "hybrid", "espionage", "state actor", "undersea", "offshore cable")),
    ("Insider", ("insider", "badge", "disgruntled", "leak of", "leaked")),
    ("Space weather", ("geomagnetic", "solar storm", "space weather")),
    ("Extreme weather", ("icing", "freezing rain", "storm", "gust", "flood", "heatwave", "heat wave", "wildfire", "forest fire", "hitzewelle", "hochwasser")),
    ("Accidents / dig-ins / equipment failure", ("excavation", "dig-in", "digging", "transformer fault", "transformer fire", "crash", "equipment failure", "breakdown")),
    ("Cascading events", ("cascade", "cascading", "blackout", "neighbouring grid", "n-0")),
    ("Supply chain", ("supplier", "shipment", "sanction", "insolvent", "supply chain", "lead time")),
    ("Protests / blockades / legal", ("protest", "demonstration", "demo ", "blockade", "block ", "march", "rally", "occupation", "occupy", "manif", "betoging",
                                      "kundgebung", "versammlung", "code rouge", "extinction rebellion", "letzte generation", "ende gelände", "appeal", "court",
                                      "permit", "assembly")),
]
HAZARD_THREAT = {"icing": "Extreme weather", "storm": "Extreme weather", "wildfire": "Extreme weather", "heat": "Extreme weather", "flood": "Extreme weather",
                 "river_flood": "Extreme weather", "rain": "Extreme weather", "snow": "Extreme weather", "cold": "Extreme weather",
                 "cascade": "Cascading events", "geomagnetic": "Space weather"}
#: The rule written for each weather hazard (preferred by ``match`` when the hazard kind is known).
HAZARD_RULE = {"icing": "SOP-023", "snow": "SOP-023", "storm": "SOP-024", "river_flood": "SOP-025", "rain": "SOP-025", "flood": "SOP-025",
               "heat": "SOP-026", "wildfire": "SOP-027"}
SCENARIO_THREAT = {"winter_stress": "Extreme weather", "outage": "Accidents / dig-ins / equipment failure"}


def threat_type(text: str, hazard_kind: str | None = None, scenario_type: str | None = None) -> tuple[str | None, str]:
    """(threat type, why). ``None`` when nothing in the rulebook fits (e.g. a price or policy what-if)."""
    if hazard_kind and hazard_kind in HAZARD_THREAT:
        return HAZARD_THREAT[hazard_kind], f"weather hazard '{hazard_kind}'"
    low = f" {text.lower()} "
    for t, kws in THREAT_KEYWORDS:
        hit = next((k for k in kws if k in low), None)
        if hit:
            return t, f"keyword '{hit.strip()}' in the title or evidence"
    if scenario_type and scenario_type in SCENARIO_THREAT:
        return SCENARIO_THREAT[scenario_type], f"scenario type '{scenario_type}'"
    return None, "no threat type of the rulebook fits"


# --------------------------------------------------------------------------------------------- escalation

HARD_INCENDIARY = ("molotov", "incendiary", "arson", "set fire", "brandanschlag", "brandstiftung", "armed", "weapon", "explosive")
HARD_IN_PROGRESS = ("in progress", "ongoing attack", "under attack", "fire detected", "intrusion now")


def _clamp(i: int) -> int:
    return max(0, min(3, i))


def escalation(likelihood: int | None, ics: int, validation: str, hours: float | None, text: str = "") -> dict:
    """Level from likelihood x severity x validation x time, as in the rulebook's Read me (escalation logic).

    ``likelihood`` None = a what-if scenario: it is assumed to happen, so the start is Prepare.
    Returns the level and each step with its effect, so the report can show why.
    """
    steps: list[dict] = []
    if likelihood is None:
        i = 1
        steps.append({"rule": "What-if scenario: no likelihood; planning assumes it happens", "effect": "start at Prepare", "level": LEVELS[i]})
    else:
        i = 0 if likelihood < 40 else 1 if likelihood < 70 else 2
        steps.append({"rule": f"Likelihood {likelihood} ({'<40' if i == 0 else '40-69' if i == 1 else '>=70'})", "effect": f"start at {LEVELS[i]}", "level": LEVELS[i]})
    if ics >= 2:
        i = _clamp(i + 1)
        steps.append({"rule": f"Severity ICS {ics} (2-3)", "effect": "raise one level", "level": LEVELS[i]})
    elif ics == 0:
        i = _clamp(i - 1)
        steps.append({"rule": "Severity ICS 0", "effect": "lower one level", "level": LEVELS[i]})
    v = (validation or "").lower()
    if v == "unconfirmed":
        if ics >= 3:
            i = max(i, 1)
            steps.append({"rule": "Unconfirmed, but ICS 3", "effect": "never below Prepare", "level": LEVELS[i]})
        else:
            i = _clamp(i - 1)
            steps.append({"rule": "Validation unconfirmed", "effect": "lower one level", "level": LEVELS[i]})
    elif v == "reported":
        steps.append({"rule": "Validation reported", "effect": "keep level; analyst check within the response time", "level": LEVELS[i]})
    band = time_band(hours)
    if band == "<24h" and likelihood is not None and likelihood >= 70:
        i = _clamp(i + 1)
        steps.append({"rule": "Under 24 h with likelihood >= 70", "effect": "raise one level", "level": LEVELS[i]})
    if band == ">7d" and i > 1:
        i = 1
        steps.append({"rule": "More than 7 days away", "effect": "cap at Prepare", "level": LEVELS[i]})
    low = text.lower()
    hard = None
    if any(k in low for k in HARD_IN_PROGRESS):
        hard = "attack in progress"
    elif v == "confirmed" and hours is not None and hours <= 72 and any(k in low for k in HARD_INCENDIARY):
        hard = "confirmed armed or incendiary intent within 72 h"
    elif v == "confirmed" and ics >= 3:
        hard = "confirmed ICS 3 risk"
    if hard and i < 3:
        i = 3
        steps.append({"rule": f"Hard rule: {hard}", "effect": "Emergency", "level": LEVELS[i]})
    return {"version": VERSION, "level": LEVELS[i], "index": i, "steps": steps}


# --------------------------------------------------------------------------------------------- rule matching

# Words in the alert that point to one rule inside a threat type (situation column of the rulebook).
RULE_HINTS: dict[str, tuple[str, ...]] = {
    "SOP-001": ("molotov", "shut down", "shut it down", "named substation"), "SOP-002": ("claim", "campaign", "switch off"),
    "SOP-003": ("in progress", "fire detected", "ongoing"), "SOP-004": ("reconnaissance", "photograph", "cut fence", "coordinates"),
    "SOP-005": ("earthing", "repeated"), "SOP-006": ("price", "wave"), "SOP-008": ("demonstration", "march", "rally", "peaceful", "protest"),
    "SOP-009": ("blockade", "occupation", "occupy", "block ", "direct action", "code rouge", "ende gelände"), "SOP-010": ("shut down", "radical", "vandal"),
    "SOP-011": ("appeal", "court", "permit", "suspension"), "SOP-012": ("overflying", "now"), "SOP-013": ("swarm", "state actor"),
    "SOP-016": ("vessel", "loitering", "anchor"), "SOP-017": ("threat level",), "SOP-018": ("mapping", "intelligence"), "SOP-019": ("badge", "unauthorised"),
    "SOP-020": ("contractor", "disgruntled"), "SOP-021": ("energy",), "SOP-023": ("icing", "freezing"), "SOP-024": ("storm", "gust"), "SOP-025": ("flood",),
    "SOP-026": ("heat",), "SOP-027": ("wildfire", "fire"), "SOP-028": ("g4", "g5", "severe"), "SOP-030": ("excavation", "dig"),
    "SOP-031": ("transformer",), "SOP-032": ("neighbouring", "cross-border", "blackout"), "SOP-033": ("combined", "protest", "storm"),
    "SOP-034": ("spare", "shipment", "transformer"), "SOP-035": ("sanction", "insolvent"), "SOP-036": ("letter",), "SOP-037": ("yard", "alarm"),
    "SOP-038": ("airport", "military"), "SOP-039": ("damage",), "SOP-040": ("drawings", "leak"), "SOP-041": ("object", "vehicle"),
    "SOP-042": ("seasonal", "outlook"), "SOP-043": ("crash", "vehicle"), "SOP-044": ("n-0", "another threat"),
}
_ORDER = {b: n for n, b in enumerate(("<24h", "1-3d", "3-7d", ">7d"))}


def match(threat: str | None, *, hours: float | None, likelihood: int | None, ics: int, validation: str, level: str, text: str = "",
          prefer: str | None = None) -> dict | None:
    """Best SOP rule for the alert, with the criteria it meets. ``None`` when no threat type fits."""
    if threat is None:
        return None
    band = time_band(hours)
    low = f" {text.lower()} "
    best = None
    for r in rules():
        if r["threat_type"] != threat:
            continue
        crit = []
        s = 0
        if band is None:
            crit.append({"criterion": "Time to event", "rule": r["time_raw"], "alert": "not applicable", "met": None})
        else:
            d = min(abs(_ORDER[band] - _ORDER[b]) for b in r["time_bands"])
            s += 3 if d == 0 else 1 if d == 1 else 0
            crit.append({"criterion": "Time to event", "rule": r["time_raw"], "alert": TIME_LABEL[band], "met": d == 0})
        if likelihood is None:
            crit.append({"criterion": "Likelihood", "rule": r["likelihood_raw"], "alert": "what-if (none)", "met": None})
        else:
            lo, hi = r["likelihood_band"]
            ok = lo <= likelihood <= hi
            s += 2 if ok else 0
            crit.append({"criterion": "Likelihood", "rule": r["likelihood_raw"], "alert": str(likelihood), "met": ok})
        d = min(abs(ics - x) for x in r["ics"])
        s += 2 if d == 0 else 1 if d == 1 else 0
        crit.append({"criterion": "Severity", "rule": r["severity_raw"], "alert": f"ICS {ics}", "met": d == 0})
        ok = (validation or "").lower() in r["validation"]
        s += 1 if ok else 0
        crit.append({"criterion": "Validation", "rule": r["validation_raw"], "alert": validation, "met": ok})
        lv = r["level"] == level
        s += 2 if lv else 0
        hint = next((h for h in RULE_HINTS.get(r["id"], ()) if h in low), None)
        s += 4 if hint else 0
        s += 10 if prefer and r["id"] == prefer else 0  # the rule written for this hazard kind
        crit.append({"criterion": "Situation", "rule": r["situation"], "alert": f"keyword '{hint.strip()}'" if hint else "no keyword", "met": bool(hint)})
        key = (s, LEVELS.index(r["level"]))  # if two rows tie, apply the higher level (rulebook Read me)
        if best is None or key > best[0]:
            best = (key, r, crit)
    if best is None:
        return None
    (score, _), r, crit = best
    met = [c for c in crit if c["met"] is not None]
    exact = all(c["met"] for c in met if c["criterion"] != "Situation")
    return {"version": VERSION, "rule": r, "score": score, "fit": "exact" if exact else "closest", "criteria": crit,
            "note": ("All bands match." if exact else "Closest rule of this threat type: not every band matches, so the computed level applies, "
                     "not the level the rule was written for.")}


def split_actions(r: dict) -> dict:
    """Rule text -> the report's three action columns."""
    return {"now": list(r["immediate_actions"]), "next": list(r["physical_measures"]), "before": list(r["grid_actions"])}


def clean(s: str) -> str:
    s = re.sub(r"\s+", " ", s).strip()
    return s[:1].upper() + s[1:] if s else s


__all__ = ["VERSION", "LEVELS", "rulebook", "rules", "matrix_row", "time_band", "threat_type", "escalation", "match", "split_actions", "clean"]
