// @vitest-environment jsdom
/**
 * The domain control panel reads its words from the catalog: rendered in
 * German, its first frame (the block check and the scan list loading) says
 * what domains.json says in German.
 */
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import "../../_helpers/dom";
import { DomainControlPanel } from "@/components/domains/domain-control-panel";
import { getMessages } from "@/lib/i18n/messages";
import { intlWrapperFor } from "../teams/_translate";

vi.stubGlobal("fetch", () => new Promise(() => {}));

const wrapper = await intlWrapperFor("de");
const de = (await getMessages("de")) as unknown as {
  domains: Record<string, string>;
};

describe("DomainControlPanel in German", () => {
  it("prints German words while it loads, not English ones", () => {
    const { container } = render(
      <DomainControlPanel domainId={1} domain="example.com" />,
      { wrapper },
    );
    const text = container.textContent ?? "";
    expect(text).toContain(de.domains.blockChecking);
    expect(text).toContain(de.domains.listHeading);
    expect(text).toContain(de.domains.loadingScans);
    expect(text).not.toContain("Scans anyone can see");
    expect(text).not.toContain("Loading scans of this domain");
  });
});
