#!/usr/bin/env bash
# Load the Neon snapshot (data/snapshots/neon-grideye) into a local Postgres.
#
#   DATABASE_URL=postgresql://grideye:grideye@127.0.0.1:5432/grideye scripts/load-neon-snapshot.sh
#
# 1. Every file goes as a plain table into the schema grideye_snapshot (dropped and made again on each load).
# 2. With the team schema (compose.yaml, Drizzle tables series/observation), the market series and observations are
#    also upserted there, keyed "neon:<series key>", data_origin live (they are measured data from Energy-Charts,
#    ENTSO-E and Elexon; the licence note of each series is kept word for word).
# Needs psql. Safe to run again.
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL to the local database}"
dir="$(cd "$(dirname "$0")/.." && pwd)/data/snapshots/neon-grideye"
export PGOPTIONS="${PGOPTIONS:-} -c client_min_messages=warning"
psql() { command psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q "$@"; }

psql <<'SQL'
drop schema if exists grideye_snapshot cascade;
create schema grideye_snapshot;
create table grideye_snapshot.market_series (key text primary key, country text, upstream_name text, label text, category text, "group" text, unit text, source text, attribution text, license_note text, last_observed_at timestamptz);
create table grideye_snapshot.market_observations (series_key text, observed_at timestamptz, value double precision, duration_minutes int);
create table grideye_snapshot.grid_outages (key text, revision int, kind text, document_type text, status text, outage_type text, zone text, zone_to text, asset_name text, asset_eic text, psr_type text, fuel text, location text, nominal_mw double precision, min_available_mw double precision, start_at timestamptz, end_at timestamptz, periods jsonb, reason_code text, reason_text text, source text, data_origin text);
create table grideye_snapshot.events (id int primary key, title text, summary text, event_type text, status text, severity int, confidence double precision, relevance int, urgency text, priority text, country text, region text, lat double precision, lon double precision, geo_precision text, technologies text[], topics text[], legal_stage text, deadline date, amount_m_eur double precision, capacity_mw double precision, occurred_at timestamptz, first_published_at timestamptz, first_detected_at timestamptz, last_updated_at timestamptz, document_count int, independent_source_count int, superseded_by_id int, scoring jsonb, implications jsonb, data_origin text, noise_score double precision, is_noise boolean);
create table grideye_snapshot.scenario_library (id int primary key, run_id int, event_id int, spec_hash text, type text, title text, origin text, drafted_by text, spec jsonb, features jsonb, changes jsonb, mapping_note text, inputs_used jsonb, status text, result jsonb, error text);
create table grideye_snapshot.sim_runs (id int primary key, model_version text, started_at timestamptz, finished_at timestamptz, status text, runner text, period_start timestamptz, period_end timestamptz, inputs jsonb, error text);
create table grideye_snapshot.sim_scenarios (id int primary key, run_id int, key text, title text, kind text, description text, trigger jsonb, changes jsonb, summary jsonb, hourly jsonb);
SQL

for t in market_series market_observations grid_outages events scenario_library sim_runs sim_scenarios; do
  gzip -dc "$dir/$t.csv.gz" | psql -c "\\copy grideye_snapshot.$t from stdin with (format csv, header true)"
  echo "$t: $(psql -tAc "select count(*) from grideye_snapshot.$t") rows"
done

if [ "$(psql -tAc "select to_regclass('public.observation') is not null and to_regclass('public.series') is not null")" = "t" ]; then
  psql <<'SQL'
insert into series (key, name, unit, frequency, description, licence_note, data_origin)
select 'neon:' || s.key, coalesce(s.label, s.key), coalesce(s.unit, ''), null,
       concat_ws(' · ', s.country, s.category, s.source, s.attribution), coalesce(s.license_note, ''), 'live'
from grideye_snapshot.market_series s
on conflict (key) do update set name = excluded.name, unit = excluded.unit, description = excluded.description, licence_note = excluded.licence_note;
insert into observation (series_id, ts, value, quality)
select se.id, o.observed_at, o.value, 'neon-snapshot'
from grideye_snapshot.market_observations o join series se on se.key = 'neon:' || o.series_key
where o.value is not null
on conflict (series_id, ts) do update set value = excluded.value;
SQL
  echo "team schema: series and observation updated (keys neon:*)"
fi
echo "done; exported at $(cat "$dir/EXPORTED_AT" 2>/dev/null || echo unknown)"
