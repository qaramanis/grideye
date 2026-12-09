import pytest
from pydantic import ValidationError

from engine.models import (
    ILLUSTRATIVE_SCREENING_DEFAULT,
    SOURCE_REQUEST,
    Assumption,
    EngineResponse,
)
from engine.version import ENGINE_VERSION


class _DelayResult(EngineResponse):
    p50_months: float


def test_engine_response_reports_version_origin_and_assumptions() -> None:
    result = _DelayResult(
        p50_months=4.0,
        assumptions=[
            Assumption(name="delay_months", value=6, unit="months", source=SOURCE_REQUEST),
            Assumption(name="capex_m_eur", value=120.0, source=ILLUSTRATIVE_SCREENING_DEFAULT),
        ],
    )

    dumped = result.model_dump(mode="json")

    assert dumped["engine_version"] == ENGINE_VERSION
    assert dumped["data_origin"] == "model"
    assert dumped["assumptions"][0] == {
        "name": "delay_months",
        "value": 6,
        "unit": "months",
        "source": "request",
    }
    assert dumped["assumptions"][1]["unit"] is None


def test_engine_response_requires_assumptions() -> None:
    with pytest.raises(ValidationError, match="assumptions"):
        EngineResponse.model_validate({})


def test_engine_response_rejects_other_data_origin() -> None:
    with pytest.raises(ValidationError, match="data_origin"):
        EngineResponse.model_validate({"assumptions": [], "data_origin": "live"})


def test_assumption_requires_a_source() -> None:
    with pytest.raises(ValidationError, match="source"):
        Assumption.model_validate({"name": "delay_months", "value": 6})
    with pytest.raises(ValidationError, match="source"):
        Assumption.model_validate({"name": "delay_months", "value": 6, "source": ""})
