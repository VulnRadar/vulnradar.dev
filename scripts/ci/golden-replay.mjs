#!/usr/bin/env node
// The golden replay: proof that a client written against 3.9.1 keeps working
// against this release through the v3 aliases. Run by the "Golden replay" job
// in .github/workflows/ci.yml, on a manual dispatch, and required green on the
// release candidate before the 4.0.0 cut (scripts/release/README.md).
//
// Two steps:
//
//   seed    against a running 3.9.1 on an empty database: a user made through
//           3.9.1's own sign-up, verified and with the terms accepted in SQL,
//           one stored scan, and an API key minted through 3.9.1's own route,
//           so the key is stored the way 3.9.1 stores keys. The job then
//           copies that database, and boots this release on the copy, which
//           is the upgrade a self-hoster makes.
//   replay  the same read-only and error-path requests against both servers,
//           and a comparison of each pair of answers.
//
// The comparison is "v3 changes only by addition" (plan 0.2): the status,
// the content type and the download name are equal, and every key of the
// 3.9.1 body is still there with a value of the same type. A key the new
// release adds is fine; a catalogue value the new release changed (a finding
// title, a retired check) is fine, because a client reads fields, not prose.
// The values that identify the seeded data (ids, the URL, the counts) must be
// equal wherever they are not inside an array.
//
// Run:
//   node scripts/ci/golden-replay.mjs seed --base <url> --database <url> --out <file>
//   node scripts/ci/golden-replay.mjs replay --old <url> --new <url> --seed <file>

import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";
import { headerValues, request } from "./next16-runtime-probes.mjs";

/** Keys whose values change from one request to the next. */
export const VOLATILE_KEYS = new Set([
  "requestId",
  "request_id",
  "last_used_at",
  "lastUsedAt",
  "generatedAt",
  "generated_at",
  "timestamp",
]);

/** Keys that name the seeded data, compared by value outside arrays. */
export const EXACT_KEYS = new Set([
  "id",
  "public_id",
  "url",
  "email",
  "scanned_at",
  "findings_count",
]);

/**
 * An object whose keys are check categories, one of which is named "email".
 * Its numbers are catalogue counts, not the seeded address, so only their
 * presence and type are compared.
 */
const CATEGORY_COUNTS = "$.categories";

function kind(value) {
  if (value === null || value === undefined) return "null";
  return Array.isArray(value) ? "array" : typeof value;
}

/**
 * Where `next` stops being a superset of `old`, as JSON paths with the reason.
 * A null in the old answer accepts anything; a value that became null does
 * not, since a client that read a string would now read nothing.
 */
export function shapeDiff(old, next, path = "$", inArray = false) {
  const was = kind(old);
  if (was === "null") return [];
  const is = kind(next);
  if (was !== is) return [`${path}: ${was} became ${is}`];
  if (was === "array") {
    if (old.length > 0 && next.length === 0) {
      return [`${path}: ${old.length} items became none`];
    }
    const problems = [];
    for (let i = 0; i < Math.min(old.length, next.length); i++) {
      problems.push(...shapeDiff(old[i], next[i], `${path}[${i}]`, true));
    }
    return problems;
  }
  if (was === "object") {
    const problems = [];
    for (const key of Object.keys(old)) {
      if (VOLATILE_KEYS.has(key)) continue;
      const at = `${path}.${key}`;
      if (!Object.hasOwn(next, key)) {
        problems.push(`${at}: missing`);
        continue;
      }
      if (
        !inArray &&
        path !== CATEGORY_COUNTS &&
        EXACT_KEYS.has(key) &&
        kind(old[key]) !== "object" &&
        kind(old[key]) !== "array" &&
        old[key] !== next[key]
      ) {
        problems.push(
          `${at}: ${JSON.stringify(old[key])} became ${JSON.stringify(next[key])}`,
        );
        continue;
      }
      problems.push(...shapeDiff(old[key], next[key], at, inArray));
    }
    return problems;
  }
  return [];
}

