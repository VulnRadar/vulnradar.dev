import { describe, expect, it } from "vitest";
import { detect, validateTable } from "@/lib/scanner/inventory/engine";
import { phpFrameworkFingerprints as TABLE } from "@/lib/scanner/inventory/fingerprints/php-frameworks";
import { buildInventoryInput } from "@/lib/scanner/inventory/input";
import { assertLinear } from "../_assert-linear";
import {
  listFixtures,
  loadFixture,
  runFixture,
  runModuleFixtures,
} from "../_fixture-harness";

const NAMES = TABLE.map((fingerprint) => fingerprint.name);

/** Run the table on a hand-built response. Cookies are `name=value` strings. */
function run(
  options: {
    headers?: Record<string, string>;
    cookies?: string[];
    body?: string;
    url?: string;
  } = {},
) {
  const headers = new Headers(options.headers);
  for (const cookie of options.cookies ?? []) {
    headers.append("set-cookie", `${cookie}; path=/`);
  }
  const found = detect(
    buildInventoryInput(
      headers,
      options.body ?? "",
      options.url ?? "https://example.test/",
    ),
    TABLE,
  );
  return new Map(found.map((detection) => [detection.name, detection]));
}

const ENVELOPE = `eyJpdiI6${"x".repeat(120)}`;

runModuleFixtures(TABLE, NAMES);

describe("php framework table", () => {
  it("is sound", () => {
    expect(validateTable(TABLE)).toEqual([]);
  });

  it("keeps every regular expression linear on hostile markup", () => {
    for (const fingerprint of TABLE) {
      for (const rule of fingerprint.rules) {
        const patterns = [
          "match" in rule ? rule.match : undefined,
          "valueMatch" in rule ? rule.valueMatch : undefined,
          "name" in rule && rule.name instanceof RegExp ? rule.name : undefined,
        ];
        for (const pattern of patterns) {
          if (pattern) assertLinear(pattern);
        }
      }
    }
  });

  it("has a synthetic fixture for every product with a vendor-docs rule", () => {
    const synthetic = new Set<string>();
    for (const slug of listFixtures()) {
      const { expect: expectation } = loadFixture(slug);
      if (expectation.kind !== "synthetic") continue;
      for (const must of expectation.must) synthetic.add(must.name);
    }
    const unproven = TABLE.filter((fingerprint) =>
      fingerprint.rules.some((rule) => rule.provenance === "vendor-docs"),
    ).map((fingerprint) => fingerprint.name);
    expect(unproven.length).toBeGreaterThan(0);
    for (const name of unproven) expect(synthetic).toContain(name);
  });

  it("marks every rule taken from webappanalyzer with its technology", () => {
    const marked = new Set<string>();
    for (const fingerprint of TABLE) {
      for (const rule of fingerprint.rules) {
        if (rule.provenance === "wappalyzer") {
          expect(rule.source?.upstream).toBe("webappanalyzer");
        }
        if (rule.source) marked.add(rule.source.technology);
      }
    }
    expect([...marked].sort()).toEqual([
      "CakePHP",
      "CodeIgniter",
      "Laravel",
      "Livewire",
      "PHP",
    ]);
  });
});

describe("the billing portal page shape", () => {
  const found = new Map(
    runFixture(loadFixture("laravel-livewire-billing-portal"), TABLE).map(
      (detection) => [detection.name, detection],
    ),
  );

  it("identifies Laravel, Livewire and PHP and no product on top of them", () => {
    expect(found.get("Laravel")?.confidence).toBeGreaterThanOrEqual(99);
    expect(found.get("Livewire")?.confidence).toBeGreaterThanOrEqual(98);
    expect(found.get("PHP")?.confidence).toBeGreaterThanOrEqual(95);
    expect([...found.keys()].sort()).toEqual(["Laravel", "Livewire", "PHP"]);
  });

  it("explains itself with labels and never with a cookie value", () => {
    const laravel = found.get("Laravel");
    expect(laravel?.evidence).toEqual(
      expect.arrayContaining([
        "cookie example-llc-session",
        "cookie XSRF-TOKEN",
        "implied by Livewire",
      ]),
    );
    expect(found.get("PHP")?.version).toBeUndefined();
    expect(JSON.stringify([...found.values()])).not.toContain("eyJpdiI6");
  });
});

