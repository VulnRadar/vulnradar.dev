import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";

const state = vi.hoisted(() => ({
  client: null as string | null,
  server: null as number | null,
}));

vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  spawn: () => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
    });
    setImmediate(() => {
      if (state.client === null)
        return child.emit("error", new Error("ENOENT"));
      child.stdout.emit("data", `pg_dump (PostgreSQL) ${state.client}\n`);
      child.emit("close", 0);
    });
    return child;
  },
}));
vi.mock("pg", () => {
  class Pool {
    async query() {
      if (state.server === null) throw new Error("connection refused");
      return { rows: [{ server_version_num: String(state.server) }] };
    }
    async end() {}
  }
  return { default: { Pool }, Pool };
});

import { chooseDumper } from "../../scripts/backup-db.mjs";

/**
 * pg_dump refuses a server newer than itself, so an image pinned to the
 * version compose runs would end backups for anyone on a newer managed
 * database unless the built-in dumper takes over.
 */
describe("chooseDumper", () => {
  beforeEach(() => {
    state.client = "16.16";
    state.server = 160016;
  });

  it.each([
    ["the same major", "16.16", 160016, true],
    ["an older server", "18.7", 160016, true],
    ["a newer server", "16.16", 180007, false],
    ["no pg_dump", null, 160016, false],
    ["a server that does not answer", "16.16", null, true],
  ])("%s", async (_name, client, server, usePgDump) => {
    state.client = client;
    state.server = server;
    const choice = await chooseDumper("postgres://u:p@127.0.0.1:5432/db");
    expect(choice.usePgDump).toBe(usePgDump);
    expect(choice.reason === null).toBe(usePgDump);
  });
});

describe("the image's client", () => {
  it("is the major version docker-compose.yml runs", () => {
    const server = readFileSync("docker-compose.yml", "utf8").match(
      /image: postgres:(\d+)/,
    )?.[1];
    const client = readFileSync("Dockerfile", "utf8").match(
      /apk add .*postgresql(\d+)-client/,
    )?.[1];
    expect(server).toBeTruthy();
    expect(client).toBe(server);
  });
});
