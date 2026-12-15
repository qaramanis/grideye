"""Macroeconomic data retrieval and macro-adjusted valuation for GRIDEYE.

Follows `CLAUDE.md` §9 ("No state on the local file system in any service"):
cached ECB observations are held in an in-memory TTL store, and callers
(such as `apps/worker`) can inject pre-fetched `macro_overrides` directly
so engine evaluations remain stateless and reproducible without network I/O.
"""

from __future__ import annotations

import csv
import importlib
import io
import json
import math
import ssl
import time
from collections.abc import Mapping
from datetime import UTC, datetime
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import urlopen


def _build_ssl_context() -> ssl.SSLContext:
    ctx = ssl.create_default_context()
    try:
        certifi = importlib.import_module("certifi")
    except ImportError:
        return ctx
    ctx.load_verify_locations(cafile=certifi.where())
    return ctx


SSL_CONTEXT = _build_ssl_context()

ECB_BASE_URL = "https://data-api.ecb.europa.eu/service/data"
EUROSTAT_BASE_URL = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data"

INFLATION_SERIES: dict[str, str] = {
    "BE": "M.BE.N.000000.4D0.ANR",
    "DE": "M.DE.N.000000.4D0.ANR",
    "EURO_AREA": "M.U2.N.000000.4D0.ANR",
}

FORECAST_SERIES: dict[str, str] = {
    "one_year": "M.U2.HICP.POINT.P12M.Q.AVG",
    "two_years": "M.U2.HICP.POINT.P24M.Q.AVG",
    "long_term": "Q.U2.HICP.POINT.LT.Q.AVG",
}

BORROWING_SERIES: dict[str, str] = {
    "BE": "M.BE.B.A2I.AM.R.A.2240.EUR.N",
    "DE": "M.DE.B.A2I.AM.R.A.2240.EUR.N",
    "EURO_AREA": "M.U2.B.A2I.AM.R.A.2240.EUR.N",
}

EUROSTAT_COUNTRIES: dict[str, str] = {
    "BE": "BE",
    "DE": "DE",
    "NL": "NL",
    "FR": "FR",
    "EURO_AREA": "EA21",
    "EU": "EU27_2020",
}

# In-memory TTL cache keyed by "<dataset>.<series>" (no local disk writes per CLAUDE.md §9).
_MEMORY_CACHE: dict[str, dict[str, Any]] = {}


def clear_macro_cache() -> None:
    """Clear the in-memory ECB macro observation cache (useful in tests)."""
    _MEMORY_CACHE.clear()


def _urlopen_https(url: str, timeout: int) -> bytes:
    if not url.startswith("https://"):
        raise ValueError(f"Refusing non-HTTPS macro URL: {url}")
    with urlopen(url, timeout=timeout, context=SSL_CONTEXT) as response:  # noqa: S310
        raw: bytes = response.read()
        return raw


def _fetch_ecb_live(dataset: str, series: str) -> dict[str, Any]:
    url = f"{ECB_BASE_URL}/{dataset}/{series}?lastNObservations=3&format=csvdata"
    max_attempts = 2
    content = ""

    for attempt in range(max_attempts):
        try:
            content = _urlopen_https(url, timeout=10).decode("utf-8-sig")
            break
        except HTTPError as exc:
            if exc.code not in (408, 429, 500, 502, 503, 504) or attempt == max_attempts - 1:
                raise
        except (URLError, TimeoutError):
            if attempt == max_attempts - 1:
                raise
        time.sleep(2**attempt)

    rows = list(csv.DictReader(io.StringIO(content)))
    observations: list[tuple[str, float]] = []
    for row in rows:
        try:
            value = float(row["OBS_VALUE"])
            period = row["TIME_PERIOD"]
            if math.isfinite(value) and period:
                observations.append((period, value))
        except (KeyError, ValueError, TypeError):
            continue

    if not observations:
        raise ValueError("No valid ECB observations available.")

    period, value = max(observations, key=lambda x: x[0])
    return {
        "value_pct": value,
        "observation_period": period,
        "source": "ECB Data Portal",
        "series": f"{dataset}.{series}",
        "source_url": url,
        "retrieved_at": datetime.now(UTC).isoformat(),
    }


