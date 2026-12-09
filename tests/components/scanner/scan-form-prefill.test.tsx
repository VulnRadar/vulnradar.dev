// @vitest-environment jsdom
/**
 * /dashboard?url=<target>&watch=1 is where the demo's sign-up link ends. The
 * form shows the target and waits: a scan spends the daily allowance, so it is
 * never started from a link. Anyone can write that query, so only an http or
 * https URL of a sane length gets in.
 */
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { getMessages } from "@/lib/i18n/messages";
import { SCANNING } from "@/lib/config/client-constants";

vi.mock("@/components/ui/popover", () => {
  const Pass = ({ children }: { children?: ReactNode }) => <>{children}</>;
  return { Popover: Pass, PopoverContent: Pass, PopoverTrigger: Pass };
});
vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: { userId: 7 }, isLoading: false }),
}));
vi.mock("@/lib/hooks/use-client-config", () => ({
  useClientConfig: () => ({ featureBulkScans: true }),
}));
vi.mock("@/lib/hooks/use-verified-domains", () => ({
  useVerifiedDomains: () => ({ covers: () => false, loaded: true }),
}));

import { ScanForm } from "@/components/scanner/scan-form";
import { parsePrefillUrl } from "@/components/scanner/scan-form-prefill";

beforeEach(() => {
  // The switches in the form measure themselves; jsdom has no ResizeObserver.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

async function mount(
  search: string,
  props: { initialUrl?: string } = {},
): Promise<{ onScan: ReturnType<typeof vi.fn> }> {
  window.history.replaceState(null, "", `/dashboard${search}`);
  const messages = await getMessages("en");
  const onScan = vi.fn();
  render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      <ScanForm status="idle" onScan={onScan} {...props} />
    </NextIntlClientProvider>,
  );
  return { onScan };
}

const box = () => document.getElementById("scan-url-input") as HTMLInputElement;
const submit = () =>
  document.querySelector<HTMLButtonElement>(
    "form:not(.hidden) button[type=submit]",
  );

describe("parsePrefillUrl", () => {
  it("accepts http and https only", () => {
    expect(parsePrefillUrl("https://example.com/a?b=1")).toBe(
      "https://example.com/a?b=1",
    );
    expect(parsePrefillUrl("http://example.com")).toBe("http://example.com");
    for (const bad of [
      "javascript:alert(1)",
      "data:text/html,x",
      "ftp://example.com",
      "example.com",
      "https://exa mple.com",
      "https://example.com/\u0000",
      "",
      null,
      undefined,
    ]) {
      expect(parsePrefillUrl(bad)).toBeNull();
    }
  });

  it("refuses an address longer than the scanner takes", () => {
    const pad = "a".repeat(SCANNING.MAX_URL_LENGTH);
    expect(parsePrefillUrl(`https://example.com/${pad}`)).toBeNull();
    const exact = `https://example.com/${"a".repeat(SCANNING.MAX_URL_LENGTH - 20)}`;
    expect(parsePrefillUrl(exact)).toBe(exact);
  });
});

describe("ScanForm ?url=", () => {
  it("fills the box and focuses Scan, without starting a scan", async () => {
    const { onScan } = await mount(
      `?url=${encodeURIComponent("https://example.com/shop")}&watch=1`,
    );
    expect(box().value).toBe("https://example.com/shop");
    expect(document.activeElement).toBe(submit());
    expect(onScan).not.toHaveBeenCalled();
  });

  it("ignores a javascript: URL", async () => {
    await mount(`?url=${encodeURIComponent("javascript:alert(1)")}`);
    expect(box().value).toBe("");
    expect(document.activeElement).not.toBe(submit());
  });

  it("ignores an over-long URL", async () => {
    const long = `https://example.com/${"a".repeat(SCANNING.MAX_URL_LENGTH)}`;
    await mount(`?url=${encodeURIComponent(long)}`);
    expect(box().value).toBe("");
  });

  it("lets ?scan= (initialUrl) win over ?url=", async () => {
    await mount(`?url=${encodeURIComponent("https://example.com")}`, {
      initialUrl: "other.test",
    });
    expect(box().value).toBe("other.test");
  });

  it("keeps url and watch on the address until the first result clears them", async () => {
    await mount(`?url=${encodeURIComponent("https://example.com")}&watch=1`);
    const params = new URLSearchParams(window.location.search);
    expect(params.get("watch")).toBe("1");
    expect(params.get("url")).toBe("https://example.com");
    // The form's own mirror ran (mode is always spelled out) and left them be.
    expect(params.get("mode")).toBe("quick");
  });
});
