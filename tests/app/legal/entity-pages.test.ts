import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "..", "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

describe("entity wording on the legal and billing surfaces", () => {
  it("renders the operator line in the shared legal page header", () => {
    expect(read("components/legal/legal-page-header.tsx")).toContain(
      "LEGAL_OPERATOR_SENTENCE",
    );
  });

  it("renders the DMCA agent from the constants, not literals", () => {
    const dmca = read("app/legal/dmca/page.tsx");
    expect(dmca).toContain("LEGAL_ENTITY.dmcaAgent");
    expect(dmca).not.toContain("660-353-9467");
    expect(dmca).not.toContain("dmca@wslatl.com");
  });

  it("states the 14-day refund and never calls purchases final", () => {
    expect(read("lib/i18n/messages/en/pricing.json")).not.toMatch(
      /purchases are final/i,
    );
    expect(read("app/legal/refunds/page.tsx")).toContain("14 days");
  });

  it("puts the billed-by line on both receipt emails and the pricing page", () => {
    const email = read("lib/email/email.ts");
    expect(
      email.match(/LEGAL_ENTITY\.billedBy/g)?.length,
    ).toBeGreaterThanOrEqual(4);
    expect(read("components/pricing/pricing-faq.tsx")).toContain(
      "LEGAL_ENTITY.billedBy",
    );
  });

  it("links the footer to the DMCA, refund and support pages", () => {
    const footer = read("components/scanner/footer.tsx");
    for (const r of ["LEGAL_DMCA", "LEGAL_REFUNDS", "LEGAL_SUPPORT", "ABOUT"]) {
      expect(footer).toContain(`ROUTES.${r}`);
    }
  });
});
