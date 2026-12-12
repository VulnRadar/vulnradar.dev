/**
 * The two-factor callout on Profile > Security: one sentence for an account
 * without two-factor, nothing for one that has it, and no second place that
 * nags (no modal, no banner).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TwoFactorNudge } from "@/components/profile/tabs/profile-security-tab";
import { Intl } from "@/tests/_helpers/intl";

const SOURCE = readFileSync(
  path.join(process.cwd(), "components/profile/tabs/profile-security-tab.tsx"),
  "utf8",
);

describe("TwoFactorNudge", () => {
  it("says why, in one sentence, when two-factor is off", () => {
    const html = renderToStaticMarkup(
      <Intl>
        <TwoFactorNudge enabled={false} />
      </Intl>,
    );
    expect(html).toContain(
      "A scanner account holds the map of your weak spots. Two-factor keeps someone with your password out.",
    );
    expect(html).not.toContain("<button");
  });

  it("renders nothing when two-factor is on", () => {
    expect(
      renderToStaticMarkup(
        <Intl>
          <TwoFactorNudge enabled />
        </Intl>,
      ),
    ).toBe("");
  });

  it("sits in the two-step section, driven by the tab's own two-factor state", () => {
    expect(SOURCE).toContain("<TwoFactorNudge enabled={totpEnabled} />");
    expect(SOURCE.match(/<TwoFactorNudge/g)).toHaveLength(1);
  });
});
