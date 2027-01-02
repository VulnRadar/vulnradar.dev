/**
 * The folder an update is put together in, so the running version is not
 * touched until the new one is built and answers.
 *
 * lib/server/update-front.mjs runs what is in here and moves it into the
 * install folder afterwards; it documents the whole order.
 */
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import {
  FRONT_ENV,
  MOVES_FILE,
  STAGE_DIR,
  SWAP_REQUEST,
  SWAP_RESULT,
  linkTree,
} from "@/lib/server/update-front.mjs";
import { isDotenv } from "@/lib/updater/copy-with-excludes";
import {
  PROTECTED_NAMES,
  PROTECTED_PREFIXES,
} from "@/lib/updater/release-paths";

// turbopackIgnore: a whole install, not files of the project to trace.
const join = (...parts: string[]) =>
  path.join(/*turbopackIgnore: true*/ ...parts);

/** Made by npm and by the build, so they come from the stage as a whole. */
const BUILT = ["node_modules", ".next"];
const KEPT = [...PROTECTED_NAMES, ...PROTECTED_PREFIXES];
/** Folders the app creates when it first needs them. */
const WRITTEN_LATER = ["backups", "data"];
/** What npm, the build and a second copy of the source need on top. */
const ROOM_MB = 1000;
/** Counted back from the running build, which can itself be older than this. */
const KEEP_OLD_ASSETS_MS = 30 * 24 * 60 * 60 * 1000;

export interface Stage {
  root: string;
  /** Call once the build is done: open pages and the app's data follow. */
  complete(): Promise<void>;
  /** Resolves when the new version has taken over, rejects when it did not. */
  swap(): Promise<void>;
}

/**
 * Copies the running version's source into the stage. Returns why not as a
 * string when this install cannot be updated that way, which leaves updating
 * in place.
 *
 * shortcut: the build sees only what either release has at its top level. A
 * folder the operator added beside those can be anything, a database's files
 * included, so it is linked after the build and not copied. Source that
 * imports from one fails to build, and then nothing has changed.
 */
export async function prepareStage(
  appRoot: string,
  releaseRoots: string[],
): Promise<Stage | string> {
  if (process.env[FRONT_ENV] !== "1" || !process.connected)
    return "the app was not started with npm start";

  const shipped = new Set(
    (await Promise.all(releaseRoots.map((dir) => fs.readdir(dir)))).flat(),
  );
  const top = await fs.readdir(appRoot);
  const { dev } = await fs.stat(appRoot);
  for (const name of top) {
    if (!shipped.has(name) && !BUILT.includes(name) && name !== ".cache")
      continue;
    const stat = await fs.lstat(join(appRoot, name));
    if (stat.isSymbolicLink() || stat.dev !== dev)
      return `${name} is a link or a mount`;
  }
  const moves = await movesFor(releaseRoots, shipped);
  for (const name of moves) {
    const file = join(appRoot, name);
    const stat = await fs.lstat(file).catch(() => null);
    // Moving a folder changes the folder itself: one that root built with
    // sudo cannot be moved by the app.
    if (stat?.isDirectory())
      try {
        await fs.access(file, constants.W_OK);
      } catch {
        return `the app may not change ${name}`;
      }
  }

  const sizes = await Promise.all(
    BUILT.map((name) => sizeOf(join(appRoot, name))),
  );
  const needMb = ROOM_MB + Math.ceil((sizes[0]! + sizes[1]!) / 1024 / 1024);
  const { bavail, bsize } = await fs.statfs(appRoot);
  const freeMb = Math.floor((bavail * bsize) / 1024 / 1024);
  if (freeMb < needMb)
    return `it needs ${needMb} MB of free disk space and there are ${freeMb} MB`;

  const root = join(appRoot, STAGE_DIR);
  await fs.mkdir(root, { recursive: true });
  // An install's .gitignore ignores this folder, and Tailwind then ignores
  // nothing in it, node_modules included, unless a repository starts here. One
  // that leads nowhere, so that git does not answer for the install's own.
  await fs.writeFile(join(root, ".git"), "gitdir: none\n");
  const own = top.filter((name) => !shipped.has(name));
  for (const name of new Set(moves.map((move) => move.split("/")[0]!)))
    if (!moves.includes(name))
      for (const child of await fs.readdir(join(appRoot, name)).catch(() => []))
        if (!moves.includes(`${name}/${child}`)) own.push(`${name}/${child}`);
  for (const name of top) {
    if (isDotenv(name)) await linkTo(appRoot, root, name);
    else if (shipped.has(name) && !KEPT.includes(name))
      await fs.cp(join(appRoot, name), join(root, name), {
        recursive: true,
        preserveTimestamps: true,
        verbatimSymlinks: true,
        filter: (from) =>
          !own.includes(path.relative(appRoot, from).split(path.sep).join("/")),
      });
  }
  await fs.writeFile(join(root, MOVES_FILE), moves.join("\n"));

  return {
    root,
    async complete() {
      await fs.rm(join(root, ".git"));
      const built = await fs
        .stat(join(appRoot, ".next", "BUILD_ID"))
        .catch(() => null);
      await keepOldAssets(
        join(appRoot, ".next", "static"),
        join(root, ".next", "static"),
        built?.mtimeMs ?? Date.now(),
      );
      for (const name of WRITTEN_LATER)
        await fs.mkdir(join(appRoot, name), { recursive: true });
      for (const name of [...own, ...WRITTEN_LATER])
        if (!PROTECTED_NAMES.includes(name) && name !== ".cache")
          await linkTo(appRoot, root, name);
    },
    swap,
  };
}

