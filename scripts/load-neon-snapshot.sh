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
create table grideye_snapshot.organizations (id int primary key, name text, slug text, data_origin text, created_at timestamptz);
create table grideye_snapshot.roles (id int primary key, key text, name text, description text, focus_event_types text[]);
create table grideye_snapshot.permissions (key text primary key, description text);
create table grideye_snapshot.role_permissions (role_id int, permission_key text);
create table grideye_snapshot.employees (id int primary key, org_id int, email text, name text, title text, department text, role_id int, allowed_role_keys text[], clearance text, expertise text[], location text, is_admin boolean, data_origin text);
create table grideye_snapshot.sources (id int primary key, key text, name text, publisher text, category text, adapter text, url text, trust_tier int, is_active boolean, fetch_interval_minutes int, last_success_at timestamptz, item_count int, terms_note text, data_origin text);
create table grideye_snapshot.assets (id int primary key, name text, asset_type text, owner_company_id int, country text, lat double precision, lon double precision, geometry jsonb, capacity_mw double precision, voltage_kv double precision, status text, bus text, attributes jsonb, data_origin text);
create table grideye_snapshot.projects (id int primary key, code text, name text, project_type text, description text, country text, lat double precision, lon double precision, status text, phase text, capex_m_eur double precision, spent_m_eur double precision, budget_variance_pct double precision, schedule_variance_days int, milestone_completion_pct double precision, start_date date, target_date date, risk_level text, owner_employee_id int, expected_irr_pct double precision, asset_ids int[], data_origin text);
create table grideye_snapshot.companies (id int primary key, name text, aliases text[], company_type text, website text, hq_city text, hq_country text, lat double precision, lon double precision, description text, ownership text, technologies text[], countries_active text[], employees_estimate int, revenue_m_eur double precision, financials_source text, org_relationship text, technology_readiness int, trl_evidence text, data_origin text, provenance text);
SQL

for t in market_series market_observations grid_outages events scenario_library sim_runs sim_scenarios organizations roles permissions role_permissions employees sources assets projects companies; do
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
