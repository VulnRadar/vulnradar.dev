/**
 * The guide on a check's page in another language: the stored translation when
 * there is one, and the English with a button that asks for it when not.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { getAllChecks } from "@/lib/seo/checks-content";

const stored = vi.hoisted(() => vi.fn());
const language = vi.hoisted(() => ({ current: "de" }));

vi.mock("@/lib/i18n/finding-translation", () => ({ storedCheckGuide: stored }));
vi.mock("next-intl", async (original) => ({
  ...(await (
    await import("../../_helpers/intl-hooks")
  ).intlHooks(await original())),
  useLocale: () => language.current,
}));
vi.mock("next-intl/server", async () => ({
  ...(await (await import("../../_helpers/intl-hooks")).intlServer()),
  getLocale: async () => language.current,
}));
vi.mock("next/headers", () => ({ headers: async () => new Map() }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("notFound");
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/components/landing/landing-nav", () => ({ LandingNav: () => null }));
vi.mock("@/components/scanner/footer", () => ({ Footer: () => null }));
vi.mock("@/components/seo/scan-cta-form", () => ({ ScanCtaForm: () => null }));

const check = getAllChecks().find((c) => c.fixSteps.length > 1)!;

async function render(): Promise<string> {
  const { default: CheckPage } = await import("@/app/checks/[id]/page");
  return renderToStaticMarkup(
    await CheckPage({ params: Promise.resolve({ id: check.id }) }),
  );
}

describe("a check's guide in another language", () => {
  beforeEach(() => {
    stored.mockReset();
    language.current = "de";
  });

  it("shows the stored translation", async () => {
    stored.mockResolvedValue({
      riskImpact: "Das Risiko.",
      explanation: "Die Erklärung.",
      fixSteps: ["Schritt eins.", "Schritt zwei."],
    });
    const html = await render();
    for (const words of ["Das Risiko.", "Schritt eins.", "Schritt zwei."]) {
      expect(html).toContain(words);
    }
    expect(html).not.toContain("Show in Deutsch");
  });

  it("offers one when none is stored", async () => {
    stored.mockResolvedValue(null);
    expect(await render()).toContain("Show in Deutsch");
  });

  it("asks for nothing in English", async () => {
    language.current = "en";
    expect(await render()).not.toContain("Show in");
    expect(stored).not.toHaveBeenCalled();
  });
});
