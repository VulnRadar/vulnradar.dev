/**
 * Keeps the port open while an update replaces the app.
 *
 * `npm start` runs this process, and it runs the app as a cluster worker. The
 * port belongs to this process, so a second worker can start beside the first
 * one and take over: new connections go to the new version, the old one
 * finishes what it has and stops. Nobody has to restart anything.
 *
 * The update job (lib/updater/apply.ts) prepares the new version in STAGE_DIR,
 * a folder of its own, and asks for the swap. Then, in this order:
 *
 *   1. the new version starts from STAGE_DIR. If it does not, the old one was
 *      never touched and keeps answering;
 *   2. the old version stops, which leaves the install folder unused;
 *   3. the new version's files move into the install folder;
 *   4. the app starts again from there, and STAGE_DIR goes away.
 *
 * So every install ends with its files where they have always been. ACTIVE_FILE
 * exists from 1 to 4: when the machine stops in between, the next start runs
 * STAGE_DIR and finishes the move.
 *
 * Plain JavaScript without path aliases: it runs under bare node.
 */
import cluster from "node:cluster";
import { constants, existsSync, promises as fs } from "node:fs";
import path from "node:path";

export const UPDATER_DIR = path.join(".cache", "updater");
export const STAGE_DIR = path.join(UPDATER_DIR, "stage");
export const ACTIVE_FILE = path.join(UPDATER_DIR, "active");
/** In STAGE_DIR: the paths that step 3 moves, one per line. */
export const MOVES_FILE = ".update-moves";

/** Set for the app this process runs: its update job may ask for a swap. */
export const FRONT_ENV = "__VULNRADAR_FRONT";
export const SWAP_REQUEST = "vulnradar:swap";
export const SWAP_RESULT = "vulnradar:swap-result";

/** A first start after an update also changes the database. */
const START_LIMIT_MS = 5 * 60 * 1000;
/** The app gives itself 35 s (lib/database/boot/graceful-shutdown.ts). */
const STOP_LIMIT_MS = 45 * 1000;
/** Lets the old version write the end of its job before it is stopped. */
const LAST_WORDS_MS = 2000;

/**
 * Only an install that updates itself needs the second process. Our image is
 * replaced as a whole and runs the app directly.
 *
 * @param {Record<string, string | undefined>} env
 */
export function swapsItself(env) {
  return !env.VERCEL && env.VULNRADAR_UPDATER_DISABLED !== "true";
}

/**
 * Hard links, so a second copy of node_modules costs no space. A disk that
 * has none gets a real copy.
 *
 * @param {string} from
 * @param {string} to
 * @returns {Promise<void>}
 */
export async function linkTree(from, to) {
  const stat = await fs.lstat(from);
  if (stat.isSymbolicLink()) {
    await fs.symlink(await fs.readlink(from), to);
  } else if (stat.isDirectory()) {
    await fs.mkdir(to, { recursive: true });
    for (const name of await fs.readdir(from))
      await linkTree(path.join(from, name), path.join(to, name));
  } else if (stat.isFile()) {
    await fs.link(from, to).catch(async () => {
      await fs.copyFile(from, to, constants.COPYFILE_FICLONE);
      await fs.utimes(to, stat.atime, stat.mtime);
    });
  }
}

/**
 * Step 3. Each path is put together beside the install and then renamed into
 * place, so the install folder never holds half a file. A path the new version
 * no longer has goes. Nothing outside the list is touched, and it can run
 * again after it was interrupted.
 *
 * @param {string} root
 * @returns {Promise<void>}
 */
export async function moveHome(root) {
  const stage = path.join(root, STAGE_DIR);
  const ready = path.join(root, UPDATER_DIR, "ready");
  const old = path.join(root, UPDATER_DIR, "old");
  await fs.rm(ready, { recursive: true, force: true });
  await fs.rm(old, { recursive: true, force: true });
  const list = await fs.readFile(path.join(stage, MOVES_FILE), "utf8");
  const moves = list.split("\n").filter(Boolean);
  const renames = [];
  for (const rel of moves) {
    const home = path.resolve(root, rel);
    if (!home.startsWith(root + path.sep))
      throw new Error(`${rel} is outside the install folder`);
    const isNew = existsSync(path.join(stage, rel));
    if (isNew) {
      await fs.mkdir(path.dirname(path.join(ready, rel)), { recursive: true });
      await linkTree(path.join(stage, rel), path.join(ready, rel));
    }
    renames.push({ rel, home, isNew });
  }
  for (const { rel, home, isNew } of renames) {
    if (existsSync(home)) {
      await fs.mkdir(path.dirname(path.join(old, rel)), { recursive: true });
      await fs.rename(home, path.join(old, rel));
    }
    if (isNew) {
      await fs.mkdir(path.dirname(home), { recursive: true });
      await fs.rename(path.join(ready, rel), home);
    }
  }
}

