import { checkCrlfInjectionProbe } from "@/lib/scanner/active-probes/crlf-injection";
import { checkPathTraversalProbe } from "@/lib/scanner/active-probes/path-traversal";
import { checkSqlBooleanProbe } from "@/lib/scanner/active-probes/sqli-boolean";
import { checkSqlTimeProbe } from "@/lib/scanner/active-probes/sqli-time";
import { probeFormsForSsti } from "@/lib/scanner/active-probes/ssti";
import { checkXssParameterProbe } from "@/lib/scanner/active-probes/xss-parameter";
import { findAllForms } from "@/lib/scanner/auth/form-parser";
// Types only: the harness imports every kind, so a value import would be a cycle.
import type { CorpusCase, CorpusKind, Firing, KindResult } from "../_harness";
import {
  casesWith,
  firingsOf,
  recordFirings,
  storedProbeContext,
} from "../_probe-fixtures";

/**
 * The probes that put a value in a page's own parameter, over a case whose
 * params.json says how its server answers each value.
 */
const PROBES = {
  "path-traversal-file-read": checkPathTraversalProbe,
  "sql-injection-boolean": checkSqlBooleanProbe,
  "sql-injection-time": checkSqlTimeProbe,
  "crlf-header-injection": checkCrlfInjectionProbe,
  "reflected-parameter-xss": checkXssParameterProbe,
};

const SSTI = "server-side-template-injection";

const results = new Map<string, KindResult>();
for (const c of casesWith("params.json")) {
  const fired: Firing[] = [];
  for (const probe of Object.values(PROBES))
    fired.push(...firingsOf(await probe(storedProbeContext(c))));
  // The template probe submits the page's forms, so its value goes in a field.
  const forms = findAllForms(c.body, c.response.url)
    .filter((f) => f.testableFields.length > 0)
    .map((f, index) => ({ ...f, index }));
  const { send } = storedProbeContext(c);
  const submit = (form: { action: string }, value: string) =>
    send("ssti", { url: form.action, param: "", value: "" }, value);
  fired.push(
    ...firingsOf(await probeFormsForSsti(c.response.url, { forms, submit })),
  );
  results.set(c.id, { fired: recordFirings(c.id, fired), errored: [] });
}

export const kind: CorpusKind = {
  name: "active-probe",
  checkIds: new Set([...Object.keys(PROBES), SSTI]),
  applies: (c: CorpusCase) => results.has(c.id),
  run: (c: CorpusCase) => results.get(c.id) ?? { fired: [], errored: [] },
};
