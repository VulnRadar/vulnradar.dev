#!/usr/bin/env node
// Gates the T0 email (scripts/release/README.md): it tells key owners to
// update their CLI, so the update has to exist first. The v4-capable CLI is
// 0.4.0, released from github.com/VulnRadar/vulnradar-cli through npm trusted
// publishing; 0.3.0 is on npm already and still defaults to /api/v3.
//
// Passes only when the version npm installs by default (the latest dist-tag)
// is 0.4.0 or later, its tarball matches the integrity npm recorded, and the
// CLI inside it defaults to an /api/v4 base. The tarball is read as data and
// never unpacked or run.
//
// Run: `node scripts/release/check-cli-published.mjs [--registry url]`

import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { flags, isMain, send } from "./_http.mjs";

export const PACKAGE = "vulnradar";
export const MIN_VERSION = "0.4.0";

const SEMVER = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;

/** Whether `version` is `min` or later; a prerelease of `min` is not. */
export function atLeast(version, min) {
  const v = SEMVER.exec(String(version));
  const m = SEMVER.exec(min);
  if (!v || !m) return false;
  for (let i = 1; i <= 3; i++) {
    const diff = Number(v[i]) - Number(m[i]);
    if (diff !== 0) return diff > 0;
  }
  return v[4] === undefined;
}

/**
 * Whether the CLI's source defaults its API base to /api/v4: the default
 * options in the CLI's lib.mjs spell it `apiBase: "https://.../api/v4"`.
 */
export function defaultsToV4(source) {
  return /\bapiBase:\s*["'`]https?:\/\/[^"'`\s]+\/api\/v4["'`]/.test(source);
}

export async function checkCliPublished({
  registry = "https://registry.npmjs.org",
  fetchImpl = fetch,
} = {}) {
  const problems = [];
  const meta = await send(`${registry}/${PACKAGE}/latest`, { fetchImpl });
  if (meta.status !== 200) {
    return [`the registry answered ${meta.status} for ${PACKAGE}@latest`];
  }
  const { version, dist } = JSON.parse(meta.body);
  if (!atLeast(version, MIN_VERSION)) {
    problems.push(
      `npm installs ${PACKAGE}@${version} by default, and the v4-capable CLI is ${MIN_VERSION} or later`,
    );
    return problems;
  }
  const tarball = await send(dist?.tarball, { fetchImpl });
  if (tarball.status !== 200) {
    return [`the ${version} tarball answered ${tarball.status}`];
  }
  const integrity = `sha512-${createHash("sha512").update(tarball.bytes).digest("base64")}`;
  if (integrity !== dist.integrity) {
    return [`the ${version} tarball does not match the integrity npm recorded`];
  }
  if (!defaultsToV4(gunzipSync(tarball.bytes).toString("latin1"))) {
    problems.push(
      `${PACKAGE}@${version} does not default its API base to /api/v4`,
    );
  }
  return problems;
}

if (isMain(import.meta.url)) {
  const opts = flags(process.argv.slice(2));
  checkCliPublished(
    typeof opts.registry === "string" ? { registry: opts.registry } : {},
  ).then(
    (problems) => {
      if (problems.length > 0) {
        for (const p of problems) console.error(`FAIL  ${p}`);
        console.error("Hold the T0 email until the v4-capable CLI is on npm.");
        process.exit(1);
      }
      console.log(
        `ok    npm serves a v4-capable ${PACKAGE} (${MIN_VERSION} or later, default base /api/v4)`,
      );
    },
    (err) => {
      console.error(err);
      process.exit(1);
    },
  );
}
