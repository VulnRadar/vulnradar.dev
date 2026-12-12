// @vitest-environment jsdom
/**
 * "Show in Deutsch" beside a finding. It appears only for a reader whose
 * language is not English, fetches the check's text once, swaps it in, puts
 * the English back on "Show original", and when no translation comes back
 * the English stays and the reader is told why.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { API } from "@/lib/config/client-constants";
import {
  FindingTranslationToggle,
  _resetFindingTranslationsForTests,
} from "@/components/scanner/finding-translation-toggle";
import deMessages from "@/lib/i18n/messages/de/findingTranslation.json";
import enMessages from "@/lib/i18n/messages/en/findingTranslation.json";

const FIELDS = {
  title: "Fehlender HSTS-Header",
  description: "d",
  riskImpact: "r",
  explanation: "e",
  fixSteps: ["s"],
};

const mockFetch = vi.fn();

function mount(locale: "de" | "en", checkId = "hsts-missing") {
  const onFieldsChange = vi.fn();
  const result = render(
    <NextIntlClientProvider
      locale={locale}
      timeZone="UTC"
      messages={{
        findingTranslation: locale === "de" ? deMessages : enMessages,
      }}
    >
      <FindingTranslationToggle
        checkId={checkId}
        onFieldsChange={onFieldsChange}
      />
    </NextIntlClientProvider>,
  );
  return { onFieldsChange, ...result };
}

function answer(body: unknown, ok = true) {
  mockFetch.mockResolvedValueOnce({ ok, json: async () => body });
}

beforeEach(() => {
  _resetFindingTranslationsForTests();
  mockFetch.mockReset();
  vi.stubGlobal("fetch", mockFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("FindingTranslationToggle", () => {
  it("renders nothing for an English reader", () => {
    const { container } = mount("en");
    expect(container.innerHTML).toBe("");
  });

  it("names the reader's language and fetches the check's text once", async () => {
    answer({ fields: FIELDS, cached: false });
    const { onFieldsChange } = mount("de");
    fireEvent.click(
      screen.getByRole("button", { name: "Auf Deutsch anzeigen" }),
    );

    await screen.findByRole("button", { name: "Original anzeigen" });
    expect(onFieldsChange).toHaveBeenLastCalledWith(FIELDS);
    expect(screen.getByRole("status").textContent).toBe(deMessages.translated);
    expect(mockFetch).toHaveBeenCalledWith(
      API.FINDING_TRANSLATE,
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ checkId: "hsts-missing", locale: "de" }),
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: "Original anzeigen" }));
    expect(onFieldsChange).toHaveBeenLastCalledWith(null);
    expect(screen.getByRole("status").textContent).toBe("");

    fireEvent.click(
      screen.getByRole("button", { name: "Auf Deutsch anzeigen" }),
    );
    expect(onFieldsChange).toHaveBeenLastCalledWith(FIELDS);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it("shows a translation this page already fetched straight away", async () => {
    answer({ fields: FIELDS, cached: true });
    const first = mount("de");
    fireEvent.click(
      screen.getByRole("button", { name: "Auf Deutsch anzeigen" }),
    );
    await screen.findByRole("button", { name: "Original anzeigen" });
    first.unmount();

    const { onFieldsChange } = mount("de");
    fireEvent.click(
      screen.getByRole("button", { name: "Auf Deutsch anzeigen" }),
    );
    expect(onFieldsChange).toHaveBeenCalledWith(FIELDS);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["{ fields: null }", () => answer({ fields: null })],
    ["a 429", () => answer({ error: "slow down" }, false)],
    [
      "a network failure",
      () => mockFetch.mockRejectedValueOnce(new Error("x")),
    ],
  ])("keeps the English and says so on %s", async (_label, fail) => {
    fail();
    const { onFieldsChange } = mount("de");
    fireEvent.click(
      screen.getByRole("button", { name: "Auf Deutsch anzeigen" }),
    );
    await screen.findByText(deMessages.unavailable);
    expect(onFieldsChange).not.toHaveBeenCalled();
    // The control stays, so focus is not dropped and the reader can retry.
    expect(
      screen.getByRole("button", { name: "Auf Deutsch anzeigen" }),
    ).toBeTruthy();
  });
});