async function sizeOf(dir: string): Promise<number> {
  const entries = await fs
    .readdir(dir, { withFileTypes: true })
    .catch(() => []);
  let total = 0;
  for (const entry of entries) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) total += await sizeOf(file);
    else if (entry.isFile()) total += (await fs.lstat(file)).size;
  }
  return total;
}

/** Links `name` into the stage, unless it has its own or there is none. */
async function linkTo(from: string, stage: string, name: string) {
  await fs.access(join(from, name)).then(
    () =>
      fs
        .symlink(join(from, name), join(stage, name))
        .catch((err: NodeJS.ErrnoException) => {
          if (err.code !== "EEXIST") throw err;
        }),
    () => {},
  );
}

/**
 * The paths that go home afterwards. public/ is listed by what the releases
 * have in it, because the rest is the operator's own and never moves.
 */
async function movesFor(
  roots: string[],
  shipped: ReadonlySet<string>,
): Promise<string[]> {
  const moves = new Set(BUILT);
  for (const name of shipped) {
    if (isDotenv(name) || KEPT.includes(name)) continue;
    if (!KEPT.some((kept) => kept.startsWith(`${name}/`))) {
      moves.add(name);
      continue;
    }
    for (const root of roots)
      for (const child of await fs.readdir(join(root, name)).catch(() => []))
        if (!KEPT.includes(`${name}/${child}`)) moves.add(`${name}/${child}`);
  }
  return [...moves];
}

/**
 * A page opened before the update asks for the old build's scripts when the
 * visitor clicks on. Their names carry a hash, so they never collide.
 */
async function keepOldAssets(
  from: string,
  to: string,
  builtAt: number,
): Promise<void> {
  const entries = await fs
    .readdir(from, { withFileTypes: true })
    .catch(() => []);
  for (const entry of entries) {
    const [old, kept] = [join(from, entry.name), join(to, entry.name)];
    if (entry.isDirectory()) await keepOldAssets(old, kept, builtAt);
    else if (builtAt - (await fs.stat(old)).mtimeMs < KEEP_OLD_ASSETS_MS) {
      if (await fs.stat(kept).catch(() => null)) continue;
      await fs.mkdir(to, { recursive: true });
      await linkTree(old, kept);
    }
  }
}

function swap(): Promise<void> {
  return new Promise((resolve, reject) => {
    const listen = (message: unknown) => {
      const reply = message as { type?: string; ok?: boolean; error?: string };
      if (reply?.type !== SWAP_RESULT) return;
      process.off("message", listen);
      if (reply.ok) resolve();
      else reject(new Error(reply.error));
    };
    process.on("message", listen);
    process.send!({ type: SWAP_REQUEST });
  });
}
