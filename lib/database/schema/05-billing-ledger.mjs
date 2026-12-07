/**
 * VulnRadar boot schema, part 5: the billing ledger.
 *
 * billing_events is an append-only record of money events (a payment, a
 * failed renewal, a refund, a dispute, a subscription starting, changing or
 * ending), one row per Stripe event. mrr_snapshots holds one row per UTC day
 * so the revenue page can draw a trend without asking Stripe.
 *
 * Why a ledger at all: billing_history is deleted with its account
 * (lib/auth/account-deletion.ts), so every revenue figure built from it
 * shrank retroactively whenever a paying customer left. Here the account
 * reference is ON DELETE SET NULL instead (owner decision D5): the row stays,
 * anonymised, for accounting. That is only true because the table never holds
 * a name, an email, card details or a raw Stripe payload. `detail` is limited
 * to decline codes, dispute reason and due date, and discount counts, so once
 * user_id is NULL what is left is amount, currency, dates, plan and the Stripe
 * object ids. No code path updates or deletes a row; the foreign key nulling
 * user_id is the only change a row ever sees.
 *
 * Imported by scripts/migrate/versions/2.0.0-to-3.0.0.mjs as well, so the
 * migration builds exactly this DDL rather than a copy of it.
 */

export const BILLING_EVENT_KINDS = Object.freeze(
  /** @type {const} */ ([
    "payment_succeeded",
    "payment_failed",
    "subscription_started",
    "subscription_changed",
    "subscription_canceled",
    "refund",
    "dispute_opened",
    "dispute_closed",
    "credit_purchase",
    "unmatched_payment",
  ]),
);

// The partial unique index on stripe_invoice_id is what keeps one paid
// invoice from being counted twice: the webhook's row (keyed by the Stripe
// event id) and the backfill's row (keyed 'backfill:<invoice id>') can both
// try to describe the same payment, and the second one is refused.
export const BILLING_EVENTS_SQL = `
  CREATE TABLE IF NOT EXISTS billing_events (
    id BIGSERIAL PRIMARY KEY,
    stripe_event_id VARCHAR(255) NOT NULL UNIQUE,
    occurred_at TIMESTAMPTZ NOT NULL,
    kind VARCHAR(40) NOT NULL CHECK (kind IN (${BILLING_EVENT_KINDS.map((k) => `'${k}'`).join(", ")})),
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    stripe_customer_id VARCHAR(255),
    stripe_subscription_id VARCHAR(255),
    stripe_invoice_id VARCHAR(255),
    stripe_payment_intent_id VARCHAR(255),
    stripe_charge_id VARCHAR(255),
    plan VARCHAR(50),
    billing_interval VARCHAR(10),
    amount_cents INTEGER,
    currency VARCHAR(10),
    mrr_cents INTEGER,
    mrr_delta_cents INTEGER,
    attempt_count INTEGER,
    next_attempt_at TIMESTAMPTZ,
    reason VARCHAR(40),
    detail JSONB
  );
  CREATE INDEX IF NOT EXISTS idx_billing_events_kind_time
    ON billing_events (kind, occurred_at DESC);
  CREATE INDEX IF NOT EXISTS idx_billing_events_user_time
    ON billing_events (user_id, occurred_at DESC) WHERE user_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_billing_events_sub_time
    ON billing_events (stripe_subscription_id, occurred_at DESC) WHERE stripe_subscription_id IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_billing_events_paid_invoice
    ON billing_events (stripe_invoice_id) WHERE kind = 'payment_succeeded';
`;

export const MRR_SNAPSHOTS_SQL = `
  CREATE TABLE IF NOT EXISTS mrr_snapshots (
    snapshot_date DATE PRIMARY KEY,
    mrr_cents INTEGER NOT NULL,
    subscribers INTEGER NOT NULL,
    past_due INTEGER NOT NULL,
    canceling INTEGER NOT NULL,
    at_risk_cents INTEGER NOT NULL,
    leaving_cents INTEGER NOT NULL,
    by_plan JSONB NOT NULL DEFAULT '{}'::jsonb,
    taken_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
`;

// Every paid invoice billing_history already holds, as a payment_succeeded
// row. Runs every boot and inserts only what is missing, so it also picks up
// a payment whose best-effort ledger write failed in the webhook.
// billing_history.status is 'succeeded' for a paid invoice; it has no other
// writer. The plan is the account's current one, the best that is still known
// for a payment made before the ledger existed; it is NULL when the account is
// already gone.
export const BILLING_EVENTS_BACKFILL_SQL = `
  INSERT INTO billing_events (
    stripe_event_id, occurred_at, kind, user_id, stripe_customer_id,
    stripe_invoice_id, stripe_payment_intent_id, amount_cents, currency, plan
  )
  SELECT 'backfill:' || bh.stripe_invoice_id,
         COALESCE(bh.created_at, NOW()),
         'payment_succeeded',
         bh.user_id,
         u.stripe_customer_id,
         bh.stripe_invoice_id,
         bh.stripe_payment_intent_id,
         bh.amount_cents,
         bh.currency,
         u.plan
    FROM billing_history bh
    LEFT JOIN users u ON u.id = bh.user_id
   WHERE bh.stripe_invoice_id IS NOT NULL
     AND bh.status = 'succeeded'
  ON CONFLICT DO NOTHING;
`;

/** @type {import("./index.mjs").SchemaStep[]} */
export const billingLedgerSchemaSteps = [
  {
    id: "billing-events",
    onError: "warn",
    warning: "Failed to create billing_events",
    sql: BILLING_EVENTS_SQL,
  },
  {
    id: "billing-events-backfill",
    onError: "warn",
    warning: "Failed to backfill billing_events from billing_history",
    sql: BILLING_EVENTS_BACKFILL_SQL,
  },
  {
    id: "mrr-snapshots",
    onError: "warn",
    warning: "Failed to create mrr_snapshots",
    sql: MRR_SNAPSHOTS_SQL,
  },
  // What Stripe bills per billing_interval for the subscription, before tax,
  // written by the subscription webhooks next to billing_interval. NULL until
  // a subscription event stamps it; the revenue page prices those rows from
  // the catalog and says how many it estimated.
  {
    id: "users-subscription-amount",
    onError: "warn",
    warning: "Failed to add users.subscription_amount_cents",
    sql: `ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_amount_cents INTEGER;`,
  },
];
