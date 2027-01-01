import { existsSync, readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APP_REPO, DISCORD_INVITE_URL } from "@/lib/config/client-constants";
import { SCAN_PAGES, outsideLink } from "@/components/shared/outside-link";

const HERE = "https://scanner.example.org/history?scan=1";
const org = APP_REPO.split("/")[0];

describe("which links leave the site", () => {
  it.each([
    "https://owasp.org/www-project-top-ten/",
    "http://scanned.example.com/",
    "//scanned.example.com/login",
    // Not this install, whatever it starts or ends with.
    "https://scanner.example.org.evil.com/",
    "https://scanner.example.org@evil.com/",
    "https://evilvulnradar.dev/",
    // On our host at GitHub, and not ours.
    "https://github.com/someone/else",
    `https://github.com/${org}-fake/repo`,
    `https://github.com/${org}/../someone/else`,
    `https://github.com/${org}/%2e%2e/someone/else`,
    "https://chromewebstore.google.com/",
  ])("%s does", (href) => {
    expect(outsideLink(href, HERE)).toBeInstanceOf(URL);
  });

  it.each([
    "/docs",
    "#findings",
    "https://scanner.example.org/pricing",
    "https://vulnradar.dev/docs",
    "https://status.vulnradar.dev/",
    `https://github.com/${APP_REPO}/issues`,
    `https://github.com/${org.toLowerCase()}`,
    DISCORD_INVITE_URL,
    "mailto:someone@example.com",
    "tel:112",
    "javascript:void 0",
    "http://",
  ])("%s does not", (href) => {
    expect(outsideLink(href, HERE)).toBeNull();
  });
});

/** Pages whose outside links we wrote ourselves. */
const WRITTEN_PAGES = [
  "about",
  "ai-credits",
  "alternatives",
  "badge",
  "baseline",
  "brand",
  "browser-credits",
  "changelog",
  "checkout",
  "checks",
  "contact",
  "credits",
  "docs",
  "donate",
  "forgot-password",
  "github-credits",
  "landing",
  "legal",
  "login",
  "pricing",
  "profile",
  "reset-password",
  "roadmap",
  "security",
  "signup",
  "staff-invite",
  "tools",
  "unsubscribe",
  "verify-email",
];

describe("every link goes through the notice", () => {
  it("a new page says whether its links come from a scan", () => {
    const pages = readdirSync("app", { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isDirectory() &&
          !["api", "_og", "actions"].includes(entry.name) &&
          readdirSync(`app/${entry.name}`, {
            recursive: true,
            encoding: "utf8",
          }).some((file) => /(^|[\\/])page\.tsx$/.test(file)),
      )
      .map((entry) => entry.name);
    expect(pages.sort()).toEqual([...SCAN_PAGES, ...WRITTEN_PAGES].sort());
  });

  it("the notice is on every page", () => {
    expect(existsSync("components/shared/leaving-notice.tsx")).toBe(true);
    expect(readFileSync("app/layout.tsx", "utf8")).toContain(
      "<LeavingNoticeMount />",
    );
  });

  it("no other code opens an address with window.open", () => {
    const users = ["app", "components", "lib"]
      .flatMap((root) =>
        readdirSync(root, { recursive: true, encoding: "utf8" }).map(
          (file) => `${root}/${file.replaceAll("\\", "/")}`,
        ),
      )
      .filter(
        (file) =>
          /\.tsx?$/.test(file) &&
          !file.startsWith("lib/scanner/") &&
          /window\.open\(\s*(?!`\/)[^)\s]/.test(readFileSync(file, "utf8")),
      );
    expect(users.sort()).toEqual([
      // The "Share on X" window somebody just picked by name.
      "components/scanner/share-modal.tsx",
      // The way out when the notice itself cannot be loaded.
      "components/shared/leaving-notice-mount.tsx",
    ]);
  });
});
