/**
 * The scan form's own words come from the message files, not from the JSX.
 *
 * It was the one big surface on the translated dashboard that still printed
 * English: the submit button, the families list, the target note, the bulk
 * panel and every aria-label were literals, and scan.submit and scan.scanning
 * sat unread in all six languages. This renders it for real under a locale and
 * looks at what a person would see. The options live behind one button, so the
 * panel behind it is rendered on its own, open on the families list, beside
 * the form that holds the button.
 */
import { createElement } from "react";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import type { Locale } from "@/lib/i18n/config";
import { getMessages } from "@/lib/i18n/messages";
import { COMMON_PORT_COUNT } from "@/lib/config/client-constants";
import { ScanForm } from "@/components/scanner/scan-form";
import {
  ScanOptionsPanel,
  type ScanOptionsPanelProps,
} from "@/components/scanner/scan-options-panel";

vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: null, isLoading: false }),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ featureBulkScans: true }),
}));
vi.mock("@/lib/hooks/use-verified-domains", () => ({
  useVerifiedDomains: () => ({ covers: () => false, loaded: false }),
}));

async function render(
  locale: Locale,
  props: Partial<Parameters<typeof ScanForm>[0]> = {},
): Promise<string> {
  const messages = await getMessages(locale);
  return renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale, messages, timeZone: "UTC" } as never,
      createElement(ScanForm, {
        status: "idle",
        onScan: () => {},
        ...props,
      }),
    ),
  );
}

async function renderPanel(
  locale: Locale,
  over: Partial<ScanOptionsPanelProps> = {},
): Promise<string> {
  const messages = await getMessages(locale);
  const props: ScanOptionsPanelProps = {
    disabled: false,
    keepPrivate: false,
    onKeepPrivate: () => {},
    privacyDisabled: false,
    privacyHint: "",
    screenshot: false,
    onScreenshot: () => {},
    authDropsExtras: false,
    ports: false,
    onPorts: () => {},
    portsBlocked: false,
    portsHost: null,
    enabledFamilies: new Set(),
    autoDisabledFamilies: new Set(),
    effectiveFamilies: 0,
    probeOnly: false,
    onToggleFamily: () => {},
    onEnableAllFamilies: () => {},
    onDisableAllFamilies: () => {},
    selectedProbes: new Set(),
    onToggleProbe: () => {},
    defaultOpenSection: "families",
    ...over,
  };
  return renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale, messages, timeZone: "UTC" } as never,
      createElement(ScanOptionsPanel, props),
    ),
  );
}

/** Text nodes only: a class name or an attribute never counts as copy. */
function textNodes(html: string): string[] {
  return [...html.matchAll(/>([^<]+)</g)].map((m) => m[1].trim());
}

describe("ScanForm under a locale", () => {
  it("prints none of the English control copy in German", async () => {
    const html =
      (await render("de", { initialUrl: "example.com" })) +
      (await renderPanel("de", { effectiveFamilies: 3 }));
    const text = textNodes(html);
    for (const english of [
      "Scan",
      "Scanning",
      "Check families",
      "Enable all",
      "Disable all",
      "Import spec",
      "Start bulk scan",
      "Scan anyway",
    ]) {
      expect(text).not.toContain(english);
    }
    expect(html).not.toMatch(/aria-label="Check families/);
    expect(html).not.toMatch(/aria-label="Active probing/);
    expect(html).not.toMatch(/aria-label="Scan common ports"/);
    expect(html).not.toMatch(/aria-label="URLs to bulk scan/);
    expect(text).toContain("Scannen");
    expect(text).toContain("Prüffamilien");
    expect(text).toContain("Alle deaktivieren");
    expect(text).toContain("Stapelscan starten");
  });

  it("states the real port count in the sweep hint, in every language", async () => {
    for (const locale of ["en", "de", "es", "fr", "ja", "pt-BR"] as const) {
      const html = await renderPanel(locale);
      expect(html).toContain(String(COMMON_PORT_COUNT));
      expect(html).not.toContain("130");
    }
  });

  it("keeps the English wording in English", async () => {
    const html = (await render("en")) + (await renderPanel("en"));
    const text = textNodes(html);
    expect(text).toContain("Check families");
    expect(text).toContain("Enable all");
    expect(text).toContain("Import spec");
    expect(html).toContain(
      `Sweeps ${COMMON_PORT_COUNT} well-known ports. Needs a verified domain.`,
    );
  });

  it("names the families in the aria label with the count", async () => {
    const html = await renderPanel("en", { effectiveFamilies: 5 });
    expect(html).toMatch(/aria-label="Check families, 5 of \d+ enabled"/);
  });

  it("shows the busy label as a translated phrase naming the host", async () => {
    const html = await render("de", {
      status: "scanning",
      initialUrl: "example.com",
    });
    expect(textNodes(html)).toContain("example.com wird gescannt");
  });

  it("says which host is unverified, with the host in the translated sentence", async () => {
    const html = await renderPanel("de", {
      portsBlocked: true,
      portsHost: "example.com",
    });
    expect(html).toContain(
      '<span class="font-mono">example.com</span> ist keine Domain, die du verifiziert hast.',
    );
    expect(html).toContain("Jetzt verifizieren");
  });
});
