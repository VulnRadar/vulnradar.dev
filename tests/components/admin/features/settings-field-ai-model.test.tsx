// @vitest-environment jsdom
/** The AI model row: the provider's list, a typed ID, and what Default means. */
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SettingField } from "@/components/admin/features/settings-field";

// The component reads its words from the provider; no provider here, so the
// hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../../shared/_intl")).englishIntl(await importOriginal()),
);

const choices = {
  provider: "OpenAI",
  models: [{ id: "gpt-x", label: "GPT X" }],
  fallback: "from-env",
};

function Row({
  saved = "",
  aiModel = choices,
}: {
  saved?: string;
  aiModel?: typeof choices | null;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <>
      <SettingField
        fieldKey="AI_MODEL"
        state={{
          value: draft ?? saved,
          isOverridden: saved !== "",
          isCustomized: saved !== "",
          isPending: draft !== null,
          isResetting: false,
          secretIsSet: false,
          aiModel,
        }}
        onChange={(_key, value) => setDraft(String(value))}
        onResetRequest={() => {}}
      />
      <button onClick={() => setDraft(null)}>Discard</button>
      <output data-testid="draft">{draft}</output>
    </>
  );
}

const select = () =>
  screen.getByRole("combobox", { name: "AI model" }) as HTMLSelectElement;
const typed = () => screen.queryByRole("textbox", { name: "Model ID" });

afterEach(cleanup);

describe("the AI model setting", () => {
  it("offers the provider's models and names the default", () => {
    render(<Row />);
    expect([...select().options].map((o) => o.text)).toEqual([
      "Default (from-env)",
      "GPT X",
      "Other model",
    ]);
    fireEvent.change(select(), { target: { value: "gpt-x" } });
    expect(screen.getByTestId("draft").textContent).toBe("gpt-x");
    expect(typed()).toBeNull();
  });

  it("takes a typed ID, and discarding puts the list back", () => {
    render(<Row />);
    fireEvent.change(select(), { target: { value: "__other__" } });
    fireEvent.change(typed()!, { target: { value: "vendor/new" } });
    expect(screen.getByTestId("draft").textContent).toBe("vendor/new");
    // An ID that happens to be on the list does not close the box mid-word.
    fireEvent.change(typed()!, { target: { value: "gpt-x" } });
    expect(typed()).not.toBeNull();
    fireEvent.click(screen.getByText("Discard"));
    expect(typed()).toBeNull();
    expect(select().value).toBe("");
  });

  it("shows a saved ID the list does not have", () => {
    render(<Row saved="vendor/old" />);
    expect((typed() as HTMLInputElement).value).toBe("vendor/old");
  });

  it("is a plain text box when no AI endpoint is configured", () => {
    render(<Row aiModel={null} />);
    expect(screen.getByRole("textbox", { name: "AI model" })).toBeTruthy();
  });
});
