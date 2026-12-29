import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

const { announceRelease, releaseMessage } =
  await import("@/lib/changelog/announce");
const { CHANGELOG } = await import("@/lib/changelog/data");
const { APP_VERSION } = await import("@/lib/config/constants");
const { isDiscordWebhookUrl } = await import("@/lib/net/discord-webhook");

const HOOK = "https://discord.com/api/webhooks/123/abc_DEF-1";

beforeEach(() => {
  // The claim the database makes: the first ask for a version wins.
  let announced: unknown = null;
  query.mockReset().mockImplementation(async (_sql, [version]) => {
    if (announced === version) return { rows: [] };
    announced = version;
    return { rows: [{ id: 1 }] };
  });
  setting.mockReset().mockResolvedValue(HOOK);
  send.mockReset().mockResolvedValue({ ok: true, status: 204 });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("announceRelease", () => {
  it("posts this version's note once, however many processes start", async () => {
    await Promise.all([announceRelease("1.0.0"), announceRelease("1.0.0")]);
    await announceRelease("1.0.0");
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];
    expect(url).toBe(HOOK);
    const body = JSON.parse(init.body);
    const release = CHANGELOG.find((r) => r.version === APP_VERSION)!;
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(body.embeds[0].title).toContain(release.title);
    expect(body.embeds[0].url).toBe("https://scanner.example.com/changelog");
    expect(body.embeds[0].description).toContain(release.changes[0].label);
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
    setting.mockResolvedValue("");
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

describe("releaseMessage", () => {
  it("stays inside Discord's limits and says how much was left out", () => {
    const change = { ...CHANGELOG[0].changes[0], label: "x".repeat(90) };
    const [embed] = releaseMessage(
      {
        ...CHANGELOG[0],
        title: "t".repeat(400),
        summary: "s".repeat(5000),
        changes: Array(80).fill(change),
      },
      "https://scanner.example.com/changelog",
    ).embeds;
    expect(embed.title.length).toBeLessThanOrEqual(256);
    expect(embed.description.length).toBeLessThanOrEqual(4096);
    const listed = embed.description.match(/^- x/gm)!.length;
    expect(embed.description).toMatch(new RegExp(`and ${80 - listed} more$`));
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
