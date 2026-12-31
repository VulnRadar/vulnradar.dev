import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Change, Release } from "@/lib/changelog/data";

const setting = vi.hoisted(() => vi.fn());
const query = vi.hoisted(() => vi.fn());
const send = vi.hoisted(() => vi.fn());

vi.mock("@/lib/config/runtime-config", () => ({ getSetting: setting }));
vi.mock("@/lib/config/server-app-url", () => ({
  serverAppUrl: async () => "https://scanner.example.com",
}));
vi.mock("@/lib/database/db", () => ({ default: { query } }));
vi.mock("@/lib/scanner/safe-fetch", () => ({
  safeFetch: send,
  validateScanTarget: async () => ({ safe: true }),
}));

const { announceRelease, releaseEmbed, releaseMessages } =
  await import("@/lib/changelog/announce");
const { CHANGELOG } = await import("@/lib/changelog/data");
const { APP_VERSION } = await import("@/lib/config/constants");
const { isDiscordWebhookUrl } = await import("@/lib/net/discord-webhook");

const HOOK = "https://discord.com/api/webhooks/123/abc_DEF-1";

let announced: string | null;
let settings: Record<string, string>;
const posted = () => send.mock.calls.map(([, init]) => JSON.parse(init.body));
const postedVersions = () =>
  posted().flatMap((body) =>
    body.embeds.map((e: { title: string }) => e.title.split(/[ :]/)[1]),
  );

