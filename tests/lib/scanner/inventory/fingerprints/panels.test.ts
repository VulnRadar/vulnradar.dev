import { describe, expect, it } from "vitest";
import { detect, validateTable } from "@/lib/scanner/inventory/engine";
import { buildInventoryInput } from "@/lib/scanner/inventory/input";
import { panelFingerprints } from "@/lib/scanner/inventory/fingerprints/panels";
import type { Fingerprint, Rule } from "@/lib/scanner/inventory/types";
import { assertLinear } from "../_assert-linear";
import {
  listFixtures,
  loadFixture,
  runFixture,
  runModuleFixtures,
} from "../_fixture-harness";

const NAMES = panelFingerprints.map((fingerprint) => fingerprint.name);

function patternsOf(rule: Rule): RegExp[] {
  const out: RegExp[] = [];
  if ("match" in rule && rule.match) out.push(rule.match);
  if (rule.in === "cookie") {
    if (rule.name instanceof RegExp) out.push(rule.name);
    if (rule.valueMatch) out.push(rule.valueMatch);
  }
  if (rule.in === "attr" && rule.name instanceof RegExp) out.push(rule.name);
  return out;
}

function page(
  headers: string[],
  body: string,
  url = "https://example.test/",
): Fingerprint["name"][] {
  const h = new Headers();
  for (const line of headers) {
    const colon = line.indexOf(":");
    h.append(line.slice(0, colon).trim(), line.slice(colon + 1).trim());
  }
  return detect(buildInventoryInput(h, body, url), panelFingerprints).map(
    (d) => d.name,
  );
}

describe("panels table", () => {
  it("is sound", () => {
    expect(validateTable(panelFingerprints)).toEqual([]);
  });

  it("covers the nine products and every one is a panel", () => {
    expect(NAMES).toEqual([
      "Paymenter",
      "Pterodactyl",
      "FOSSBilling",
      "Blesta",
      "WHMCS",
      "cPanel",
      "Plesk",
      "DirectAdmin",
      "phpMyAdmin",
    ]);
    expect(
      panelFingerprints.every(
        (fingerprint) => fingerprint.category === "panel",
      ),
    ).toBe(true);
  });

  it("runs every pattern in linear time", () => {
    for (const fingerprint of panelFingerprints) {
      for (const rule of fingerprint.rules) {
        for (const pattern of patternsOf(rule)) assertLinear(pattern);
      }
    }
  });

  it("marks every rule taken from webappanalyzer with the upstream technology", () => {
    const sourced = panelFingerprints.flatMap((fingerprint) =>
      fingerprint.rules
        .filter((rule) => rule.source)
        .map((rule) => `${fingerprint.name}=${rule.source?.technology}`),
    );
    expect([...new Set(sourced)].sort()).toEqual([
      "Paymenter=Paymenter",
      "Plesk=Plesk",
      "Pterodactyl=Pterodactyl Panel",
      "cPanel=cPanel",
      "phpMyAdmin=phpMyAdmin",
    ]);
    // Rules marked wappalyzer without a source would be missed by the notices file.
    for (const fingerprint of panelFingerprints) {
      for (const rule of fingerprint.rules) {
        if (rule.provenance === "wappalyzer") {
          expect(rule.source?.upstream, fingerprint.name).toBe(
            "webappanalyzer",
          );
        }
      }
    }
  });

  it("backs every vendor-docs rule with a synthetic fixture", () => {
    for (const fingerprint of panelFingerprints) {
      if (!fingerprint.rules.some((r) => r.provenance === "vendor-docs"))
        continue;
      const synthetic = listFixtures().filter((slug) => {
        const f = loadFixture(slug);
        return (
          f.expect.kind === "synthetic" &&
          f.expect.must.some((m) => m.name === fingerprint.name)
        );
      });
      expect(synthetic.length, fingerprint.name).toBeGreaterThan(0);
    }
  });
});

