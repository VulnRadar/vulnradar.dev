import { describe, expect, it } from "vitest";
import { validateTable } from "@/lib/scanner/inventory/engine";
import { BACKEND_FRAMEWORK_FINGERPRINTS } from "@/lib/scanner/inventory/fingerprints/backend-frameworks";
import { SERVER_FINGERPRINTS } from "@/lib/scanner/inventory/fingerprints/servers";
import {
  loadFixture,
  runFixture,
  runModuleFixtures,
} from "../_fixture-harness";
import { assertTableLinear, detectHeaders } from "./_headers";

// Django implies Python, which servers.ts defines.
const TABLE = [...BACKEND_FRAMEWORK_FINGERPRINTS, ...SERVER_FINGERPRINTS];
const NAMES = BACKEND_FRAMEWORK_FINGERPRINTS.map((f) => f.name);

describe("backend frameworks table", () => {
  it("is sound next to the servers table", () => {
    expect(validateTable(TABLE)).toEqual([]);
  });

  it("holds only linear patterns", () => {
    assertTableLinear(BACKEND_FRAMEWORK_FINGERPRINTS);
  });

  it("has a fixture for every product", () => {
    const covered = new Set<string>();
    for (const slug of [
      "redmine-passenger-apache-ubuntu",
      "aspnet-mvc-azure-arr",
      "tomcat-coyote-jetty-kestrel",
      "express-powered-by",
      "nextjs-powered-by-header",
      "django-csrf-cookie-and-form",
    ]) {
      for (const must of loadFixture(slug).expect.must) covered.add(must.name);
    }
    expect(NAMES.filter((name) => !covered.has(name))).toEqual([]);
  });
});

runModuleFixtures(TABLE, NAMES);

describe("captures", () => {
  const detections = (slug: string) =>
    new Map(runFixture(loadFixture(slug), TABLE).map((d) => [d.name, d]));

  it("redmine: Redmine, and Rails both from the cookie and from the page's own markers", () => {
    const found = detections("redmine-passenger-apache-ubuntu");
    expect(found.get("Redmine")?.evidence[0]).toBe("cookie _redmine_session");
    const rails = found.get("Ruby on Rails");
    expect(rails?.evidence).toEqual(
      expect.arrayContaining([
        "implied by Redmine",
        "meta csrf-param",
        "header x-runtime",
      ]),
    );
  });

  it("x-runtime alone is too weak to name Rails", () => {
    const [rails] = detectHeaders(TABLE, { "x-runtime": "0.047125" });
    expect(rails).toBeUndefined();
  });

  it("iis capture: ASP.NET reports the CLR version, MVC its release, ARR stays likely", () => {
    const found = detections("aspnet-mvc-azure-arr");
    expect(found.get("ASP.NET")).toMatchObject({
      version: "4.0.30319",
      versionKind: "exact",
    });
    expect(found.get("ASP.NET MVC")).toMatchObject({
      version: "5.3",
      versionKind: "exact",
    });
    expect(found.get("Azure App Service (ARR)")?.confidence).toBe(65);
    // Neither cookie value reaches a detection.
    expect(JSON.stringify([...found.values()])).not.toMatch(/xxxx/);
  });

  it("django capture: a nginx and Varnish front with no Django signal names no Django", () => {
    const found = detections("django-marketing-no-signal");
    expect([...found.keys()]).toEqual(["nginx"]);
  });
});

describe("Django", () => {
  it("is certain with the cookie and the form field, likely with the cookie alone", () => {
    const both = new Map(
      runFixture(loadFixture("django-csrf-cookie-and-form"), TABLE).map((d) => [
        d.name,
        d,
      ]),
    );
    expect(both.get("Django")?.confidence).toBe(92);
    const [cookieOnly] = detectHeaders(TABLE, {
      "set-cookie": "csrftoken=abc; Path=/",
    });
    expect(cookieOnly).toMatchObject({ name: "Django", confidence: 60 });
  });

  it("keeps the Python it implies versionless", () => {
    const python = detectHeaders(TABLE, {
      "set-cookie": "csrftoken=abc; Path=/",
    }).find((d) => d.name === "Python");
    expect(python).toBeDefined();
    expect(python?.version).toBeUndefined();
  });
});

// One row per header or cookie the table this replaced understood, so each
// still names the same product in the same category.
describe("old PRODUCT_MAP and cookie markers", () => {
  const rows: [Record<string, string>, string, string, string?][] = [
    [{ "x-powered-by": "Express" }, "Express", "framework"],
    [{ "set-cookie": "connect.sid=s%3Aabc; Path=/" }, "Express", "framework"],
    [{ "x-powered-by": "PHP/8.1.2, Express" }, "Express", "framework"],
    [{ "x-powered-by": "Next.js" }, "Next.js", "framework"],
    [{ "x-powered-by": "NextJS" }, "Next.js", "framework"],
    [{ "x-powered-by": "Next.js 14.1.0" }, "Next.js", "framework", "14.1.0"],
    [{ "x-powered-by": "ASP.NET" }, "ASP.NET", "framework"],
    [{ "x-aspnet-version": "4.0.30319" }, "ASP.NET", "framework", "4.0.30319"],
    [
      { "set-cookie": "ASP.NET_SessionId=abc; path=/; HttpOnly" },
      "ASP.NET",
      "framework",
    ],
    [{ "x-powered-by": "Servlet/3.0; JSP/2.2" }, "Servlet", "runtime", "3.0"],
    [{ "x-powered-by": "Servlet/2.5 JSP/2.1" }, "Servlet", "runtime", "2.5"],
    [{ "set-cookie": "JSESSIONID=abc; Path=/; HttpOnly" }, "Java", "runtime"],
    [
      { "set-cookie": "_redmine_session=abc; path=/" },
      "Redmine",
      "application",
    ],
    [
      { "set-cookie": "ARRAffinity=abc;Path=/;HttpOnly" },
      "Azure App Service (ARR)",
      "cdn",
    ],
    [
      { "set-cookie": "ARRAffinitySameSite=abc;Path=/" },
      "Azure App Service (ARR)",
      "cdn",
    ],
    [{ "x-aspnetmvc-version": "5.3" }, "ASP.NET MVC", "framework", "5.3"],
    [{ "x-aspnetmvc-version": "5.2.9" }, "ASP.NET MVC", "framework", "5.2.9"],
  ];

  it.each(rows)("%j names %s", (headers, name, category, version) => {
    const found = detectHeaders(TABLE, headers).find((d) => d.name === name);
    expect(found).toBeDefined();
    expect(found?.category).toBe(category);
    expect(found?.version).toBe(version);
    expect(found?.confidence).toBeGreaterThanOrEqual(60);
  });

  it("lets MVC imply ASP.NET without a version of its own", () => {
    const aspnet = detectHeaders(TABLE, { "x-aspnetmvc-version": "5.3" }).find(
      (d) => d.name === "ASP.NET",
    );
    expect(aspnet?.version).toBeUndefined();
    expect(aspnet?.evidence).toEqual(["implied by ASP.NET MVC"]);
  });

  it("does not take a lookalike for Express or ASP.NET", () => {
    for (const value of ["ExpressionEngine", "Express-Cache", "NotASP.NET"]) {
      expect(detectHeaders(TABLE, { "x-powered-by": value })).toEqual([]);
    }
  });

  it("does not take a plain cookie for a framework", () => {
    expect(
      detectHeaders(TABLE, { "set-cookie": "sessionid=abc; Path=/" }),
    ).toEqual([]);
  });
});
