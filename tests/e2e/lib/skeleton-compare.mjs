/**
 * A skeleton against the page that replaced it (tests/e2e/skeletons.e2e.mjs).
 *
 * Every [data-skeleton-section] keeps its top and height within 2px, with one
 * allowance. An element marked data-skeleton-varies="rows" or "text", in the
 * skeleton and in the loaded page, may differ in height, because how many rows
 * an account has and how its own words wrap is not known before they arrive.
 * What sits below a marked element in the same column then moves by exactly
 * that difference and what contains it grows by exactly that difference, still
 * within 2px. Nothing beside it or above it may move, and the marked element
 * keeps its width, its place, and the shape of its rows or lines.
 *
 * `measureSkeleton` runs in the page and only measures. `compareSkeleton` is
 * pure, so tests/e2e/skeleton-compare.test.ts can prove it catches a wrong
 * marker without a browser.
 */
export const TOLERANCE = 2;

/**
 * The sections and marked elements inside a waiting region (true) or outside
 * every one (false), in page coordinates. Self-contained: Playwright
 * serialises the function body.
 */
export function measureSkeleton(insideBusy) {
  const boxOf = (el) => {
    const r = el.getBoundingClientRect();
    return {
      top: r.top + window.scrollY,
      left: r.left + window.scrollX,
      width: r.width,
      height: r.height,
    };
  };
  const inPhase = (el) =>
    Boolean(el.closest('[aria-busy="true"]')) === insideBusy;
  const nameOf = (el) => el.getAttribute("data-skeleton-section");

  // The boxes of each run of text under `root`, line by line. Text a box hides
  // (sr-only, or past a line clamp) is not on the page.
  const textLines = (root) => {
    const runs = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim() && node.textContent !== "\u00a0") continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const shown = node.parentElement.getBoundingClientRect();
      const lines = [];
      for (const r of range.getClientRects()) {
        const middle = (r.top + r.bottom) / 2;
        if (r.width <= 1 || r.height <= 1) continue;
        if (middle < shown.top || middle > shown.bottom) continue;
        if (!lines.some((m) => Math.abs(m - middle) < r.height / 2))
          lines.push(middle);
      }
      if (lines.length) runs.push(lines);
    }
    return runs;
  };

  // A list's rows. [data-skeleton-group] wraps rows (a heading and its list),
  // and is not a row itself.
  const rowsOf = (list) =>
    [...list.children].flatMap((child) =>
      child.hasAttribute("data-skeleton-group") ? rowsOf(child) : [child],
    );

  const sections = {};
  for (const el of document.querySelectorAll("[data-skeleton-section]")) {
    if (!inPhase(el) || sections[nameOf(el)]) continue;
    const box = boxOf(el);
    if (box.width === 0 && box.height === 0) continue;
    sections[nameOf(el)] = box;
  }

  const marks = [];
  for (const el of document.querySelectorAll("[data-skeleton-varies]")) {
    if (!inPhase(el) || el.getClientRects().length === 0) continue;
    const inside = [];
    for (
      let s = el.closest("[data-skeleton-section]");
      s;
      s = s.parentElement?.closest("[data-skeleton-section]")
    )
      inside.push(nameOf(s));
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || null;
    // Runs that share a line (a bold headline and the sentence after it) count
    // it once, though their type sizes put their middles a pixel or two apart.
    const lines = textLines(el)
      .flat()
      .sort((a, b) => a - b)
      .filter((m, i, all) => i === 0 || m - all[i - 1] > (lineHeight ?? 0) / 2);
    marks.push({
      ...boxOf(el),
      kind: el.getAttribute("data-skeleton-varies"),
      section: inside[0] ?? null,
      inside,
      nested: Boolean(el.parentElement?.closest("[data-skeleton-varies]")),
      scrolls: el.scrollHeight > el.clientHeight + 1,
      lines: lines.length || null,
      lineHeight,
      rows: rowsOf(el)
        .filter(
          (row) =>
            row.getClientRects().length > 0 &&
            getComputedStyle(row).position !== "absolute",
        )
        .map((row) => ({
          ...boxOf(row),
          // From the list's own start, as the page's scroll is for every box:
          // a list may open scrolled (a support thread opens at its end).
          top: boxOf(row).top + el.scrollTop,
          wraps: textLines(row).some((lines) => lines.length > 1),
        })),
    });
  }
  return { sections, marks };
}

const off = (a, b) => Math.abs(a - b) > TOLERANCE;
const px = (n) => `${n.toFixed(1)}px`;
const bottom = (box) => box.top + box.height;

