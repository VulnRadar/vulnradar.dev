import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { rootCertificates } from "node:tls";
import pg from "pg";
import {
  buildConnectionString,
  createPool,
  parseDbUrl,
  pgPoolOptions,
  pgToolConnection,
} from "../../../scripts/_lib/_lib.db.mjs";
import { listDatabases } from "../../../scripts/_lib/_lib.target.mjs";

/**
 * Every script connection goes through the app's TLS rule.
 *
 * Before this, createPool passed no `ssl` at all and buildConnectionString
 * threw the query string away, so with DATABASE_SSL=true a migration, a backup
 * or a repair ran in plaintext against a database the app itself would only
 * reach over verified TLS.
 */

const CA = "-----BEGIN CERTIFICATE-----test-----END CERTIFICATE-----";
const URL_WITH_TLS =
  "postgresql://user:s3cret@db.example.test:5432/app?sslmode=require";
const SAVED = { ...process.env };

beforeEach(() => {
  delete process.env.DATABASE_SSL;
  delete process.env.DATABASE_SSL_CA;
  delete process.env.PGSSLMODE;
  process.env.DATABASE_URL =
    "postgresql://user:s3cret@db.example.test:5432/app";
});

afterEach(() => {
  process.env = { ...SAVED };
  vi.restoreAllMocks();
});

function useTls() {
  process.env.DATABASE_SSL = "true";
  process.env.DATABASE_SSL_CA = CA;
}

describe("createPool", () => {
  it("applies DATABASE_SSL and DATABASE_SSL_CA", () => {
    useTls();
    expect(createPool().options.ssl).toEqual({
      rejectUnauthorized: true,
      ca: CA,
    });
  });

  it("takes sslmode out of the URL so it cannot erase that config", () => {
    useTls();
    process.env.DATABASE_URL = URL_WITH_TLS;
    expect(createPool().options.connectionString).toBe(
      "postgresql://user:s3cret@db.example.test:5432/app",
    );
  });

  it("sets no ssl key when TLS is off, so PGSSLMODE still applies as it does for pg_dump", () => {
    expect("ssl" in createPool().options).toBe(false);
  });

  it("keeps its timeouts", () => {
    expect(createPool().options).toMatchObject({
      connectionTimeoutMillis: 10000,
      statement_timeout: 30000,
    });
  });
});

