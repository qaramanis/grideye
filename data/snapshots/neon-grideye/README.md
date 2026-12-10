# Neon snapshot of the hosted GridEye database

Public tables only, exported by `.github/workflows/neon-snapshot.yml` (time in `EXPORTED_AT`). The repository is public, so password hashes, sessions, contacts, audit logs, meetings, notifications and article text are never exported. The demo tenant (organisation, roles, permissions, employees without password or phone) is synthetic and is included.

| File | What | Licence |
|---|---|---|
| `market_series`, `market_observations` | Load, generation, prices and border flows (BE, NL, DE, FR, GB) | per series in `license_note` (Energy-Charts / ENTSO-E CC BY 4.0, Elexon BMRS) |
| `grid_outages` | ENTSO-E generation and transmission outages | ENTSO-E Transparency Platform terms |
| `events` | Classified events: our own title and summary, scores, place | GRIDEYE (titles may quote the outlet headline) |
| `scenario_library`, `sim_runs`, `sim_scenarios` | PyPSA scenario runs and results | model output (`data_origin` model) |
| `organizations`, `roles`, `permissions`, `role_permissions`, `employees` | The synthetic demo tenant | synthetic |
| `sources`, `assets`, `projects`, `companies` | Source registry, grid assets, tracked projects, companies | reference (see `data_origin`) |

Load into a local Postgres (both Docker stacks):

```bash
DATABASE_URL=postgresql://grideye:grideye@127.0.0.1:5432/grideye scripts/load-neon-snapshot.sh
```

Everything goes to the schema `grideye_snapshot`. In the team stack (`compose.yaml`) the market data also goes into `series` and `observation` (keys `neon:<key>`).
