"""Incident report PDFs (``incident-report-v1``) for an event alert or a scenario, and the SOP rulebook (``sop-v1``).

* ``GET  /v1/incident-reports/alert/{alert_id}``        report for one event alert (``/risk/event-alerts``)
* ``GET  /v1/incident-reports/scenario/{scenario_id}``  report for one saved scenario-builder result
* ``POST /v1/incident-reports/scenario``                report for an unsaved result card (body = the card)
* ``GET  /v1/incident-reports/sop-rules``                  the SOP rulebook as data (rules, escalation matrix, logic)

``format=pdf`` (default) returns ``application/pdf`` (inline, so the web app can preview it; ``download=true`` sets
``attachment``); ``format=json`` returns the report content the PDF is drawn from.
"""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from sqlalchemy.orm import Session

from ..auth.access import Principal
from ..auth.service import get_principal
from ..core.db import get_db
from ..core.models import Event
from ..reports import incident, pdf, sop
from ..risk import event_alerts
from ..risk.threat_brief import LABELS
from .scenarios import _get, _view

router = APIRouter(tags=["reports"])
Fmt = Literal["pdf", "json"]


def _out(model: dict, fmt: Fmt, download: bool):
    if fmt == "json":
        return model
    body = pdf.render(model)
    disp = "attachment" if download else "inline"
    return Response(body, media_type="application/pdf", headers={"content-disposition": f'{disp}; filename="{incident.filename(model)}"', "cache-control": "no-store"})


def _event(db: Session, org_id: int, event_id: int | None) -> dict | None:
    if event_id is None:
        return None
    ev = db.get(Event, event_id)
    if ev is None or ev.org_id != org_id:
        return None
    return {"title": ev.title, "lat": ev.lat, "lon": ev.lon, "evidence_label": LABELS.get(ev.status, "reported"), "source": f"GridEye event #{ev.id} ({ev.event_type})",
            "first_seen": (ev.first_published_at or ev.first_detected_at).isoformat() if (ev.first_published_at or ev.first_detected_at) else None}


@router.get("/incident-reports/alert/{alert_id}")
def incident_for_alert(alert_id: str, format: Fmt = "pdf", download: bool = False, demo: bool = True, p: Principal = Depends(get_principal),
                       db: Session = Depends(get_db)):
    p.require("events:read")
    alert = event_alerts.find(db, p.org_id, alert_id, demo)
    if not alert:
        raise HTTPException(404, "No upcoming event with this id")
    rep = event_alerts.report(alert, "all", db)
    return _out(incident.from_alert(rep, alert), format, download)


@router.get("/incident-reports/scenario/{scenario_id}")
def incident_for_scenario(scenario_id: int, format: Fmt = "pdf", download: bool = False, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    p.require("events:read")
    card = _view(db, _get(db, p, scenario_id))
    return _out(incident.from_scenario(card, _event(db, p.org_id, card.get("event_id")), db=db), format, download)


@router.post("/incident-reports/scenario")
def incident_for_card(card: dict, format: Fmt = "pdf", download: bool = False, p: Principal = Depends(get_principal), db: Session = Depends(get_db)):
    """For a result card that is not saved yet. Only the card's own fields are used; nothing is stored."""
    p.require("events:read")
    if not isinstance(card.get("outputs"), dict) or not card.get("title"):
        raise HTTPException(400, "Send a scenario result card (title, outputs, spec).")
    ev_id = card.get("event_id")
    return _out(incident.from_scenario(card, _event(db, p.org_id, ev_id if isinstance(ev_id, int) else None), db=db), format, download)


@router.get("/incident-reports/sop-rules")
def sop_rulebook(p: Principal = Depends(get_principal)):
    p.require("events:read")
    return sop.rulebook()
