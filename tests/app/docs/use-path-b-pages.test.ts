import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { CREDIT_KINDS } from "@/components/billing/credit-kinds";
import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { UI_PATHS } from "@/lib/docs/ui-paths";
import { englishSource } from "@/tests/components/profile/_english-source";
import { withEnglish } from "../../components/scanner/_english";

/**
 * The six pages docs-use-path-b rewrote to the guide and reference templates:
 * what each now says, and that the names and numbers in it are imported.
 * Source-text assertions, because the sentence a reader gets is the claim.
 */

const ROOT = path.resolve(__dirname, "../../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const flat = (rel: string) => read(rel).replace(/\s+/g, " ");
const strip = (source: string) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const PAGES = [
  "reports",
  "github",
  "ai",
  "extension",
  "account-security",
  "billing",
] as const;

/** The shape tests/repo/docs-templates.test.ts warns about, enforced on these six. */
function problems(template: string, source: string): string[] {
  const out: string[] = [];
  if (template === "guide") {
    for (const banned of ["EndpointCard", "ParamTable"]) {
      if (new RegExp(`<${banned}\\b`).test(source)) out.push(banned);
    }
    for (const required of ["DocsNextSteps", "DocsRelated"]) {
      if (!new RegExp(`<${required}\\b`).test(source)) out.push(required);
    }
  }
  return out;
}

describe("the six pages fit their template", () => {
  it.each(PAGES)("/docs/%s", (name) => {
    const entry = DOCS_PAGES.find((page) => page.href === `/docs/${name}`);
    expect(entry, `${name} is in the registry`).toBeDefined();
    expect(problems(entry!.template, read(entry!.source))).toEqual([]);
  });

  it.each(PAGES)(
    "/docs/%s keeps its table of contents in the registry",
    (name) => {
      const source = read(`app/docs/${name}/page.tsx`);
      expect(source).not.toMatch(/const tocItems/);
      expect(source).toContain("<DocsTocSpy />");
    },
  );
});

describe("/docs/reports", () => {
  const page = flat("app/docs/reports/page.tsx");

  it("links the endpoint's card instead of drawing one", () => {
    expect(page).not.toContain("<EndpointCard");
    expect(page).toContain('href="/docs/api#get-history-id-report"');
    expect(read("app/docs/api/page.tsx")).toContain(
      'id: "get-history-id-report"',
    );
  });

  it("links the false-positive anchor at both mentions and the host reports", () => {
    expect(page.split('href="/docs/triage#false-positives"').length - 1).toBe(
      2,
    );
    expect(page).toContain('href="/docs/sharing#host-reports"');
    expect(read("app/docs/sharing/page.tsx")).toContain('id="host-reports"');
  });

  it("offers the compliance crosswalk as an export step with the not-an-audit caveat", () => {
    expect(page).toContain("Export compliance crosswalk (Markdown)");
    expect(page).toContain("not an audit");
    expect(page).toContain('id="caveats"');
  });

  it("names the export menu entries the scan menu really has", () => {
    const menu = withEnglish(read("components/scanner/scan-actions-menu.tsx"));
    for (const label of [
      "Export as JSON",
      "Export as CSV",
      "Export as PDF",
      "Export as SARIF (GitHub Code Scanning)",
      "Export as Markdown",
      "Export compliance crosswalk (Markdown)",
    ]) {
      expect(menu, label).toContain(label);
      expect(page, label).toContain(label.replace(/ \(.*\)$/, ""));
    }
    expect(menu).toContain('label="Scan actions"');
  });

  it("points the CI upload at /docs/ci#sarif, which exists", () => {
    expect(page).toContain('href="/docs/ci#sarif"');
    expect(read("app/docs/ci/page.tsx")).toContain('id="sarif"');
  });
});

describe("/docs/github", () => {
  const source = read("app/docs/github/page.tsx");
  const page = flat("app/docs/github/page.tsx");

  it("is titled for the task and starts with the steps", () => {
    expect(page).toContain('title="Scanning a GitHub repo"');
    expect(source.indexOf('id="running"')).toBeLessThan(
      source.indexOf('id="overview"'),
    );
    expect(page).toContain('<DocsUiPath to="repos" />');
  });

  it("cross-links the AI review, the credits and the issue workflow", () => {
    expect(page).toContain('href="/docs/ai#verify"');
    expect(page).toContain('href="/docs/billing#credits"');
    expect(page).toContain('href="/docs/triage"');
    expect(read("app/docs/ai/page.tsx")).toContain('id="verify"');
    expect(read("app/docs/billing/page.tsx")).toContain('id="credits"');
  });

  it("reads the review tokens and the window from the settings", () => {
    const code = strip(source);
    for (const plan of [
      "FREE",
      "CORE_SUPPORTER",
      "PRO_SUPPORTER",
      "ELITE_SUPPORTER",
    ]) {
      expect(code).toContain(
        `CONFIG_BILLING_${plan}_GITHUB_REVIEW_TOKENS_PER_WINDOW`,
      );
    }
    expect(code).toContain("CONFIG_AI_USAGE_WINDOW_HOURS");
    expect(code).toContain("CONFIG_GITHUB_REVIEW_FREE_TRIAL_WINDOW_HOURS");
  });

  it("hard-codes no plan number and does not call the trial hidden", () => {
    const code = strip(source);
    expect(code).not.toMatch(/\b(200,000|1,000,000|5,000,000)\b/);
    expect(code).not.toMatch(/\b5-hour\b|\b5h\b/);
    expect(page).not.toMatch(/hidden free trial/i);
  });
});

describe("/docs/ai", () => {
  const source = read("app/docs/ai/page.tsx");
  const order = [
    "overview",
    "verify",
    "summary",
    "autotag",
    "github-review",
    "vera",
    "byok",
    "budgets",
    "privacy",
    "how-vera-works",
  ];

  it("runs user first and ends on how Vera works, inside a details block", () => {
    const at = order.map((id) => source.indexOf(`id="${id}"`));
    expect(at.every((i) => i >= 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
    const how = source.slice(source.indexOf('id="how-vera-works"'));
    expect(how).toContain("<DocsDetails");
  });

  it("takes the menu labels from the scan menu and the off switch from the path table", () => {
    const menu = withEnglish(read("components/scanner/scan-actions-menu.tsx"));
    for (const label of ["Verify with AI", "Generate AI summary"]) {
      expect(menu).toContain(label);
      expect(source).toContain(label);
    }
    expect(source).toContain('UI_PATHS["profile.ai"].segments');
    expect(UI_PATHS["profile.ai"].segments).toEqual(["Profile", "AI"]);
  });

  it("gives the key-authenticated calls a link and the session-only ones a sentence", () => {
    const page = flat("app/docs/ai/page.tsx");
    expect(page).not.toContain("<EndpointCard");
    expect(page).not.toContain("curl -sS");
    expect(page).toContain('href="/docs/api#post-scan-verify"');
    expect(page).toContain('href="/docs/api#post-history-summary"');
    expect(page).toContain("<InternalOnlyNote");
  });

  it("names AI credits from CREDIT_KINDS", () => {
    expect(source).toContain('<DocsCreditName kind="ai" />');
    expect(CREDIT_KINDS.ai.name).toBe("AI credits");
  });

  it("says Vera runs on the operator's key, never the reader's (decision T9)", () => {
    const page = flat("app/docs/ai/page.tsx");
    expect(page).not.toContain("your own key first,");
    expect(page).not.toContain("They all resolve a provider the same way");
    expect(page).not.toContain("every AI feature bypasses");
    expect(page).toContain("Vera always runs on the");
    expect(read("app/api/internal/ai/chat/route.ts")).toContain(
      "process.env.AI_API_KEY",
    );
  });

  it("does not say chat or summaries reduce the verification allowance", () => {
    const page = flat("app/docs/ai/page.tsx");
    expect(page).not.toContain("same per-window counter");
    expect(page).not.toContain("reduce what is left for verification");
    expect(page).toContain("none of them reduces the verification allowance");
    expect(read("lib/billing/ai-usage.ts")).toContain(
      'METERED_AI_KIND = "verify"',
    );
  });

  it("is right that an admin can promote a recurring AI tag (and take it back)", () => {
    expect(
      read("app/api/internal/admin/engine-feedback/ai-tag-candidates/route.ts"),
    ).toContain("export const POST");
    expect(
      read("app/api/internal/admin/engine-feedback/promoted-tags/route.ts"),
    ).toContain("export const DELETE");
    expect(flat("app/docs/ai/page.tsx")).toContain(
      "An admin can turn a recurring AI tag into a rule from Engine Feedback.",
    );
  });
});

describe("/docs/extension", () => {
  const page = flat("app/docs/extension/page.tsx");

  it("sends a reader of a result to /docs/results and keeps the key path in Related", () => {
    expect(page).toContain('href="/docs/results"');
    expect(page).toMatch(
      /<DocsRelated app=\{<DocsUiPath to="profile\.developer\.apiKeys" \/>\}/,
    );
  });
});

describe("/docs/account-security", () => {
  const source = read("app/docs/account-security/page.tsx");
  const page = flat("app/docs/account-security/page.tsx");

  it("is titled Account and sign-in and opens with Sign-in basics", () => {
    expect(page).toContain('title="Account and sign-in"');
    expect(source.indexOf('id="signin-basics"')).toBeLessThan(
      source.indexOf('id="overview"'),
    );
    for (const id of [
      "verify-email",
      "change-password",
      "forgot-password",
      "change-email",
    ]) {
      expect(source, id).toContain(`id="${id}"`);
    }
  });

  it("names controls that exist", () => {
    const security = englishSource(
      read("components/profile/tabs/profile-security-tab.tsx"),
    );
    expect(security).toContain("Change password");
    expect(security).toContain("Update password");
    // The labels live in the English catalog now, which is what the docs quote.
    const authCopy = read("lib/i18n/messages/en/auth.json");
    expect(authCopy).toContain('"Send reset link"');
    expect(authCopy).toContain('"Send the link again"');
    expect(
      englishSource(read("components/profile/tabs/profile-general-tab.tsx")),
    ).toContain("Edit personal details");
  });

  it("draws every tab name through DocsUiPath, never typed", () => {
    expect(strip(source)).not.toMatch(/Profile\s*(?:&gt;|>)\s*[A-Z]/);
    for (const key of [
      "profile.general",
      "profile.security",
      "profile.social",
      "profile.notifications",
      "profile.privacy",
    ]) {
      expect(source, key).toContain(`to="${key}"`);
    }
  });

  it("warns about owned teams where deletion is described, with the decision's wording", () => {
    expect(page).toContain(
      "A team you own that has other members must be transferred or deleted first; a team only you are in is deleted with your account.",
    );
    expect(page).toContain('href="/docs/teams#transfer"');
    expect(read("app/docs/teams/page.tsx")).toContain('id="transfer"');
  });

  it("keeps the anonymised payment-record sentences", () => {
    expect(page).toContain(
      "A record of each payment outlives the account in anonymised form",
    );
  });

  it("hands notifications to the two pages that own delivery", () => {
    expect(page).toContain('href="/docs/scheduled-scans#delivery"');
    expect(page).toContain('href="/docs/alerts#email"');
  });

  it("leaves public-by-default to the sharing page as one pointer", () => {
    expect(source).not.toContain("<DocsPublicByDefault");
    expect(page).toContain('href="/docs/sharing#who-can-see"');
  });

  it("reads the windows from the settings", () => {
    const code = strip(source);
    for (const name of [
      "CONFIG_DEVICE_TRUST_DAYS",
      "CONFIG_DATA_EXPORT_COOLDOWN_DAYS",
      "CONFIG_EMAIL_VERIFICATION_HOURS",
      "CONFIG_PASSWORD_RESET_HOURS",
      "CONFIG_PASSWORD_MIN_LENGTH",
    ]) {
      expect(code, name).toContain(name);
    }
    expect(code).not.toMatch(/\b30[- ]days?\b/);
  });
});

describe("/docs/billing", () => {
  const source = read("app/docs/billing/page.tsx");
  const page = flat("app/docs/billing/page.tsx");

  it("draws the plan table from the catalog and keeps Reading this table", () => {
    expect(source).toContain("<DocsLimitsTable");
    expect(page).toContain('id="reading" title="Reading this table"');
  });

  it("names every credit kind from CREDIT_KINDS, not by hand", () => {
    for (const kind of ["ai", "github", "browser"] as const) {
      expect(source).toContain(`<DocsCreditName kind="${kind}" />`);
      expect(source).toContain(`CREDIT_KINDS.${kind}.name`);
    }
    expect(strip(source)).not.toMatch(
      /credit: "(?:AI tokens|Repo-review tokens|Live-browser minutes)"/,
    );
  });

  it("links the self-hosted Stripe setup", () => {
    expect(page).toContain('href="/docs/self-hosting/production#stripe"');
  });

  it("names the billing tab through DocsUiPath", () => {
    expect(source).toContain('<DocsUiPath to="profile.billing" />');
    expect(source).not.toContain("Profile &rarr;");
  });
});
