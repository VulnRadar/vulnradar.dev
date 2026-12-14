/**
 * VulnRadar boot schema, part 7: the free trial ledger.
 *
 * One row per trial anyone ever started, kept for good: it is what holds a
 * person to one trial across every plan and both intervals (TR1). The three
 * partial UNIQUE indexes on the account, the normalised email digest and the
 * card fingerprint digest are that rule, enforced where two checkouts racing
 * cannot both pass it, rather than by a read before the insert.
 *
 * `extra` marks the one more trial staff may allow a person (TR11). It is a
 * column of its own rather than "extra_granted_by IS NOT NULL" because that
 * id is SET NULL when the staff member's account goes, and the row would then
 * fall under the one-trial indexes and collide with the person's first trial,
 * failing the staff deletion. The two indexes WHERE extra hold a person to
 * one extra. An extra starts as a 'granted' row with only the account and the
 * email digest, and becomes the claim when the person starts it, which is
 * why card, plan and interval may be empty in that state alone.
 *
 * user_id is ON DELETE SET NULL and the digests stay, so deleting an account
 * does not free its email or card for another trial. email_hash and
 * card_fp_hash are keyed HMACs (lib/billing/trial-claims.ts trialHash), so the
 * table alone gives back neither an address nor a card.
 *
 * Imported by scripts/migrate/versions/2.0.0-to-3.0.0.mjs as well.
 */

/** lib/billing/trial-claims.ts TRIAL_STATES, which the TypeScript side reads. */
export const TRIAL_STATE_VALUES = Object.freeze(
  /** @type {const} */ ([
    "granted",
    "claimed",
    "trialing",
    "converted",
    "canceled",
    "ended",
    "failed",
  ]),
);

const STATE_LIST = TRIAL_STATE_VALUES.map((s) => `'${s}'`).join(", ");

export const TRIAL_CLAIMS_SQL = `
  CREATE TABLE IF NOT EXISTS trial_claims (
    id BIGSERIAL PRIMARY KEY,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    email_hash CHAR(64) NOT NULL,
    card_fp_hash CHAR(64),
    plan VARCHAR(50),
    billing_interval VARCHAR(10),
    stripe_subscription_id VARCHAR(255) UNIQUE,
    state VARCHAR(20) NOT NULL CHECK (state IN (${STATE_LIST})),
    trial_end TIMESTAMPTZ,
    reminded_at TIMESTAMPTZ,
    converted_at TIMESTAMPTZ,
    canceled_at TIMESTAMPTZ,
    extra BOOLEAN NOT NULL DEFAULT false,
    extra_granted_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    extra_reason TEXT CHECK (extra_reason IS NULL OR length(extra_reason) <= 500),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (state = 'granted' OR (card_fp_hash IS NOT NULL AND plan IS NOT NULL AND billing_interval IS NOT NULL)),
    CHECK (state <> 'granted' OR extra),
    CHECK (NOT extra OR extra_reason IS NOT NULL)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS uq_trial_claims_user
    ON trial_claims (user_id) WHERE NOT extra;
  CREATE UNIQUE INDEX IF NOT EXISTS uq_trial_claims_email
    ON trial_claims (email_hash) WHERE NOT extra;
  CREATE UNIQUE INDEX IF NOT EXISTS uq_trial_claims_card
    ON trial_claims (card_fp_hash) WHERE NOT extra;
  CREATE UNIQUE INDEX IF NOT EXISTS uq_trial_claims_extra_user
    ON trial_claims (user_id) WHERE extra;
  CREATE UNIQUE INDEX IF NOT EXISTS uq_trial_claims_extra_email
    ON trial_claims (email_hash) WHERE extra;
`;

/** @type {import("./index.mjs").SchemaStep[]} */
export const trialSchemaSteps = [
  {
    id: "trial-claims",
    onError: "warn",
    warning: "Failed to create trial_claims",
    sql: TRIAL_CLAIMS_SQL,
  },
];
