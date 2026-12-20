import { lazy, type ComponentType, type ReactNode } from "react";
import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

import {
  DocsTable,
  EndpointTable,
  FieldTable,
  ParamTable,
} from "@/components/docs/docs-table";

describe("ParamTable on a phone", () => {
  const html = renderToStaticMarkup(
    <ParamTable
      params={[
        {
          name: "a_very_long_parameter_name",
          type: "string",
          description: "What it does.",
          required: true,
          default: "none-set",
        },
        { name: "plain", type: "number", description: "Second." },
      ]}
    />,
  );

  it("renders stacked blocks below sm and the table from sm", () => {
    expect(html).toContain("sm:hidden");
    expect(html).toMatch(/<dl[^>]*divide-y/);
    expect(html).toMatch(/class="[^"]*\bhidden\b[^"]*sm:block[^"]*"/);
    expect(html).toContain("<table");
  });

  it("shows name, type, required, default, then the description", () => {
    const stacked = html.slice(0, html.indexOf("<table"));
    const order = [
      "a_very_long_parameter_name",
      "string",
      "required",
      "Default: none-set",
      "What it does.",
    ].map((text) => stacked.indexOf(text));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("lets a long key wrap anywhere", () => {
    expect(html).toContain("wrap-anywhere");
  });

  it("omits the default line for a parameter without one", () => {
    expect(
      html.slice(0, html.indexOf("<table")).match(/Default:/g),
    ).toHaveLength(1);
  });
});

describe("FieldTable on a phone", () => {
  it("stacks field, type and description", () => {
    const html = renderToStaticMarkup(
      <FieldTable
        fields={[{ field: "scanId", type: "number", description: "The id." }]}
      />,
    );
    const stacked = html.slice(0, html.indexOf("<table"));
    expect(stacked).toContain("sm:hidden");
    expect(stacked).toContain("scanId");
    expect(stacked).toContain("The id.");
  });
});

describe("DocsTable on a phone", () => {
  const html = renderToStaticMarkup(
    <DocsTable
      columns={[
        { key: "setting", header: "Setting" },
        { key: "tier", header: "Tier" },
        { key: "type", header: "Type" },
        { key: "default", header: "Default" },
        { key: "description", header: "Description" },
      ]}
      data={[
        {
          setting: "CONFIG_X",
          tier: "Runtime",
          type: "number",
          default: "10",
          description: "How many.",
        },
      ]}
    />,
  );
  const stacked = html.slice(0, html.indexOf("<table"));

  it("gives every column a labelled row", () => {
    expect(stacked).toContain(">Default</dt>");
    expect(stacked).toContain(">Description</dt>");
  });

  it("folds Tier and Type into one mono line under the key", () => {
    expect(stacked).toContain("Runtime, number");
    expect(stacked).not.toContain(">Tier</dt>");
    expect(stacked).not.toContain(">Type</dt>");
    expect(stacked.indexOf("CONFIG_X")).toBeLessThan(
      stacked.indexOf("Runtime, number"),
    );
  });
});

describe("a DocsTable cell holding a link", () => {
  const html = renderToStaticMarkup(
    <DocsTable
      columns={[
        { key: "symptom", header: "Symptom" },
        { key: "fix", header: "Fix" },
      ]}
      data={[{ symptom: "502", fix: <a href="#tls">TLS</a> }]}
    />,
  );

  it("renders the link in the stacked rows and in the table", () => {
    expect(html.match(/<a href="#tls">TLS<\/a>/g)).toHaveLength(2);
  });
});

describe("a DocsTable key column on a phone", () => {
  const html = renderToStaticMarkup(
    <DocsTable
      columns={[
        {
          key: "name",
          header: "Name",
          className: "font-mono whitespace-nowrap w-1/3",
        },
        { key: "what", header: "What" },
      ]}
      data={[{ name: "A_LONG_CONSTANT_NAME", what: "Something." }]}
    />,
  );
  const stacked = html.slice(0, html.indexOf("<table"));

  it("keeps the column's type treatment", () => {
    expect(stacked).toContain("font-mono");
  });

  it("drops the nowrap and width that belong to the table", () => {
    expect(stacked).not.toContain("whitespace-nowrap");
    expect(stacked).not.toContain("w-1/3");
    expect(html.slice(html.indexOf("<table"))).toContain("whitespace-nowrap");
  });
});

describe("EndpointTable on a phone", () => {
  const html = renderToStaticMarkup(
    <EndpointTable
      endpoints={[
        {
          endpoint: "/api/v4/scans",
          method: "POST",
          description: "Start a scan.",
          href: "#start-scan",
        },
      ]}
    />,
  );
  const stacked = html.slice(0, html.indexOf("<table"));

  it("stacks each row below sm so the description is not off-screen", () => {
    expect(stacked).toContain("sm:hidden");
    expect(stacked).toContain("POST");
    expect(stacked).toContain("Start a scan.");
    expect(html.slice(html.indexOf("<table"))).toContain("Description");
  });

  it("hides the scroller below sm like the other tables", () => {
    expect(html).toMatch(/class="[^"]*hidden[^"]*overflow-x-auto/);
  });

  it("gives the endpoint link a 24px target", () => {
    expect(html.match(/<a href="#start-scan"[^>]*min-h-6/g)).toHaveLength(2);
  });
});

describe("DocsTable cells that are not plain elements", () => {
  // A server page's elements can reach this client component as deferred
  // (lazy) references; /docs/checks printed "[object Object]" for them.
  const deferred = lazy(
    () =>
      ({
        // oxlint-disable-next-line unicorn/no-thenable -- a thenable that resolves at once, so React reads the lazy node without suspending
        then: (resolve: (m: { default: ReactNode }) => void) =>
          resolve({ default: <a href="/checks/category/email">Email</a> }),
      }) as unknown as Promise<{ default: ComponentType }>,
  );

  it("renders a deferred link instead of printing it as an object", () => {
    const html = renderToStaticMarkup(
      <DocsTable
        columns={[
          { key: "category", header: "Category" },
          { key: "count", header: "Checks" },
        ]}
        data={[{ category: deferred, count: 35 }]}
      />,
    );
    expect(html).not.toContain("[object Object]");
    expect(html).toContain('href="/checks/category/email"');
    expect(html).toContain(">35<");
  });
});

describe("DocsTable key column width", () => {
  const render = (key: string, className?: string) =>
    renderToStaticMarkup(
      <DocsTable
        columns={[
          { key: "seen", header: "What you see", className },
          { key: "means", header: "What it usually is" },
        ]}
        data={[
          { seen: key, means: "A long description that would take the room." },
        ]}
      />,
    );

  it("gives a column of sentences a third of the table, not a word per line", () => {
    expect(render("The target's hostname could not be resolved.")).toMatch(
      /<th scope="row" class="[^"]*w-\[30%\]/,
    );
  });

  it("leaves short keys and call-site widths alone", () => {
    expect(render("headers")).not.toContain("w-[30%]");
    const sized = render(
      "The target's hostname could not be resolved.",
      "w-[40%]",
    );
    expect(sized).toContain("w-[40%]");
    expect(sized).not.toContain("w-[30%]");
  });
});