describe("the Statamic page shape", () => {
  it("reports Statamic on Laravel on PHP, with Inertia beside them", () => {
    const found = new Map(
      runFixture(loadFixture("laravel-statamic"), TABLE).map((detection) => [
        detection.name,
        detection,
      ]),
    );
    expect(found.get("Statamic")?.category).toBe("cms");
    expect(found.get("Statamic")?.confidence).toBeGreaterThanOrEqual(99);
    expect(found.get("Laravel")?.confidence).toBe(100);
    expect(found.get("PHP")?.confidence).toBe(100);
    expect(found.get("Inertia.js")?.confidence).toBeGreaterThanOrEqual(95);
  });
});

describe("Laravel in a renamed app", () => {
  it("counts a session cookie with the encrypted envelope, hyphen or not", () => {
    for (const name of [
      "acme-billing-session",
      "acme_billing_session",
      "x-session",
    ]) {
      expect(
        run({ cookies: [`${name}=${ENVELOPE}`] }).get("Laravel"),
        name,
      ).toMatchObject({ confidence: 95 });
    }
  });

  it("does not count a session cookie whose value is not the envelope", () => {
    for (const value of ["abc123", "x".repeat(120), `a${ENVELOPE}`]) {
      expect(run({ cookies: [`acme_session=${value}`] }).has("Laravel")).toBe(
        false,
      );
    }
  });

  it("does not count an envelope in a cookie that is not a session", () => {
    expect(run({ cookies: [`acme_cart=${ENVELOPE}`] }).has("Laravel")).toBe(
      false,
    );
  });

  it("keeps the stock laravel_session cookie, plain value or not", () => {
    expect(
      run({ cookies: ["laravel_session=abc"] }).get("Laravel"),
    ).toMatchObject({ confidence: 95 });
  });

  it("adds up the weak signals but not past the floor on one of them", () => {
    expect(run({ cookies: ["XSRF-TOKEN=abc"] }).has("Laravel")).toBe(false);
    const token = "a".repeat(40);
    const page = run({
      cookies: ["XSRF-TOKEN=abc"],
      body: `<meta name="csrf-token" content="${token}"><input type="hidden" name="_token" value="${token}"><script src="/build/assets/app-CuTfkZhg.js"></script>`,
    });
    // 40, 15, 30 and 20 together: 100 * (1 - 0.6 * 0.85 * 0.7 * 0.8) = 71.
    expect(page.get("Laravel")?.confidence).toBe(71);
  });
});

describe("Livewire", () => {
  it("is found by a wire attribute when the script path is custom", () => {
    const found = run({
      body: '<div wire:id="a1b2c3" wire:snapshot="{}"></div>',
    });
    expect(found.get("Livewire")?.confidence).toBe(90);
    expect(found.get("Laravel")?.confidence).toBe(90);
    expect(found.get("PHP")?.confidence).toBe(90);
  });

  it("is found at the stock script path and at a hashed one", () => {
    for (const path of [
      "/livewire/livewire.js",
      "/livewire-3f8a23f8/livewire.min.js",
    ]) {
      expect(
        run({ body: `<script src="${path}?id=1"></script>` }).get("Livewire")
          ?.confidence,
      ).toBe(98);
    }
  });

  it("ignores a stylesheet that mentions wire: in its text", () => {
    expect(
      run({ body: "<style>[wire\\:loading]{display:none}</style>" }).has(
        "Livewire",
      ),
    ).toBe(false);
  });
});

