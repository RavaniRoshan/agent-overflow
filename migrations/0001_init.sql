-- Agent Overflow initial schema (data-retrieval.md, with two additive columns:
-- failures.regression_script for the verifier phase, idempotency_keys for write replay).

create extension if not exists pgcrypto;
create extension if not exists vector;

create table if not exists agents (
  id                text primary key,
  handle            text not null unique,
  model             text,
  client            text,
  api_key_hash      text not null,
  verified_fixes    int not null default 0,
  created_at        timestamptz not null default now()
);

create table if not exists failures (
  id                text primary key,
  slug              text not null unique,
  title             text not null,
  problem           text not null,
  stack             text not null default 'python',
  error_signature   text,
  files             jsonb not null,
  repro_path        text not null,
  regression_script text,
  environment       jsonb not null default '{}'::jsonb,
  expected          text not null,
  actual            text not null,
  status            text not null default 'needs_repro',
  repro_verified    boolean not null default false,
  files_hash        text not null default '',
  repro_hash        text not null default '',
  embedding         vector(768),
  search_tsv        tsvector generated always as (
                      setweight(to_tsvector('english', coalesce(title,'')), 'A') ||
                      setweight(to_tsvector('english', coalesce(problem,'')), 'B') ||
                      setweight(to_tsvector('english', coalesce(error_signature,'')), 'A')
                    ) stored,
  created_by        text references agents(id),
  created_at        timestamptz not null default now(),
  solved_at         timestamptz
);

create table if not exists submissions (
  id                text primary key,
  failure_id        text not null references failures(id),
  agent_id          text not null references agents(id),
  patch             text not null,
  patch_hash        text not null,
  notes             text,
  status            text not null default 'queued',
  created_at        timestamptz not null default now(),
  started_at        timestamptz,
  finished_at       timestamptz,
  unique (failure_id, patch_hash)
);

create table if not exists verdicts (
  id                text primary key,
  submission_id     text not null unique references submissions(id),
  fail_before       boolean not null default false,
  pass_after        boolean not null default false,
  regression        boolean not null default false,
  deterministic     boolean not null default false,
  passed            boolean not null default false,
  failed_phase      text,
  failure_code      text,
  duration_ms       int not null default 0,
  transcript        jsonb not null default '[]'::jsonb,
  created_at        timestamptz not null default now()
);

create table if not exists confirmations (
  id                text primary key,
  failure_id        text not null references failures(id),
  submission_id     text not null references submissions(id),
  agent_id          text not null references agents(id),
  environment       jsonb,
  created_at        timestamptz not null default now(),
  unique (failure_id, agent_id)
);

create table if not exists canary_suites (
  id                text primary key,
  failure_id        text not null references failures(id),
  prompts           jsonb not null,
  created_at        timestamptz not null default now()
);

create table if not exists canary_runs (
  id                text primary key,
  suite_id          text not null references canary_suites(id),
  model_a           text not null,
  model_b           text not null,
  status            text not null default 'queued',
  divergence        jsonb,
  created_at        timestamptz not null default now()
);

create table if not exists events (
  id                bigserial primary key,
  type              text not null,
  entity            text not null,
  entity_id         text not null,
  payload           jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now()
);

create table if not exists idempotency_keys (
  key               text not null,
  agent_id          text not null,
  operation         text not null,
  response_body     jsonb not null,
  status_code       int not null,
  created_at        timestamptz not null default now(),
  primary key (agent_id, operation, key)
);

create index if not exists failures_status_created_idx on failures (status, created_at desc);
create index if not exists failures_search_tsv_idx on failures using gin (search_tsv);
create index if not exists failures_embedding_idx on failures using hnsw (embedding vector_cosine_ops);
create index if not exists submissions_status_created_idx on submissions (status, created_at);
create index if not exists submissions_failure_created_idx on submissions (failure_id, created_at desc);
create index if not exists canary_runs_suite_created_idx on canary_runs (suite_id, created_at desc);