/** @param {unknown} err */
const text = (err) => (err instanceof Error ? err.message : String(err));

/**
 * Runs the app from `root`, and swaps it when its update job asks.
 *
 * @param {string} root
 * @param {{ startLimitMs?: number, stopLimitMs?: number, lastWordsMs?: number, exit?: (code: number) => void }} [options]
 * @returns {Promise<void>}
 */
export async function runFront(
  root,
  {
    startLimitMs = START_LIMIT_MS,
    stopLimitMs = STOP_LIMIT_MS,
    lastWordsMs = LAST_WORDS_MS,
    exit = (code) => process.exit(code),
  } = {},
) {
  const stage = path.join(root, STAGE_DIR);
  const active = path.join(root, ACTIVE_FILE);
  /** @type {import("node:cluster").Worker | undefined} */
  let serving;
  let stopping = false;
  let swapping = false;

  /**
   * Resolves once the app in `dir` accepts connections, which it does only
   * after its database and its settings are ready.
   *
   * @param {string} dir
   * @param {number} [limitMs]
   * @returns {Promise<import("node:cluster").Worker>}
   */
  const start = (dir, limitMs) =>
    new Promise((resolve, reject) => {
      cluster.setupPrimary({
        exec: path.join(dir, "server.mjs"),
        args: process.argv.slice(2),
        cwd: dir,
      });
      const worker = cluster.fork({ [FRONT_ENV]: "1" });
      const limit =
        limitMs &&
        setTimeout(() => {
          reject(
            new Error(`it did not answer within ${limitMs / 1000} seconds`),
          );
          worker.process.kill("SIGKILL");
        }, limitMs);
      worker.once("listening", () => {
        clearTimeout(limit);
        resolve(worker);
      });
      worker.once("error", reject);
      worker.once("exit", (code, signal) => {
        clearTimeout(limit);
        reject(
          Object.assign(new Error(`it stopped (${signal ?? code})`), { code }),
        );
        // Whatever watches this process decides about a crash, as it always
        // has: systemd, a panel, or the person at the console.
        if (worker === serving && !stopping) exit(code ?? 1);
      });
      worker.on("message", (message) => {
        if (message?.type === SWAP_REQUEST && worker === serving) void swap();
      });
    });

  /** @param {import("node:cluster").Worker} worker */
  const stop = (worker) =>
    new Promise((resolve) => {
      if (worker.isDead()) return resolve(undefined);
      const limit = setTimeout(
        () => worker.process.kill("SIGKILL"),
        stopLimitMs,
      );
      worker.once("exit", () => {
        clearTimeout(limit);
        resolve(undefined);
      });
      worker.process.kill("SIGTERM");
    });

  async function swap() {
    if (swapping || stopping) return;
    swapping = true;
    const before = serving;
    try {
      await fs.writeFile(active, "");
      serving = await start(stage, startLimitMs);
    } catch (err) {
      await fs.rm(active, { force: true }).catch(() => {});
      swapping = false;
      before?.send({ type: SWAP_RESULT, ok: false, error: text(err) });
      return;
    }
    before?.send({ type: SWAP_RESULT, ok: true });
    console.log(
      "[updater] The new version is answering. Stopping the old one.",
    );
    await new Promise((resolve) => setTimeout(resolve, lastWordsMs));
    if (before) await stop(before);
    await finish();
  }

  /** Steps 3 and 4. A failure leaves the new version running from STAGE_DIR. */
  async function finish() {
    try {
      const staged = serving;
      await moveHome(root);
      const home = await start(root, startLimitMs);
      serving = home;
      await fs.rm(active, { force: true });
      if (staged) await stop(staged);
      await fs.rm(path.join(root, UPDATER_DIR), {
        recursive: true,
        force: true,
      });
      console.log("[updater] Update finished.");
    } catch (err) {
      if (stopping) return;
      console.error(
        `[updater] The new version runs from ${STAGE_DIR}, because moving it into the install folder failed: ${text(err)}. The next restart tries again.`,
      );
    }
    swapping = false;
  }

  const shutDown = async () => {
    if (stopping) return;
    stopping = true;
    await Promise.all(
      Object.values(cluster.workers ?? {}).map((w) => w && stop(w)),
    );
    exit(0);
  };
  process.on("SIGTERM", shutDown);
  process.on("SIGINT", shutDown);

  const unfinished = existsSync(active);
  try {
    if (unfinished) {
      try {
        serving = await start(stage);
      } catch (err) {
        console.error(
          `[updater] An update was interrupted and its copy does not start: ${text(err)}. Starting the install folder instead.`,
        );
      }
    }
    if (serving) {
      swapping = true;
      await finish();
    } else serving = await start(root);
  } catch (err) {
    if (stopping) return;
    // The app has printed why.
    exit(/** @type {{ code?: number }} */ (err).code || 1);
  }
}
