import { describe, it, expect, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  API,
  STAFF_ROLES,
  STAFF_ROLE_HIERARCHY,
  STAFF_ROLE_LABELS,
  ROLE_BADGE_STYLES,
  SOCIAL_LINKS,
  SOCIAL_PLATFORM_IDS,
  SOCIAL_PROFILE_URLS,
  type SocialPlatformId,
  COMMON_PORT_COUNT,
} from "@/lib/config/client-constants";
import { FROZEN } from "@/lib/api/frozen-paths";
import { REPO_ROOT, routeFile } from "../../_helpers/api-routes";
import {
  CONFIG_DISCORD_INVITE_URL,
  CONFIG_SOCIAL_BLUESKY_URL,
  CONFIG_SOCIAL_INSTAGRAM_URL,
  CONFIG_SOCIAL_LINKEDIN_URL,
  CONFIG_SOCIAL_MASTODON_URL,
  CONFIG_SOCIAL_REDDIT_URL,
  CONFIG_SOCIAL_RSS_URL,
  CONFIG_SOCIAL_TIKTOK_URL,
  CONFIG_SOCIAL_X_URL,
  CONFIG_SOCIAL_YOUTUBE_URL,
} from "@/lib/config/config-values";

/**
 * Focused regression coverage for the super_admin role tier added to the
 * staff role model. The full hierarchy/permission *behavior* is exercised
 * where it's actually consumed (tests/lib/auth/authorization.test.ts,
 * tests/lib/auth/permissions-client.test.ts, and the admin route suites);
 * this file only pins the raw data these all read from, so a future edit
 * that reorders or removes super_admin fails loudly here first.
 */
describe("STAFF_ROLES / STAFF_ROLE_HIERARCHY (super_admin tier)", () => {
  it("exposes SUPER_ADMIN as 'super_admin'", () => {
    expect(STAFF_ROLES.SUPER_ADMIN).toBe("super_admin");
  });

  it("places super_admin strictly above admin, which is above every other role", () => {
    expect(STAFF_ROLE_HIERARCHY.super_admin).toBeGreaterThan(
      STAFF_ROLE_HIERARCHY.admin,
    );
    expect(STAFF_ROLE_HIERARCHY.admin).toBeGreaterThan(
      STAFF_ROLE_HIERARCHY.moderator,
    );
    expect(STAFF_ROLE_HIERARCHY.moderator).toBeGreaterThan(
      STAFF_ROLE_HIERARCHY.support,
    );
    expect(STAFF_ROLE_HIERARCHY.support).toBeGreaterThan(
      STAFF_ROLE_HIERARCHY.user,
    );
  });

  it("gives super_admin its own label distinct from admin's", () => {
    expect(STAFF_ROLE_LABELS.super_admin).toBe("Super Admin");
    expect(STAFF_ROLE_LABELS.super_admin).not.toBe(STAFF_ROLE_LABELS.admin);
  });

  it("gives super_admin its own badge style, not a reuse of admin's", () => {
    expect(ROLE_BADGE_STYLES.super_admin).toBeTruthy();
    expect(ROLE_BADGE_STYLES.super_admin).not.toBe(ROLE_BADGE_STYLES.admin);
  });

  // One shade cannot be read on both themes: a 500 on its own tint was as low
  // as 2.3:1 on the light card and 3.6:1 on the dark one.
  it("gives every palette colour a dark shade for light and a light one for dark, both safelisted", () => {
    const css = fs.readFileSync(
      path.join(REPO_ROOT, "app/globals.css"),
      "utf8",
    );
    for (const [role, classes] of Object.entries(ROLE_BADGE_STYLES)) {
      const color = /(?:^| )bg-([a-z]+)-500\/10/.exec(classes)?.[1];
      if (!color) continue;
      const text = `text-${color}-800 dark:text-${color}-400`;
      expect(classes, role).toContain(text);
      expect(css, role).toContain(text);
    }
  });
});

