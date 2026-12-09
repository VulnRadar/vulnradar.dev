(() => {
  const vw = window.__TARGET_W || window.innerWidth;
  const vh = window.__TARGET_H || window.innerHeight;
  const layoutW = window.innerWidth;
  const vv = window.visualViewport;
  const de = document.documentElement;
  const body = document.body;
  const r1 = (n) => Math.round(n * 10) / 10;
  const cssClass = (el) => {
    const c =
      typeof el.className === "string"
        ? el.className
        : (el.className && el.className.baseVal) || "";
    return c.trim().replace(/\s+/g, " ");
  };
  const shortName = (el) => {
    let s = el.tagName.toLowerCase();
    if (el.id) s += "#" + el.id;
    const c = cssClass(el);
    if (c) s += "." + c.split(" ").slice(0, 4).join(".");
    return s.length > 120 ? s.slice(0, 120) + "..." : s;
  };
  const chain = (el, depth = 5) => {
    const parts = [];
    let p = el;
    for (let i = 0; i < depth && p && p !== body && p !== de; i++) {
      parts.unshift(shortName(p));
      p = p.parentElement;
    }
    return parts.join(" > ");
  };
  const txt = (el, n = 60) =>
    (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, n);
  const csCache = new WeakMap();
  const cs = (el) => {
    let v = csCache.get(el);
    if (!v) {
      v = getComputedStyle(el);
      csCache.set(el, v);
    }
    return v;
  };
  const hiddenChain = (el) => {
    for (let p = el; p && p !== de; p = p.parentElement) {
      const s = cs(p);
      if (
        s.display === "none" ||
        s.visibility === "hidden" ||
        s.visibility === "collapse"
      )
        return true;
      if (parseFloat(s.opacity) === 0) return true;
      if (
        p.hasAttribute &&
        (p.hasAttribute("inert") || p.getAttribute("aria-hidden") === "true")
      ) {
        // aria-hidden decorative subtree: still counts for geometry but not for tap targets
        return "aria";
      }
    }
    return false;
  };
  const visibleBox = (el) => {
    const s = cs(el);
    if (s.display === "none" || s.visibility === "hidden") return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  };
  const all = [...body.querySelectorAll("*")].filter(
    (el) =>
      ![
        "SCRIPT",
        "STYLE",
        "NOSCRIPT",
        "TEMPLATE",
        "LINK",
        "META",
        "HEAD",
        "TITLE",
        "PATH",
        "CIRCLE",
        "LINE",
        "RECT",
        "POLYLINE",
        "POLYGON",
        "ELLIPSE",
        "G",
        "DEFS",
        "USE",
        "TSPAN",
      ].includes(el.tagName.toUpperCase()),
  );

  const out = {
    url: location.href,
    vw,
    vh,
    layoutW,
    layoutH: window.innerHeight,
    visualScale: vv ? Math.round(vv.scale * 1000) / 1000 : null,
    visualW: vv ? Math.round(vv.width) : null,
    dpr: window.devicePixelRatio,
    title: document.title,
    viewportMeta:
      (document.querySelector('meta[name="viewport"]') || {}).content || null,
    scrollWidth: de.scrollWidth,
    bodyScrollWidth: body.scrollWidth,
    clientWidth: de.clientWidth,
    scrollHeight: de.scrollHeight,
    overflowPx: de.scrollWidth - vw,
    htmlOverflowX: cs(de).overflowX,
    bodyOverflowX: cs(body).overflowX,
    elementCount: all.length,
  };

  // ---- 1. Elements whose box extends past the viewport (right edge or left edge)
  const clipAncestor = (el) => {
    const pos = cs(el).position;
    // An absolutely positioned box is only clipped by an overflow container that is its containing block or sits
    // between it and that block. A non-positioned scroller does NOT clip it: the box lands in the page instead.
    let cb = null;
    if (pos === "absolute") {
      cb = el.offsetParent;
      if (cb === body && cs(body).position === "static") cb = null;
      if (!cb) return null;
    }
    // Ancestors strictly between an absolutely positioned box and its containing block do not clip it; the
    // containing block itself and everything above it do.
    for (let p = cb || el.parentElement; p && p !== de; p = p.parentElement) {
      const s = cs(p);
      const ox = s.overflowX;
      if (ox !== "visible") {
        const r = p.getBoundingClientRect();
        if (r.right <= vw + 0.5 && r.left >= -0.5)
          return { by: ox, el: p, isBody: p === body };
      }
    }
    return null;
  };
  const offenders = [];
  for (const el of all) {
    const s = cs(el);
    if (s.display === "none") continue;
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    const tiny = r.width <= 1 && r.height <= 1;
    if (tiny && !(r.right > vw + 0.5)) continue;
    if (r.right > vw + 0.5 || r.left < -0.5) {
      if (s.position === "fixed") {
        // fixed boxes do not create page scroll, but a fixed box that sticks out is cut off
        offenders.push({ el, r, kind: "fixed-offscreen" });
        continue;
      }
      const clip = clipAncestor(el);
      let kind;
      if (!clip) kind = "page";
      else if (clip.isBody) kind = "body-clipped";
      else if (clip.by === "auto" || clip.by === "scroll")
        kind = "inner-scroll";
      else kind = "clipped";
      offenders.push({ el, r, kind, clip });
    }
  }
  const offSet = new Set(offenders.map((o) => o.el));
  const kindOf = new Map(offenders.map((o) => [o.el, o.kind]));
  const rootsAndLeaves = (kinds) => {
    const items = offenders.filter((o) => kinds.includes(o.kind));
    const res = [];
    for (const o of items) {
      const parentOff =
        o.el.parentElement &&
        offSet.has(o.el.parentElement) &&
        kinds.includes(kindOf.get(o.el.parentElement));
      const childOff = [...o.el.children].some(
        (c) => offSet.has(c) && kinds.includes(kindOf.get(c)),
      );
      const role = !parentOff
        ? childOff
          ? "root"
          : "root+leaf"
        : childOff
          ? null
          : "leaf";
      if (!role) continue;
      res.push({
        role,
        kind: o.kind,
        sel: chain(o.el, 4),
        cls: cssClass(o.el).slice(0, 240),
        text: txt(o.el, 70),
        left: r1(o.r.left),
        right: r1(o.r.right),
        width: r1(o.r.width),
        pos: cs(o.el).position,
        clippedBy: o.clip
          ? shortName(o.clip.el) + " [" + o.clip.by + "]"
          : null,
      });
    }
    res.sort((a, b) => b.right - a.right);
    return res;
  };
  out.pageOverflow = rootsAndLeaves(["page"]).slice(0, 16);
  out.pageOverflowCount = offenders.filter((o) => o.kind === "page").length;
  out.bodyClipped = rootsAndLeaves(["body-clipped"]).slice(0, 12);
  out.clippedOffscreen = rootsAndLeaves(["clipped"])
    .filter((o) => o.text || /img|svg|button|input/.test(o.sel))
    .slice(0, 12);
  out.fixedOffscreen = rootsAndLeaves(["fixed-offscreen"]).slice(0, 8);
  out.innerScrollCount = offenders.filter(
    (o) => o.kind === "inner-scroll",
  ).length;

  // ---- 2. Tap targets
  const targetSel =
    'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"], [role="checkbox"], [role="switch"], [role="radio"], [role="option"], label[for]';
  const targets = [];
  for (const el of body.querySelectorAll(targetSel)) {
    const hid = hiddenChain(el);
    if (hid === true) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue; // sr-only, skip-links
    if (r.width === 0 || r.height === 0) continue;
    const s = cs(el);
    if (
      s.position === "absolute" &&
      s.clip &&
      s.clip !== "auto" &&
      /rect\(0/.test(s.clip)
    )
      continue;
    // inputs hidden behind a custom control: skip when a label points at them and the input is 1px or opacity 0
    if (
      el.tagName === "INPUT" &&
      (el.type === "checkbox" || el.type === "radio") &&
      parseFloat(s.opacity) === 0
    )
      continue;
    if (el.tagName === "LABEL") {
      const forId = el.getAttribute("for");
      const ctl = forId && document.getElementById(forId);
      if (!ctl) continue;
      // only count labels that stand in for a visually hidden checkbox/radio
      if (!(
        parseFloat(cs(ctl).opacity) === 0 ||
        ctl.getBoundingClientRect().width <= 1
      ))
        continue;
    }
    // does the control sit inside the viewport horizontally? keep all
    targets.push({ el, r, s, aria: hid === "aria" });
  }
  const inlineInSentence = (el, s) => {
    if (el.tagName !== "A") return false;
    if (!(s.display === "inline")) return false;
    const p = el.parentElement;
    if (!p) return false;
    let other = 0;
    for (const n of p.childNodes) {
      if (n === el) continue;
      if (n.nodeType === 3 && n.textContent.trim().length > 0)
        other += n.textContent.trim().length;
      else if (n.nodeType === 1 && n !== el && n.tagName !== "BR") {
        const ns = cs(n);
        if (
          ns.display === "inline" &&
          n.textContent.trim().length > 0 &&
          n.tagName !== "A"
        )
          other += n.textContent.trim().length;
      }
    }
    return other >= 6;
  };
  const small = [];
  const rects = targets.map((t) => t.r);
  for (const t of targets) {
    const { el, r, s } = t;
    if (r.width >= 24 && r.height >= 24) continue;
    const inl = inlineInSentence(el, s);
    // WCAG 2.5.8 spacing exception: a 24px circle centered on the target must not touch any other target
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let touches = false;
    for (const o of rects) {
      if (o === r) continue;
      const nx = Math.max(o.left, Math.min(cx, o.right));
      const ny = Math.max(o.top, Math.min(cy, o.bottom));
      if ((nx - cx) ** 2 + (ny - cy) ** 2 < 144) {
        touches = true;
        break;
      }
    }
    small.push({
      tag: el.tagName.toLowerCase(),
      sel: chain(el, 3),
      cls: cssClass(el).slice(0, 200),
      text:
        txt(el, 50) ||
        el.getAttribute("aria-label") ||
        el.getAttribute("title") ||
        "",
      w: r1(r.width),
      h: r1(r.height),
      top: r1(r.top + window.scrollY),
      inlineInSentence: inl,
      spacingException: !touches,
      ariaHidden: t.aria,
      href: el.getAttribute("href")
        ? el.getAttribute("href").slice(0, 80)
        : null,
    });
  }
  out.targetsTotal = targets.length;
  out.targetsUnder24 = small.length;
  out.targetsUnder24Strict = small.filter((x) => !x.inlineInSentence).length;
  out.targetsUnder24Wcag = small.filter(
    (x) => !x.inlineInSentence && !x.spacingException,
  ).length;
  // group by sel+size to keep the output small
  const grp = new Map();
  for (const x of small) {
    if (x.inlineInSentence) continue;
    const k = x.tag + "|" + x.cls.slice(0, 120) + "|" + x.w + "x" + x.h;
    const g = grp.get(k) || { ...x, count: 0, samples: [] };
    g.count++;
    if (g.samples.length < 3) g.samples.push(x.text || x.href || "");
    grp.set(k, g);
  }
  out.smallTargetGroups = [...grp.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, 25);
  // controls under 44px high that are the main call to action (buttons, submit inputs, selects, text inputs)
  const under44 = [];
  for (const t of targets) {
    const { el, r } = t;
    if (!(
      el.tagName === "BUTTON" ||
      el.tagName === "SELECT" ||
      (el.tagName === "INPUT" && !["checkbox", "radio"].includes(el.type)) ||
      el.tagName === "TEXTAREA"
    ))
      continue;
    if (r.height >= 40 || r.width <= 1) continue;
    under44.push({
      sel: chain(el, 2),
      cls: cssClass(el).slice(0, 140),
      text:
        txt(el, 30) ||
        el.getAttribute("aria-label") ||
        el.getAttribute("placeholder") ||
        "",
      w: r1(r.width),
      h: r1(r.height),
    });
  }
  out.controlsUnder40High = under44.slice(0, 20);
  out.controlsUnder40HighCount = under44.length;

  // ---- 3. Text under 12px
  const tiny = new Map();
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let totalTextNodes = 0;
  let n;
  while ((n = walker.nextNode())) {
    const t = n.textContent.replace(/\s+/g, " ").trim();
    if (!t) continue;
    const el = n.parentElement;
    if (!el || ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE"].includes(el.tagName))
      continue;
    const hid = hiddenChain(el);
    if (hid === true) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 1 || r.height <= 1) continue;
    totalTextNodes++;
    const fs = parseFloat(cs(el).fontSize);
    if (fs < 12) {
      const k =
        fs + "|" + el.tagName.toLowerCase() + "|" + cssClass(el).slice(0, 120);
      const g = tiny.get(k) || {
        fontSize: fs,
        tag: el.tagName.toLowerCase(),
        cls: cssClass(el).slice(0, 160),
        sel: chain(el, 3),
        count: 0,
        chars: 0,
        samples: [],
      };
      g.count++;
      g.chars += t.length;
      if (g.samples.length < 3) g.samples.push(t.slice(0, 40));
      tiny.set(k, g);
    }
  }
  out.textNodes = totalTextNodes;
  out.tinyTextGroups = [...tiny.values()]
    .sort((a, b) => b.chars - a.chars)
    .slice(0, 20);
  out.tinyTextChars = [...tiny.values()].reduce((a, g) => a + g.chars, 0);
  // The type floor the budgets enforce is 11px, one under the 12px that tinyTextChars reports.
  out.tinyText11Chars = [...tiny.values()]
    .filter((g) => g.fontSize < 11)
    .reduce((a, g) => a + g.chars, 0);

  // ---- 4. Tables and code blocks without a horizontal scroll wrapper
  const scrollWrapper = (el) => {
    for (let p = el.parentElement; p && p !== de; p = p.parentElement) {
      const ox = cs(p).overflowX;
      if (ox === "auto" || ox === "scroll") return p;
      if (ox === "hidden" || ox === "clip") return { hidden: true, el: p };
    }
    return null;
  };
  out.tables = [...body.querySelectorAll("table")]
    .filter(visibleBox)
    .map((el) => {
      const r = el.getBoundingClientRect();
      const w = scrollWrapper(el);
      return {
        sel: chain(el, 3),
        cls: cssClass(el).slice(0, 120),
        width: r1(r.width),
        right: r1(r.right),
        cols: (el.querySelector("tr") || { children: [] }).children.length,
        wrapper: w
          ? w.hidden
            ? "overflow-hidden: " + shortName(w.el)
            : shortName(w)
          : "none",
        fits: r.right <= vw + 0.5,
        layout: cs(el).tableLayout,
      };
    });
  out.pres = [...body.querySelectorAll("pre")].filter(visibleBox).map((el) => {
    const r = el.getBoundingClientRect();
    const s = cs(el);
    const w = scrollWrapper(el);
    return {
      sel: chain(el, 3),
      cls: cssClass(el).slice(0, 140),
      width: r1(r.width),
      right: r1(r.right),
      scrollW: el.scrollWidth,
      clientW: el.clientWidth,
      overflowX: s.overflowX,
      whiteSpace: s.whiteSpace,
      scrolls: s.overflowX === "auto" || s.overflowX === "scroll",
      wrapper: w
        ? w.hidden
          ? "overflow-hidden: " + shortName(w.el)
          : shortName(w)
        : "none",
      spills: el.scrollWidth > el.clientWidth + 1,
    };
  });
  // block-ish code or any element whose content is wider than its own box and that is not a scroll container
  const spillers = [];
  for (const el of all) {
    const s = cs(el);
    if (s.display === "none" || s.display === "inline") continue;
    if (s.overflowX === "auto" || s.overflowX === "scroll") continue;
    if (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const hid = hiddenChain(el);
      if (hid === true) continue;
      spillers.push({
        sel: chain(el, 4),
        cls: cssClass(el).slice(0, 200),
        text: txt(el, 60),
        clientW: el.clientWidth,
        scrollW: el.scrollWidth,
        overflowX: s.overflowX,
        textOverflow: s.textOverflow,
        whiteSpace: s.whiteSpace,
      });
    }
  }
  out.contentSpills = spillers
    .filter(
      (x) =>
        x.overflowX === "hidden" ||
        x.overflowX === "clip" ||
        x.overflowX === "visible",
    )
    .slice(0, 25);
  out.contentSpillCount = spillers.length;

  // ---- 5. Fixed and sticky elements
  const fixed = [];
  for (const el of all) {
    const s = cs(el);
    if (s.position !== "fixed" && s.position !== "sticky") continue;
    const hid = hiddenChain(el);
    if (hid === true) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 2 || r.height <= 2) continue;
    fixed.push({
      pos: s.position,
      sel: chain(el, 3),
      cls: cssClass(el).slice(0, 160),
      text: txt(el, 60),
      top: r1(r.top),
      bottom: r1(r.bottom),
      left: r1(r.left),
      right: r1(r.right),
      width: r1(r.width),
      height: r1(r.height),
      z: s.zIndex,
      pctOfViewportHeight: r1((r.height / vh) * 100),
      pctOfViewportArea: r1(
        (((Math.min(r.right, vw) - Math.max(r.left, 0)) *
          (Math.min(r.bottom, vh) - Math.max(r.top, 0))) /
          (vw * vh)) *
          100,
      ),
    });
  }
  out.fixedSticky = fixed;
  const topStack = fixed
    .filter((f) => f.top <= 4 && f.bottom > 0)
    .reduce((m, f) => Math.max(m, f.bottom), 0);
  const bottomFixed = fixed.filter(
    (f) => f.pos === "fixed" && f.bottom >= vh - 4 && f.top > vh * 0.3,
  );
  out.topStackPx = r1(topStack);
  out.bottomFixedPx = r1(
    bottomFixed.reduce((m, f) => Math.max(m, vh - f.top), 0),
  );

  // ---- 6. Clipped text (overflow hidden with cut text) and overlapping text
  const clippedText = [];
  for (const el of all) {
    const s = cs(el);
    if (s.display === "none") continue;
    const hid = hiddenChain(el);
    if (hid === true) continue;
    const hasText = txt(el, 5).length > 0;
    if (!hasText) continue;
    const ox = s.overflowX;
    const oy = s.overflowY;
    const clampLines = s.webkitLineClamp && s.webkitLineClamp !== "none";
    if (
      (ox === "hidden" || ox === "clip") &&
      el.scrollWidth > el.clientWidth + 1 &&
      s.textOverflow !== "ellipsis"
    ) {
      clippedText.push({
        kind: "x-cut",
        sel: chain(el, 3),
        cls: cssClass(el).slice(0, 160),
        text: txt(el, 60),
        clientW: el.clientWidth,
        scrollW: el.scrollWidth,
      });
    }
    if (
      (oy === "hidden" || oy === "clip") &&
      !clampLines &&
      el.scrollHeight > el.clientHeight + 2 &&
      s.display !== "inline"
    ) {
      clippedText.push({
        kind: "y-cut",
        sel: chain(el, 3),
        cls: cssClass(el).slice(0, 160),
        text: txt(el, 60),
        clientH: el.clientHeight,
        scrollH: el.scrollHeight,
      });
    }
    if (
      s.textOverflow === "ellipsis" &&
      (ox === "hidden" || ox === "clip") &&
      el.scrollWidth > el.clientWidth + 1
    ) {
      clippedText.push({
        kind: "ellipsis",
        sel: chain(el, 3),
        cls: cssClass(el).slice(0, 160),
        text: txt(el, 60),
        clientW: el.clientWidth,
        scrollW: el.scrollWidth,
      });
    }
  }
  out.clippedText = clippedText
    .filter((x) => x.kind !== "ellipsis")
    .slice(0, 20);
  out.ellipsisTruncated = clippedText.filter(
    (x) => x.kind === "ellipsis",
  ).length;

  const lines = [];
  const tw = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  let tn;
  while ((tn = tw.nextNode())) {
    if (!tn.textContent.trim()) continue;
    const el = tn.parentElement;
    if (
      !el ||
      ["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "OPTION"].includes(el.tagName)
    )
      continue;
    if (hiddenChain(el) === true) continue;
    const range = document.createRange();
    range.selectNodeContents(tn);
    for (const rr of range.getClientRects()) {
      if (rr.width < 6 || rr.height < 6) continue;
      lines.push({
        el,
        tn,
        l: rr.left,
        t: rr.top + window.scrollY,
        r: rr.right,
        b: rr.bottom + window.scrollY,
      });
    }
  }
  const overlaps = [];
  lines.sort((a, b) => a.t - b.t);
  for (let i = 0; i < lines.length; i++) {
    const a = lines[i];
    for (let j = i + 1; j < lines.length; j++) {
      const b = lines[j];
      if (b.t >= a.b) break;
      if (a.tn === b.tn) continue;
      const ix = Math.min(a.r, b.r) - Math.max(a.l, b.l);
      const iy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
      if (ix <= 2 || iy <= 2) continue;
      const areaA = (a.r - a.l) * (a.b - a.t);
      const areaB = (b.r - b.l) * (b.b - b.t);
      const frac = (ix * iy) / Math.min(areaA, areaB);
      if (frac > 0.3) {
        overlaps.push({
          frac: r1(frac),
          a: {
            sel: chain(a.el, 3),
            text: a.tn.textContent.trim().slice(0, 40),
            top: r1(a.t),
          },
          b: {
            sel: chain(b.el, 3),
            text: b.tn.textContent.trim().slice(0, 40),
            top: r1(b.t),
          },
        });
      }
    }
  }
  out.textOverlaps = overlaps.sort((x, y) => y.frac - x.frac).slice(0, 15);
  out.textOverlapCount = overlaps.length;

  // ---- 7. Inputs under 16px (iOS focus zoom)
  const smallInputs = [];
  for (const el of body.querySelectorAll(
    'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"]):not([type="range"]):not([type="file"]):not([type="button"]):not([type="submit"]), textarea, select',
  )) {
    if (hiddenChain(el) === true) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 1) continue;
    const fs = parseFloat(cs(el).fontSize);
    if (fs < 16)
      smallInputs.push({
        sel: chain(el, 3),
        cls: cssClass(el).slice(0, 140),
        fontSize: fs,
        type: el.type || el.tagName.toLowerCase(),
        placeholder:
          el.getAttribute("placeholder") || el.getAttribute("aria-label") || "",
      });
  }
  out.inputsUnder16px = smallInputs.slice(0, 15);
  out.inputsUnder16pxCount = smallInputs.length;

  // ---- 8. Images wider than the viewport, and long unbroken words
  const wideImgs = [];
  for (const im of body.querySelectorAll("img, video, canvas, iframe, svg")) {
    const r = im.getBoundingClientRect();
    if (r.width > vw + 0.5 && cs(im).position !== "fixed")
      wideImgs.push({ sel: chain(im, 3), width: r1(r.width) });
  }
  out.wideMedia = wideImgs.slice(0, 8);

  // ---- 9. Dialog-like surfaces currently open
  const dialogs = [];
  for (const el of body.querySelectorAll(
    '[role="dialog"], [role="alertdialog"], dialog[open], [data-radix-popper-content-wrapper], [role="menu"], [role="listbox"]',
  )) {
    if (hiddenChain(el) === true) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 1) continue;
    dialogs.push({
      role: el.getAttribute("role") || el.tagName.toLowerCase(),
      sel: chain(el, 2),
      cls: cssClass(el).slice(0, 140),
      top: r1(r.top),
      bottom: r1(r.bottom),
      left: r1(r.left),
      right: r1(r.right),
      height: r1(r.height),
      width: r1(r.width),
      tallerThanViewport: r.height > vh + 1,
      scrollsInside: ["auto", "scroll"].includes(cs(el).overflowY),
    });
  }
  out.openSurfaces = dialogs;

  // ---- 10. Controls whose centre is covered by some other element (fixed overlays), at the top and at the bottom of the page
  const coverProbe = (label) => {
    const found = [];
    for (const el of body.querySelectorAll(targetSel)) {
      if (hiddenChain(el) === true) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cx < 0 || cx > vw || cy < 0 || cy > vh) continue;
      const topEl = document.elementFromPoint(cx, cy);
      if (!topEl) continue;
      if (topEl === el || el.contains(topEl) || topEl.contains(el)) continue;
      if (
        topEl.closest &&
        el.closest &&
        topEl.closest("label") &&
        topEl.closest("label") === el.closest("label")
      )
        continue;
      found.push({
        at: label,
        target: chain(el, 2),
        text: txt(el, 30) || el.getAttribute("aria-label") || "",
        coveredBy: chain(topEl, 3),
        coveredByCls: cssClass(topEl).slice(0, 100),
        y: r1(cy),
      });
    }
    return found;
  };
  const sy = window.scrollY;
  out.coverTop = coverProbe("top");
  window.scrollTo({ top: de.scrollHeight, behavior: "instant" });
  out.coverBottom = coverProbe("bottom");
  window.scrollTo({
    top: Math.round(de.scrollHeight / 2),
    behavior: "instant",
  });
  out.coverMiddle = coverProbe("middle");
  window.scrollTo({ top: sy, behavior: "instant" });

  return out;
})();
