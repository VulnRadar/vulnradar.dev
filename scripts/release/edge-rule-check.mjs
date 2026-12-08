#!/usr/bin/env node
// A release blocker for 4.0.0, run by the operator after the deploy and before
// the T0 email (scripts/release/README.md). The web app's sign-in moved from
// /api/v3/auth/login to /api/internal/auth/login, and the old URL still
// answers as an alias, so an edge rate-limiting rule written for the old path
// alone leaves the new one with only the in-app limiter behind it.
//
// It sends the same burst of failed sign-ins to each path, for an address
// that has no account. The app sets x-request-id on every answer it gives, so
// a refusal without one (a 429, a block or a challenge) came from the edge.
// Each path passes only when the edge stopped it; a burst stopped only by the
// app's own 429 means the edge rule does not cover that path.
//
// It writes nothing: a failed sign-in for an unknown address changes no data.
// Expect your own address to stay rate limited for the rule's window.
//
// Run: `node scripts/release/edge-rule-check.mjs [origin] [--attempts 20] [--email address]`
// (default https://vulnradar.dev).

import { flags, isMain, send } from "./_http.mjs";

export const LOGIN_PATHS = ["/api/v3/auth/login", "/api/internal/auth/login"];

/** Who stopped a burst: "edge", "app" or "none". */
export function verdict(answers) {
  if (answers.some((a) => a.edge)) return "edge";
  if (answers.some((a) => a.status === 429)) return "app";
  return "none";
}

/**
 * Failed sign-ins to `path` until the edge refuses one or `attempts` run out.
 * The app's own 429s do not stop it: the edge counts those requests too.
 */
export async function burst(origin, path, { attempts, email, fetchImpl }) {
  const answers = [];
  for (let i = 0; i < attempts; i++) {
    const res = await send(new URL(path, origin), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: new URL(origin).origin,
      },
      body: JSON.stringify({ email, password: `not-the-password-${i}` }),
      fetchImpl,
    });
    const fromApp = res.headers.has("x-request-id");
    const edge = res.status >= 400 && !fromApp;
    answers.push({ status: res.status, edge });
    if (edge) break;
  }
  return answers;
}

export async function edgeRuleCheck(
  origin,
  {
    attempts = 20,
    email = "edge-rule-check@example.com",
    fetchImpl = fetch,
  } = {},
) {
  const failures = [];
  for (const path of LOGIN_PATHS) {
    const answers = await burst(origin, path, { attempts, email, fetchImpl });
    const who = verdict(answers);
    const trail = answers
      .map((a) => `${a.status}${a.edge ? " (edge)" : ""}`)
      .join(" ");
    if (who === "edge") {
      console.log(`ok    POST ${path}: the edge stopped it: ${trail}`);
      continue;
    }
    const line =
      who === "app"
        ? `POST ${path}: only the app's limiter stopped ${answers.length} attempts, so no edge rule covers this path: ${trail}`
        : `POST ${path}: nothing stopped ${answers.length} attempts: ${trail}`;
    console.error(`FAIL  ${line}`);
    failures.push(line);
  }
  return failures;
}

if (isMain(import.meta.url)) {
  const opts = flags(process.argv.slice(2));
  const origin = opts._[0] ?? "https://vulnradar.dev";
  edgeRuleCheck(origin, {
    attempts: opts.attempts ? Number(opts.attempts) : undefined,
    email: typeof opts.email === "string" ? opts.email : undefined,
  }).then(
    (failures) => {
      if (failures.length > 0) {
        console.error(
          `${failures.length} login path(s) are not covered at the edge of ${origin}. Mirror the rule (README, edge rules) and run this again.`,
        );
        process.exit(1);
      }
      console.log(`both login paths are rate limited at the edge of ${origin}`);
    },
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
}
