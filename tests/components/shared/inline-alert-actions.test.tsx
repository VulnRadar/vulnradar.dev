/**
 * An alert may carry the actions that answer it (Try again, See plans) inside
 * its own box, below the message, so they wrap with it on a phone.
 */
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { InlineAlert } from "@/components/shared/inline-alert";

describe("InlineAlert actions", () => {
  it("renders the actions after the message, in a wrapping row", () => {
    const html = renderToStaticMarkup(
      <InlineAlert
        tone="error"
        title="The list could not be loaded."
        actions={<button type="button">Try again</button>}
      >
        Your scans are safe; this is only the list.
      </InlineAlert>,
    );
    expect(html.indexOf("this is only the list")).toBeLessThan(
      html.indexOf("Try again"),
    );
    expect(html).toContain("flex flex-wrap");
  });

  it("draws no empty row without actions", () => {
    expect(
      renderToStaticMarkup(<InlineAlert tone="info">Hello</InlineAlert>),
    ).not.toContain("mt-2 flex flex-wrap");
  });
});
