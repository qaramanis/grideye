# Grid model: inputs, outputs and maths (for the time simulation)

This page is the contract between the grid model in `apps/api` (`redispatch-v2`) and a time simulation of the scenarios (Apostolos, `apps/engine`). It says what goes in, what comes out, which maths makes each number, and which fields a time simulation should read. Every number is model output (`data_origin: "model"`), never an Elia measurement.

## 1. How a scenario runs

```
scenario params ──► observed hours (Energy-Charts: load, output by fuel, border flows; up to 6 hours)
                        │
                        ▼
            base case per hour: plants (powerplantmatching) at their measured output by fuel,
            load per substation (load-allocation-v1, capped by load-cap-v1), imports at border substations
                        │
                        ▼
            disruption ─► market response (each country covers its loss in merit order)
                        │
                        ▼
            least-cost redispatch (DC-OPF, HiGHS LP) within line ratings ─► flows, MW moved, load shed, €
                        │
                        ▼
            physics: load lost (with / without 150/70 kV back-feed), frequency over 15 min, N-1 proxy
```

## 2. Endpoints (apps/api)

| Endpoint | Use |
|---|---|
| `POST /v1/risk/scenario/redispatch` | The result: headline, totals, `physics` (incl. `frequency_timeline`), lines newly at their limit. About 1-3 s. |
| `POST /v1/risk/scenario/export?hours=1` | The **input pack for a time simulation** (`grid-timeline-input-v1`): network, generators with inertia and ramp rates, the disruption resolved to network elements, and per observed hour the base and scenario state. About 2 MB per hour, at most 3 hours. |
| `GET /v1/risk/grid-model/validation` | Base case against measured border flows (last run of the Grid validation workflow). |

Both POST endpoints take the same body:

| Field | Values |
|---|---|
| `disruption` | `substation_outage`, `line_outage`, `line_derate`, `plant_outage`, `interconnector_outage`, `generation_trip`, `none` |
| `bus_id` / `line_id` | substation or line id of `apps/api/app/infra/data/grid.json` (`GET /v1/infra/substations?q=` finds them) |
| `plant_name` | any powerplantmatching unit, e.g. `Drogenbos`, `Doel 4`, `Herdersbrug` |
| `interconnector` | `Nemo`, `BritNed`, `NorNed`, `NordLink`, `Baltic Cable`, `IFA`, `IFA2`, `ElecLink`, `ALEGrO` |
| `flow_mw` | flow on the cable when it trips (+ = import); default: the measured flow, else full import (worst case) |
| `country` + `mw` | for `generation_trip` (inverter-based output lost at once) |
| `capacity_reduction_pct` | for `line_derate` |
| `duration_hours` | energy and cost = median hour × duration |
| `conditions` | `normal`, `high_demand`, `low_demand`, ... |
| `backfeed` | `false` = no 150/70 kV back-feed (upper bound of load lost) |

## 3. The input pack (`grid-timeline-input-v1`)

All arrays are indexed by position: `load_mw[i]` belongs to `network.buses[i]`, `flow_mw[k]` to `network.branches[k]`, `p_mw[g]` to `generators[g]`.

| Path | Content | Unit |
|---|---|---|
| `network.buses[]` | `id`, `name`, `country`, `tso` (Elia / 50Hertz / other), `kv`, `lat`, `lon` | |
| `network.branches[]` | `kind` (line / transformer), `id`, `name`, `kv`, `rating_mw`, `from_index`, `to_index`, `x_pu`, `limited` (rating enforced: BE, NL, LU, DE) | MW, p.u. on 100 MVA |
| `network.hvdc_links[]` | controllable links inside the model | MW |
| `network.rating_season_factor_by_month` | 1.10 from November to March, else 1.00 | factor |
| `generators[]` | `bus_index`, `country`, `group` (fuel), `capacity_mw`, `marginal_cost_eur_mwh`, `inertia_h_s`, `ramp_pct_per_min`, `min_stable_pct`, `up_availability` | |
| `event` | the disruption on network elements: `open_branch_indices`, `lost_bus_indices`, `capacity_lost_mw` {generator: MW}, `import_lost_mw` {bus: MW}, `extra_load_mw`, `rating_factor`, `notes` | MW |
| `hours[].base` | `load_mw`, `import_mw` per bus; `p_mw` per generator; `redispatch_up_mw` / `redispatch_down_mw`; `flow_mw` per branch; `kinetic_energy_mws` | MW, MWs |
| `hours[].scenario` | the same after the event: `load_mw` (after back-feed), `import_mw`, `p_market_mw` (after the market response), `capacity_mw`, `redispatch_up_mw`, `redispatch_down_mw`, `shed_mw` per bus, `bus_lost`, `flow_before_redispatch_mw`, `flow_mw`, `infeed_loss_mw`, `backfed_mw`, `unserved_mw`, `redispatch_eur_h` | MW, EUR/h |
| `reserves` | FCR 3,000 MW at 200 mHz (full in 30 s), aFRR 300 s, mFRR 750 s, load self-regulation 1%/Hz, CE load, UFLS at 49.0 Hz, with sources | |

**What a time simulation needs, in order:**

1. **t = 0⁻:** `hours[h].base` (flows, outputs, kinetic energy).
2. **t = 0:** apply `event`: open the branches, drop the lost buses, remove the lost capacity and imports. `infeed_loss_mw` is the sudden power imbalance.
3. **0 to 30 s:** inertia and FCR (`generators[].inertia_h_s`, `reserves`). `physics.frequency_timeline` is our single-machine reference to compare with.
4. **30 s to 5 min:** aFRR in the control area that lost the infeed, limited by `ramp_pct_per_min`.
5. **5 to 15 min:** mFRR and redispatch move outputs towards `scenario.p_market_mw + redispatch_up_mw − redispatch_down_mw`; flows go to `scenario.flow_mw`. In between, `flow_before_redispatch_mw` is what the lines carry before the TSOs act.
6. **Hours:** repeat per observed hour for a daily profile, or interpolate between hours.

