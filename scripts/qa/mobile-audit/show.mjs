// node show.mjs <json> [section ...]   prints a compact digest of one measurement
import { readFileSync } from "node:fs";
const [file, ...sections] = process.argv.slice(2);
const r = JSON.parse(readFileSync(file, "utf8"));
const want = (s) => sections.length === 0 || sections.includes(s);
const j = (x) => JSON.stringify(x);
console.log(
  `# ${r.requested} ${r.viewport} status=${r.docStatus} final=${r.finalUrl}`,
);
console.log(
  `vw=${r.vw} vh=${r.vh} scrollW=${r.scrollWidth} bodyScrollW=${r.bodyScrollWidth} scrollH=${r.scrollHeight} htmlOX=${r.htmlOverflowX} bodyOX=${r.bodyOverflowX} viewport="${r.viewportMeta}"`,
);
if (want("overflow")) {
  console.log(
    `pageOverflowCount=${r.pageOverflowCount} bodyClipped=${r.bodyClipped.length} clippedOffscreen=${r.clippedOffscreen.length} fixedOffscreen=${r.fixedOffscreen.length} innerScroll=${r.innerScrollCount}`,
  );
  for (const o of [
    ...r.pageOverflow,
    ...r.bodyClipped,
    ...r.clippedOffscreen,
    ...r.fixedOffscreen,
  ])
    console.log(
      "  OVF",
      o.kind,
      o.role,
      `left=${o.left} right=${o.right} w=${o.width}`,
      "|",
      o.sel,
      "|",
      o.text,
      "|",
      (o.cls || "").slice(0, 120),
      o.clippedBy ? "| by " + o.clippedBy : "",
    );
}
if (want("targets")) {
  console.log(
    `targets=${r.targetsTotal} under24=${r.targetsUnder24} strict=${r.targetsUnder24Strict} wcag=${r.targetsUnder24Wcag}`,
  );
  for (const g of r.smallTargetGroups)
    console.log(
      `  T24 x${g.count} ${g.w}x${g.h} ${g.tag} | ${g.cls.slice(0, 100)} | ${g.samples.join(" / ").slice(0, 80)} | wcagSpacingOk=${g.spacingException}`,
    );
  console.log(`controls under 40 high: ${r.controlsUnder40HighCount}`);
  for (const g of r.controlsUnder40High.slice(0, 8))
    console.log(
      `  C40 ${g.w}x${g.h} | ${g.sel} | ${g.cls.slice(0, 80)} | ${g.text}`,
    );
}
if (want("tiny")) {
  console.log(`tinyTextChars=${r.tinyTextChars} of nodes=${r.textNodes}`);
  for (const g of r.tinyTextGroups.slice(0, 10))
    console.log(
      `  TINY ${g.fontSize}px x${g.count} chars=${g.chars} | ${g.tag} ${g.cls.slice(0, 90)} | ${g.samples.join(" / ").slice(0, 70)}`,
    );
}
if (want("tables")) {
  for (const t of r.tables) console.log("  TABLE", j(t));
  for (const p of r.pres)
    console.log(
      "  PRE",
      `w=${p.width} right=${p.right} scrollW=${p.scrollW} clientW=${p.clientW} ox=${p.overflowX} ws=${p.whiteSpace} scrolls=${p.scrolls} spills=${p.spills} wrapper=${p.wrapper}`,
      "|",
      p.sel,
    );
}
if (want("spill")) {
  console.log(`contentSpillCount=${r.contentSpillCount}`);
  for (const s of r.contentSpills.slice(0, 12))
    console.log(
      "  SPILL",
      `client=${s.clientW} scroll=${s.scrollW} ox=${s.overflowX} to=${s.textOverflow} ws=${s.whiteSpace}`,
      "|",
      s.sel,
      "|",
      s.text,
    );
  for (const s of r.clippedText.slice(0, 12))
    console.log(
      "  CUT",
      s.kind,
      j({ c: s.clientW || s.clientH, s: s.scrollW || s.scrollH }),
      "|",
      s.sel,
      "|",
      s.text,
    );
  console.log(`ellipsisTruncated=${r.ellipsisTruncated}`);
}
if (want("fixed")) {
  console.log(`topStack=${r.topStackPx} bottomFixed=${r.bottomFixedPx}`);
  for (const f of r.fixedSticky)
    console.log(
      "  FIX",
      f.pos,
      `top=${f.top} bottom=${f.bottom} w=${f.width} h=${f.height} z=${f.z} pctH=${f.pctOfViewportHeight} pctA=${f.pctOfViewportArea}`,
      "|",
      f.sel.slice(0, 100),
      "|",
      f.text.slice(0, 40),
    );
}
if (want("overlap")) {
  console.log(`textOverlaps=${r.textOverlapCount}`);
  for (const o of r.textOverlaps.slice(0, 8))
    console.log(
      "  OVL",
      o.frac,
      "|",
      o.a.text,
      "@",
      o.a.top,
      "<>",
      o.b.text,
      "@",
      o.b.top,
      "|",
      o.a.sel.slice(-60),
      "<>",
      o.b.sel.slice(-60),
    );
}
if (want("inputs")) {
  console.log(`inputsUnder16px=${r.inputsUnder16pxCount}`);
  for (const i of r.inputsUnder16px)
    console.log("  IN16", i.fontSize, i.type, "|", i.sel, "|", i.placeholder);
}
if (want("cover")) {
  for (const k of ["coverTop", "coverMiddle", "coverBottom"])
    for (const c of r[k] || [])
      console.log(
        "  COVER",
        c.at,
        "y=" + c.y,
        "|",
        c.target,
        "|",
        c.text,
        "| by",
        c.coveredBy,
        c.coveredByCls,
      );
}
if (want("surfaces"))
  for (const s of r.openSurfaces) console.log("  SURF", j(s));
if (want("media")) for (const s of r.wideMedia) console.log("  WIDE", j(s));
if (r.menuOpen && want("menu")) {
  const m = r.menuOpen;
  console.log(
    `MENU OPEN: strict24=${m.targetsUnder24Strict} surfaces=${m.openSurfaces.length} topStack=${m.topStackPx} scrollH=${m.scrollHeight} bodyClipped=${m.bodyClipped.length}`,
  );
  for (const g of m.smallTargetGroups)
    console.log(
      `  MT24 x${g.count} ${g.w}x${g.h} ${g.tag} | ${g.cls.slice(0, 100)} | ${g.samples.join(" / ").slice(0, 80)}`,
    );
}