def fetch_ecb_latest(
    dataset: str,
    series: str,
    force_refresh: bool = False,
) -> dict[str, Any]:
    """Fetch the latest ECB observation using an in-memory freshness and stale-fallback window."""
    refresh_hours = 6.0 if dataset == "FM" else 24.0
    max_stale_hours = 48.0 if dataset == "FM" else 168.0
    cache_key = f"{dataset}.{series}"

    cached: dict[str, Any] | None = None
    age_hours: float | None = None
    candidate = _MEMORY_CACHE.get(cache_key)
    if candidate is not None:
        try:
            retrieved_at = datetime.fromisoformat(str(candidate["retrieved_at"]))
            age_hours = (datetime.now(UTC) - retrieved_at).total_seconds() / 3600.0
            if (
                candidate.get("series") == cache_key
                and math.isfinite(float(candidate["value_pct"]))
                and candidate.get("observation_period")
                and age_hours >= 0.0
            ):
                cached = candidate
        except (ValueError, KeyError, TypeError):
            cached = None

    if (
        cached is not None
        and age_hours is not None
        and age_hours < refresh_hours
        and not force_refresh
    ):
        return {
            **cached,
            "cache_status": "fresh_cache",
            "cache_age_hours": round(age_hours, 2),
        }

    try:
        result = _fetch_ecb_live(dataset, series)
    except (OSError, ValueError) as exc:
        if isinstance(exc, HTTPError) and exc.code not in (408, 429, 500, 502, 503, 504):
            raise
        if cached is not None and age_hours is not None and age_hours <= max_stale_hours:
            return {
                **cached,
                "cache_status": "fallback_cache",
                "cache_age_hours": round(age_hours, 2),
                "cache_warning": (
                    f"Live ECB retrieval failed: {exc}. Using a previously retrieved observation."
                ),
            }
        raise RuntimeError(
            f"Unable to retrieve {cache_key}. "
            "No usable cached observation is available. Supply an explicit economic assumption."
        ) from exc

    _MEMORY_CACHE[cache_key] = dict(result)
    return {
        **result,
        "cache_status": "live",
        "cache_age_hours": 0.0,
    }


def get_current_inflation(country: str = "BE") -> dict[str, Any]:
    """Retrieve the latest observed annual HICP inflation rate for BE, DE, or EURO_AREA."""
    code = country.upper()
    if code not in INFLATION_SERIES:
        raise ValueError(f"Unsupported country: {code}")
    result = fetch_ecb_latest("HICP", INFLATION_SERIES[code])
    result["country"] = code
    result["indicator"] = "Annual HICP inflation"
    result["data_type"] = "observed"
    return result


def get_inflation_forecast(horizon: str = "long_term") -> dict[str, Any]:
    """Retrieve ECB Survey of Professional Forecasters (SPF) euro-area inflation expectations."""
    if horizon not in FORECAST_SERIES:
        raise ValueError(f"Unsupported forecast horizon: {horizon}")
    result = fetch_ecb_latest("SPF", FORECAST_SERIES[horizon])
    result["indicator"] = "Expected HICP inflation"
    result["data_type"] = "forecast"
    result["forecast_horizon"] = horizon
    result["region"] = "Euro area"
    result["forecast_source"] = "ECB Survey of Professional Forecasters"
    return result


def get_ecb_interest_rate() -> dict[str, Any]:
    """Retrieve the latest ECB deposit facility rate (context only, not Elia WACC)."""
    result = fetch_ecb_latest("FM", "D.U2.EUR.4F.KR.DFR.LEV")
    result["indicator"] = "ECB deposit facility rate"
    result["data_type"] = "observed"
    return result


def get_corporate_borrowing_rate(country: str = "BE") -> dict[str, Any]:
    """Retrieve the latest ECB MFI corporate borrowing rate benchmark."""
    code = country.upper()
    if code not in BORROWING_SERIES:
        raise ValueError(f"Unsupported country: {code}")
    result = fetch_ecb_latest("MIR", BORROWING_SERIES[code])
    result["country"] = code
    result["indicator"] = "Corporate cost of borrowing"
    result["data_type"] = "observed"
    result["limitation"] = (
        "General corporate borrowing benchmark, not company-specific financing cost."
    )
    return result