describe("every connection a script opens", () => {
  it("goes through pgPoolOptions, so a new pool cannot skip the TLS rule", () => {
    const scriptsDir = resolve(import.meta.dirname, "../../../scripts");
    const files = readdirSync(scriptsDir, { recursive: true, encoding: "utf8" })
      .filter((name) => /\.(mjs|ts)$/.test(name))
      .map((name) => join(scriptsDir, name));

    const openers: { file: string; firstOption: string }[] = [];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      for (const match of source.matchAll(
        /new (?:pg\.)?(?:Pool|Client)\(\s*(?:\{\s*)?(\S+)/g,
      )) {
        openers.push({ file, firstOption: match[1] });
      }
    }

    // createPool, listDatabases, db:create's two and the backup dumper.
    expect(openers.length).toBeGreaterThanOrEqual(5);
    expect(
      openers.filter((o) => !o.firstOption.startsWith("...pgPoolOptions(")),
    ).toEqual([]);
  });
});

/**
 * DATABASE_SSL_REQUIRED used to govern register() alone, so db:migrate,
 * db:backup and the maintenance scripts sent the password to a remote
 * database in plaintext with neither the boot's warning nor its refusal.
 */
describe("the database TLS opt-in", () => {
  const TLS_WARNING =
    /DATABASE_URL points at a database across the network and the connection is not encrypted/;
  let remote = 0;

  function remoteUrl() {
    remote += 1;
    return `postgresql://user:s3cret@db${remote}.example.test:5432/app`;
  }

  function printed(spy: { mock: { calls: unknown[][] } }) {
    return spy.mock.calls.map((call) => String(call[0])).join("\n");
  }

  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "production");
    delete process.env.DATABASE_SSL_REQUIRED;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("warns in production for a remote host without TLS, once, and still connects", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    process.env.DATABASE_URL = remoteUrl();
    expect(createPool()).toBeInstanceOf(pg.Pool);
    createPool();
    expect(printed(log)).toMatch(TLS_WARNING);
    expect(
      log.mock.calls.filter((c) => TLS_WARNING.test(String(c[0]))),
    ).toHaveLength(1);
    expect(printed(log)).not.toContain("s3cret");
  });

  it("checks the connection string it is given, not only DATABASE_URL", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    process.env.DATABASE_URL = "postgresql://u:p@localhost:5432/app";
    pgPoolOptions(remoteUrl());
    expect(printed(log)).toMatch(TLS_WARNING);
  });

  it("refuses with DATABASE_SSL_REQUIRED=true before any pool is built", async () => {
    process.env.DATABASE_SSL_REQUIRED = "true";
    process.env.DATABASE_URL = remoteUrl();
    const built = vi.spyOn(pg, "Pool");
    expect(() => createPool()).toThrow(TLS_WARNING);
    expect(built).not.toHaveBeenCalled();
    await expect(pgToolConnection(remoteUrl())).rejects.toThrow(TLS_WARNING);
  });

  // The boot refuses these spellings in lib/config/env.ts before its TLS
  // check runs. Nothing validates the scripts' environment that way, and the
  // check reads the literal "true", so each of these used to warn and connect.
  it.each(["TRUE", "1", "yes", "true "])(
    "refuses DATABASE_SSL_REQUIRED=%j rather than reading it as unset",
    async (value) => {
      process.env.DATABASE_SSL_REQUIRED = value;
      process.env.DATABASE_URL = remoteUrl();
      const built = vi.spyOn(pg, "Pool");
      expect(() => createPool()).toThrow(/DATABASE_SSL_REQUIRED must be/);
      expect(built).not.toHaveBeenCalled();
      await expect(pgToolConnection(remoteUrl())).rejects.toThrow(
        /DATABASE_SSL_REQUIRED must be/,
      );
    },
  );

  it.each(["", "false"])(
    "reads DATABASE_SSL_REQUIRED=%j as no refusal, as the boot does",
    (value) => {
      vi.spyOn(console, "log").mockImplementation(() => {});
      process.env.DATABASE_SSL_REQUIRED = value;
      process.env.DATABASE_URL = remoteUrl();
      expect(() => createPool()).not.toThrow();
    },
  );

  it("refuses for a remote host listed through the target picker", async () => {
    process.env.DATABASE_SSL_REQUIRED = "true";
    const built = vi.spyOn(pg, "Pool");
    await expect(listDatabases(parseDbUrl(remoteUrl()))).rejects.toThrow(
      TLS_WARNING,
    );
    expect(built).not.toHaveBeenCalled();
  });

  it.each([
    "postgresql://user:s3cret@localhost:5432/app",
    "postgresql://user:s3cret@127.0.0.1:5432/app",
    "postgresql://user:s3cret@postgres:5432/app",
    "postgresql://user:s3cret@localhost/app?host=/var/run/postgresql",
  ])("exempts a local host exactly as at boot (%s)", async (url) => {
    process.env.DATABASE_SSL_REQUIRED = "true";
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    process.env.DATABASE_URL = url;
    expect(() => createPool()).not.toThrow();
    const { cleanup } = await pgToolConnection(url);
    await cleanup();
    expect(printed(log)).not.toMatch(TLS_WARNING);
  });

  it("says nothing once the connection is encrypted", async () => {
    process.env.DATABASE_SSL_REQUIRED = "true";
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    process.env.DATABASE_URL = `${remoteUrl()}?sslmode=verify-full`;
    expect(() => createPool()).not.toThrow();
    useTls();
    process.env.DATABASE_URL = remoteUrl();
    expect(() => createPool()).not.toThrow();
    expect(printed(log)).not.toMatch(TLS_WARNING);
  });

  it.each([undefined, "development", "test"])(
    "refuses under DATABASE_SSL_REQUIRED=true whatever NODE_ENV is (%s)",
    async (nodeEnv) => {
      if (nodeEnv) vi.stubEnv("NODE_ENV", nodeEnv);
      else delete (process.env as Record<string, string | undefined>).NODE_ENV;
      process.env.DATABASE_SSL_REQUIRED = "true";
      process.env.DATABASE_URL = remoteUrl();
      const built = vi.spyOn(pg, "Pool");
      expect(() => createPool()).toThrow(TLS_WARNING);
      expect(built).not.toHaveBeenCalled();
      await expect(pgToolConnection(remoteUrl())).rejects.toThrow(TLS_WARNING);
    },
  );

  it("only warns in production when DATABASE_SSL_REQUIRED is not set", () => {
    vi.stubEnv("NODE_ENV", "development");
    delete process.env.DATABASE_SSL_REQUIRED;
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    process.env.DATABASE_URL = remoteUrl();
    expect(() => createPool()).not.toThrow();
    expect(printed(log)).not.toMatch(TLS_WARNING);
  });
});

