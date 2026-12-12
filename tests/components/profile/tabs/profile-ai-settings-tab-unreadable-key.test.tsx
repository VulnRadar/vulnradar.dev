/**
 * A saved AI key that no longer decrypts refuses every AI call for the
 * account instead of quietly sending its scans to the instance's AI, so the
 * AI tab has to say so, above the key, in words that say what to do.
 *
 * No DOM in this suite (vitest runs `node`): renderToStaticMarkup.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Intl } from "@/tests/_helpers/intl";

const { AiProviderSummary } =
  await import("@/components/profile/tabs/profile-ai-settings-tab");
const { UNREADABLE_AI_KEY_MESSAGE } = await import("@/lib/ai/unreadable-key");

const OWN = {
  useVulnradarAi: false,
  aiDisabled: false,
  provider: "openai",
  modelId: "gpt-4o",
  apiKeyLast4: null,
  baseUrl: null,
};

function render(keyUnreadable?: boolean): string {
  return renderToStaticMarkup(
    <Intl>
      <AiProviderSummary
        config={{ ...OWN, keyUnreadable }}
        onEdit={() => {}}
        onReset={() => {}}
        resetting={false}
      />
    </Intl>,
  );
}

describe("AiProviderSummary: a saved key that does not decrypt", () => {
  it("shows the warning above the key", () => {
    const html = render(true);
    const alertAt = html.indexOf(
      UNREADABLE_AI_KEY_MESSAGE.replace(">", "&gt;"),
    );

    expect(alertAt).toBeGreaterThan(-1);
    expect(alertAt).toBeLessThan(html.indexOf("API key"));
    // The shared alert in its warning tone, not hand-rolled markup.
    expect(html).toContain("--warning");
  });

  it("shows nothing of the kind for a key that reads", () => {
    expect(render(false)).not.toContain("could not be read");
    expect(render(undefined)).not.toContain("could not be read");
  });
});
