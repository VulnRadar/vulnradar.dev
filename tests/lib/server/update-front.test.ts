// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, promises as fs } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  ACTIVE_FILE,
  MOVES_FILE,
  STAGE_DIR,
  SWAP_REQUEST,
  SWAP_RESULT,
  moveHome,
  swapsItself,
} from "@/lib/server/update-front.mjs";

/**
 * The real thing with a small app in place of Next: a front process, the app
 * as its cluster worker, and an update asked for over HTTP.
 */
const app = (version: string, start = "") => `
import http from "node:http";
import { existsSync } from "node:fs";
${start}
let result = null;
process.on("message", (m) => { if (m.type === "${SWAP_RESULT}") result = m; });
const server = http.createServer((req, res) => {
  if (req.url === "/swap") process.send({ type: "${SWAP_REQUEST}" });
  if (req.url === "/crash") process.exit(7);
  res.setHeader("connection", "close");
  res.end(JSON.stringify({ version: "${version}", cwd: process.cwd(), result }));
});
process.on("SIGTERM", () => { server.close(() => process.exit(0)); });
server.listen(Number(process.env.PORT), "127.0.0.1");
`;

let root: string;
let port: number;
let front: ChildProcess;
let output = "";

const ask = async (url = "/") => {
  const res = await fetch(`http://127.0.0.1:${port}${url}`);
  return (await res.json()) as {
    version: string;
    cwd: string;
    result: { ok: boolean; error?: string } | null;
  };
};

async function until<T>(check: () => Promise<T | false> | T | false) {
  for (let i = 0; i < 300; i++) {
    const value = await Promise.resolve()
      .then(check)
      .catch(() => false as const);
    if (value) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`It never happened. Output:\n${output}`);
}

async function write(file: string, content: string) {
  await fs.mkdir(path.dirname(path.join(root, file)), { recursive: true });
  await fs.writeFile(path.join(root, file), content);
}

function startFront() {
  output = "";
  front = spawn(process.execPath, [path.join(root, "front.mjs")], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
  });
  for (const stream of [front.stdout!, front.stderr!])
    stream.on("data", (chunk) => (output += chunk));
  return new Promise<void>((resolve, reject) => {
    front.once("error", reject);
    front.once("spawn", () => resolve());
  });
}

const stage = (file: string) => path.join(STAGE_DIR, file);

beforeEach(async () => {
  root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "vr-front-")),
  );
  port = await new Promise<number>((resolve) => {
    const probe = createServer().listen(0, "127.0.0.1", () => {
      const address = probe.address() as { port: number };
      probe.close(() => resolve(address.port));
    });
  });
  const front = pathToFileURL(path.resolve("lib/server/update-front.mjs"));
  await write(
    "front.mjs",
    `import { runFront } from "${front.href}";
await runFront(${JSON.stringify(root)}, { startLimitMs: 10000, stopLimitMs: 5000, lastWordsMs: 300 });`,
  );
  await write("server.mjs", app("1"));
  await write("lib/gone.txt", "only in 1");
  await write("data/mine.txt", "the operator's");
  await write("dropped.txt", "only in 1");
});

/** What an update leaves for the front once its build is done. */
async function prepareUpdate(start = "") {
  await write(stage("server.mjs"), app("2", start));
  await write(stage("lib/new.txt"), "only in 2");
  await write(
    stage(MOVES_FILE),
    ["server.mjs", "lib", "dropped.txt"].join("\n"),
  );
}