beforeEach(() => {
  // The claim the database makes: the first ask for a version wins.
  announced = null;
  query.mockReset().mockImplementation(async (_sql, [version]) => {
    if (announced === version) return { rows: [] };
    const before = announced;
    announced = version;
    return { rows: [{ before }] };
  });
  settings = {
    DISCORD_CHANGELOG_WEBHOOK_URL: HOOK,
    DISCORD_CHANGELOG_PING: "",
  };
  setting.mockReset().mockImplementation(async (key) => settings[key]);
  send.mockReset().mockResolvedValue({ ok: true, status: 204 });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("announceRelease", () => {
  it("posts this version's note once, however many processes start", async () => {
    const last = CHANGELOG[1].version;
    await Promise.all([announceRelease(last), announceRelease(last)]);
    await announceRelease(last);
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    expect(url).toBe(HOOK);
    const body = JSON.parse(init.body);
    const release = CHANGELOG.find((r) => r.version === APP_VERSION)!;
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.content).toBeUndefined();
    expect(body.embeds).toHaveLength(1);
    expect(body.embeds[0].title).toContain(release.title);
    expect(body.embeds[0].url).toBe(
      `https://scanner.example.com/changelog/${APP_VERSION}`,
    );
    expect(body.embeds[0].description).toContain(release.changes[0].label);
  });

  it("posts the versions the update skipped too, oldest first", async () => {
    await announceRelease(CHANGELOG[4].version);
    expect(postedVersions()).toEqual(
      [3, 2, 1, 0].map((i) => CHANGELOG[i].version),
    );
  });

  it("does not post again what was announced before going back", async () => {
    announced = CHANGELOG[2].version;
    await announceRelease(CHANGELOG[4].version);
    expect(postedVersions()).toEqual([1, 0].map((i) => CHANGELOG[i].version));
  });

  it("pings the role from the setting", async () => {
    settings.DISCORD_CHANGELOG_PING = "123456789012345678";
    await announceRelease(CHANGELOG[1].version);
    expect(posted()[0].content).toBe("<@&123456789012345678>");
  });

  it.each([
    ["the same version", APP_VERSION],
    ["a downgrade", "999.0.0"],
  ])("posts nothing after %s", async (_name, previous) => {
    await announceRelease(previous);
    expect(send).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });

  it("is off until the address is set, and does not use up the version", async () => {
    settings.DISCORD_CHANGELOG_WEBHOOK_URL = "";
    await announceRelease("1.0.0");
    expect(query).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("only logs when Discord refuses", async () => {
    send.mockResolvedValue({ ok: false, status: 400 });
    await expect(announceRelease("1.0.0")).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      "abc_DEF",
    );
  });
});

const URL = "https://scanner.example.com/changelog";
const change = CHANGELOG[0].changes[0];
const release = (version: string, over: Partial<Release> = {}): Release => ({
  version,
  date: "December 30, 2026",
  title: "Title",
  highlights: false,
  changes: [change],
  ...over,
});

describe("releaseEmbed", () => {
  it("stays inside Discord's limits and says how much was left out", () => {
    const embed = releaseEmbed(
      release("1.0.0", {
        title: "t".repeat(400),
        summary: "s".repeat(5000),
        changes: Array(80).fill({ ...change, label: "x".repeat(90) }),
      }),
      URL,
    );
    expect(embed.title.length).toBeLessThanOrEqual(256);
    expect(embed.description.length).toBeLessThanOrEqual(4096);
    const listed = embed.description.match(/^- x/gm)!.length;
    expect(embed.description).toMatch(new RegExp(`and ${80 - listed} more$`));
  });

  it("has the colour most of its changes have", () => {
    const color = (...categories: Change["category"][]) =>
      releaseEmbed(
        release("1.0.0", {
          changes: categories.map((category) => ({ ...change, category })),
        }),
        URL,
      ).color;
    expect(color("fixed", "added", "added")).toBe(0x22c55e);
    expect(color("added", "fixed", "fixed")).toBe(0xf59e0b);
    expect(color("security")).toBe(0xef4444);
    expect(color("improved", "engine", "added")).toBe(0x60a5fa);
    expect(color()).toBe(0x60a5fa);
  });

  it("gives every release a colour", () => {
    for (const r of CHANGELOG) {
      expect(releaseEmbed(r, URL).color, r.version).toBeGreaterThan(0);
    }
  });
});

describe("releaseMessages", () => {
  it("splits what one Discord message cannot hold, and pings once", () => {
    const releases = ["1.0.3", "1.0.2", "1.0.1"].map((v) =>
      release(v, {
        changes: Array(30).fill({ ...change, label: "x".repeat(90) }),
      }),
    );
    const messages = releaseMessages(releases, URL, "everyone");
    expect(messages.length).toBeGreaterThan(1);
    expect(messages.flatMap((m) => m.embeds)).toHaveLength(3);
    for (const { embeds } of messages) {
      const chars = embeds.map((e) => e.title.length + e.description.length);
      expect(chars.reduce((a, b) => a + b)).toBeLessThanOrEqual(6000);
    }
    expect(messages[0].content).toBe("@everyone");
    expect(messages[0].allowed_mentions).toEqual({ parse: ["everyone"] });
    for (const later of messages.slice(1)) {
      expect(later.content).toBeUndefined();
      expect(later.allowed_mentions).toEqual({ parse: [] });
    }
  });

  it("lets a role ping reach that role only", () => {
    const [message] = releaseMessages([release("1.0.0")], URL, "42");
    expect(message.allowed_mentions).toEqual({ parse: [], roles: ["42"] });
  });

  it("posts the newest 10 and says how many more there were", () => {
    const releases = Array.from({ length: 13 }, (_, i) =>
      release(`1.0.${13 - i}`),
    );
    const messages = releaseMessages(releases, URL);
    expect(messages).toHaveLength(1);
    expect(messages[0].embeds).toHaveLength(10);
    // Discord may join embeds that share an address.
    expect(new Set(messages[0].embeds.map((e) => e.url)).size).toBe(10);
    expect(messages[0].embeds[0].title).toContain("1.0.4");
    expect(messages[0].content).toContain("3 older versions");
    expect(messages[0].allowed_mentions).toEqual({ parse: [] });
  });
});

describe("isDiscordWebhookUrl", () => {
  it("takes a Discord webhook address and nothing else", () => {
    expect(isDiscordWebhookUrl(HOOK)).toBe(true);
    expect(
      isDiscordWebhookUrl("https://discord.com/api/v10/webhooks/1/a"),
    ).toBe(true);
    for (const url of [
      "",
      "http://discord.com/api/webhooks/1/a",
      "https://discord.com.evil.example/api/webhooks/1/a",
      "https://evil.example/api/webhooks/1/a",
      "https://discord.com/channels/1/2",
      "https://discord.com/api/webhooks/1",
    ]) {
      expect(isDiscordWebhookUrl(url), url).toBe(false);
    }
  });
});