/** `above` ends before `box` starts, and they share some width. */
function isAbove(above, box) {
  return (
    bottom(above) <= box.top + TOLERANCE &&
    above.left < box.left + box.width - TOLERANCE &&
    box.left < above.left + above.width - TOLERANCE
  );
}

/** What a marked list must keep: the shape of a row and the space around them. */
function rowProblems(before, after) {
  if (before.rows.length === 0) return ["draws no rows"];
  if (after.rows.length === 0) return ["has no rows once loaded"];
  const out = [];
  const [first, second] = before.rows;
  const [realFirst, realSecond] = after.rows;
  const shortest = Math.min(...before.rows.map((r) => r.height));
  for (const row of after.rows) {
    const fits = row.wraps
      ? row.height >= shortest - TOLERANCE
      : before.rows.some((r) => !off(r.height, row.height));
    if (fits) continue;
    out.push(
      `row is ${px(row.height)} tall, its skeleton ${before.rows.map((r) => px(r.height)).join(", ")}`,
    );
    break;
  }
  if (off(first.left, realFirst.left) || off(first.width, realFirst.width))
    out.push("rows changed place or width");
  if (off(first.top - before.top, realFirst.top - after.top))
    out.push("changed the space above its rows");
  if (
    second &&
    realSecond &&
    off(second.top - bottom(first), realSecond.top - bottom(realFirst))
  )
    out.push("changed the space between its rows");
  if (
    !before.scrolls &&
    !after.scrolls &&
    off(
      bottom(before) - bottom(before.rows.at(-1)),
      bottom(after) - bottom(after.rows.at(-1)),
    )
  )
    out.push("changed the space below its rows");
  return out;
}

/** Marked text may only differ by whole lines, or not at all where its box has
 *  room for them (a minimum height). */
function textProblems(before, after) {
  const line = after.lineHeight;
  if (!line) return ["has no line height to compare by"];
  const linesOf = (m) => m.lines ?? Math.round(m.height / line);
  const expected = (linesOf(after) - linesOf(before)) * line;
  const got = after.height - before.height;
  return off(got, expected) && off(got, 0)
    ? [
        `changed height by ${px(got)} where its lines account for ${px(expected)}`,
      ]
    : [];
}

/** One line per problem; empty when the skeleton is the page. */
export function compareSkeleton(loading, loaded) {
  const problems = [];
  const outer = (phase, name) =>
    phase.marks.filter((m) => m.section === name && !m.nested);

  for (const m of [...loading.marks, ...loaded.marks]) {
    if (m.section === null)
      problems.push("a marked element is in no skeleton section");
    if (m.kind !== "rows" && m.kind !== "text")
      problems.push(`"${m.section}" marks something as "${m.kind}"`);
  }

  // Marked elements pair up by order within their section.
  const pairs = [];
  for (const name of Object.keys(loading.sections)) {
    if (!loaded.sections[name]) continue;
    const before = outer(loading, name);
    const after = outer(loaded, name);
    const kinds = (marks) => marks.map((m) => m.kind).join(", ") || "none";
    if (kinds(before) !== kinds(after)) {
      problems.push(
        `"${name}" marks ${kinds(before)} in the skeleton and ${kinds(after)} once loaded`,
      );
      continue;
    }
    before.forEach((mark, i) =>
      pairs.push({ name, before: mark, after: after[i] }),
    );
  }

  const grown = (some) =>
    pairs
      .filter(some)
      .reduce((sum, p) => sum + p.after.height - p.before.height, 0);
  const shiftFor = (box, self) =>
    grown((p) => p !== self && isAbove(p.before, box));

  for (const pair of pairs) {
    const { name, before, after } = pair;
    const say = (what) => problems.push(`"${name}" (${before.kind}) ${what}`);
    if (off(before.left, after.left) || off(before.width, after.width))
      say("changed place or width");
    if (off(after.top, before.top + shiftFor(before, pair)))
      say(`moved ${px(after.top - before.top)}`);
    (before.kind === "rows" ? rowProblems : textProblems)(
      before,
      after,
    ).forEach(say);
  }

  for (const [name, box] of Object.entries(loading.sections)) {
    const real = loaded.sections[name];
    if (!real) {
      problems.push(`skeleton section "${name}" has no loaded section`);
      continue;
    }
    const shift = shiftFor(box);
    const growth = grown((p) => p.before.inside.includes(name));
    if (
      off(real.top, box.top + shift) ||
      off(real.height, box.height + growth)
    ) {
      const allowed =
        shift || growth ? ` (allowed ${px(shift)} and ${px(growth)})` : "";
      problems.push(
        `"${name}" moved ${px(Math.abs(real.top - box.top))} and changed height by ${px(Math.abs(real.height - box.height))}${allowed}`,
      );
    }
  }
  return problems;
}