afterEach(async () => {
  if (front && front.exitCode === null) {
    front.kill("SIGKILL");
    await new Promise((resolve) => front.once("exit", resolve));
  }
  await fs.rm(root, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
});

describe("an update that swaps itself in", () => {
  it("answers every request while it happens, and ends in the install folder", async () => {
    await startFront();
    expect((await until(() => ask())).version).toBe("1");
    await prepareUpdate();

    const seen = new Set<string>();
    let failed = 0;
    let asking = true;
    const visitors = (async () => {
      while (asking)
        await ask().then(
          (a) => seen.add(a.version),
          () => failed++,
        );
    })();

    await ask("/swap");
    await until(() => output.includes("Update finished"));
    asking = false;
    await visitors;

    expect(failed).toBe(0);
    expect([...seen].sort()).toEqual(["1", "2"]);
    expect(await ask()).toMatchObject({ version: "2", cwd: root });
    expect(existsSync(path.join(root, "lib/new.txt"))).toBe(true);
    expect(existsSync(path.join(root, "lib/gone.txt"))).toBe(false);
    expect(existsSync(path.join(root, "dropped.txt"))).toBe(false);
    expect(await fs.readFile(path.join(root, "data/mine.txt"), "utf8")).toBe(
      "the operator's",
    );
    expect(existsSync(path.join(root, STAGE_DIR))).toBe(false);
  }, 30_000);

  it("leaves the old version alone when the new one does not start, and says why", async () => {
    await startFront();
    await until(() => ask());
    await prepareUpdate("process.exit(3);");
    await ask("/swap");
    const { result } = await until(async () => {
      const answer = await ask();
      return answer.result && answer;
    });
    expect(result).toEqual({
      type: SWAP_RESULT,
      ok: false,
      error: "it stopped (3)",
    });
    expect(await ask()).toMatchObject({ version: "1", cwd: root });
    expect(existsSync(path.join(root, ACTIVE_FILE))).toBe(false);
    expect(existsSync(path.join(root, "lib/gone.txt"))).toBe(true);
  }, 30_000);

  it("finishes an update that a restart interrupted", async () => {
    await prepareUpdate();
    await write(ACTIVE_FILE, "");
    await startFront();
    await until(() => output.includes("Update finished"));
    expect(await ask()).toMatchObject({ version: "2", cwd: root });
  }, 30_000);

  it("starts the install folder when the interrupted copy is no good", async () => {
    await prepareUpdate("process.exit(3);");
    await write(ACTIVE_FILE, "");
    await startFront();
    expect(await until(() => ask())).toMatchObject({ version: "1", cwd: root });
  }, 30_000);

  it("deletes the copy of an update that was stopped before the switch", async () => {
    await prepareUpdate();
    await startFront();
    expect((await until(() => ask())).version).toBe("1");
    expect(existsSync(path.join(root, STAGE_DIR))).toBe(false);
  }, 30_000);

  it("ends with the app's own exit code when the app crashes", async () => {
    await startFront();
    await until(() => ask());
    const ended = new Promise((resolve) => front.once("exit", resolve));
    await ask("/crash").catch(() => {});
    expect(await ended).toBe(7);
  }, 30_000);
});

describe("moveHome", () => {
  beforeEach(() => prepareUpdate());

  it("puts everything back when one path cannot be moved", async () => {
    const rename = fs.rename.bind(fs);
    const spy = vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (String(to) === path.join(root, "lib")) {
        spy.mockImplementation(rename);
        throw new Error("EACCES");
      }
      return rename(from, to);
    });
    await expect(moveHome(root)).rejects.toThrow("EACCES");
    spy.mockRestore();
    expect(await fs.readFile(path.join(root, "server.mjs"), "utf8")).toBe(
      app("1"),
    );
    expect(existsSync(path.join(root, "lib/gone.txt"))).toBe(true);
    expect(existsSync(path.join(root, "lib/new.txt"))).toBe(false);
    expect(existsSync(path.join(root, "dropped.txt"))).toBe(true);
    await moveHome(root);
    expect(existsSync(path.join(root, "lib/new.txt"))).toBe(true);
  });

  it("moves what a start needs last", async () => {
    await write(stage(MOVES_FILE), ["server.mjs", "lib", "app"].join("\n"));
    await write(stage("app/page.txt"), "2");
    const spy = vi.spyOn(fs, "rename");
    await moveHome(root);
    const home = spy.mock.calls.map(([, to]) =>
      path.relative(root, String(to)),
    );
    spy.mockRestore();
    expect(home.filter((to) => !to.startsWith(".cache"))).toEqual([
      "app",
      "server.mjs",
      "lib",
    ]);
  });

  it("can run again after it was interrupted", async () => {
    await moveHome(root);
    await moveHome(root);
    expect(existsSync(path.join(root, "lib/new.txt"))).toBe(true);
    expect(existsSync(path.join(root, "dropped.txt"))).toBe(false);
  });

  it("refuses a path outside the install folder before it moves anything", async () => {
    await write(stage(MOVES_FILE), ["lib", "../elsewhere"].join("\n"));
    await expect(moveHome(root)).rejects.toThrow("outside the install folder");
    expect(existsSync(path.join(root, "lib/gone.txt"))).toBe(true);
  });
});

it("runs the app directly where an update replaces the whole image", () => {
  expect(swapsItself({})).toBe(true);
  expect(swapsItself({ VULNRADAR_UPDATER_DISABLED: "true" })).toBe(false);
  expect(swapsItself({ VERCEL: "1" })).toBe(false);
});
