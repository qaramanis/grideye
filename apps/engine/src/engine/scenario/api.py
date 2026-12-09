"""Request and response models of the scenario endpoints (TASKS.md T5.7).

* POST /v1/scenario/draft: rule drafts for an event or a request, with the trusted context that
  a Claude draft needs.
* POST /v1/scenario/followup: one scenario with the change that a follow-up message asks for.
* POST /v1/scenario/run: the result of one spec (`engine.scenario.run`).
"""

from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, model_validator

from engine.grid.network import FREE_HEADROOM_PCT
from engine.models import ILLUSTRATIVE_SCREENING_DEFAULT, Assumption, EngineResponse
from engine.scenario import builder, drafter
from engine.scenario.context import EventContext, TrackedProject
from engine.scenario.spec import SPEC_VERSION, ScenarioSpec, ScenarioType


class ScenarioDraftRequest(BaseModel):
    """Input of POST /v1/scenario/draft: an event, a request text, or the two together."""

    model_config = ConfigDict(extra="forbid")

    text: str | None = Field(default=None, max_length=2000, description="Plain-language request.")
    event: EventContext | None = None
    projects: list[TrackedProject] = Field(default_factory=list, max_length=100)
    limit: int = Field(default=3, ge=1, le=6, description="Largest number of drafts.")

    @model_validator(mode="after")
    def _needs_input(self) -> ScenarioDraftRequest:
        if self.event is None and not (self.text or "").strip():
            msg = "Give an event or a text."
            raise ValueError(msg)
        return self


class ScenarioDraftResponse(EngineResponse):
    """Response of POST /v1/scenario/draft (`scenario-drafter-v1`). Drafts are inputs only."""

    model_version: str = drafter.DRAFTER_VERSION
    spec_version: str = SPEC_VERSION
    drafted_by: str
    classified_as: ScenarioType
    proposals: list[drafter.Proposal]
    exposure: builder.Exposure | None = Field(
        description="What the grid model has near the event. Null: the event has no precise point."
    )
    context: drafter.DraftContext
    note: str


class ScenarioFollowupRequest(BaseModel):
    """Input of POST /v1/scenario/followup."""

    model_config = ConfigDict(extra="forbid")

    spec: ScenarioSpec
    message: str = Field(min_length=2, max_length=2000)


class ScenarioFollowupResponse(EngineResponse):
    """Response of POST /v1/scenario/followup (`scenario-drafter-v1`)."""

    model_version: str = drafter.DRAFTER_VERSION
    spec_version: str = SPEC_VERSION
    drafted_by: str = "rules"
    proposal: drafter.Proposal


def _draft_assumptions() -> list[Assumption]:
    return [
        Assumption(
            name="default_site_load",
            value=drafter.DEFAULT_SITE_MW,
            unit="MW",
            source=ILLUSTRATIVE_SCREENING_DEFAULT,
        ),
        Assumption(
            name="default_load_factor",
            value=drafter.DEFAULT_LOAD_FACTOR,
            unit="share of the connected MW",
            source=ILLUSTRATIVE_SCREENING_DEFAULT,
        ),
        Assumption(
            name="free_headroom_of_each_line",
            value=FREE_HEADROOM_PCT,
            unit="% of the thermal rating",
            source=ILLUSTRATIVE_SCREENING_DEFAULT,
        ),
        Assumption(
            name="co2_price_presets",
            value=" / ".join(f"{v:g}" for v in drafter.CO2_PRESETS_EUR_T),
            unit="EUR/t",
            source=ILLUSTRATIVE_SCREENING_DEFAULT,
        ),
    ]


def draft(req: ScenarioDraftRequest) -> ScenarioDraftResponse:
    result = drafter.propose(req.text, req.event, req.projects, req.limit)
    return ScenarioDraftResponse(
        assumptions=_draft_assumptions(),
        drafted_by=result.drafted_by,
        classified_as=result.classified_as,
        proposals=result.proposals,
        exposure=result.exposure,
        context=result.context,
        note=result.note,
    )


def follow_up(req: ScenarioFollowupRequest) -> ScenarioFollowupResponse:
    spec = drafter.followup(req.spec, req.message)
    return ScenarioFollowupResponse(assumptions=_draft_assumptions(), proposal=drafter.card(spec))
