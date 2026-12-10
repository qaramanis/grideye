"""Frequency over time after a sudden loss of infeed (``freq-timeline-v1``).

One aggregated machine for the Continental Europe (CE) synchronous area, solved every 0.1 s for 15 minutes:

    2 H_sys S_sys / f0 * d(df)/dt = P_fcr + P_afrr - P_loss - D * df

* ``H_sys S_sys`` (MWs): kinetic energy of the synchronous plants online in the model hour (inertia constant per fuel x
  rating online), scaled from the modelled countries to the whole CE area by load.
* FCR: droop, fully activated (3,000 MW) at 200 mHz, following its target with a 10 s first-order lag (full activation
  within 30 s, SOGL). Capped at 3,000 MW.
* aFRR: the control area that lost the infeed ramps up to the loss in 5 minutes (full activation time since PICASSO),
  starting after 30 s; it frees FCR and brings frequency back to 50 Hz. mFRR takes over from aFRR after 12.5 minutes;
  that does not change frequency, so it is reported but not simulated.
* D: load self-regulation, 1% of CE load per Hz (the value used for FCR dimensioning in CE).

What this is not: no voltage, no rotor angles, no protection or under-frequency load shedding, no governor dead
bands; one frequency for the whole area. It gives the shape (RoCoF, nadir, recovery), for screening and as a
reference for a detailed time simulation.
"""

from __future__ import annotations

import numpy as np

VERSION = "freq-timeline-v1"
F0 = 50.0
#: Inertia constant H (s, on rated MVA) per fuel group: typical values (Kundur 1994, table 3.2; ENTSO-E "Future system
#: inertia" 2017). Converter-connected wind, solar and storage give no synchronous inertia.
INERTIA_H_S = {"nuclear": 6.0, "coal": 5.0, "gas": 4.5, "oil": 4.0, "hydro": 3.0, "biomass": 4.0, "other": 3.0,
               "wind_onshore": 0.0, "wind_offshore": 0.0, "solar": 0.0, "storage": 0.0}
#: Loading of a synchronous unit that is online (MW output / MVA rating): its rating online = output / this share.
ONLINE_LOADING = 0.85
#: Continental Europe load used to scale the modelled countries to the whole synchronous area (MW, assumption: a
#: typical winter daytime value; ENTSO-E statistics give about 280-380 GW).
CE_LOAD_MW = 330_000.0
FCR_MW = 3000.0
FCR_FULL_HZ = 0.2
FCR_TAU_S = 10.0
LOAD_SELF_REG_PER_HZ = 0.01
AFRR_DELAY_S = 30.0
AFRR_FAT_S = 300.0
MFRR_FAT_S = 750.0
#: Under-frequency load shedding starts at 49.0 Hz in CE (Commission Regulation (EU) 2017/2196, NC ER).
UFLS_HZ = 49.0

ASSUMPTIONS = [
    "One aggregated machine for Continental Europe; inertia per fuel from typical H values (Kundur; ENTSO-E Future System Inertia 2017).",
    f"Kinetic energy online = sum over synchronous units of H x (output / {ONLINE_LOADING}) in the modelled countries, scaled to CE by load ({CE_LOAD_MW / 1000:,.0f} GW).",
    f"FCR {FCR_MW:,.0f} MW at {FCR_FULL_HZ * 1000:.0f} mHz with a {FCR_TAU_S:.0f} s lag; aFRR ramps over {AFRR_FAT_S / 60:.0f} min after {AFRR_DELAY_S:.0f} s; load self-regulation {LOAD_SELF_REG_PER_HZ * 100:.0f}%/Hz.",
]


def kinetic_energy_mws(groups: np.ndarray, output_mw: np.ndarray) -> float:
    """Kinetic energy (MWs) of the synchronous units online: sum of H x rating online."""
    h = np.array([INERTIA_H_S.get(g, 0.0) for g in groups])
    return float((h * np.maximum(output_mw, 0.0) / ONLINE_LOADING).sum())


def simulate(loss_mw: float, ek_model_mws: float, model_load_mw: float, seconds: float = 900.0, dt: float = 0.1) -> dict:
    """Frequency after a sudden loss of ``loss_mw`` (positive = infeed lost, negative = load lost)."""
    scale = CE_LOAD_MW / max(model_load_mw, 1.0)
    ek = max(ek_model_mws * scale, 1.0)  # H_sys * S_sys for CE
    d = LOAD_SELF_REG_PER_HZ * CE_LOAD_MW  # MW per Hz
    n = int(seconds / dt) + 1
    t = np.arange(n) * dt
    df = np.zeros(n)
    fcr = np.zeros(n)
    afrr = np.zeros(n)
    for i in range(1, n):
        target = float(np.clip(-df[i - 1] / FCR_FULL_HZ * FCR_MW, -FCR_MW, FCR_MW))
        fcr[i] = fcr[i - 1] + (target - fcr[i - 1]) * dt / FCR_TAU_S
        ramp = min(1.0, max(0.0, (t[i] - AFRR_DELAY_S) / AFRR_FAT_S))
        afrr[i] = loss_mw * ramp
        dpdt = (fcr[i] + afrr[i] - loss_mw - d * df[i - 1]) * F0 / (2.0 * ek)
        df[i] = df[i - 1] + dpdt * dt
    k = int(np.argmin(df)) if loss_mw >= 0 else int(np.argmax(df))
    rocof = -loss_mw * F0 / (2.0 * ek)  # Hz/s at t = 0+
    step = max(1, int(1.0 / dt))  # 1 s resolution for the series
    series = [{"t_s": round(float(t[i]), 1), "f_hz": round(F0 + float(df[i]), 4), "fcr_mw": round(float(fcr[i]), 1), "afrr_mw": round(float(afrr[i]), 1)}
              for i in range(0, n, step)]
    return {
        "version": VERSION, "loss_mw": round(loss_mw, 1),
        "kinetic_energy_gws": round(ek / 1000, 1), "system_inertia_h_s": round(ek / CE_LOAD_MW, 2),
        "rocof_hz_s": round(rocof, 4),
        "nadir_hz": round(F0 + float(df[k]), 4), "nadir_at_s": round(float(t[k]), 1),
        "at_30_s_hz": round(F0 + float(df[int(30 / dt)]), 4) if n > int(30 / dt) else None,
        "back_within_10_mhz_at_s": next((round(float(t[i]), 0) for i in range(k, n) if abs(df[i]) <= 0.01), None),
        "ufls_risk": bool(F0 + float(df[k]) <= UFLS_HZ),
        "mfrr_takes_over_by_s": MFRR_FAT_S,
        "series": series,
        "definition": ("Frequency of Continental Europe after the sudden loss, every second for 15 minutes: one aggregated machine with the "
                       "kinetic energy of the plants online in the model hour, FCR, aFRR and load self-regulation. RoCoF is at the first instant; "
                       f"the nadir is the lowest point. Under-frequency load shedding would start at {UFLS_HZ} Hz."),
        "assumptions": ASSUMPTIONS,
    }
