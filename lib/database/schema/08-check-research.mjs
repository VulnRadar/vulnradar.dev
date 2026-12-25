/**
 * VulnRadar boot schema, part 8: instance checks and the research behind them.
 *
 * An instance check is a version check an admin of this server approved: a
 * row, not a file in the image, so an update replaces the code and keeps the
 * row, and the boot pass (lib/check-research/boot-pass.ts) holds every row
 * against the release it now runs under. definition is the declarative check
 * itself (lib/check-research/definition.ts), product and cve_ids are copies of
 * its own fields so the partial UNIQUE index can hold one CVE on one product
 * to one live copy. An update, retire or upstream proposal is a row about
 * another check (target_check_id) and never runs, so it is left out of that
 * index. gate_hash is the definition_hash the false-positive gate passed for:
 * an edit after the gate changes definition_hash and blocks enable until the
 * gate passes again.
 *
 * check_research_runs is one row per research pass and
 * check_research_advisories the advisories it read, cut to the fields a draft
 * needs: no raw upstream JSON is stored.
 *
 * The person references are ON DELETE SET NULL: deleting the admin who
 * approved a check must not take the check with it.
 *
 * Imported by scripts/migrate/versions/2.0.0-to-3.0.0.mjs as well.
 */

/** lib/check-research/store.ts INSTANCE_CHECK_STATUSES, which the TypeScript side reads. */
export const INSTANCE_CHECK_STATUS_VALUES = Object.freeze(
  /** @type {const} */ ([
    "draft",
    "approved",
    "enabled",
    "disabled",
    "superseded",
    "needs_review",
    "rejected",
  ]),
);

export const INSTANCE_CHECK_PROPOSAL_VALUES = Object.freeze(
  /** @type {const} */ (["new", "update", "retire", "upstream"]),
);

export const ADVISORY_STATE_VALUES = Object.freeze(
  /** @type {const} */ ([
    "draft-ready",
    "covered",
    "unprovable",
    "below-threshold",
    "drafted",
    "skipped",
    "failed",
  ]),
);

const list = (values) => values.map((v) => `'${v}'`).join(", ");

export const CHECK_RESEARCH_RUNS_SQL = `
  CREATE TABLE IF NOT EXISTS check_research_runs (
    id BIGSERIAL PRIMARY KEY,
    trigger TEXT NOT NULL CHECK (trigger IN ('manual', 'schedule')),
    started_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    finished_at TIMESTAMPTZ,
    status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'ok', 'partial', 'failed')),
    sources JSONB NOT NULL DEFAULT '{}'::jsonb,
    advisories_seen INTEGER NOT NULL DEFAULT 0,
    drafts_created INTEGER NOT NULL DEFAULT 0,
    proposals_created INTEGER NOT NULL DEFAULT 0,
    tokens_used INTEGER NOT NULL DEFAULT 0,
    error TEXT
  );
`;

export const INSTANCE_CHECKS_SQL = `
  CREATE TABLE IF NOT EXISTS instance_checks (
    id BIGSERIAL PRIMARY KEY,
    check_id TEXT NOT NULL UNIQUE CHECK (length(check_id) <= 120 AND left(check_id, 9) = 'instance-'),
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN (${list(INSTANCE_CHECK_STATUS_VALUES)})),
    proposal TEXT NOT NULL DEFAULT 'new' CHECK (proposal IN (${list(INSTANCE_CHECK_PROPOSAL_VALUES)})),
    target_check_id TEXT,
    product TEXT NOT NULL,
    cve_ids TEXT[] NOT NULL,
    definition JSONB NOT NULL,
    definition_version INTEGER NOT NULL,
    definition_hash TEXT NOT NULL,
    gate JSONB,
    gate_hash TEXT,
    source_advisories TEXT[] NOT NULL DEFAULT '{}',
    run_id BIGINT REFERENCES check_research_runs(id) ON DELETE SET NULL,
    model TEXT,
    prompt_version INTEGER,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    approved_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    enabled_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    superseded_by TEXT,
    superseded_in TEXT,
    notice TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (proposal = 'new' OR target_check_id IS NOT NULL)
  );
  -- What the AI review said about a draft (lib/check-research/ai-review.ts).
  -- An ALTER because servers from 4.0 already have the table.
  ALTER TABLE instance_checks ADD COLUMN IF NOT EXISTS ai_review JSONB;
  CREATE UNIQUE INDEX IF NOT EXISTS uq_instance_checks_live
    ON instance_checks (product, cve_ids)
    WHERE status IN ('approved', 'enabled', 'disabled') AND proposal = 'new';
`;

export const CHECK_RESEARCH_ADVISORIES_SQL = `
  CREATE TABLE IF NOT EXISTS check_research_advisories (
    source TEXT NOT NULL,
    advisory_id TEXT NOT NULL,
    cve_ids TEXT[] NOT NULL DEFAULT '{}',
    ghsa_ids TEXT[] NOT NULL DEFAULT '{}',
    product TEXT,
    ranges JSONB,
    cvss JSONB,
    db_severity TEXT,
    kev_date DATE,
    cwe TEXT[] NOT NULL DEFAULT '{}',
    published TIMESTAMPTZ,
    modified TIMESTAMPTZ,
    title TEXT CHECK (title IS NULL OR length(title) <= 300),
    summary TEXT CHECK (summary IS NULL OR length(summary) <= 2000),
    reference_urls TEXT[] NOT NULL DEFAULT '{}',
    state TEXT NOT NULL DEFAULT 'draft-ready' CHECK (state IN (${list(ADVISORY_STATE_VALUES)})),
    state_note TEXT,
    covered_by TEXT,
    fetched_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (source, advisory_id)
  );
`;

/** @type {import("./index.mjs").SchemaStep[]} */
export const checkResearchSchemaSteps = [
  {
    id: "check-research-runs",
    onError: "warn",
    warning: "Failed to create check_research_runs",
    sql: CHECK_RESEARCH_RUNS_SQL,
  },
  {
    id: "instance-checks",
    onError: "warn",
    warning: "Failed to create instance_checks",
    sql: INSTANCE_CHECKS_SQL,
  },
  {
    id: "check-research-advisories",
    onError: "warn",
    warning: "Failed to create check_research_advisories",
    sql: CHECK_RESEARCH_ADVISORIES_SQL,
  },
];
