/**
 * VulnRadar boot schema, part 6: the referral program.
 *
 * referral_codes is one row per member of the program. referral_click_days
 * counts link clicks per code and day and holds nothing about the visitor, so
 * someone who clicks and never signs up leaves no trace. referrals is one row
 * per account that signed up with a code, from signed_up to paid, reversed or
 * rejected, and referral_events is the append-only record of every move one
 * of those rows made (lib/referrals/ledger.ts is the only writer of both).
 *
 * The person references on referrals and referral_events are ON DELETE SET
 * NULL, the way billing_events keeps its rows: a reward is money, so the row
 * survives an account deletion with states, amounts and dates but nobody's id.
 * Nothing in either table names a person once the ids are gone:
 * referee_email_hash and card_fp_hash are keyed HMACs (lib/referrals/ledger.ts
 * referralHash), so a leaked table gives back neither an address nor a card.
 * referee_email_hash is UNIQUE across every row ever written, deleted
 * accounts included, which is what holds a referee to one reward for life.
 *
 * Imported by scripts/migrate/versions/2.0.0-to-3.0.0.mjs as well, so the
 * migration builds exactly this DDL rather than a copy of it.
 */

/** lib/referrals/states.ts REFERRAL_STATES, which the TypeScript side reads. */
export const REFERRAL_STATE_VALUES = Object.freeze(
  /** @type {const} */ ([
    "signed_up",
    "converted",
    "pending_payout",
    "paid",
    "reversed",
    "rejected",
  ]),
);

const STATE_LIST = REFERRAL_STATE_VALUES.map((s) => `'${s}'`).join(", ");

export const REFERRAL_CODES_SQL = `
  CREATE TABLE IF NOT EXISTS referral_codes (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    code VARCHAR(16) NOT NULL UNIQUE,
    terms_version VARCHAR(20) NOT NULL,
    joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    left_at TIMESTAMPTZ,
    disabled_at TIMESTAMPTZ,
    disabled_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    disabled_reason VARCHAR(40)
  );
`;

export const REFERRAL_CLICK_DAYS_SQL = `
  CREATE TABLE IF NOT EXISTS referral_click_days (
    code VARCHAR(16) NOT NULL,
    day DATE NOT NULL,
    clicks INTEGER NOT NULL DEFAULT 0 CHECK (clicks >= 0),
    PRIMARY KEY (code, day)
  );
`;

// The partial index is the payout worker's queue: rows whose hold period is
// running and that staff have not put on hold.
export const REFERRALS_SQL = `
  CREATE TABLE IF NOT EXISTS referrals (
    id BIGSERIAL PRIMARY KEY,
    referrer_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    referee_user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE SET NULL,
    referee_email_hash CHAR(64) NOT NULL UNIQUE,
    code VARCHAR(16) NOT NULL,
    state VARCHAR(20) NOT NULL CHECK (state IN (${STATE_LIST})),
    on_hold BOOLEAN NOT NULL DEFAULT false,
    hold_reason VARCHAR(40),
    reject_reason VARCHAR(40),
    source VARCHAR(10) NOT NULL CHECK (source IN ('link', 'form')),
    signup_network_hash CHAR(64),
    card_fp_hash CHAR(64),
    plan VARCHAR(50),
    billing_interval VARCHAR(10),
    discount_cents INTEGER,
    first_invoice_id VARCHAR(255) UNIQUE,
    first_charge_id VARCHAR(255),
    first_paid_cents INTEGER,
    converted_at TIMESTAMPTZ,
    payout_due_at TIMESTAMPTZ,
    reward_cents INTEGER CHECK (reward_cents IS NULL OR reward_cents >= 0),
    stripe_customer_id VARCHAR(255),
    stripe_balance_txn_id VARCHAR(255) UNIQUE,
    paid_at TIMESTAMPTZ,
    credit_expires_at TIMESTAMPTZ,
    clawback_cents INTEGER NOT NULL DEFAULT 0,
    expired_cents INTEGER NOT NULL DEFAULT 0,
    reversed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_referrals_referrer_state
    ON referrals (referrer_user_id, state);
  CREATE INDEX IF NOT EXISTS idx_referrals_code_created
    ON referrals (code, created_at);
  CREATE INDEX IF NOT EXISTS idx_referrals_payout_due
    ON referrals (payout_due_at) WHERE state = 'pending_payout' AND NOT on_hold;
`;

// UNIQUE (stripe_event_id, referral_id) is what keeps a replayed Stripe event
// from moving a row, and money, twice. Events without a Stripe id (a worker or
// staff move) have a NULL there, which never collides.
export const REFERRAL_EVENTS_SQL = `
  CREATE TABLE IF NOT EXISTS referral_events (
    id BIGSERIAL PRIMARY KEY,
    referral_id BIGINT NOT NULL REFERENCES referrals(id) ON DELETE CASCADE,
    from_state VARCHAR(20),
    to_state VARCHAR(20) NOT NULL,
    actor_kind VARCHAR(10) NOT NULL CHECK (actor_kind IN ('system', 'stripe', 'staff')),
    actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    stripe_event_id VARCHAR(255),
    reason VARCHAR(40),
    amount_cents INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (stripe_event_id, referral_id)
  );
`;

/** @type {import("./index.mjs").SchemaStep[]} */
export const referralSchemaSteps = [
  {
    id: "referral-codes",
    onError: "warn",
    warning: "Failed to create referral_codes",
    sql: REFERRAL_CODES_SQL,
  },
  {
    id: "referral-click-days",
    onError: "warn",
    warning: "Failed to create referral_click_days",
    sql: REFERRAL_CLICK_DAYS_SQL,
  },
  {
    id: "referrals",
    onError: "warn",
    warning: "Failed to create referrals",
    sql: REFERRALS_SQL,
  },
  {
    id: "referral-events",
    onError: "warn",
    warning: "Failed to create referral_events",
    sql: REFERRAL_EVENTS_SQL,
  },
  // The mail that says people signed up with your link, at most once a day.
  // On by default like every category but Tips and guides; the earned and
  // reversed mails are billing mail and are not under it.
  // lib/notifications/columns.ts declares it.
  {
    id: "notification-preferences-referrals",
    onError: "warn",
    warning: "Failed to add notification_preferences.email_referrals",
    sql: `
        ALTER TABLE notification_preferences
          ADD COLUMN IF NOT EXISTS email_referrals BOOLEAN NOT NULL DEFAULT true;
    `,
  },
];
