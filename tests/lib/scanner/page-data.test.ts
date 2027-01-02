import { describe, expect, it } from "vitest";
import { buildPageContext } from "@/lib/scanner/page-context";
import { pageData } from "@/lib/scanner/page-data";

const read = (html: string) => [
  ...pageData(
    buildPageContext(
      "https://www.example.test/profile",
      new Headers({ "content-type": "text/html" }),
      `<!doctype html><html><body>${html}</body></html>`,
    ),
  ),
];

describe("pageData", () => {
  it("joins what Next.js sends in several pushes", () => {
    expect(
      read(
        `<script>self.__next_f.push([1,"5:{\\"user\\":{\\"na"])</script>` +
          `<script>self.__next_f.push([1,"me\\":\\"Sam\\"}}\\n"])</script>`,
      ),
    ).toEqual([]);
    expect(
      read(
        `<script>self.__next_f.push([1,"5:{\\"user\\":{\\"na"]);self.__next_f.push([1,"me\\":\\"Sam\\"}}\\n"])</script>`,
      ),
    ).toEqual([{ from: "Next.js", value: { user: { name: "Sam" } } }]);
  });

  it("puts Nuxt's flat list together again", () => {
    expect(
      read(
        `<script type="application/json" id="__NUXT_DATA__">[["ShallowReactive",1],{"data":2},{"user":3},{"name":4,"tags":5},"Sam",[6],"a"]</script>`,
      ),
    ).toEqual([
      { from: "Nuxt", value: { data: { user: { name: "Sam", tags: ["a"] } } } },
    ]);
  });

  it("stops at a list that points back at itself", () => {
    expect(
      read(
        `<script type="application/json">[{"self":0,"name":1},"Sam"]</script>`,
      ),
    ).toEqual([{ from: "Nuxt", value: { self: null, name: "Sam" } }]);
  });

  it("reads names without quotes, dates and void 0", () => {
    expect(
      read(
        `<script>window.__STATE__={user:{name:"a, b: c",at:new Date(5),x:void 0}};go()</script>`,
      ),
    ).toEqual([
      {
        from: "__STATE__",
        value: { user: { name: "a, b: c", at: 5, x: null } },
      },
    ]);
  });

  it("leaves structured data, broken JSON and linked scripts alone", () => {
    expect(
      read(
        `<script type="application/ld+json">{"name":"Sam"}</script>` +
          `<script type="application/json">{"name":</script>` +
          `<script>window.__STATE__={"name":"Sam"</script>` +
          `<script src="/a.js"></script><div data-user="{nope}"></div>`,
      ),
    ).toEqual([]);
  });

  it("is quick on pages made to be slow", () => {
    const pages = [
      `<script>${"window.__A={".repeat(40_000)}</script>`,
      `<script>${"self.__next_f.push([".repeat(25_000)}</script>`,
      `<script>__sveltekit_x;${"data:[null,".repeat(40_000)}</script>`,
      `<script>streamController.enqueue("${"\\\\".repeat(200_000)}</script>`,
      `<script>window.__A={${"a:".repeat(200_000)}}</script>`,
      `<script>window.__A={${"{ ".repeat(200_000)}</script>`,
      `<script type="application/json">[${'{"a":1,"b":1},'.repeat(1)}{"a":2,"b":2},${Array.from({ length: 3000 }, (_, i) => `{"a":${i + 3},"b":${i + 3}}`).join(",")},1]</script>`,
    ];
    const nested = "[0,".repeat(20_000) + "1" + "]".repeat(20_000);
    pages.push(`<astro-island props='{"a":${nested}}'></astro-island>`);
    for (const page of pages) {
      const from = performance.now();
      read(page);
      expect(performance.now() - from).toBeLessThan(1500);
    }
  });
});