def get_construction_inflation(country: str = "BE") -> dict[str, Any]:
    """Fetch annual residential construction producer-price changes from Eurostat `sts_copi_q`."""
    code = country.upper()
    if code not in EUROSTAT_COUNTRIES:
        raise ValueError(f"Unsupported country: {code}")

    parameters = {
        "lang": "en",
        "freq": "Q",
        "indic_bt": "PRC_PRR",
        "cpa2_1": "CPA_F41001_X_410014",
        "s_adj": "NSA",
        "unit": "PCH_SM",
        "geo": EUROSTAT_COUNTRIES[code],
        "lastTimePeriod": 12,
    }
    url = f"{EUROSTAT_BASE_URL}/sts_copi_q?{urlencode(parameters)}"
    data = json.loads(_urlopen_https(url, timeout=15).decode("utf-8"))

    for dimension, size in zip(data["id"], data["size"], strict=True):
        if dimension != "time" and size != 1:
            raise ValueError("Expected a single Eurostat time series.")

    periods: dict[str, int] = data["dimension"]["time"]["category"]["index"]
    values: dict[str, Any] | list[Any] = data["value"]
    observations: list[tuple[str, float]] = []

    for period, position in periods.items():
        raw_val = values.get(str(position)) if isinstance(values, dict) else values[position]
        if raw_val is not None:
            numeric = float(raw_val)
            if math.isfinite(numeric):
                observations.append((period, numeric))

    if not observations:
        raise ValueError(f"No construction inflation data for {code}.")

    period, value = max(observations, key=lambda item: item[0])
    return {
        "value_pct": value,
        "country": code,
        "indicator": "Construction producer price inflation",
        "data_type": "observed",
        "observation_period": period,
        "frequency": "quarterly",
        "measurement": "year-on-year percentage change",
        "source": "Eurostat",
        "dataset": "sts_copi_q",
        "source_url": url,
        "retrieved_at": datetime.now(UTC).isoformat(),
        "limitation": (
            "Residential construction price benchmark, "
            "not a grid-specific construction cost forecast."
        ),
    }


def evaluate_with_macro_data(
    assumptions: Mapping[str, Any],
    country: str = "BE",
    use_hicp_opex_proxy: bool = True,
    macro_overrides: Mapping[str, Mapping[str, Any]] | None = None,
) -> dict[str, Any]:
    """Run `evaluate_scenario_assumptions` with optional ECB inflation/policy-rate context."""
    from engine.financial_analysis.valuation import evaluate_scenario_assumptions

    resolved: dict[str, Any] = dict(assumptions)
    macro_data: dict[str, Any] = {}
    warnings: list[str] = []

    if "opex_escalation_pct" not in resolved and use_hicp_opex_proxy:
        if macro_overrides and "inflation" in macro_overrides:
            inflation = dict(macro_overrides["inflation"])
        else:
            inflation = get_inflation_forecast("long_term")
        resolved["opex_escalation_pct"] = inflation["value_pct"]
        macro_data["inflation"] = inflation
        warnings.append(
            "ECB long-term euro-area inflation expectations are used as a constant annual "
            "OPEX escalation proxy. This is not a project-specific cost forecast."
        )

    if macro_overrides and "ecb_interest_rate" in macro_overrides:
        macro_data["ecb_interest_rate"] = dict(macro_overrides["ecb_interest_rate"])
    else:
        try:
            macro_data["ecb_interest_rate"] = get_ecb_interest_rate()
        except (OSError, ValueError, RuntimeError) as exc:
            warnings.append(f"ECB interest rate unavailable: {exc}")

    for indicator, observation in macro_data.items():
        if observation.get("cache_warning"):
            warnings.append(f"{indicator}: {observation['cache_warning']}")

    resolved["macro_data"] = macro_data
    result = evaluate_scenario_assumptions(resolved)
    result["macro_data"] = macro_data
    result["resolved_inputs"] = resolved
    result["macro_warnings"] = warnings
    return result
