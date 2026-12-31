/**
 * VulnRadar boot schema, part 9: scam reports and what staff decided.
 *
 * scam_reports is the staff queue. A row holds the link without user info,
 * query or fragment and nothing about who sent it: no account, no address, no
 * hash of one. query_cut says that something after a question mark was cut
 * off, because on a shared host the rest may then not name one page
 * (lib/scanner/scam/decision-target.ts). The partial UNIQUE index is what
 * turns a second report of a link into a higher count on the open row. Rows
 * are deleted 180 days after they were sent (lib/database/cleanup.ts).
 *
 * scam_decisions is what the check reads. It names a site or one link, not a
 * report, so it outlives the report it came from. The partial UNIQUE index
 * keeps one live decision per target; a withdrawn row stays as history.
 *
 * decided_by is ON DELETE SET NULL: a decision outlives the staff account.
 *
 * Imported by scripts/migrate/versions/2.0.0-to-3.0.0.mjs as well.
 */

export const SCAM_REPORTS_SQL = `
  CREATE TABLE IF NOT EXISTS scam_reports (
    id BIGSERIAL PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('scam', 'not-scam')),
    link TEXT NOT NULL CHECK (length(link) <= 2000),
    query_cut BOOLEAN NOT NULL DEFAULT false,
    site TEXT NOT NULL CHECK (length(site) <= 253),
    scam_type TEXT CHECK (scam_type IS NULL OR scam_type IN ('fake-shop', 'phishing', 'investment', 'support', 'advance-fee', 'other')),
    note TEXT CHECK (note IS NULL OR length(note) <= 500),
    from_owner BOOLEAN NOT NULL DEFAULT false,
    report_count INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'confirmed', 'cleared', 'dismissed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    decided_at TIMESTAMPTZ,
    decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_scam_reports_open
    ON scam_reports (link, kind) WHERE status = 'new';
  CREATE INDEX IF NOT EXISTS idx_scam_reports_created_at
    ON scam_reports (created_at);
`;

export const SCAM_DECISIONS_SQL = `
  CREATE TABLE IF NOT EXISTS scam_decisions (
    id BIGSERIAL PRIMARY KEY,
    scope TEXT NOT NULL CHECK (scope IN ('site', 'link')),
    target TEXT NOT NULL CHECK (length(target) <= 2000),
    verdict TEXT NOT NULL CHECK (verdict IN ('scam', 'clear')),
    reason TEXT CHECK (reason IS NULL OR length(reason) <= 500),
    decided_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    decided_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    withdrawn_at TIMESTAMPTZ
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_scam_decisions_live
    ON scam_decisions (target, scope) WHERE withdrawn_at IS NULL;
`;

/** @type {import("./index.mjs").SchemaStep[]} */
export const scamReportSchemaSteps = [
  {
    id: "scam-reports",
    onError: "warn",
    warning: "Failed to create scam_reports",
    sql: SCAM_REPORTS_SQL,
  },
  {
    id: "scam-decisions",
    onError: "warn",
    warning: "Failed to create scam_decisions",
    sql: SCAM_DECISIONS_SQL,
  },
];
