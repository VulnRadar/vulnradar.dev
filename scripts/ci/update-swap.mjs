/**
 * Presses "Update now" in the app built in this checkout, while it is being
 * visited, and waits until the new version runs from the install folder.
 *
 * tests/lib/server/update-front.test.ts proves the process that keeps the
 * port, with a small app in place of Next. This is the whole path: the admin
 * route, the update job, a real npm ci and build in the copy, the migration
 * and the swap. Only GitHub is stood in for (fake-releases.mjs), by releases
 * made from this commit, so there is no signature and cosign is skipped.
 *
 * Needs `npm run build` first, DATABASE_URL and API_KEY_ENCRYPTION_KEY.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash, createHmac } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { pgPoolOptions } from "../_lib/_lib.db.mjs";
import { E2E_PASSWORD, seed } from "../../tests/e2e/lib/seed.mjs";
import {
  assertFreshDatabase,
  assertLocalDatabase,
} from "../../tests/e2e/lib/seed-guard.mjs";

const root = process.cwd();
const site = "http://localhost:3000";
const NEXT_VERSION = "99.0.0";
const CONFIG = "lib/config/config-values.ts";
const releases = mkdtempSync(path.join(os.tmpdir(), "vr-releases-"));
const fakeReleases = pathToFileURL(
  path.join(import.meta.dirname, "fake-releases.mjs"),
);

let output = "";
function start() {
  output = "";
  const front = spawn("node", ["server.mjs"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      NODE_OPTIONS: `--import=${fakeReleases}?${encodeURIComponent(releases)}`,
      VULNRADAR_UPDATER_ALLOW_UNSIGNED: "true",
    },
  });
  for (const stream of [front.stdout, front.stderr])
    stream.on("data", (chunk) => {
      output += chunk;
      process.stdout.write(chunk);
    });
  return front;
}

async function until(text, seconds, check = () => {}) {
  for (let i = 0; i < seconds; i++) {
    if (output.includes(text)) return;
    await check();
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  assert.fail(`"${text}" was not printed within ${seconds} seconds`);
}

async function stop(front) {
  const ended = new Promise((resolve) => front.once("exit", resolve));
  front.kill("SIGTERM");
  assert.equal(await ended, 0, "the app did not stop cleanly");
}

/** This commit as a release, with the files the release workflow attaches. */
function publish(version, from) {
  const name = `vulnradar-v${version}`;
  const tarball = path.join(releases, `${name}.tar.gz`);
  const dir = path.join(releases, name);
  mkdirSync(dir);
  const tar = (...args) => execFileSync("tar", args, { cwd: releases });
  execFileSync("git", ["archive", "-o", path.join(releases, "a.tar"), "HEAD"]);
  tar("-xf", "a.tar", "-C", dir);
  const config = path.join(dir, CONFIG);
  const source = readFileSync(config, "utf8");
  assert.ok(source.includes(`"${from}"`), `${CONFIG} has no "${from}"`);
  writeFileSync(config, source.replace(`"${from}"`, `"${version}"`));
  tar("-czf", tarball, name);
  const hash = createHash("sha256").update(readFileSync(tarball)).digest("hex");
  const sums = `${hash}  ${name}.tar.gz\n`;
  writeFileSync(path.join(releases, `v${version}-sha256sums.txt`), sums);
}

/** The six digits an authenticator app shows for the seeded secret. */
function totp(secret) {
  const bits = [...secret]
    .map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c))
    .map((n) => n.toString(2).padStart(5, "0"))
    .join("");
  const key = Buffer.from(bits.match(/.{8}/g).map((byte) => parseInt(byte, 2)));
  const time = Buffer.alloc(8);
  time.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const mac = createHmac("sha1", key).update(time).digest();
  const code = mac.readUInt32BE(mac[19] & 15) & 0x7fffffff;
  return String(code % 1_000_000).padStart(6, "0");
}

const version = async () =>
  (await (await fetch(`${site}/api/health/ready`)).json()).version;
