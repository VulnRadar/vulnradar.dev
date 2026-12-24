/**
 * The measurements, each a function page.evaluate runs inside the page with
 * one argument (a number, or an array of them). Each is self-contained
 * (Playwright serialises the function body, so nothing from this module's
 * scope reaches the page) and returns plain data: a list of problems, empty
 * when the page passes.
 */

/** Horizontal overflow: the page scrolls sideways, and the widest culprits. */
export function horizontalOverflow(vw) {
  const doc = document.scrollingElement || document.documentElement;
  const problems = [];
  const layoutWidth = window.innerWidth;
  if (doc.scrollWidth > vw || layoutWidth > vw) {
    const clipped = (el) => {
      for (
        let p = el.parentElement;
        p && p !== document.body;
        p = p.parentElement
      ) {
        const ox = getComputedStyle(p).overflowX;
        if (ox !== "visible") return true;
      }
      return false;
    };
    const wide = [...document.body.querySelectorAll("*")]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.right > vw + 1 && !clipped(el);
      })
      .slice(0, 5)
      .map((el) => {
        const r = el.getBoundingClientRect();
        const cls =
          typeof el.className === "string"
            ? el.className.split(/\s+/).slice(0, 4).join(".")
            : "";
        return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""} right=${Math.round(r.right)}`;
      });
    problems.push(
      `page is ${Math.max(doc.scrollWidth, layoutWidth)}px wide in a ${vw}px viewport: ${wide.join(", ") || "no single element found"}`,
    );
  }
  return problems;
}

/** Text that runs into other text inside one row of `rowSelector`. */
export function overlappingText(rowSelector) {
  const problems = [];
  const textBoxes = (row) => {
    const out = [];
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      const el = node.parentElement;
      if (!el || el.closest("svg")) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.opacity === "0") continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) {
        if (r.width > 1 && r.height > 1)
          out.push({ el, r, text: node.textContent.trim().slice(0, 30) });
      }
    }
    return out;
  };
  for (const row of document.querySelectorAll(rowSelector)) {
    const boxes = textBoxes(row);
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el))
          continue;
        const w = Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left);
        const h = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top);
        if (w > 1 && h > 1) {
          problems.push(`"${a.text}" overlaps "${b.text}" in ${rowSelector}`);
        }
      }
    }
  }
  return problems;
}

/**
 * Icons beside heading text (ledger 6k7, 6l): the svg's vertical centre
 * against the centre of the first line box of the text, and every item of the
 * result header meta line on one centre line; every control of the result
 * action row on one centre line per visual row (6m).
 */
export function iconCentring() {
  const problems = [];
  const visible = (el) => {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return (
      s.display !== "none" &&
      s.visibility !== "hidden" &&
      Number(s.opacity) > 0 &&
      r.width > 0 &&
      r.height > 0
    );
  };
  const firstLine = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim() || node.parentElement.closest("svg"))
        continue;
      if (!visible(node.parentElement)) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect = range.getClientRects()[0];
      if (rect && rect.height > 0) return rect;
    }
    return null;
  };
  const centre = (r) => r.top + r.height / 2;

  for (const h of document.querySelectorAll("h1, h2, h3")) {
    if (!visible(h)) continue;
    const line = firstLine(h);
    if (!line) continue;
    for (const svg of h.querySelectorAll("svg")) {
      if (!visible(svg)) continue;
      const r = svg.getBoundingClientRect();
      // An icon on a later line of a wrapped heading is centred on that line.
      if (r.top > line.bottom) continue;
      const diff = Math.abs(centre(r) - centre(line));
      if (diff > 1.5) {
        problems.push(
          `${h.tagName.toLowerCase()} "${h.textContent.trim().slice(0, 40)}": icon centre is ${diff.toFixed(1)}px off the text`,
        );
      }
    }
  }

  for (const meta of document.querySelectorAll("[data-result-meta]")) {
    if (!visible(meta)) continue;
    const centres = [];
    for (const item of meta.children) {
      if (!visible(item)) continue;
      const line = firstLine(item);
      if (line) centres.push(centre(line));
      for (const svg of item.querySelectorAll("svg")) {
        if (visible(svg)) centres.push(centre(svg.getBoundingClientRect()));
      }
    }
    const rows = groupByLine(centres, 8);
    for (const row of rows) {
      const spread = Math.max(...row) - Math.min(...row);
      if (spread > 1.5)
        problems.push(
          `result meta line: items sit ${spread.toFixed(1)}px apart vertically`,
        );
    }
  }

  for (const actions of document.querySelectorAll("[data-result-actions]")) {
    if (!visible(actions)) continue;
    const centres = [...actions.querySelectorAll("button, a")]
      .filter(visible)
      .map((b) => centre(b.getBoundingClientRect()));
    for (const row of groupByLine(centres, 12)) {
      const spread = Math.max(...row) - Math.min(...row);
      if (spread > 1)
        problems.push(
          `result action row: controls sit ${spread.toFixed(1)}px apart vertically`,
        );
    }
  }
  return problems;

  function groupByLine(values, tolerance) {
    const sorted = [...values].sort((a, b) => a - b);
    const rows = [];
    for (const v of sorted) {
      const last = rows[rows.length - 1];
      if (last && v - last[0] <= tolerance) last.push(v);
      else rows.push([v]);
    }
    return rows;
  }
}

/**
 * Clipped text (task 1c): a box that hides part of its own text, with no title
 * to read the rest from. Scrollers are not clipping, and visually hidden
 * screen-reader text is clipped on purpose.
 */
export function clippedText() {
  const problems = [];
  for (const el of document.body.querySelectorAll("*")) {
    if (el.closest("svg") || el.hasAttribute("title")) continue;
    const s = getComputedStyle(el);
    if (s.display === "none" || s.visibility === "hidden") continue;
    if (s.overflowX !== "hidden" && s.overflowX !== "clip") continue;
    if (el.clientWidth <= 1 || el.clientHeight <= 1) continue;
    if (el.scrollWidth <= el.clientWidth + 1) continue;
    const ownText = [...el.childNodes].some(
      (n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim(),
    );
    if (!ownText && !s.textOverflow.includes("ellipsis")) continue;
    if (el.closest("[title]")) continue;
    problems.push(
      `clipped text "${el.textContent.trim().slice(0, 40)}" (${el.scrollWidth}px in ${el.clientWidth}px)`,
    );
  }
  return problems;
}

/**
 * Touch targets (task 1h): any control under 24x24 that is not an inline link
 * inside a sentence, and a [data-primary-action] under 44px tall below 640px.
 * A control inside a <label>, or named by one, is measured with its label,
 * since tapping the label is tapping the control.
 */
export function targetSizes(vw) {
  const problems = [];
  const selector =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="switch"], [role="checkbox"], [role="radio"], [role="menuitem"], [role="option"]';
  const visible = (el) => {
    const s = getComputedStyle(el);
    return (
      s.display !== "none" &&
      s.visibility !== "hidden" &&
      Number(s.opacity) > 0 &&
      !el.closest("[aria-hidden='true'], [inert]")
    );
  };
  const inlineInSentence = (el) => {
    // A link-styled button in a sentence ("Looking for Security or Social?")
    // is the same exemption: a button is inline-block by default.
    const display = getComputedStyle(el).display;
    const inline =
      display === "inline" ||
      (el.tagName === "BUTTON" && display === "inline-block");
    if ((el.tagName !== "A" && el.tagName !== "BUTTON") || !inline)
      return false;
    const parent = el.parentElement;
    return (
      !!parent &&
      [...parent.childNodes].some(
        (n) =>
          n !== el &&
          n.nodeType === Node.TEXT_NODE &&
          n.textContent.trim().length > 0,
      )
    );
  };
  const box = (el) => {
    const r = el.getBoundingClientRect();
    const label = el.closest("label") || (el.labels && el.labels[0]);
    if (!label) return r;
    const l = label.getBoundingClientRect();
    return {
      width: Math.max(r.right, l.right) - Math.min(r.left, l.left),
      height: Math.max(r.bottom, l.bottom) - Math.min(r.top, l.top),
    };
  };
  for (const el of document.querySelectorAll(selector)) {
    if (!visible(el) || el.disabled) continue;
    const r = el.getBoundingClientRect();
    // Skip links and other focus-only controls are 1px until focused.
    if (r.width <= 1 || r.height <= 1) continue;
    if (inlineInSentence(el)) continue;
    const b = box(el);
    if (b.width < 24 || b.height < 24) {
      const name = (
        el.getAttribute("aria-label") ||
        el.textContent ||
        el.tagName
      )
        .trim()
        .slice(0, 40);
      problems.push(
        `target "${name}" is ${Math.round(b.width)}x${Math.round(b.height)}`,
      );
    }
  }
  if (vw < 640) {
    for (const el of document.querySelectorAll("[data-primary-action]")) {
      if (!visible(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.height < 44) {
        problems.push(
          `primary action "${el.textContent.trim().slice(0, 40)}" is ${Math.round(r.height)}px tall`,
        );
      }
    }
  }
  return problems;
}

/**
 * Dialog footers (ledger item 7, 6k45): at 320 the actions stack full width
 * and none is cut off by the screen. The footer is the last element in the
 * dialog whose own children include its buttons.
 */
export function dialogFooters([vw, vh, requireStacked]) {
  const problems = [];
  for (const dialog of document.querySelectorAll(
    '[role="dialog"], [role="alertdialog"]',
  )) {
    const d = dialog.getBoundingClientRect();
    if (d.width === 0 || getComputedStyle(dialog).visibility === "hidden")
      continue;
    const containers = [...dialog.querySelectorAll("*")].filter((el) =>
      [...el.children].some(
        (c) =>
          (c.tagName === "BUTTON" || c.tagName === "A") &&
          c.getBoundingClientRect().width > 0,
      ),
    );
    const footer = containers[containers.length - 1];
    if (!footer) continue;
    const actions = [...footer.children].filter(
      (c) =>
        (c.tagName === "BUTTON" || c.tagName === "A") &&
        c.getBoundingClientRect().width > 0,
    );
    const fs = getComputedStyle(footer);
    const inner =
      footer.clientWidth -
      parseFloat(fs.paddingLeft) -
      parseFloat(fs.paddingRight);
    // A sheet that lists its actions scrolls them into view: one below the
    // fold of a scroll container inside the dialog is not cut off.
    const scrolls = (el) => {
      for (let n = el; n && n !== dialog.parentElement; n = n.parentElement) {
        const o = getComputedStyle(n).overflowY;
        if ((o === "auto" || o === "scroll") && n.scrollHeight > n.clientHeight)
          return true;
      }
      return false;
    };
    // Every footer has to stack on a phone, except a row marked
    // data-shared-row: the bell's toolbar (a link and its icon) and the tour
    // callout's Back and Next, which share a line by design. A new footer is
    // held to the rule until someone marks it, in review.
    const stack = requireStacked && !footer.closest("[data-shared-row]");
    const tops = new Set();
    for (const a of actions) {
      const r = a.getBoundingClientRect();
      const label = a.textContent.trim().slice(0, 30);
      if (
        r.left < -0.5 ||
        r.right > vw + 0.5 ||
        (r.bottom > vh + 0.5 && !scrolls(a))
      ) {
        problems.push(`dialog action "${label}" is cut off by the screen`);
      }
      if (stack) {
        if (r.width < inner - 1)
          problems.push(
            `dialog action "${label}" is ${Math.round(r.width)}px of a ${Math.round(inner)}px footer`,
          );
        tops.add(Math.round(r.top));
      }
    }
    if (stack && actions.length > 1 && tops.size < actions.length) {
      problems.push("dialog actions share a row instead of stacking");
    }
  }
  return problems;
}

/**
 * Overflow menus (ledger 6k9): an open menu stays on screen and opens at
 * least 4px from the control that opened it.
 */
export function menuPlacement([vw, vh]) {
  const problems = [];
  for (const menu of document.querySelectorAll('[role="menu"]')) {
    const m = menu.getBoundingClientRect();
    if (m.width === 0 || m.height === 0) continue;
    if (m.left < 0 || m.top < 0 || m.right > vw || m.bottom > vh) {
      problems.push(
        `menu leaves the viewport (${Math.round(m.left)},${Math.round(m.top)} to ${Math.round(m.right)},${Math.round(m.bottom)})`,
      );
    }
    const trigger =
      (menu.id &&
        document.querySelector(`[aria-controls="${CSS.escape(menu.id)}"]`)) ||
      document.querySelector('[aria-haspopup="menu"][aria-expanded="true"]');
    if (!trigger) continue;
    const t = trigger.getBoundingClientRect();
    const gap = Math.max(
      m.top - t.bottom,
      t.top - m.bottom,
      m.left - t.right,
      t.left - m.right,
    );
    if (gap < 4)
      problems.push(`menu opens ${gap.toFixed(1)}px from its trigger`);
  }
  return problems;
}

/**
 * The floating save bar (ledger 6k12): with the page scrolled to the end, it
 * covers nothing in <main> but itself.
 */
export function saveBarCover() {
  const problems = [];
  const bar = document.querySelector('section[aria-label="Unsaved changes"]');
  if (!bar) return problems;
  window.scrollTo({
    top: document.scrollingElement.scrollHeight,
    behavior: "instant",
  });
  const b = bar.getBoundingClientRect();
  const main = document.querySelector("main") || document.body;
  for (const el of main.querySelectorAll(
    "a, button, input, select, textarea, p, li, td, label, h1, h2, h3",
  )) {
    if (bar.contains(el) || el.contains(bar)) continue;
    const r = el.getBoundingClientRect();
    if (
      r.width === 0 ||
      r.height === 0 ||
      getComputedStyle(el).visibility === "hidden"
    )
      continue;
    const w = Math.min(r.right, b.right) - Math.max(r.left, b.left);
    const h = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top);
    if (w > 1 && h > 1) {
      problems.push(
        `save bar covers "${el.textContent.trim().slice(0, 40)}" at the end of the page`,
      );
      break;
    }
  }
  return problems;
}

/**
 * The Ask AI launcher (ledger 6f, 6k8): on screen, never over the phone tab
 * bar, and never over a footer's words or links. Since 1ad0cf85 the launcher
 * rests over a footer's empty right-hand margin on a wide screen rather than
 * parking mid-screen above a short page's footer, so the footer's own box is
 * not the line; what it holds is. Phones have had the launcher too since it
 * moved above the tab bar (757d2499).
 */
export function launcherPlacement([vw, vh]) {
  const launchers = [...document.querySelectorAll(".vr-chat-launcher")].filter(
    (el) => {
      const s = getComputedStyle(el);
      return (
        s.display !== "none" &&
        s.visibility !== "hidden" &&
        el.getBoundingClientRect().width > 0
      );
    },
  );
  const problems = [];
  if (vw >= 640 && launchers.length === 0)
    problems.push("no launcher is rendered");
  const overlaps = (a, b) =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0 &&
    Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0;
  const footerContent = [];
  for (const footer of document.querySelectorAll("[data-page-footer]")) {
    const walker = document.createTreeWalker(footer, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      footerContent.push(...range.getClientRects());
    }
    for (const control of footer.querySelectorAll("a, button, svg"))
      footerContent.push(control.getBoundingClientRect());
  }
  const tabBars = [
    ...document.querySelectorAll('nav[aria-label="Mobile"]'),
  ].map((el) => el.getBoundingClientRect());
  for (const l of launchers) {
    const r = l.getBoundingClientRect();
    if (r.left < 0 || r.top < 0 || r.right > vw || r.bottom > vh) {
      problems.push("launcher is not fully inside the viewport");
    }
    if (footerContent.some((c) => c.width > 0 && overlaps(r, c)))
      problems.push("launcher sits over the footer");
    if (tabBars.some((t) => overlaps(r, t)))
      problems.push("launcher sits over the tab bar");
  }
  return problems;
}

/** Toasts (task 1d): never over the launcher or the tab bar, never off screen. */
export function toastPlacement([vw, vh]) {
  const problems = [];
  const toasts = [
    ...document.querySelectorAll('li[data-variant][data-state="open"]'),
  ];
  if (toasts.length === 0) return ["no toast is open"];
  const avoid = [
    ...[...document.querySelectorAll(".vr-chat-launcher")].map((el) => [
      "the chat launcher",
      el,
    ]),
    ...[...document.querySelectorAll('nav[aria-label="Mobile"]')].map((el) => [
      "the tab bar",
      el,
    ]),
  ].filter(([, el]) => {
    // The closed launcher hands its corner to a toast and is hidden until the
    // last one closes (LAUNCHER_TOAST_HIDE), so a hidden one is not covered.
    const style = getComputedStyle(el);
    return (
      el.getBoundingClientRect().width > 0 &&
      style.display !== "none" &&
      style.visibility !== "hidden"
    );
  });
  for (const toast of toasts) {
    const t = toast.getBoundingClientRect();
    if (t.left < 0 || t.top < 0 || t.right > vw || t.bottom > vh) {
      problems.push(
        `${toast.dataset.variant} toast reaches into the safe area or off screen`,
      );
    }
    for (const [name, el] of avoid) {
      const r = el.getBoundingClientRect();
      const w = Math.min(r.right, t.right) - Math.max(r.left, t.left);
      const h = Math.min(r.bottom, t.bottom) - Math.max(r.top, t.top);
      if (w > 0 && h > 0)
        problems.push(`${toast.dataset.variant} toast covers ${name}`);
    }
  }
  return problems;
}

/** Ledger item 1: the severity strip's five columns, equal and on one row. */
export function severityColumns() {
  const problems = [];
  for (const group of document.querySelectorAll(
    '[role="group"][aria-label="Findings by severity"]',
  )) {
    const items = [...group.querySelectorAll(":scope > ul > li")].filter(
      (li) => li.getBoundingClientRect().width > 0,
    );
    if (items.length !== 5) {
      problems.push(`severity strip has ${items.length} columns, not 5`);
      continue;
    }
    const rects = items.map((li) => li.getBoundingClientRect());
    const tops = new Set(rects.map((r) => Math.round(r.top)));
    const widths = rects.map((r) => r.width);
    if (tops.size > 1)
      problems.push("severity strip wraps onto more than one row");
    if (Math.max(...widths) - Math.min(...widths) > 1)
      problems.push("severity strip columns differ in width");
  }
  return problems;
}

/** Ledger 6i: host facts with a fixed label column and right-aligned values. */
export function hostFactColumns() {
  const problems = [];
  for (const group of document.querySelectorAll("[data-host-rows]")) {
    const rows = [...group.children].filter(
      (row) =>
        row.children.length === 2 && row.getBoundingClientRect().width > 0,
    );
    if (rows.length < 2) continue;
    const lefts = rows.map(
      (row) => row.children[0].getBoundingClientRect().left,
    );
    const rights = rows.map(
      (row) => row.children[1].getBoundingClientRect().right,
    );
    if (Math.max(...lefts) - Math.min(...lefts) > 1)
      problems.push("host fact labels do not share one column");
    if (Math.max(...rights) - Math.min(...rights) > 1)
      problems.push("host fact values are not right-aligned");
  }
  return problems;
}

/** The numbers the audit report compares (task 3). */
export function auditNumbers() {
  const doc = document.scrollingElement || document.documentElement;
  const first = document.querySelector('[data-tour="finding-row"]');
  let small = 0;
  for (const el of document.querySelectorAll(
    'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"]',
  )) {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    if (
      s.display === "none" ||
      s.visibility === "hidden" ||
      r.width <= 1 ||
      r.height <= 1
    )
      continue;
    if (r.width < 24 || r.height < 24) small++;
  }
  return {
    height: doc.scrollHeight,
    firstFindingY: first
      ? Math.round(first.getBoundingClientRect().top + window.scrollY)
      : null,
    smallTargets: small,
  };
}