/**
 * The social-account registry: one list that the footer, the landing page's
 * open-source section, and the JSON-LD Organization node all read, so those
 * three cannot disagree about which accounts exist.
 *
 * The environment-stubbing tests below are real, not decorative. Next.js
 * inlines NEXT_PUBLIC_* at build time, but under Vitest these are ordinary
 * `process.env` reads at module load, so `vi.stubEnv` + `vi.resetModules` +
 * a fresh dynamic import exercises the override path a self-hoster actually
 * uses.
 */
describe("SOCIAL_LINKS / SOCIAL_PROFILE_URLS (social account registry)", () => {
  /**
   * Which shipped constant backs each platform. Note Discord: it reads the
   * pre-existing CONFIG_DISCORD_INVITE_URL rather than a CONFIG_SOCIAL_*
   * constant of its own, so one invite cannot end up in the footer while a
   * different one is published as the organisation's Discord.
   */
  const SHIPPED_URL: Record<SocialPlatformId, string> = {
    youtube: CONFIG_SOCIAL_YOUTUBE_URL,
    tiktok: CONFIG_SOCIAL_TIKTOK_URL,
    instagram: CONFIG_SOCIAL_INSTAGRAM_URL,
    x: CONFIG_SOCIAL_X_URL,
    discord: CONFIG_DISCORD_INVITE_URL,
    mastodon: CONFIG_SOCIAL_MASTODON_URL,
    bluesky: CONFIG_SOCIAL_BLUESKY_URL,
    linkedin: CONFIG_SOCIAL_LINKEDIN_URL,
    reddit: CONFIG_SOCIAL_REDDIT_URL,
    rss: CONFIG_SOCIAL_RSS_URL,
  };

  /** Every platform's environment override, in declaration order. */
  const ENV_VAR: Record<SocialPlatformId, string> = {
    youtube: "NEXT_PUBLIC_SOCIAL_YOUTUBE_URL",
    tiktok: "NEXT_PUBLIC_SOCIAL_TIKTOK_URL",
    instagram: "NEXT_PUBLIC_SOCIAL_INSTAGRAM_URL",
    x: "NEXT_PUBLIC_SOCIAL_X_URL",
    discord: "NEXT_PUBLIC_DISCORD_INVITE_URL",
    mastodon: "NEXT_PUBLIC_SOCIAL_MASTODON_URL",
    bluesky: "NEXT_PUBLIC_SOCIAL_BLUESKY_URL",
    linkedin: "NEXT_PUBLIC_SOCIAL_LINKEDIN_URL",
    reddit: "NEXT_PUBLIC_SOCIAL_REDDIT_URL",
    rss: "NEXT_PUBLIC_SOCIAL_RSS_URL",
  };

  async function reimport() {
    vi.resetModules();
    return import("@/lib/config/client-constants");
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("backs every declared platform id with exactly one shipped constant", () => {
    expect(Object.keys(SHIPPED_URL).sort()).toEqual(
      [...SOCIAL_PLATFORM_IDS].sort(),
    );
    expect(Object.keys(ENV_VAR).sort()).toEqual(
      [...SOCIAL_PLATFORM_IDS].sort(),
    );
  });

  it("renders exactly the platforms whose shipped URL is set, in declaration order", () => {
    const configured = SOCIAL_PLATFORM_IDS.filter(
      (id) => SHIPPED_URL[id] !== "",
    );

    expect(SOCIAL_LINKS.map((link) => link.id)).toEqual(configured);
    expect(SOCIAL_LINKS.map((link) => link.url)).toEqual(
      configured.map((id) => SHIPPED_URL[id]),
    );
  });

  it("omits an unconfigured platform from the links and from sameAs alike", () => {
    const unconfigured = SOCIAL_PLATFORM_IDS.filter(
      (id) => SHIPPED_URL[id] === "",
    );

    // Guards against this becoming vacuous if every platform is configured
    // one day: the point is that the list ships with real "off" entries.
    expect(unconfigured.length).toBeGreaterThan(0);
    for (const id of unconfigured) {
      expect(
        SOCIAL_LINKS.some((link) => link.id === id),
        `${id} should not render`,
      ).toBe(false);
    }
    expect(SOCIAL_PROFILE_URLS).not.toContain("");
  });

  it("gives every configured platform an absolute https URL and a label", () => {
    for (const link of SOCIAL_LINKS) {
      expect(new URL(link.url).protocol, link.id).toBe("https:");
      expect(link.url.startsWith("https://"), link.id).toBe(true);
      expect(link.label.trim(), link.id).not.toBe("");
    }
  });

  it("publishes exactly the configured profile URLs as sameAs, except the two nobody has confirmed", () => {
    // Derived from config-values, not from SOCIAL_LINKS: asserting one
    // export against the other would pass with the filter deleted.
    const expected = SOCIAL_PLATFORM_IDS.filter(
      (id) =>
        id !== "rss" &&
        id !== "tiktok" &&
        id !== "instagram" &&
        SHIPPED_URL[id] !== "",
    ).map((id) => SHIPPED_URL[id]);

    expect(SOCIAL_PROFILE_URLS).toEqual(expected);
  });

  it("ships sameAs as the YouTube, X and Discord URLs and keeps TikTok and Instagram as links", () => {
    expect(SOCIAL_PROFILE_URLS).toEqual([
      CONFIG_SOCIAL_YOUTUBE_URL,
      CONFIG_SOCIAL_X_URL,
      CONFIG_DISCORD_INVITE_URL,
    ]);
    const ids = SOCIAL_LINKS.map((link) => link.id);
    expect(ids).toContain("tiktok");
    expect(ids).toContain("instagram");
    for (const id of ["tiktok", "instagram"] as const) {
      const link = SOCIAL_LINKS.find((l) => l.id === id);
      expect(link?.identity, id).toBe(false);
      expect(SOCIAL_PROFILE_URLS, id).not.toContain(link?.url);
    }
  });

  it("publishes a TikTok or Instagram account the deployment sets itself", async () => {
    vi.stubEnv("NEXT_PUBLIC_SOCIAL_TIKTOK_URL", "https://www.tiktok.com/@fork");
    const onlyTiktok = await reimport();
    expect(onlyTiktok.SOCIAL_PROFILE_URLS).toContain(
      "https://www.tiktok.com/@fork",
    );
    expect(onlyTiktok.SOCIAL_PROFILE_URLS).not.toContain(
      CONFIG_SOCIAL_INSTAGRAM_URL,
    );

    vi.unstubAllEnvs();
    vi.stubEnv(
      "NEXT_PUBLIC_SOCIAL_INSTAGRAM_URL",
      "https://www.instagram.com/fork/",
    );
    const onlyInstagram = await reimport();
    expect(onlyInstagram.SOCIAL_PROFILE_URLS).toContain(
      "https://www.instagram.com/fork/",
    );
    expect(onlyInstagram.SOCIAL_PROFILE_URLS).not.toContain(
      CONFIG_SOCIAL_TIKTOK_URL,
    );
  });

  it("publishes a TikTok or Instagram account set by editing the CONFIG value", async () => {
    // The Docker route: those two are not build args, so an operator edits
    // config-values.ts and no env var is set.
    vi.resetModules();
    vi.doMock("@/lib/config/config-values", async (importActual) => ({
      ...(await importActual<typeof import("@/lib/config/config-values")>()),
      CONFIG_SOCIAL_TIKTOK_URL: "https://www.tiktok.com/@fork",
      CONFIG_SOCIAL_INSTAGRAM_URL: "https://www.instagram.com/fork/",
    }));
    try {
      const fresh = await import("@/lib/config/client-constants");
      expect(fresh.SOCIAL_PROFILE_URLS).toContain(
        "https://www.tiktok.com/@fork",
      );
      expect(fresh.SOCIAL_PROFILE_URLS).toContain(
        "https://www.instagram.com/fork/",
      );
    } finally {
      vi.doUnmock("@/lib/config/config-values");
    }
  });

  it("keeps a configured RSS feed out of sameAs while still rendering it", async () => {
    const feed = "https://example.test/feed.xml";
    vi.stubEnv("NEXT_PUBLIC_SOCIAL_RSS_URL", feed);

    const fresh = await reimport();

    expect(fresh.SOCIAL_LINKS.map((link) => link.id)).toContain("rss");
    expect(fresh.SOCIAL_PROFILE_URLS).not.toContain(feed);
  });

  it("lets the environment override each platform independently", async () => {
    // Also the branch coverage for all ten `env || constant` fallbacks: the
    // default import above only ever exercises the constant side.
    for (const id of SOCIAL_PLATFORM_IDS) {
      vi.stubEnv(ENV_VAR[id], `https://example.test/${id}`);
    }

    const fresh = await reimport();

    expect(fresh.SOCIAL_LINKS.map((link) => link.url)).toEqual(
      SOCIAL_PLATFORM_IDS.map((id) => `https://example.test/${id}`),
    );
    // Every platform now configured, so every one but the feed is published.
    expect(fresh.SOCIAL_PROFILE_URLS).toEqual(
      SOCIAL_PLATFORM_IDS.filter((id) => id !== "rss").map(
        (id) => `https://example.test/${id}`,
      ),
    );
  });

  it("ignores a value that is not an absolute https URL", async () => {
    for (const bad of [
      "bsky.app/profile/example.test",
      "http://bsky.app/profile/example.test",
      "javascript:alert(1)",
      "   ",
    ]) {
      vi.stubEnv("NEXT_PUBLIC_SOCIAL_BLUESKY_URL", bad);
      const fresh = await reimport();

      expect(
        fresh.SOCIAL_LINKS.some((link) => link.id === "bluesky"),
        bad,
      ).toBe(false);
      expect(fresh.SOCIAL_PROFILE_URLS, bad).not.toContain(bad);
      vi.unstubAllEnvs();
    }
  });

  it("deduplicates sameAs when two platforms point at the same URL", async () => {
    const shared = "https://example.test/one-account";
    vi.stubEnv("NEXT_PUBLIC_SOCIAL_MASTODON_URL", shared);
    vi.stubEnv("NEXT_PUBLIC_SOCIAL_BLUESKY_URL", shared);

    const fresh = await reimport();

    expect(
      fresh.SOCIAL_PROFILE_URLS.filter((url) => url === shared),
    ).toHaveLength(1);
  });
});

/**
 * The footer's "Hosted by" credit. A claim about one deployment rather than
 * about the software, so it must be removable and must never render a link
 * that is not an absolute https URL.
 */
describe("HOSTING_PROVIDER (footer hosting credit)", () => {
  async function reimport() {
    vi.resetModules();
    return import("@/lib/config/client-constants");
  }

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("ships no host", async () => {
    const fresh = await reimport();
    expect(fresh.HOSTING_PROVIDER).toBeNull();
  });

  it("lets a deployment name its own host", async () => {
    vi.stubEnv("HOSTING_PROVIDER_NAME", "  Example Host ");
    vi.stubEnv("HOSTING_PROVIDER_URL", "https://host.example.test");
    const fresh = await reimport();
    expect(fresh.HOSTING_PROVIDER).toEqual({
      name: "Example Host",
      url: "https://host.example.test",
    });
  });

  it("drops the credit when the URL is not absolute https", async () => {
    for (const bad of [
      "host.example",
      "http://host.example",
      "javascript:alert(1)",
      "//host.example",
    ]) {
      vi.stubEnv("HOSTING_PROVIDER_NAME", "Example Host");
      vi.stubEnv("HOSTING_PROVIDER_URL", bad);
      const fresh = await reimport();
      expect(fresh.HOSTING_PROVIDER, bad).toBeNull();
      vi.unstubAllEnvs();
    }
  });

  it("drops the credit when the name is only whitespace", async () => {
    vi.stubEnv("HOSTING_PROVIDER_NAME", "   ");
    vi.stubEnv("HOSTING_PROVIDER_URL", "https://host.example.test");
    const fresh = await reimport();
    expect(fresh.HOSTING_PROVIDER).toBeNull();
  });
});

/**
 * The seven routes the web app used to request by a hand-written path. Each
 * now has an entry in the API map, and each entry has to be the path the call
 * site used, name a route that is on disk, and be a route that answers the
 * method the caller sends. The path is spelled out here once, on purpose: this
 * is the table that has to change when a route moves, and a test that derived
 * it from the map would pass whatever the map said.
 */
describe("API entries for routes that were spelled out at the call site", () => {
  const ENTRIES: Array<
    [name: string, url: string, path: string, methods: string[]]
  > = [
    [
      "AUTH.TWO_FA.EMAIL_SEND",
      API.AUTH.TWO_FA.EMAIL_SEND,
      "/api/internal/auth/2fa/email-send",
      ["POST"],
    ],
    [
      "BILLING_VERIFY_SEND",
      API.BILLING_VERIFY_SEND,
      "/api/internal/billing/verify/send",
      ["POST"],
    ],
    [
      "BILLING_VERIFY",
      API.BILLING_VERIFY,
      "/api/internal/billing/verify",
      ["POST"],
    ],
    [
      "NOTIFICATIONS_ACTIVE",
      API.NOTIFICATIONS_ACTIVE,
      "/api/internal/notifications/active",
      ["GET"],
    ],
    [
      "CHECKOUT_VERIFY_SUBSCRIPTION",
      API.CHECKOUT_VERIFY_SUBSCRIPTION,
      "/api/internal/checkout/verify-subscription",
      ["GET"],
    ],
    [
      "CONFIG_CLIENT",
      API.CONFIG_CLIENT,
      "/api/internal/config/client",
      ["GET"],
    ],
    [
      "ACCOUNT_UNSUBSCRIBE",
      API.ACCOUNT_UNSUBSCRIBE,
      "/api/account/unsubscribe",
      ["GET", "POST"],
    ],
  ];

  it.each(ENTRIES)(
    "API.%s is the path the call site used",
    (_n, url, expected) => {
      expect(url).toBe(expected);
    },
  );

  it.each(ENTRIES)(
    "API.%s names a route file that exports the methods callers send",
    (_n, url, _expected, methods) => {
      const file = path.resolve(__dirname, "../../..", `app${url}/route.ts`);
      expect(fs.existsSync(file), file).toBe(true);
      const source = fs.readFileSync(file, "utf8");
      for (const method of methods) {
        expect(source).toMatch(
          new RegExp(
            String.raw`export\s+(?:async\s+function|const)\s+${method}\b`,
          ),
        );
      }
    },
  );

  it("takes the unsubscribe link from FROZEN, because it is printed into mail", () => {
    expect(API.ACCOUNT_UNSUBSCRIBE).toBe(FROZEN.UNSUBSCRIBE);
  });

  // Typed by hand: the map has to hand out the strings other people hold.
  it("takes the unsubscribe link, avatar and badge base from the permalinks, never from API_VERSION", () => {
    expect(API.ACCOUNT_UNSUBSCRIBE).toBe("/api/account/unsubscribe");
    expect(API.AVATAR(42)).toBe("/api/avatar/42");
    expect(API.BADGE).toBe("/api/badge");
    expect(API.BADGE).toBe(FROZEN.BADGE);
  });
});

/**
 * Helpers that put an id, a token or a hostname into a request path. Several
 * of those values reach the client from a URL the visitor followed
 * (/host/[hostname], /history?scan=, /staff-invite/[token], /admin/scans/[id]),
 * and the browser resolves dot segments before it sends the request, so an
 * unencoded "../keys/5/revoke?" turned a GET for one scan into a same-origin,
 * cookie-bearing request to another API route.
 */
describe("API helpers keep the value inside its own path segment", () => {
  const FORGED = "../keys/5/revoke?";
  const HELPERS: Array<[name: string, build: (id: string) => string]> = [
    ["AUTH.OAUTH_START", (v) => API.AUTH.OAUTH_START(v)],
    ["AUTH.STAFF_INVITE", (v) => API.AUTH.STAFF_INVITE(v)],
    ["AUTH.SESSION_REVOKE", (v) => API.AUTH.SESSION_REVOKE(v)],
    ["AUTH.TRUSTED_DEVICE_REVOKE", (v) => API.AUTH.TRUSTED_DEVICE_REVOKE(v)],
    ["SCHEDULE_RUN", (v) => API.SCHEDULE_RUN(v)],
    ["HISTORY_ITEM", (v) => API.HISTORY_ITEM(v)],
    ["HISTORY_SHARE", (v) => API.HISTORY_SHARE(v)],
    [
      "HISTORY_SHARE_PUBLICLY_LISTED",
      (v) => API.HISTORY_SHARE_PUBLICLY_LISTED(v),
    ],
    ["HISTORY_SUMMARY", (v) => API.HISTORY_SUMMARY(v)],
    ["HISTORY_DELETE", (v) => API.HISTORY_DELETE(v)],
    ["HISTORY_REPORT", (v) => API.HISTORY_REPORT(v, "pdf")],
    ["SCAN_STATUS", (v) => API.SCAN_STATUS(v)],
    ["SCAN_SCREENSHOT", (v) => API.SCAN_SCREENSHOT(v)],
    ["SCAN_REFRESH_DNS", (v) => API.SCAN_REFRESH_DNS(v)],
    ["SCAN_REFRESH_PORTS", (v) => API.SCAN_REFRESH_PORTS(v)],
    ["SCAN_REFRESH_SCREENSHOT", (v) => API.SCAN_REFRESH_SCREENSHOT(v)],
    ["SCAN_DISCOVER_PROGRESS", (v) => API.SCAN_DISCOVER_PROGRESS(v)],
    ["DOMAIN_SCANS", (v) => API.DOMAIN_SCANS(v)],
    ["DOMAIN_BLOCK", (v) => API.DOMAIN_BLOCK(v)],
    ["SUPPORT_TICKET", (v) => API.SUPPORT_TICKET(v)],
    ["SUPPORT_TICKET_SHARES", (v) => API.SUPPORT_TICKET_SHARES(v)],
    ["SUPPORT_TICKET_TRANSLATE", (v) => API.SUPPORT_TICKET_TRANSLATE(v)],
    ["SHARED_ITEM", (v) => API.SHARED_ITEM(v)],
    ["SHARED_SCREENSHOT", (v) => API.SHARED_SCREENSHOT(v)],
    ["BADGE_IMAGE", (v) => API.BADGE_IMAGE(v)],
    ["KEY_REVOKE", (v) => API.KEY_REVOKE(v)],
    ["KEY_ROTATE", (v) => API.KEY_ROTATE(v)],
    ["WEBHOOK", (v) => API.WEBHOOK(v)],
    ["WEBHOOK_ROTATE_SECRET", (v) => API.WEBHOOK_ROTATE_SECRET(v)],
    ["WEBHOOK_DELIVERIES", (v) => API.WEBHOOK_DELIVERIES(v)],
    ["DOMAIN", (v) => API.DOMAIN(v)],
    ["DOMAIN_VERIFY", (v) => API.DOMAIN_VERIFY(v)],
    ["ADMIN_TEAM", (v) => API.ADMIN_TEAM(v)],
    ["ADMIN_TEAM_TRANSFER", (v) => API.ADMIN_TEAM_TRANSFER(v)],
    ["ADMIN_NOTIFICATION", (v) => API.ADMIN_NOTIFICATION(v)],
    ["ADMIN_CHECK_RESEARCH_CHECK", (v) => API.ADMIN_CHECK_RESEARCH_CHECK(v)],
    [
      "ADMIN_CHECK_RESEARCH_CHECK_EXPORT",
      (v) => API.ADMIN_CHECK_RESEARCH_CHECK_EXPORT(v),
    ],
    ["ADMIN_SCAN", (v) => API.ADMIN_SCAN(v)],
    ["ACCOUNT_OAUTH_DISCONNECT", (v) => API.ACCOUNT_OAUTH_DISCONNECT(v)],
    ["AVATAR", (v) => API.AVATAR(v)],
    ["HOST", (v) => API.HOST(v)],
    ["HOST_TREND", (v) => API.HOST_TREND(v)],
    ["HISTORY_BENCHMARK", (v) => API.HISTORY_BENCHMARK(v)],
    ["HISTORY_SCAM_CHECK", (v) => API.HISTORY_SCAM_CHECK(v)],
    ["HISTORY_TARGET_TYPE", (v) => API.HISTORY_TARGET_TYPE(v)],
    ["ADMIN_BACKUP_TARGET", (v) => API.ADMIN_BACKUP_TARGET(v)],
    ["ADMIN_BACKUP_TARGET_OBJECTS", (v) => API.ADMIN_BACKUP_TARGET_OBJECTS(v)],
    ["ADMIN_BACKUP_TARGET_FETCH", (v) => API.ADMIN_BACKUP_TARGET_FETCH(v)],
    [
      "ADMIN_BACKUP_TARGET_DOWNLOAD",
      (v) => API.ADMIN_BACKUP_TARGET_DOWNLOAD(v),
    ],
  ];

  /** What the browser would actually request for a helper's output. */
  function resolved(url: string) {
    const u = new URL(url, "https://app.example");
    return u.pathname + u.search + u.hash;
  }

  /**
   * The resolved request still has the helper's own prefix and suffix, and
   * whatever the value became sits between them as one segment: no slash to
   * open another, no question mark or hash to end the path early.
   */
  function expectOneSegment(build: (v: string) => string, value: string) {
    const [prefix, rest] = build("ID").split("ID");
    const actual = resolved(build(value));
    expect(actual.startsWith(prefix), actual).toBe(true);
    expect(actual.endsWith(rest), actual).toBe(true);
    const middle = actual.slice(prefix.length, actual.length - rest.length);
    expect(middle, actual).toMatch(/^[^/?#]+$/);
  }

  it("covers every API entry that takes an argument", () => {
    const named = new Set(HELPERS.map(([name]) => name));
    const missing: string[] = [];
    const walk = (node: Record<string, unknown>, at: string) => {
      for (const [key, value] of Object.entries(node)) {
        const name = at ? `${at}.${key}` : key;
        if (typeof value === "function") {
          if (!named.has(name)) missing.push(name);
        } else if (value && typeof value === "object") {
          walk(value as Record<string, unknown>, name);
        }
      }
    };
    walk(API as unknown as Record<string, unknown>, "");
    expect(missing).toEqual([]);
  });

  it.each(HELPERS)("%s leaves an ordinary id as it was", (_n, build) => {
    const url = build("0123456789abcdef0123456789abcdef");
    expect(url).toContain("/0123456789abcdef0123456789abcdef");
    expect(resolved(url)).toBe(url);
    expect(build("42")).toContain("/42");
  });

  it.each(HELPERS)(
    "%s cannot be walked out of its route by the id",
    (_n, build) => {
      expectOneSegment(build, FORGED);
      expect(resolved(build(FORGED))).not.toContain("/keys/5/");
    },
  );

  it.each(HELPERS)("%s encodes a slash", (_n, build) => {
    expectOneSegment(build, "a/b");
    expect(build("a/b")).toContain("a%2Fb");
  });

  it.each(HELPERS)("%s encodes a question mark", (_n, build) => {
    expectOneSegment(build, "a?b=1");
  });

  it.each(HELPERS)("%s encodes a hash", (_n, build) => {
    expectOneSegment(build, "a#b");
  });

  // "%2e" and "%2e%2e" are dot segments as well (WHATWG URL), so escaping the
  // dots once would still let ".." climb. The test resolves the path the way
  // the browser does rather than checking for one particular spelling.
  it.each(HELPERS)("%s does not let a dot-only value climb", (_n, build) => {
    for (const dots of [".", "..", "...", "...."]) {
      expectOneSegment(build, dots);
    }
  });

  it("names one scan's history route", () => {
    expect(API.HISTORY_ITEM("abc")).toBe(`${API.HISTORY}/abc`);
    expect(API.HISTORY_ITEM(7)).toBe(`${API.HISTORY}/7`);
  });

  it("builds a report URL only for the formats the report route serves", () => {
    expect(API.HISTORY_REPORT(7, "sarif")).toBe(
      `${API.HISTORY}/7/report?format=sarif`,
    );
    // @ts-expect-error a format the route does not serve
    API.HISTORY_REPORT(7, "html");
  });
});

/**
 * Each per-scan sub-route is its own entry rather than text appended to
 * HISTORY_ITEM. The scan itself and its share, listing, summary and delete
 * routes do not stay under one prefix once the API moves, and a suffix tacked
 * onto HISTORY_ITEM would then point at a route that does not exist.
 */
describe("per-scan history entries", () => {
  // Share, listing and delete are the web app's own routes; the summary is
  // a public operation on v4.
  const ENTRIES: Array<
    [
      name: string,
      build: (id: string) => string,
      sub: string,
      method: string,
      url: string,
    ]
  > = [
    [
      "HISTORY_SHARE",
      (id) => API.HISTORY_SHARE(id),
      "/share",
      "POST",
      "/api/internal/history/7/share",
    ],
    [
      "HISTORY_SHARE_PUBLICLY_LISTED",
      (id) => API.HISTORY_SHARE_PUBLICLY_LISTED(id),
      "/share/publicly-listed",
      "PUT",
      "/api/internal/history/7/share/publicly-listed",
    ],
    [
      "HISTORY_SUMMARY",
      (id) => API.HISTORY_SUMMARY(id),
      "/summary",
      "POST",
      "/api/v4/history/7/summary",
    ],
    [
      "HISTORY_DELETE",
      (id) => API.HISTORY_DELETE(id),
      "/delete",
      "DELETE",
      "/api/internal/history/7/delete",
    ],
  ];

  it.each(ENTRIES)(
    "API.%s is the route the UI calls",
    (_n, build, _sub, _method, url) => {
      expect(build("7")).toBe(url);
    },
  );

  it.each(ENTRIES)(
    "API.%s names a route file that answers the method the UI sends",
    (_n, _build, sub, method) => {
      const file = path.join(REPO_ROOT, routeFile(`history/[id]${sub}`));
      expect(fs.existsSync(file), file).toBe(true);
      // A route is either a plain handler or a versioned() export; both name
      // the method as the exported binding.
      expect(fs.readFileSync(file, "utf8")).toMatch(
        new RegExp(
          String.raw`export\s+(?:async\s+function\s+${method}\b|const\s+${method}\s*=)`,
        ),
      );
    },
  );

  it("keeps one name for the public-listing toggle", () => {
    expect("SHARE_PUBLICLY_LISTED" in API).toBe(false);
  });
});

describe("COMMON_PORT_COUNT", () => {
  it("counts the table the sweep reads, so the scan form cannot state another number", async () => {
    const { COMMON_PORTS } = await import("@/lib/config/common-ports");
    const sweep = await import("@/lib/scanner/port-scan");
    expect(COMMON_PORT_COUNT).toBe(COMMON_PORTS.size);
    expect(sweep.COMMON_PORT_COUNT).toBe(COMMON_PORT_COUNT);
    expect(COMMON_PORT_COUNT).toBeGreaterThan(100);
  });

  it("is reachable from client code without the socket module", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "lib/config/common-ports.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/node:|from "net"/);
  });
});