describe("pgPoolOptions", () => {
  it("uses the connection string it is given, not DATABASE_URL", () => {
    expect(
      pgPoolOptions("postgresql://a:b@other.test:5432/other").connectionString,
    ).toBe("postgresql://a:b@other.test:5432/other");
  });
});

describe("listDatabases", () => {
  it("connects under the same rule", async () => {
    useTls();
    const built: Record<string, unknown>[] = [];
    vi.spyOn(pg, "Pool").mockImplementation(function FakePool(
      options: Record<string, unknown>,
    ) {
      built.push(options);
      return {
        query: async () => ({ rows: [] }),
        end: async () => {},
      };
    } as never);
    await listDatabases(parseDbUrl(URL_WITH_TLS));
    expect(built[0].ssl).toEqual({ rejectUnauthorized: true, ca: CA });
    expect(built[0].connectionString).not.toContain("sslmode");
  });
});

describe("buildConnectionString", () => {
  it("keeps the original query string", () => {
    const parsed = parseDbUrl(`${URL_WITH_TLS}&application_name=vr`);
    expect(buildConnectionString(parsed, "other")).toBe(
      "postgresql://user:s3cret@db.example.test:5432/other?sslmode=require&application_name=vr",
    );
  });

  it("changes only the database when the role and the database share a name", () => {
    const parsed = parseDbUrl(
      "postgresql://vulnradar:pw@postgres:5432/vulnradar",
    );
    expect(buildConnectionString(parsed, "vulnradar_v3")).toBe(
      "postgresql://vulnradar:pw@postgres:5432/vulnradar_v3",
    );
  });

  it("defaults to the parsed database and port", () => {
    expect(buildConnectionString(parseDbUrl("postgres://u:p@h/db?a=1"))).toBe(
      "postgresql://u:p@h:5432/db?a=1",
    );
  });

  it("leaves an already-encoded password encoded", () => {
    const parsed = parseDbUrl("postgresql://u:p%40ss%2Fw@h:5432/db");
    expect(buildConnectionString(parsed, "x")).toBe(
      "postgresql://u:p%40ss%2Fw@h:5432/x",
    );
  });

  it("encodes a database name that would otherwise start a query string", () => {
    const parsed = parseDbUrl("postgresql://u:p@h:5432/db");
    expect(buildConnectionString(parsed, "a?b")).toBe(
      "postgresql://u:p@h:5432/a%3Fb",
    );
  });
});

describe("pgToolConnection", () => {
  it("adds nothing when TLS is off and leaves the URL's own sslmode in place", async () => {
    const { connArg, env, cleanup } = await pgToolConnection(URL_WITH_TLS);
    expect(connArg).toBe(
      "postgresql://user@db.example.test:5432/app?sslmode=require",
    );
    expect(env.PGPASSWORD).toBe("s3cret");
    expect(env.PGSSLMODE).toBeUndefined();
    expect(env.PGSSLROOTCERT).toBeUndefined();
    await cleanup();
  });

  it("verifies against the CA from a temp file, and removes it afterwards", async () => {
    useTls();
    const { connArg, env, cleanup } = await pgToolConnection(URL_WITH_TLS);
    // libpq lets a URL parameter beat the environment, so it has to go.
    expect(connArg).toBe("postgresql://user@db.example.test:5432/app");
    expect(env.PGSSLMODE).toBe("verify-full");
    expect(readFileSync(env.PGSSLROOTCERT as string, "utf8")).toBe(CA);
    await cleanup();
    expect(existsSync(env.PGSSLROOTCERT as string)).toBe(false);
  });

  it("hands libpq the rest of the query string with its encoding intact", async () => {
    useTls();
    const { connArg, cleanup } = await pgToolConnection(
      `${URL_WITH_TLS}&options=-c%20search_path%3Dapp`,
    );
    expect(connArg).toBe(
      "postgresql://user@db.example.test:5432/app?options=-c%20search_path%3Dapp",
    );
    await cleanup();
  });

  it("falls back to the roots Node trusts when no CA is set", async () => {
    process.env.DATABASE_SSL = "true";
    const { env, cleanup } = await pgToolConnection(URL_WITH_TLS);
    const pem = readFileSync(env.PGSSLROOTCERT as string, "utf8");
    expect(pem).toContain(rootCertificates[0]);
    await cleanup();
  });

  it("leaves the caller's environment object alone", async () => {
    const base = {
      DATABASE_SSL: "true",
      DATABASE_SSL_CA: CA,
    } as unknown as NodeJS.ProcessEnv;
    const { cleanup } = await pgToolConnection(URL_WITH_TLS, base);
    expect(Object.keys(base)).toEqual(["DATABASE_SSL", "DATABASE_SSL_CA"]);
    await cleanup();
  });
});
