import { describe, expect, it } from "vitest";
import { GRADE_RULES } from "@/lib/scanner/grade-rules";
import { gradeByRules } from "@/lib/scanner/rule-grade";
import { evidenceClassOf } from "@/lib/scanner/evidence-class";
import { getCheckDef } from "@/lib/scanner/registry";
import { getAsyncCheckDef } from "@/lib/scanner/async-check-catalog";

const EVIDENCE: Record<string, string> = {
  "page-script-missing-sri": "1 pinned library script (listed first)",
  "page-stylesheet-missing-sri": "1 pinned library stylesheet (listed first)",
  "csp-wildcard-source": "CSP uses a wildcard source: 'script-src-elem *'.",
  "page-csp-wildcard-host-source":
    "Wildcard host source in script-src. Scripts may load from any site.",
  "csp-no-default-src":
    "It has no script-src either, so it does not limit scripts.",
  "page-csp-frame-ancestors-wildcard": "frame-ancestors permits a wildcard: *.",
};
const sure = (...ids: string[]) =>
  ids.map((id) => ({
    id: `${id}--abc`,
    evidence: EVIDENCE[id] ?? "",
    confidence: 95,
  }));
const grade = (...ids: string[]) => gradeByRules(sure(...ids)).grade;

describe("the rules", () => {
  it("name only checks that exist", () => {
    const unknown = GRADE_RULES.flatMap((rule) =>
      rule.checks.filter(
        (id) =>
          !getCheckDef(id) &&
          !getAsyncCheckDef(id) &&
          !evidenceClassOf(id) &&
          // Written by lib/scanner/reputation-lookup.ts, outside the registry.
          id !== "host-listed-threat-intel",
      ),
    );
    expect(unknown).toEqual([]);
  });

  it("drop the grade to just under the step a rule opens", () => {
    const under = { D: "F", C: "D", B: "C", A: "B", "A+": "A" };
    for (const rule of GRADE_RULES) {
      if (["B3", "A1", "A3"].includes(rule.id)) continue;
      for (const id of rule.checks) {
        const got = gradeByRules(sure(id));
        expect(got.broken, `${rule.id} ${id}`).toContain(rule.id);
        // A check may sit in an easier rule as well, which then decides.
        if (got.broken.length === 1)
          expect(got.grade, id).toBe(under[rule.opens]);
      }
    }
  });
});

describe("the grade", () => {
  it("is A+ when nothing breaks a rule", () => {
    expect(grade()).toBe("A+");
    expect(grade("csp-script-src-self-only")).toBe("A+");
  });

  it("reads past a finding stored without an id", () => {
    const old = { evidence: "", confidence: 95 } as never;
    expect(gradeByRules([old, ...sure("hsts-missing")]).grade).toBe("B");
  });

  it("counts the core headers together", () => {
    expect(grade("hsts-missing")).toBe("B");
    expect(grade("hsts-missing", "hsts-max-age-zero")).toBe("B");
    expect(grade("hsts-missing", "csp-missing")).toBe("C");
    expect(grade("csp-missing", "clickjack-missing", "xcto-missing")).toBe("C");
  });

  it("stops at the easiest broken rule whatever holds above it", () => {
    expect(grade("async-git-head-file-exposed")).toBe("F");
    expect(grade("async-expired-tls-certificate")).toBe("F");
    expect(grade("tls-http-no-https-upgrade")).toBe("C");
    expect(grade("async-missing-security-txt")).toBe("A");
    expect(
      grade("async-missing-security-txt", "async-git-head-file-exposed"),
    ).toBe("F");
  });

  it("ignores a finding the scanner is not sure of", () => {
    const [f] = sure("open-redirect-location-confirmed");
    expect(gradeByRules([{ ...f!, confidence: 70 }]).grade).toBe("A+");
    expect(gradeByRules([f!]).grade).toBe("D");
  });

  it("hears a check whose finding was merged into another", () => {
    const [f] = sure("mixed-protocol-content");
    const merged = { ...f!, alsoReportedBy: ["page-mixed-content-active"] };
    expect(gradeByRules([merged]).broken).toEqual(["C4"]);
  });

  it("lowers A3 for a short time, not for a bad preload token", () => {
    const [f] = sure("hsts-no-preload");
    const short =
      "HSTS present but: max-age=300 is under one year (31536000 seconds).";
    expect(gradeByRules([{ ...f!, evidence: short }]).grade).toBe("B");
    const token =
      "HSTS present but: the preload token is present but hstspreload.org would reject this header";
    expect(gradeByRules([{ ...f!, evidence: token }]).grade).toBe("A+");
  });
});

describe("files from another host", () => {
  it("cost A+ only when a fixed version could be pinned", () => {
    const grade = (kind: "script" | "stylesheet", evidence: string) =>
      gradeByRules([
        { id: `page-${kind}-missing-sri--abc`, evidence, confidence: 95 },
      ]).grade;
    for (const kind of ["script", "stylesheet"] as const) {
      expect(grade(kind, `1 third-party ${kind} without integrity`)).toBe("A+");
      expect(
        grade(kind, `2 found. 1 pinned library ${kind} (listed first)`),
      ).toBe("A");
    }
  });
});

describe("a scan that did not test everything", () => {
  it("gets no grade and says which rules are open", () => {
    const tls = gradeByRules([], { incomplete: ["tls"] });
    expect(tls).toEqual({ grade: null, broken: [], unchecked: ["F1", "B2"] });
    expect(
      gradeByRules([], { incomplete: ["bot-challenge"] }).grade,
    ).toBeNull();
    expect(gradeByRules([], { scanners: ["headers"] }).grade).toBeNull();
  });

  it("counts a cookie without a flag only when it is a sign-in", () => {
    const secure = (names: string, id = "page-cookie-missing-secure") =>
      gradeByRules([
        {
          id: `${id}--abc`,
          evidence: `1 of 3 cookie(s) missing Secure: ${names}.`,
          confidence: 97,
        },
      ]).grade;
    expect(secure("theme, _ga, SERVERID")).toBe("A+");
    expect(secure("csrftoken", "cookie-secure-missing")).toBe("A+");
    expect(secure("theme, connect.sid (session-like)")).toBe("C");
    expect(secure("authtoken")).toBe("C");
  });

  it("keeps the letter when what was not tested could not change it", () => {
    const graded = (id: string, part: string) =>
      gradeByRules(sure(id), { incomplete: [part] }).grade;
    // B3 is a header alone; a broken F rule ends it whatever else is open.
    expect(graded("async-environment-file-exposed", "tls")).toBe("F");
    expect(graded("cookie-httponly-missing", "osv-libraries")).toBe("C");
    expect(graded("hsts-missing", "osv-libraries")).toBe("B");
    expect(graded("cookie-httponly-missing", "tls")).toBeNull();
    expect(graded("async-missing-security-txt", "osv-libraries")).toBeNull();
  });

  it("gives F to a host on a malware list", () => {
    expect(grade("host-listed-threat-intel")).toBe("F");
  });

  it("keeps its grade without the opt-in probes, or past a page limit", () => {
    const incomplete = ["active-probes", "crawl-page-limit"];
    expect(gradeByRules([], { incomplete }).grade).toBe("A+");
  });
});
