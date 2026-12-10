"""Physical rules of the load flow `dcflow-gridkit-v3`: market response, load cap, backfeed,
seasonal ratings and frequency after a loss of infeed.

Port of the rules of the GridEye API grid model (`apps/api/app/risk/redispatch.py`,
`redispatch-v2`, and `apps/api/app/risk/dynamics.py`, `freq-timeline-v1`) to the GridKit model
of this engine. The values are typical public values or illustrative screening defaults; each
one is listed with its source in the assumptions of a run. Model output, never Elia data.
"""

from __future__ import annotations

import numpy as np

from engine.grid.network import FloatArray

PHYSICS_VERSION = "grid-physics-v1"

# --- Market response (merit-order-response-v1) -------------------------------------------------

MERIT_ORDER_VERSION = "merit-order-response-v1"
#: Short-run marginal cost by WRI fuel (EUR/MWh), for the order in which units with free capacity
#: replace a lost output. Typical 2025-2026 values (fuel + CO2 at about 75 EUR/t); only the order
#: matters here, not the level.
MARGINAL_COST_EUR_MWH: dict[str, float] = {
    "Nuclear": 10.0,
    "Hydro": 15.0,
    "Waste": 20.0,
    "Biomass": 55.0,
    "Coal": 65.0,
    "Cogeneration": 75.0,
    "Gas": 85.0,
    "Other": 100.0,
    "Oil": 160.0,
}
#: Highest output of a dispatchable unit, as a share of its capacity (planned outages, reserves).
MAX_OUTPUT_SHARE = 0.9
MERIT_ORDER_SOURCE = (
    "Typical short-run marginal costs by fuel (fuel and CO2 at about 75 EUR/t); illustrative "
    "screening default. Units of the same country with free capacity replace a lost output, "
    "cheapest first; what they cannot cover comes from neighbours, pro rata to their free capacity."
)

# --- Load cap (load-cap-v1) --------------------------------------------------------------------

LOAD_CAP_VERSION = "load-cap-v1"
#: A substation cannot take more load than this share of the summed ratings of its branches
#: (the N-1 margin that planners keep). Load above it moves to the other substations of its
#: country, pro rata to their shares.
LOAD_CAP_SHARE = 0.7

# --- Backfeed (backfeed-v1) --------------------------------------------------------------------

BACKFEED_VERSION = "backfeed-v1"
#: Distance within which the 150/70 kV (Elia) or 110 kV (50Hertz) networks can carry the load of
#: a lost substation to another substation of the model.
BACKFEED_KM = 30.0
#: Extra load that a live substation can take through the sub-transmission network, as a share of
#: its own load (illustrative screening default).
BACKFEED_SHARE = 0.5

# --- Seasonal rating (seasonal-rating-v1) ------------------------------------------------------

SEASONAL_RATING_VERSION = "seasonal-rating-v1"
#: Overhead lines carry more current in cold air. Winter rating factor (November to March) against
#: the typical rating of the voltage level (CIGRE TB 601 / ENTSO-E seasonal ratings: 5-15 %).
WINTER_RATING_FACTOR = 1.10

# --- Materiality of a new overload (materiality-v1) --------------------------------------------

MATERIALITY_VERSION = "materiality-v1"
#: A line counts as newly overloaded only when it is at or above this loading in the risk case...
NEW_OVERLOAD_MIN_PCT = 105.0
#: ...its loading rises by at least this many percentage points...
NEW_OVERLOAD_MIN_RISE_PTS = 5.0
#: ...and its flow by at least this many MW. Lines at 99.9 % -> 100.1 % are artefacts of the
#: stylised base case, not findings.
NEW_OVERLOAD_MIN_DELTA_MW = 10.0

# --- Frequency after a loss of infeed (freq-timeline-v1) ---------------------------------------

FREQUENCY_VERSION = "freq-timeline-v1"
F0 = 50.0
#: Inertia constant H (s, on rated MVA) by WRI fuel (Kundur 1994, table 3.2; ENTSO-E "Future
#: system inertia" 2017). Converter-connected wind, solar and storage give no synchronous inertia.
INERTIA_H_S: dict[str, float] = {
    "Nuclear": 6.0,
    "Coal": 5.0,
    "Gas": 4.5,
    "Cogeneration": 4.5,
    "Oil": 4.0,
    "Biomass": 4.0,
    "Waste": 4.0,
    "Hydro": 3.0,
    "Other": 3.0,
}
ONLINE_LOADING = 0.85
#: Continental Europe load used to scale the modelled countries to the whole synchronous area.
CE_LOAD_MW = 330_000.0
FCR_MW = 3000.0
FCR_FULL_HZ = 0.2
FCR_TAU_S = 10.0
LOAD_SELF_REG_PER_HZ = 0.01
AFRR_DELAY_S = 30.0
AFRR_FAT_S = 300.0
#: Under-frequency load shedding starts at 49.0 Hz in CE (Commission Regulation (EU) 2017/2196).
UFLS_HZ = 49.0
FREQUENCY_SOURCE = (
    "One aggregated machine for Continental Europe: 2HS/f0 d(df)/dt = FCR + aFRR - loss - D df. "
    "H by fuel (Kundur; ENTSO-E Future System Inertia 2017), FCR 3,000 MW at 200 mHz with a 10 s "
    "lag (SOGL), aFRR over 5 min after 30 s, load self-regulation 1 %/Hz, CE load 330 GW."
)


def kinetic_energy_mws(fuels: list[str], output_mw: FloatArray) -> float:
    """Kinetic energy (MWs) of the synchronous units online: sum of H x rating online."""
    h = np.array([INERTIA_H_S.get(f, 0.0) for f in fuels], dtype=np.float64)
    return float((h * np.maximum(output_mw, 0.0) / ONLINE_LOADING).sum())


def frequency(loss_mw: float, ek_model_mws: float, model_load_mw: float) -> dict[str, float]:
    """Nadir, its time and the initial RoCoF after a sudden loss of `loss_mw` (positive = infeed
    lost). Solved every 0.1 s for 120 s, which covers the nadir of any CE incident."""
    ek = max(ek_model_mws * CE_LOAD_MW / max(model_load_mw, 1.0), 1.0)
    d = LOAD_SELF_REG_PER_HZ * CE_LOAD_MW
    dt, n = 0.1, 1201
    df = fcr = 0.0
    nadir, nadir_t = 0.0, 0.0
    for i in range(1, n):
        t = i * dt
        target = float(np.clip(-df / FCR_FULL_HZ * FCR_MW, -FCR_MW, FCR_MW))
        fcr += (target - fcr) * dt / FCR_TAU_S
        afrr = loss_mw * min(1.0, max(0.0, (t - AFRR_DELAY_S) / AFRR_FAT_S))
        df += (fcr + afrr - loss_mw - d * df) * F0 / (2.0 * ek) * dt
        if df < nadir:
            nadir, nadir_t = df, t
    return {
        "nadir_hz": F0 + nadir,
        "nadir_at_s": nadir_t,
        "rocof_hz_s": -loss_mw * F0 / (2.0 * ek),
        "system_inertia_h_s": ek / CE_LOAD_MW,
    }
