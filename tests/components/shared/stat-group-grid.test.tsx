import { describe, it, expect } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { StatFacts, StatGroupGrid } from "@/components/shared/stat-group-grid";

describe("StatGroupGrid", () => {
  const out = renderToStaticMarkup(
    <StatGroupGrid
      label="Totals"
      groups={[
        {
          title: "Accounts",
          items: [
            { term: "Users", value: 412 },
            { term: "2FA enabled", value: 171, note: "42%" },
          ],
        },
        { title: "Activity", items: [{ term: "Scans", value: "18,240" }] },
      ]}
    />,
  );

  it("is a named group of titled groups of term and value pairs", () => {
    expect(out).toContain('role="group" aria-label="Totals"');
    expect(out).toContain(">Accounts</h3>");
    expect(out).toContain("<dt");
    expect(out).toContain("2FA enabled");
    expect(out).toContain(">42%</small>");
  });

  it("is one column below 900px and three from there", () => {
    expect(out).toContain("grid-cols-1");
    expect(out).toContain("min-[900px]:grid-cols-3");
  });

  it("uses the nested panel tone, not the page panel's", () => {
    expect(out).toContain("rounded-xl border border-border/50 bg-card/50");
    expect(out).not.toMatch(/ border border-border bg-card /);
  });

  it("keeps every value in the foreground colour", () => {
    expect(out).not.toMatch(/<dd[^>]*(severity|text-\[hsl|success|warning)/);
  });
});

describe("StatFacts", () => {
  const out = renderToStaticMarkup(
    <StatFacts
      facts={[
        {
          term: "Last run",
          value: "Succeeded 10 hours ago",
          dot: "success",
          note: "Dec 8, 2:00 AM",
        },
        { term: "Local backups", value: 5 },
      ]}
    />,
  );

  it("draws the status dot, hidden from assistive tech, before the value", () => {
    expect(out).toMatch(
      /<span aria-hidden="true" class="[^"]*bg-\[hsl\(var\(--success\)\)\]"><\/span>Succeeded/,
    );
  });

  it("puts the note on its own line under the value", () => {
    expect(out).toMatch(/<small class="block[^"]*">Dec 8, 2:00 AM<\/small>/);
  });

  it("gives the first fact the whole first row on a phone", () => {
    expect(out).toContain("col-span-2 sm:col-span-1");
  });
});