const scriptsOf = (html) =>
  [...html.matchAll(/\/_next\/static\/[^"'\\ ]+\.(?:js|css)/g)].map(
    (m) => m[0],
  );
/** The classes that some public pages use and their stylesheets have. */
const styledClasses = async () => {
  const html = (
    await Promise.all(
      ["/", "/pricing", "/docs", "/login"].map(async (page) =>
        (await fetch(site + page)).text(),
      ),
    )
  ).join("");
  const classes = new Set();
  let css = "";
  for (const file of new Set(scriptsOf(html).filter((f) => f.endsWith("css"))))
    css += (await (await fetch(site + file)).text()).replaceAll("\\", "");
  for (const [, list] of html.matchAll(/class="([^"]+)"/g))
    for (const name of list.replaceAll("&amp;", "&").split(/\s+/))
      if (css.includes(`.${name}`)) classes.add(name);
  console.log(`Styles: ${css.length} characters, ${classes.size} classes used`);
  return classes;
};

let front = start();
await until("Ready in", 120);
const { version: before } = JSON.parse(readFileSync("package.json", "utf8"));
assert.equal(await version(), before);
const page = await (await fetch(site)).text();
const stylesBefore = await styledClasses();

publish(before, before);
publish(NEXT_VERSION, before);

const { DATABASE_URL: databaseUrl, API_KEY_ENCRYPTION_KEY: encryptionKey } =
  process.env;
assertLocalDatabase(databaseUrl);
const db = new pg.Client({ ...pgPoolOptions(databaseUrl) });
await db.connect();
await assertFreshDatabase((text) => db.query(text));
const { accounts } = await seed({ databaseUrl, encryptionKey });
const admin = accounts.profile;
await db.query("UPDATE users SET role = 'super_admin' WHERE id = $1", [
  admin.id,
]);
await db.end();

const updater = (init = {}, query = "") =>
  fetch(`${site}/api/internal/admin/updater/apply${query}`, {
    ...init,
    headers: {
      cookie: `vulnradar_session=${admin.sessionToken}`,
      "content-type": "application/json",
      origin: site,
    },
  });

console.log("Pressing Update now");
const seen = new Map();
const failures = [];
let visiting = true;
const visit = async () => {
  while (visiting) {
    for (const url of ["/", "/api/health/ready", scriptsOf(page)[0]]) {
      try {
        const res = await fetch(site + url, {
          headers: { connection: "close" },
        });
        const body = await res.text();
        if (!res.ok) failures.push(`${url}: ${res.status}`);
        if (url.startsWith("/api")) seen.set(JSON.parse(body).version, true);
      } catch (err) {
        failures.push(`${url}: ${err.cause?.code ?? err}`);
      }
    }
  }
};
const visitors = Promise.all([visit(), visit(), visit()]);
const pressed = await updater({
  method: "POST",
  body: JSON.stringify({
    currentAdminPassword: E2E_PASSWORD,
    totpCode: totp("JBSWY3DPEHPK3PXP"),
    targetVersion: NEXT_VERSION,
  }),
});
const answer = await pressed.json();
assert.equal(pressed.status, 202, JSON.stringify(answer));
let job;
await until("Update finished", 20 * 60, async () => {
  const res = await updater({}, `?jobId=${answer.jobId}`);
  if (res.ok) ({ job } = await res.json());
  if (job?.status === "failed")
    assert.fail(`${job.error}\n${job.log.slice(-80).join("\n")}`);
});
console.log(job.steps.map((s) => `${s.name}: ${s.status}`).join("\n"));
visiting = false;
await visitors;

assert.deepEqual(failures, [], "requests failed during the update");
assert.deepEqual([...seen.keys()].sort(), [before, NEXT_VERSION].sort());
assert.equal(await version(), NEXT_VERSION);
assert.ok(!existsSync(path.join(root, ".cache/updater")), "the copy is left");

const stylesAfter = await styledClasses();
assert.deepEqual(
  [...stylesBefore].filter((name) => !stylesAfter.has(name)),
  [],
  "the copy was built without some styles",
);
for (const file of [...new Set(scriptsOf(page))].slice(0, 20))
  assert.equal((await fetch(site + file)).status, 200, `${file} is gone`);
await stop(front);

console.log("Starting again from the install folder");
front = start();
await until("Ready in", 120);
assert.equal(await version(), NEXT_VERSION);
await stop(front);
console.log("The update swapped itself in without a failed request.");
