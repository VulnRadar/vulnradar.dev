// @vitest-environment jsdom
/**
 * The demo in German: the hero, the progress panel, every error case and the
 * closing panels read the demo catalog, and an error is worded from its
 * status and code, never from the sentence the server sent.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import React from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import "../../_helpers/dom";

vi.mock("@/components/providers/auth-provider", () => ({
  useAuth: () => ({ me: null, isLoading: false }),
}));

import {
  DemoCTA,
  DemoError,
  DemoHero,
  DemoInfo,
  DemoKeepReport,
  DemoScanning,
} from "@/components/demo";

type Words = Record<string, string> & {
  err: Record<string, { title: string; body: string }>;
  step: Record<string, string>;
};
const de = CATALOG.de.demo as unknown as Words;
const en = CATALOG.en.demo as unknown as Words;

function show(ui: React.ReactElement) {
  cleanup();
  return render(
    <NextIntlClientProvider locale="de" messages={CATALOG.de} timeZone="UTC">
      {ui}
    </NextIntlClientProvider>,
  );
}

afterEach(cleanup);

describe("the demo in German", () => {
  it("words the hero and its side panel", () => {
    show(<DemoHero scansRemaining={3} onScan={() => {}} />);
    expect(screen.getByRole("heading", { name: de.heroTitle })).toBeTruthy();
    expect(screen.getByRole("button", { name: de.run })).toBeTruthy();
    expect(screen.getByLabelText(de.ownUrlLabel)).toBeTruthy();
    expect(screen.getByText(de.target)).toBeTruthy();
    expect(screen.queryByText(en.heroTitle)).toBeNull();
  });

  it("words the progress panel and its steps", () => {
    show(<DemoScanning target="example.com" onCancel={() => {}} />);
    expect(screen.getByText(de.step.connect)).toBeTruthy();
    expect(screen.getByRole("button", { name: de.cancel })).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-label")).toBe(
      de.progress,
    );
  });

  it.each([
    ["blocked", 403, "BLOCKED"],
    ["site", 429, "TARGET_RATE_LIMIT"],
    ["limit", 429, undefined],
    ["address", 400, undefined],
    ["failed", 500, undefined],
  ] as const)("words the %s error from the catalog", (which, status, code) => {
    show(
      <DemoError
        statusCode={status}
        code={code}
        remaining={null}
        onRetry={() => {}}
      />,
    );
    expect(
      screen.getByRole("heading", { name: de.err[which].title }),
    ).toBeTruthy();
    expect(screen.getByText(de.err[which].body)).toBeTruthy();
  });

  it("words a network failure without any server sentence", () => {
    show(<DemoError statusCode={null} onRetry={() => {}} />);
    expect(
      screen.getByRole("heading", { name: de.err.unreachable.title }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: de.btnRetry })).toBeTruthy();
  });

  it("words the explanation, the keep-report panel and the closing band", () => {
    show(
      <>
        <DemoInfo />
        <DemoKeepReport scanned="https://example.com" scansRemaining={2} />
        <DemoCTA scanned="https://example.com" onScanAgain={() => {}} />
      </>,
    );
    expect(screen.getByRole("heading", { name: de.whyTitle })).toBeTruthy();
    expect(screen.getByRole("heading", { name: de.keepTitle })).toBeTruthy();
    expect(screen.getByRole("heading", { name: de.ctaTryTitle })).toBeTruthy();
    expect(screen.getByRole("button", { name: de.runAgain })).toBeTruthy();
  });
});
