/**
 * The empty state is a solid panel with one quiet mark, a title, a sentence and
 * the action that fills the list. No dashed box, no illustration.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Inbox } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";

describe("EmptyState", () => {
  it("is a solid panel, not a dashed placeholder", () => {
    const html = renderToStaticMarkup(<EmptyState title="No scans yet" />);
    expect(html).toContain("rounded-xl border");
    expect(html).not.toContain("border-dashed");
  });

  it("puts the first-run action and its sibling on one wrapping row", () => {
    const html = renderToStaticMarkup(
      <EmptyState
        icon={Inbox}
        title="No scans yet"
        description="Every scan you run lands here."
        action={
          <>
            <a href="/dashboard">Scan a site</a>
            <a href="/demo">Try the demo scan</a>
          </>
        }
      />,
    );
    expect(html).toContain("flex-wrap");
    expect(html).toContain("Scan a site");
    expect(html).toContain("Try the demo scan");
    expect(html).toContain('aria-hidden="true"');
  });

  it("announces a failed list and nothing else", () => {
    expect(
      renderToStaticMarkup(<EmptyState tone="error" title="Could not load" />),
    ).toContain('role="alert"');
    expect(
      renderToStaticMarkup(<EmptyState title="No scans match" />),
    ).not.toContain("role=");
  });
});
