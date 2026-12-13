# Mobile audit

Measures how pages lay out on a phone, in headless Chrome over the DevTools protocol, with Android Chrome's mobile emulation (touch, 2x pixel ratio, a Pixel UA). No dependency beyond Node 22 and a Chrome.

Only point it at a host you run. It does plain GETs and scrolls the page; it never fills or submits a form.

## Run it

```
node scripts/qa/mobile-audit/run.mjs --base https://your-host.example --vp 390x844 --tag run1
node scripts/qa/mobile-audit/run.mjs --base https://your-host.example --vp 360x740 --tag run1
node scripts/qa/mobile-audit/summarize.mjs --tag run1
```

`run.mjs` measures every page in `budgets.json` unless you name paths after the flags. Add `--menu` to open the first header button and measure the menu too, and `--settle <ms>` for a page that keeps loading.

Environment:

| Variable           | Default                                                                         |
| ------------------ | ------------------------------------------------------------------------------- |
| `CHROME_PATH`      | the usual Chrome install on Windows and macOS, else `google-chrome` on the PATH |
| `CDP_PORT`         | `9341`                                                                          |
| `MOBILE_AUDIT_DIR` | `.mobile-audit` (git-ignored)                                                   |

Output is `<dir>/<tag>/<viewport>/<page>.json` plus `.fold`, `.full`, `.end` and `.menu` screenshots. `show.mjs <json> [section ...]` prints a digest of one measurement (`overflow`, `targets`, `tiny`, `tables`, `spill`, `fixed`, `overlap`, `inputs`, `cover`).

In CI, run the "Mobile audit" workflow by hand with the `base_url` of a host the project runs. It measures at both viewports, writes the table to the job summary and uploads the screenshots.

## Budgets

`summarize.mjs` exits 1 when a rule fails. Two rules are hard and need no entry:

1. The layout viewport (`window.innerWidth`) equals the device width. `overflow-x: clip` makes `scrollWidth` read as the device width on a page Android Chrome still zooms out, so this is the number that shows it.
2. No absolutely positioned element sits past the right edge with nothing clipping it (the screen-reader table in a host report was one).

A page answering anything but 200 fails too.

`budgets.json` holds ratchets per page, as ceilings that may only come down:

| Key         | Caps                                                                               |
| ----------- | ---------------------------------------------------------------------------------- |
| `taps`      | links, buttons and inputs under 24x24px that are not inline in a sentence          |
| `tinyChars` | characters rendered under 11px                                                     |
| `inputs`    | text inputs, textareas and selects under 16px (iOS Safari zooms the page on focus) |

A page with no entry, or an entry without a key, gets the hard rules only. When a measurement comes in under its budget the summary says so under "Below budget": lower the number in the same change, so the gain cannot be lost again.

The first numbers were measured on the production site before the mobile fixes, at 360x740 and 390x844 (the larger of the two), and `tinyChars` was seeded with the count under 12px, which is an upper bound. Expect "Below budget" notes on the first run against a newer build and tighten them.

## What the analyser reports

`analyze.js` runs inside the page. Besides the numbers above it records elements past the viewport edge and what clips them (an absolutely positioned box is clipped by its containing block and that block's ancestors, not by a scroller it merely sits in), tables and `pre` blocks outside a scroller, clipped and overlapping text, fixed and sticky overlays and what they cover, and controls covered at their centre by something else.
