/**
 * The v3 files of the permalinks that moved in 4.0. Each exports the very
 * handler the new address serves, never a copy and never a redirect: Stripe
 * and the sign-in providers expect the answer itself, and one handler means
 * every signature, state and token check is the same at both addresses.
 */
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/database/db", () => ({
  default: { query: vi.fn(), connect: vi.fn() },
  getPoolStats: vi.fn(),
}));

const MOVED: [string, string, string[]][] = [
  ["health", "health/ready", ["GET"]],
  ["webhooks/stripe", "webhooks/stripe", ["POST"]],
  ["account/unsubscribe", "account/unsubscribe", ["GET", "POST"]],
  ["auth/discord/callback", "auth/discord/callback", ["GET"]],
  ["auth/oauth/[provider]/callback", "auth/oauth/[provider]/callback", ["GET"]],
  ["auth/staff-oidc/callback", "auth/staff-oidc/callback", ["GET"]],
  ["whoami-ip", "whoami-ip", ["GET"]],
  ["avatar/[userId]", "avatar/[userId]", ["GET"]],
  ["badge/[token]", "badge/[token]", ["GET"]],
];

describe.each(MOVED)("app/api/v3/%s", (from, to, methods) => {
  it(`serves ${methods.join(" and ")} with the handler of app/api/${to}`, async () => {
    const before = (await import(`@/app/api/v3/${from}/route`)) as Record<
      string,
      unknown
    >;
    const after = (await import(`@/app/api/${to}/route`)) as Record<
      string,
      unknown
    >;
    for (const method of methods) {
      expect(after[method], method).toBeTypeOf("function");
      expect(before[method], method).toBe(after[method]);
    }
  });

  it("holds no code of its own", () => {
    const source = readFileSync(
      join(process.cwd(), "app", "api", "v3", from, "route.ts"),
      "utf8",
    );
    const code = source
      .split("\n")
      .filter((line) => line.trim() && !line.trim().startsWith("//"));
    expect(code.every((line) => /^export (\{|const )/.test(line))).toBe(true);
  });
});