describe("real captures", () => {
  const REAL = [
    ["paymenter-default", "Paymenter"],
    ["pterodactyl-panel", "Pterodactyl"],
    ["fossbilling-demo", "FOSSBilling"],
    ["blesta-client-portal", "Blesta"],
    ["directadmin-evo-login", "DirectAdmin"],
  ] as const;

  it.each(REAL)("%s names %s at 90 or above", (slug, name) => {
    const fixture = loadFixture(slug);
    expect(fixture.expect.kind).toBe("real");
    const found = runFixture(fixture, panelFingerprints).find(
      (d) => d.name === name,
    );
    expect(found?.confidence ?? 0).toBeGreaterThanOrEqual(90);
    expect(found?.category).toBe("panel");
  });

  it("each real capture names exactly one panel", () => {
    for (const [slug, name] of REAL) {
      const panels = runFixture(loadFixture(slug), panelFingerprints)
        .filter((d) => d.category === "panel")
        .map((d) => d.name);
      expect(panels, slug).toEqual([name]);
    }
  });

  it("Paymenter and Pterodactyl imply Laravel, the billing panels imply PHP", () => {
    const implied = (slug: string, name: string) =>
      runFixture(loadFixture(slug), panelFingerprints).find(
        (d) => d.name === name,
      );
    expect(implied("paymenter-default", "Laravel")?.evidence).toEqual([
      "implied by Paymenter",
    ]);
    expect(
      implied("pterodactyl-panel", "Laravel")?.confidence,
    ).toBeGreaterThanOrEqual(99);
    // An implied row never carries a version: the header's PHP/8.5.12 belongs
    // to the language table, not to this one.
    expect(implied("fossbilling-demo", "PHP")?.version).toBeUndefined();
    expect(
      implied("blesta-client-portal", "PHP")?.confidence,
    ).toBeGreaterThanOrEqual(99);
  });

  it("never carries a cookie value into a detection", () => {
    for (const [slug] of REAL) {
      const fixture = loadFixture(slug);
      const json = JSON.stringify(runFixture(fixture, panelFingerprints));
      expect(json, slug).not.toMatch(/eyJpdiI6/);
      expect(json, slug).not.toMatch(/x{16}/);
    }
  });
});

describe("renamed and look-alike pages", () => {
  const LIVEWIRE_BODY = `<!doctype html><html><head>
    <meta name="csrf-token" content="xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx">
    <link rel="stylesheet" href="/default/assets/app-DLmerl0m.css">
    <script type="module" src="/default/assets/app-DrFVYw7T.js"></script>
    <script src="/livewire-6b0f1c3a/livewire.min.js"></script>
    </head><body><div wire:id="x" wire:snapshot="{}">Acme Billing</div></body></html>`;

  it("a renamed Paymenter keeps the stock theme asset but is not Paymenter", () => {
    // The framework table (php-frameworks) reads the envelope cookie and the
    // Livewire script and reports Laravel and Livewire; this table must not
    // claim the panel from a theme path alone.
    const names = page(
      [
        "Set-Cookie: acme-billing-session=eyJpdiI6xxxxxxxxxxxxxxxx; path=/; httponly",
        "Set-Cookie: XSRF-TOKEN=eyJpdiI6xxxxxxxxxxxxxxxx; path=/",
      ],
      LIVEWIRE_BODY,
    );
    expect(names).not.toContain("Paymenter");
    expect(names).not.toContain("Pterodactyl");
    expect(names).toEqual([]);
  });

  it("the theme asset alone stays below the display floor", () => {
    const found = detect(
      buildInventoryInput(
        new Headers(),
        LIVEWIRE_BODY,
        "https://example.test/",
      ),
      panelFingerprints,
      { floor: 1 },
    ).find((d) => d.name === "Paymenter");
    expect(found?.confidence).toBe(35);
  });

  it("a cookie that only looks like a panel's is not the panel", () => {
    const names = page(
      [
        "Set-Cookie: paymenter_session_backup=x; path=/",
        "Set-Cookie: my_pterodactyl_session=x; path=/",
        "Set-Cookie: blesta_sid2=x; path=/",
        "Set-Cookie: whmcs=x; path=/",
        "Set-Cookie: WHMCS=x; path=/",
        "Set-Cookie: phpMyAdmin_other=x; path=/",
      ],
      "<html><body>nothing here</body></html>",
    );
    expect(names).toEqual([]);
  });

  it("a page that links to panel assets on another origin is not a panel", () => {
    const names = page(
      [],
      `<html><head><script src="https://cdn.other.test/evo/index.BNABZEDw.js"></script>
       <link href="https://cdn.other.test/app/views/client/bootstrap/css/a.css" rel="stylesheet"></head></html>`,
    );
    expect(names).not.toContain("DirectAdmin");
    expect(names).not.toContain("Blesta");
  });

  it("an unrelated Server header does not read as cPanel or DirectAdmin", () => {
    expect(
      page(["Server: nginx/1.28.3 (Ubuntu)", "X-Powered-By: PHP/8.4.0"], ""),
    ).toEqual([]);
  });
});

describe("version rules", () => {
  it("reads the cPanel build from the Server header", () => {
    const found = detect(
      buildInventoryInput(
        new Headers({ Server: "cpsrvd/11.110.0.97" }),
        "",
        "https://example.test:2083/",
      ),
      panelFingerprints,
    ).find((d) => d.name === "cPanel");
    expect(found?.version).toBe("11.110.0.97");
    expect(found?.versionKind).toBe("exact");
  });

  it("the unproven DirectAdmin banner cannot reach a lookup on its own", () => {
    const found = detect(
      buildInventoryInput(
        new Headers({ Server: "DirectAdmin Daemon v1.65.5" }),
        "",
        "https://example.test:2222/",
      ),
      panelFingerprints,
    ).find((d) => d.name === "DirectAdmin");
    expect(found?.confidence).toBe(80);
    expect(found?.confidence).toBeLessThan(90);
  });
});

runModuleFixtures(panelFingerprints, NAMES);
