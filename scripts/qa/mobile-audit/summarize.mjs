// Turns the measurements of run.mjs into a markdown table and an exit code.
//
//   node scripts/qa/mobile-audit/summarize.mjs --tag run1 [--dir .mobile-audit] [--budgets path]
//
// `reduce` is the pure part (no files, no DOM) and is what the unit test covers.
import { readFileSync, readdirSync, appendFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Budget key -> the measurement field it caps. A page with no budget entry, or
// an entry without a key, is held to the hard rules only.
const RATCHETS = [
  { key: "taps", field: "targetsUnder24Strict", label: "targets under 24px" },
  {
    key: "tinyChars",
    field: "tinyText11Chars",
    label: "characters under 11px",
  },
  { key: "inputs", field: "inputsUnder16pxCount", label: "inputs under 16px" },
];

/**
 * @param {object[]} results one analyze.js measurement per page and viewport
 * @param {{ pages?: Record<string, Partial<Record<string, number>>> }} budgets
 */
export function reduce(results, budgets) {
  const failures = [];
  const notes = [];
  const rows = results.map((r) => {
    const page = r.requested;
    const vp = r.viewport;
    const fail = (rule, detail) => failures.push({ page, vp, rule, detail });
    const budget = budgets.pages?.[page] ?? {};

    if (r.docStatus !== 200)
      fail("status", `the page answered ${r.docStatus ?? "nothing"}, not 200`);
    // The layout viewport is the number to watch: overflow-x: clip makes scrollWidth
    // read as the device width on a page that Android Chrome zooms out.
    if (r.layoutW !== r.vw)
      fail("layout viewport", `${r.layoutW}px on a ${r.vw}px device`);
    const stray = (r.pageOverflow ?? []).filter(
      (o) => o.pos === "absolute" && o.right > r.vw + 0.5,
    );
    if (stray.length > 0) {
      const o = stray[0];
      fail(
        "absolute past the right edge",
        `${o.sel} ends at ${o.right}px of ${r.vw}px`,
      );
    }

    const cells = {};
    for (const { key, field, label } of RATCHETS) {
      const value = r[field];
      const limit = budget[key];
      cells[key] = { value, limit };
      if (typeof limit !== "number" || typeof value !== "number") continue;
      if (value > limit) fail(label, `${value}, budget ${limit}`);
      else if (value < limit)
        notes.push(
          `${page} at ${vp}: ${label} is ${value}, budget ${limit}. Lower the budget.`,
        );
    }
    return { page, vp, layoutW: r.layoutW, deviceW: r.vw, cells };
  });

  rows.sort((a, b) => a.page.localeCompare(b.page) || a.vp.localeCompare(b.vp));
  if (rows.length === 0)
    failures.push({
      page: "(none)",
      vp: "",
      rule: "measurements",
      detail: "no measurement files found",
    });
  return { rows, failures, notes, ok: failures.length === 0 };
}

const cell = (c) =>
  typeof c.limit === "number"
    ? `${c.value} / ${c.limit}`
    : String(c.value ?? "");
const esc = (s) => String(s).replace(/\\/g, "\\\\").replace(/\|/g, "\\|");

export function toMarkdown({ rows, failures, notes, ok }) {
  const failed = new Set(failures.map((f) => `${f.page}@${f.vp}`));
  const out = [`## Mobile audit: ${ok ? "pass" : "FAIL"}`, ""];
  out.push(
    "| page | viewport | layout width | targets <24px | chars <11px | inputs <16px | result |",
  );
  out.push("|---|---|---|---|---|---|---|");
  for (const r of rows) {
    const bad = failed.has(`${r.page}@${r.vp}`);
    out.push(
      `| ${esc(r.page)} | ${r.vp} | ${r.layoutW} / ${r.deviceW} | ${cell(r.cells.taps)} | ${cell(r.cells.tinyChars)} | ${cell(r.cells.inputs)} | ${bad ? "FAIL" : "ok"} |`,
    );
  }
  out.push("", "Cells with a second number are `measured / budget`.");
  if (failures.length > 0) {
    out.push("", "### Failures", "");
    for (const f of failures)
      out.push(`- ${esc(f.page)} at ${f.vp}: ${f.rule}: ${f.detail}`);
  }
  if (notes.length > 0) {
    out.push("", "### Below budget", "");
    for (const n of notes) out.push(`- ${n}`);
  }
  return out.join("\n") + "\n";
}

function readResults(dir) {
  const results = [];
  for (const vpDir of readdirSync(dir, { withFileTypes: true })) {
    if (!vpDir.isDirectory()) continue;
    for (const f of readdirSync(join(dir, vpDir.name))) {
      if (f.endsWith(".json"))
        results.push(
          JSON.parse(readFileSync(join(dir, vpDir.name, f), "utf8")),
        );
    }
  }
  return results;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  const opt = {
    dir: process.env.MOBILE_AUDIT_DIR || ".mobile-audit",
    tag: "local",
    budgets: join(dirname(fileURLToPath(import.meta.url)), "budgets.json"),
  };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--dir") opt.dir = args[++i];
    else if (args[i] === "--tag") opt.tag = args[++i];
    else if (args[i] === "--budgets") opt.budgets = args[++i];
  }
  let results = [];
  try {
    results = readResults(join(opt.dir, opt.tag));
  } catch {
    // No such run: reduce reports it as "no measurement files found".
  }
  const report = reduce(results, JSON.parse(readFileSync(opt.budgets, "utf8")));
  const md = toMarkdown(report);
  process.stdout.write(md);
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  process.exit(report.ok ? 0 : 1);
}