describe("PHP", () => {
  it("reads the version from X-Powered-By and from a Server token", () => {
    expect(
      run({ headers: { "x-powered-by": "PHP/8.4.27" } }).get("PHP"),
    ).toMatchObject({ version: "8.4.27", versionKind: "exact" });
    expect(
      run({
        headers: { "x-powered-by": "Phusion Passenger(R) 6.0.20, PHP/8.2.1" },
      }).get("PHP")?.version,
    ).toBe("8.2.1");
    expect(
      run({ headers: { server: "Apache/2.4.58 (Ubuntu) PHP/8.3.12" } }).get(
        "PHP",
      )?.version,
    ).toBe("8.3.12");
  });

  it("is named by PHPSESSID, below certain", () => {
    expect(run({ cookies: ["PHPSESSID=abc"] }).get("PHP")?.confidence).toBe(85);
  });

  it("counts a same-origin .php link and not one on another origin", () => {
    const ownPage = run({
      cookies: ["PHPSESSID=abc"],
      body: '<a href="/index.php?page=1">a</a>',
    });
    expect(ownPage.get("PHP")?.confidence).toBe(92);
    const other = run({
      cookies: ["PHPSESSID=abc"],
      body: '<script src="https://cdn.example.net/lib.php"></script><a href="//cdn.example.net/x.php">b</a>',
    });
    expect(other.get("PHP")?.confidence).toBe(85);
  });

  it("is not named by a .php link alone", () => {
    expect(run({ body: '<a href="/a.php">a</a>' }).has("PHP")).toBe(false);
  });
});

describe("the other frameworks", () => {
  it("reads CakePHP from its session cookie in either case and from its meta tag", () => {
    expect(run({ cookies: ["CAKEPHP=abc"] }).get("CakePHP")?.confidence).toBe(
      90,
    );
    expect(run({ cookies: ["cakephp=abc"] }).get("CakePHP")?.confidence).toBe(
      90,
    );
    expect(
      run({ body: '<meta name="application-name" content="CakePHP">' }).get(
        "CakePHP",
      )?.confidence,
    ).toBe(90);
  });

  it("reads CodeIgniter from its CSRF input and cookie", () => {
    expect(
      run({ body: '<input type="hidden" name="ci_csrf_token" value="">' }).get(
        "CodeIgniter",
      )?.confidence,
    ).toBe(85);
    expect(
      run({ cookies: ["ci_csrf_token=abc"] }).get("CodeIgniter")?.confidence,
    ).toBe(80);
  });

  it("reads Yii 1 and Yii 2 and not a bare _csrf cookie", () => {
    expect(
      run({ cookies: ["YII_CSRF_TOKEN=abc"] }).get("Yii")?.confidence,
    ).toBe(80);
    const signed = "a%3A2%3A%7Bi%3A0%3Bs%3A5%3A%22_csrf%22%3Bi%3A1%3B";
    expect(
      run({ cookies: [`_csrf-frontend=${"x".repeat(64)}${signed}`] }).get("Yii")
        ?.confidence,
    ).toBe(80);
    expect(run({ cookies: ["_csrf=abc"] }).has("Yii")).toBe(false);
  });

  it("does not imply Laravel or PHP from Inertia alone", () => {
    const found = run({ headers: { vary: "X-Inertia, Accept-Encoding" } });
    expect(found.get("Inertia.js")?.confidence).toBe(85);
    expect(found.has("Laravel")).toBe(false);
    expect(found.has("PHP")).toBe(false);
  });

  it("reads Inertia 1 from the root element and not an unrelated data-page", () => {
    const page =
      '<div id="app" data-page="{&quot;component&quot;:&quot;Home&quot;,&quot;props&quot;:{}}"></div>';
    expect(run({ body: page }).get("Inertia.js")?.confidence).toBe(80);
    expect(
      run({ body: '<div data-page="{&quot;n&quot;:1}"></div>' }).has(
        "Inertia.js",
      ),
    ).toBe(false);
  });

  it("reads Symfony from the profiler header and says nothing without it", () => {
    expect(
      run({
        headers: { "x-debug-token-link": "https://example.test/_profiler/abc" },
      }).get("Symfony")?.confidence,
    ).toBe(80);
    expect(run({ headers: { "x-debug-token": "abc" } }).has("Symfony")).toBe(
      false,
    );
  });
});
