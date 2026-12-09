import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import { DocsFigure } from "@/components/docs/docs-figure";
import { DocsStep, DocsSteps } from "@/components/docs/docs-steps";

describe("DocsFigure", () => {
  const html = renderToStaticMarkup(
    <DocsFigure
      src="/docs/shared-report.png"
      alt="The shared report page, with the Copy link button in the header"
      width={1600}
      height={1000}
      caption="What a signed-out visitor sees."
    />,
  );

  it("is framed as a small card and never wider than its column", () => {
    expect(html).toContain("rounded-lg border border-border");
    expect(html).not.toContain("rounded-xl");
    expect(html).toContain("max-w-full");
    expect(html).toContain("h-auto");
  });

  it("keeps the alt text it was given", () => {
    expect(html).toContain('alt="The shared report page');
  });
});

describe("a figure inside a step on a phone", () => {
  const html = renderToStaticMarkup(
    <DocsSteps>
      <DocsStep title="Open it">
        <DocsFigure
          src="/docs/shared-report.png"
          alt="The shared report page"
          width={800}
          height={500}
          caption="c"
        />
      </DocsStep>
    </DocsSteps>,
  );

  it("only a code block is pulled to the screen edge, not a screenshot", () => {
    expect(html).toContain("[&amp;_figure.not-prose]:-ml-12");
    expect(html).not.toContain("[&amp;_figure]:-ml-12");
  });
});
