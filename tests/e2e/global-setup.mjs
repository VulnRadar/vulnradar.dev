/**
 * Before any spec: wait for the booted app, then seed its database once and
 * write the accounts and values for the specs to read. The app must already
 * be running against E2E_DATABASE_URL (site-checks.yml boots the image); this
 * suite never starts it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { BASE_URL, OUTPUT_DIR, SEED_FILE } from "./lib/harness.mjs";
import pg from "pg";
import { seed } from "./lib/seed.mjs";
import { assertFreshDatabase, assertLocalDatabase } from "./lib/seed-guard.mjs";

export default async function globalSetup() {
  const databaseUrl = process.env.E2E_DATABASE_URL;
  const encryptionKey = process.env.API_KEY_ENCRYPTION_KEY;
  if (!databaseUrl || !encryptionKey) {
    throw new Error(
      "Set E2E_DATABASE_URL (the booted app's own throwaway database) and API_KEY_ENCRYPTION_KEY (the app's key) to run the layout gate.",
    );
  }
  assertLocalDatabase(databaseUrl);
  const probe = new pg.Client({ connectionString: databaseUrl });
  await probe.connect();
  try {
    await assertFreshDatabase((text) => probe.query(text));
  } finally {
    await probe.end();
  }
  const health = await fetch(new URL("/api/v3/health", BASE_URL)).catch(
    () => null,
  );
  if (!health?.ok) throw new Error(`the app at ${BASE_URL} is not healthy`);

  const state = await seed({ databaseUrl, encryptionKey });
  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(SEED_FILE, JSON.stringify(state, null, 2));
}
