/**
 * Updates the built app in this checkout to a copy of itself with another
 * version number, the way the in-app updater does, while it is being visited.
 *
 * tests/lib/server/update-front.test.ts proves the process that keeps the
 * port, with a small app in place of Next. What it cannot see is here: that
 * Next builds in a folder inside the install, that the build still runs after
 * it moved, and that the styles are all there.
 *
 * Needs `npm run build` first and DATABASE_URL.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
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
import { rolldown } from "rolldown";

const root = process.cwd();
const site = "http://localhost:3000";
const NEXT_VERSION = "99.0.0";
const CONFIG = "lib/config/config-values.ts";
const temp = mkdtempSync(path.join(os.tmpdir(), "vr-swap-"));

const run = (command, args, cwd = root) =>
  execFileSync(command, args, { cwd, stdio: "inherit" });

// The update job asks for the swap from inside the app, after a signed release
// has been downloaded. Here a signal stands in for it.
const askOnSignal = `import c from "node:cluster";
if (c.isWorker) process.on("SIGUSR2", () => process.send({ type: "vulnradar:swap" }));`;

let output = "";
function start() {
  output = "";
  const front = spawn("node", ["server.mjs"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent(askOnSignal)}`,
    },
  });
  for (const stream of [front.stdout, front.stderr])
    stream.on("data", (chunk) => {
      output += chunk;
      process.stdout.write(chunk);
    });
  return front;
}

async function until(text, seconds) {
  for (let i = 0; i < seconds * 10; i++) {
    if (output.includes(text)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.fail(`"${text}" was not printed within ${seconds} seconds`);
}

async function stop(front) {
  const ended = new Promise((resolve) => front.once("exit", resolve));
  front.kill("SIGTERM");
  assert.equal(await ended, 0, "the app did not stop cleanly");
}

const version = async () =>
  (await (await fetch(`${site}/api/health/ready`)).json()).version;
const scriptsOf = (html) =>
  [...html.matchAll(/\/_next\/static\/[^"'\\ ]+\.(?:js|css)/g)].map(
    (m) => m[0],
  );
/** Every class the page's stylesheets know. */
const styles = async (html) => {
  const classes = new Set();
  for (const file of new Set(scriptsOf(html).filter((f) => f.endsWith("css"))))
    for (const [name] of (await (await fetch(site + file)).text()).matchAll(
      /\.(?:\\.|[\w-])+(?=[^{}]*\{)/g,
    ))
      classes.add(name);
  return classes;
};

let front = start();
await until("Ready in", 120);
const before = await version();
const page = await (await fetch(site)).text();
const stylesBefore = await styles(page);

console.log("Preparing the copy");
const bundle = await rolldown({
  input: "lib/updater/stage.ts",
  platform: "node",
  tsconfig: "tsconfig.json",
});
const stageFile = path.join(temp, "stage.mjs");
await bundle.write({ file: stageFile, format: "esm" });
const release = path.join(temp, "release");
mkdirSync(release);
run("git", ["archive", "-o", path.join(temp, "release.tar"), "HEAD"]);
run("tar", ["-xf", path.join(temp, "release.tar"), "-C", release]);
process.env.__VULNRADAR_FRONT = "1";
process.connected = true;
const { prepareStage } = await import(pathToFileURL(stageFile).href);
const stage = await prepareStage(root, [release, release]);
assert.equal(typeof stage, "object", `not staged, because ${stage}`);

const config = path.join(stage.root, CONFIG);
const source = readFileSync(config, "utf8");
assert.ok(source.includes(`"${before}"`), `${CONFIG} has no "${before}"`);
writeFileSync(config, source.replace(`"${before}"`, `"${NEXT_VERSION}"`));
run("npm", ["ci", "--include=dev"], stage.root);
run("npm", ["run", "build"], stage.root);
await stage.complete();

console.log("Swapping");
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
const worker = execFileSync("pgrep", ["-P", String(front.pid)], {
  encoding: "utf8",
});
process.kill(Number(worker), "SIGUSR2");
await until("Update finished", 300);
visiting = false;
await visitors;

assert.deepEqual(failures, [], "requests failed during the update");
assert.deepEqual([...seen.keys()].sort(), [before, NEXT_VERSION].sort());
assert.equal(await version(), NEXT_VERSION);
assert.ok(!existsSync(path.join(root, ".cache/updater")), "the copy is left");

const after = await (await fetch(site)).text();
const stylesAfter = await styles(after);
const extra = [...stylesAfter].filter((name) => !stylesBefore.has(name));
console.log(
  `Classes: ${stylesBefore.size} before, ${stylesAfter.size} after. New: ${extra.slice(0, 40).join(" ")}`,
);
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