## 4. Maths

| What | Maths | Version |
|---|---|---|
| Line flows | DC power flow: `P_k = (θ_from − θ_to) / x_k`; balance `Σ P_out = injection` at each bus; PTDF for the base case | `dcflow`, `ptdf` |
| Islands | union-find over the branches still in service; load on cut-off buses is lost | |
| Market response | each country covers its change in balance along its merit order (`marginal_cost_eur_mwh`) | `redispatch-v2` |
| Redispatch | LP: min Σ (cost + 40 €/MWh premium) × up + Σ(premium − cost) × down + 60 €/MWh × curtailment + 150 €/MWh × countertrade + VoLL × shed; subject to bus balance, `|P_k| ≤ rating × season` on core lines, unit limits, HVDC limits, net positions kept | `redispatch-v2` |
| Load lost | without back-feed: all load on lost or islanded buses; with back-feed: moved to live substations within 30 km up to 0.7 × their line ratings minus net load | `backfeed-v1`, `load-cap-v1` |
| Frequency, quasi-steady | `Δf = −ΔP / 15,000 MW/Hz` (FCR only) | `redispatch-v2` |
| Frequency over time | `2·H·S/f₀ · dΔf/dt = P_FCR + P_aFRR − ΔP − D·Δf`; FCR: droop to 3,000 MW at 200 mHz with a 10 s lag; aFRR: linear to ΔP over 300 s after 30 s; D = 1% of CE load per Hz; H·S = Σ H_fuel × output / 0.85, scaled to Continental Europe by load; RoCoF = −ΔP·f₀ / (2·H·S) | `freq-timeline-v1` |
| N-1 proxy | core lines above 70% of rating after redispatch | `redispatch-v2` |
| Statistics | per observed hour; P10 / P50 / P90 over hours; energy and cost = median hour × duration | |
| Unit commitment (zonal PyPSA, nightly) | linearised: minimum load, minimum up and down times, start-up costs, in 3 blocks per fuel and zone | `pypsa-zonal-v2` |

## 4b. The same outputs in the team engine (`apps/engine`, engine-0.6.0, for Apostolos)

`POST /v1/scenario/run` now also returns these fields in `load_flow` (`dcflow-gridkit-v3`, rules in
`engine/grid/physics.py`, `grid-risk-v1`). They are additive and have defaults, so older callers keep
working; `pnpm gen:engine` has updated `packages/engine-client`.

| Field | What | Rule |
|---|---|---|
| `frequency` | Sudden infeed lost (trip, plant, plants of a lost substation, HVDC to GB): nadir Hz and its time, RoCoF Hz/s, inertia H, `load_shedding` (49.0 Hz), `timeline` 0-900 s | `freq-timeline-v1` |
| `unserved_range` | Unserved load with backfeed (`low_mw`) and without (`high_mw`), MWh for the duration | `backfeed-v1` |
| `redispatch_by_tso` | MW above rating of the new overloads by control area (Elia, 50Hertz, Other German TSOs, ...), MWh and EUR at 101 EUR/MWh | `grid-risk-v1` |
| `n1_watch` | Lines at 70 % or more in the risk case, the baseline count, and the lines that newly cross 70 % (+5 points) | `grid-risk-v1` (N-1 proxy) |
| `interconnector_outage` | Disruption `interconnector_outage` with `interconnector` (BE-GB Nemo, BE-DE ALEGrO, NL-GB BritNed, FR-GB IFA, or an AC border BE-NL, BE-FR, ...): import lost, landing substation, replaced in country / from abroad, `frequency_event` | `interconnector-outage-v1` |

The spec (`scenario-spec-v3`) accepts `disruption: "interconnector_outage"` with `interconnector` and an
optional `mw` (else 70 % of the link capacity). The rule drafter recognises Nemo, ALEGrO, BritNed, IFA and
"interconnector"; the scenario chat prompt is `scenario-chat-v5`. GridKit has no HVDC: a link outage is a
loss of import at its landing substation. The scenario panel and the map drawer show the new fields.

## 5. Not modelled (where a time simulation adds value)

- Voltage, reactive power and rotor angles: the network is DC (active power only).
- Protection, automatic reclosing, under-frequency load shedding stages, governor dead bands.
- Inertia and reserves of each control area: one frequency for all of Continental Europe.
- The 150/70 kV grid: back-feed is an assumption, so both figures are given.
- Weather-based (dynamic) line ratings: seasonal only (×1.10 in winter).

## 6. Sources

- Network: PyPSA-Eur OSM prebuilt network (Zenodo, ODbL). Plants: powerplantmatching. Hours: Energy-Charts (Fraunhofer ISE).
- Reserves: Commission Regulation (EU) 2017/1485 (SOGL), Annex V and Art. 153-158; (EU) 2017/2196 (NC ER) for UFLS at 49.0 Hz; PICASSO / MARI full activation times.
- Inertia constants: Kundur, *Power System Stability and Control* (1994), table 3.2; ENTSO-E, *Future System Inertia* (2017). Ramp rates: Agora Energiewende, *Flexibility in thermal power plants* (2017).
- VoLL Belgium: Commission Decision (EU) 2022/639 (EUR 16,033/MWh).