const mediaType = (res) =>
  String(res.headers["content-type"] ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();

const disposition = (res) =>
  headerValues(res, "content-disposition").join(", ");

function parseJson(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/** Why the new answer would break a 3.9.1 client, or [] when it would not. */
export function compareAnswers(old, next) {
  const problems = [];
  if (old.status !== next.status) {
    problems.push(`status ${old.status} became ${next.status}`);
  }
  if (mediaType(old) !== mediaType(next)) {
    problems.push(`content type ${mediaType(old)} became ${mediaType(next)}`);
  }
  if (disposition(old) !== disposition(next)) {
    problems.push(
      `content-disposition ${JSON.stringify(disposition(old))} became ${JSON.stringify(disposition(next))}`,
    );
  }
  const before = parseJson(old.body);
  if (before.ok) {
    const after = parseJson(next.body);
    if (!after.ok) problems.push("the body is no longer JSON");
    else problems.push(...shapeDiff(before.value, after.value));
  } else if (mediaType(old) === "text/csv") {
    // A CSV reader indexes by column name, so the header row is the shape.
    const columns = (res) =>
      res.body.replace(/^﻿/, "").split(/\r?\n/)[0].split(",");
    const now = new Set(columns(next));
    for (const column of columns(old)) {
      if (!now.has(column)) problems.push(`CSV column ${column} is gone`);
    }
  }
  return problems;
}

/** The requests replayed on both servers, all read-only. */
export function replayRequests({ key, scanId }) {
  const bearer = { Authorization: `Bearer ${key}` };
  const id = encodeURIComponent(scanId);
  return [
    { path: "/api/v3/auth/me", headers: bearer },
    { path: "/api/v3/history", headers: bearer },
    { path: `/api/v3/history/${id}`, headers: bearer },
    { path: `/api/v3/history/${id}/report?format=json`, headers: bearer },
    { path: `/api/v3/history/${id}/report?format=sarif`, headers: bearer },
    { path: `/api/v3/history/${id}/report?format=csv`, headers: bearer },
    { path: "/api/v3/finding-types" },
    // Error paths a client handles.
    {
      path: "/api/v3/auth/me",
      headers: { Authorization: "Bearer vr_live_not-a-real-key" },
    },
    { path: "/api/v3/history/not-a-real-scan", headers: bearer },
    { path: `/api/v3/history/${id}/report?format=nope`, headers: bearer },
  ];
}

/** Replays every request on both servers; returns the failure lines. */
export async function replay(oldBase, newBase, seed, send = request) {
  const failures = [];
  for (const spec of replayRequests(seed)) {
    const old = await send(oldBase, spec);
    const next = await send(newBase, spec);
    const problems = compareAnswers(old, next);
    const what = `GET ${spec.path}${spec.headers ? "" : " (no credential)"}`;
    if (problems.length === 0) {
      console.log(`same  ${what}: ${old.status}`);
    } else {
      const line = `${what}: ${problems.join("; ")}`;
      console.error(`DIFF  ${line}`);
      failures.push(line);
    }
  }
  return failures;
}

/**
 * The raw key in the key route's answer: the longest string that starts like
 * one, since the answer also carries the key's short display prefix.
 */
export function findKey(value) {
  if (typeof value === "string") return value.startsWith("vr_") ? value : null;
  if (!value || typeof value !== "object") return null;
  let longest = null;
  for (const child of Object.values(value)) {
    const found = findKey(child);
    if (found && found.length > (longest?.length ?? 0)) longest = found;
  }
  return longest;
}

/** name=value pairs of every Set-Cookie, as one Cookie header. */
export function cookieHeader(res) {
  return headerValues(res, "set-cookie")
    .map((c) => c.split(";")[0])
    .join("; ");
}

const FINDING = {
  id: "hsts-missing",
  title: "Missing Strict-Transport-Security header",
  severity: "medium",
  category: "headers",
  description: "The site does not send Strict-Transport-Security.",
  evidence: "No Strict-Transport-Security header in the response.",
  riskImpact: "A first visit over HTTP can be downgraded.",
  explanation: "HSTS tells browsers to use HTTPS for every later visit.",
  fixSteps: ["Send Strict-Transport-Security: max-age=31536000"],
  codeExamples: [],
};

/**
 * The account the seed signs up. 3.9.1 refuses a password that contains the
 * name or the email's local part (checkPasswordRequirements), so the password
 * shares neither.
 */
export function seedAccount() {
  return {
    email: `golden-${randomBytes(4).toString("hex")}@example.com`,
    password: `Replay-${randomBytes(12).toString("hex")}-Aa1!`,
    name: "Golden",
  };
}

/** Seeds a running 3.9.1 and its database; returns { key, scanId }. */
export async function seed(base, databaseUrl) {
  // Loaded here, so the comparison and its tests need neither pg nor a database.
  const { default: pg } = await import("pg");
  const { pgPoolOptions } = await import("../_lib/_lib.db.mjs");
  const db = new pg.Client({ ...pgPoolOptions(databaseUrl) });
  await db.connect();
  try {
    const self = `https://${new URL(base).host}`;
    const json = { "Content-Type": "application/json", Origin: self };
    const { email, password, name } = seedAccount();
    const post = async (path, body, extra = {}) => {
      const res = await request(base, {
        method: "POST",
        path,
        headers: { ...json, ...extra },
        body: JSON.stringify(body),
      });
      if (res.status < 200 || res.status > 299) {
        throw new Error(
          `POST ${path}: ${res.status} ${res.body.slice(0, 300)}`,
        );
      }
      return res;
    };

    await post("/api/v3/auth/signup", { email, password, name });
    const user = await db.query(
      `UPDATE users SET email_verified_at = NOW(), tos_accepted_at = NOW()
        WHERE email = $1 RETURNING id`,
      [email],
    );
    if (user.rowCount !== 1) throw new Error(`no user row for ${email}`);
    const scan = await db.query(
      `INSERT INTO scan_history
         (user_id, url, summary, findings, findings_count, duration, source, scanned_at, public_id)
       VALUES ($1, 'https://example.com/', $2::jsonb, $3::jsonb, 1, 1234, 'web',
               '2026-01-15T12:00:00Z', replace(gen_random_uuid()::text, '-', ''))
       RETURNING public_id`,
      [
        user.rows[0].id,
        JSON.stringify({
          critical: 0,
          high: 0,
          medium: 1,
          low: 0,
          info: 0,
          total: 1,
        }),
        JSON.stringify([FINDING]),
      ],
    );
    const login = await post("/api/v3/auth/login", { email, password });
    const minted = await post(
      "/api/v3/keys",
      { name: "golden replay" },
      { Cookie: cookieHeader(login) },
    );
    const key = findKey(JSON.parse(minted.body));
    if (!key) throw new Error("the key route answered without a key");
    return { key, scanId: scan.rows[0].public_id };
  } finally {
    await db.end();
  }
}

/** --name value pairs. */
function flags(args) {
  const out = {};
  for (let i = 0; i < args.length; i += 2) {
    out[args[i].replace(/^--/, "")] = args[i + 1];
  }
  return out;
}

async function main([command, ...rest]) {
  const opts = flags(rest);
  if (command === "seed") {
    const result = await seed(opts.base, opts.database);
    writeFileSync(opts.out, JSON.stringify(result));
    console.log(`seeded scan ${result.scanId} and a key`);
    return 0;
  }
  if (command === "replay") {
    const failures = await replay(
      opts.old,
      opts.new,
      JSON.parse(readFileSync(opts.seed, "utf8")),
    );
    if (failures.length > 0) {
      console.error(`${failures.length} answer(s) would break a 3.9.1 client`);
      return 1;
    }
    console.log("every answer keeps the 3.9.1 shape");
    return 0;
  }
  console.error("usage: golden-replay.mjs seed|replay ...");
  return 2;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
}
