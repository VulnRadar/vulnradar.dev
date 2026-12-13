import type { Fingerprint } from "../types";

/**
 * Billing, hosting and control panels, and phpMyAdmin.
 *
 * A rule is here because a response showed it, either a real capture under
 * tests/fixtures/inventory/ or a page built by hand from the vendor's public
 * markers (kind "synthetic" in its expect.json). Rules written from
 * documentation alone are `vendor-docs`, capped at 80, so an unproven product
 * can only show as "likely".
 *
 * Rules taken from or adapted from webappanalyzer (GPL-3.0, enthec/webappanalyzer)
 * carry `source`; THIRD_PARTY_NOTICES.md is built from those fields.
 *
 * No entry for HostBill, ClientExec, Upmind or Virtualizor: no public marker
 * is known for any of them and their demo hosts did not resolve when this was
 * written. Add one only together with a real capture.
 *
 * A renamed Laravel app keeps none of the product cookies (`acme-session`
 * instead of `paymenter_session`), so a stock-name rule cannot fire on it and
 * the page is reported as Laravel by the framework table, not as the panel.
 * That is the intended outcome: the weak shared signals (a theme asset path)
 * stay below the display floor on their own.
 */

const laravel = {
  name: "Laravel",
  category: "framework",
} as const;
const php = { name: "PHP", category: "language" } as const;

export const panelFingerprints: readonly Fingerprint[] = [
  {
    name: "Paymenter",
    category: "panel",
    rules: [
      {
        in: "cookie",
        name: "paymenter_session",
        weight: 99,
        provenance: "fixture",
        source: { upstream: "webappanalyzer", technology: "Paymenter" },
      },
      // The stock theme's Vite output. Shared with nothing else we know, but
      // a hash-named bundle under a theme folder is thin, so it only corroborates.
      {
        in: "asset",
        match: /^\/default\/assets\/app-[\w-]{6,16}\.(?:js|css)(?:\?|$)/,
        weight: 35,
        provenance: "fixture",
      },
    ],
    implies: [laravel],
  },
  {
    name: "Pterodactyl",
    category: "panel",
    rules: [
      {
        in: "cookie",
        name: "pterodactyl_session",
        weight: 99,
        provenance: "fixture",
        source: { upstream: "webappanalyzer", technology: "Pterodactyl Panel" },
      },
      {
        in: "html",
        match: /window\.SiteConfiguration\s{0,8}=\s{0,8}\{"name":"Pterodactyl"/,
        weight: 85,
        provenance: "fixture",
      },
    ],
    implies: [laravel],
  },
  {
    name: "FOSSBilling",
    category: "panel",
    rules: [
      {
        in: "meta",
        name: "generator",
        match: /^FOSSBilling\b/i,
        weight: 99,
        provenance: "fixture",
      },
      {
        in: "cookie",
        name: /^fossbilling_(?:session|csrf)$/,
        weight: 98,
        provenance: "fixture",
      },
      {
        in: "asset",
        match: /\/public\/assets\/js\/fossbilling\.js(?:\?|$)/,
        weight: 95,
        provenance: "fixture",
      },
      {
        in: "asset",
        match: /\/themes\/huraga\/assets\//,
        weight: 70,
        provenance: "fixture",
      },
    ],
    implies: [php],
  },
  {
    name: "Blesta",
    category: "panel",
    rules: [
      {
        in: "cookie",
        name: "blesta_sid",
        weight: 98,
        provenance: "fixture",
      },
      {
        in: "asset",
        match:
          /^\/app\/views\/(?:client|admin)\/[\w-]{1,40}\/(?:css|javascript|images)\//,
        weight: 92,
        provenance: "fixture",
      },
    ],
    implies: [php],
  },
  {
    name: "WHMCS",
    category: "panel",
    // No real install has been captured: my.whmcs.com and demo.whmcs.com did
    // not resolve, and the vendor's own site is a marketing page. Replace the
    // synthetic fixture with a capture and lift the cap when one turns up.
    rules: [
      {
        in: "cookie",
        name: /^WHMCS[A-Za-z0-9]{8,}$/,
        weight: 80,
        provenance: "vendor-docs",
      },
      {
        in: "html",
        match: /WHMCompleteSolution/,
        weight: 80,
        provenance: "vendor-docs",
      },
      {
        in: "asset",
        match: /^\/templates\/(?:six|twenty-one|lara|nexus)\//,
        weight: 70,
        provenance: "vendor-docs",
      },
    ],
    implies: [php],
  },
  {
    name: "cPanel",
    category: "panel",
    rules: [
      {
        in: "header",
        name: "server",
        match: /^cpsrvd\/([\d.]+)/,
        version: { group: 1 },
        weight: 99,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "cPanel" },
      },
      {
        in: "cookie",
        name: "cpsession",
        weight: 90,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "cPanel" },
      },
      {
        in: "comment",
        match: /^<!--\s{0,8}cPanel/i,
        weight: 90,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "cPanel" },
      },
    ],
  },
  {
    name: "Plesk",
    category: "panel",
    rules: [
      {
        in: "header",
        name: "x-powered-by",
        match: /^Plesk(?:L|W)in/,
        weight: 99,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "Plesk" },
      },
      {
        in: "meta",
        name: "plesk-build",
        weight: 95,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "Plesk" },
      },
    ],
  },
  {
    name: "DirectAdmin",
    category: "panel",
    rules: [
      // The Evolution skin's Vite bundle. The demo sent no Server header, so
      // these three together are what the capture proves; each alone only
      // corroborates, and `/evo/` is the skin's folder name.
      {
        in: "asset",
        match: /^\/evo\/index\.[\w-]{6,16}\.js(?:\?|$)/,
        weight: 80,
        provenance: "fixture",
      },
      {
        in: "asset",
        match: /^\/evo\/chunks\/[\w.-]{1,80}\.js(?:\?|$)/,
        weight: 50,
        provenance: "fixture",
      },
      {
        in: "asset",
        match: /^\/evo\/assets\//,
        weight: 40,
        provenance: "fixture",
      },
      {
        in: "header",
        name: "server",
        match: /^DirectAdmin Daemon v?([\d.]+)/,
        version: { group: 1 },
        weight: 80,
        provenance: "vendor-docs",
      },
    ],
  },
  {
    name: "phpMyAdmin",
    category: "panel",
    rules: [
      {
        in: "cookie",
        name: /^phpMyAdmin(?:_https)?$/,
        weight: 98,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "phpMyAdmin" },
      },
      {
        in: "html",
        match: /PMA_VERSION:"([\d.]+)"/,
        version: { group: 1 },
        weight: 98,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "phpMyAdmin" },
      },
      {
        in: "title",
        match: /\| phpMyAdmin (\d[\d.]*)/,
        version: { group: 1 },
        weight: 98,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "phpMyAdmin" },
      },
      {
        in: "asset",
        match: /phpmyadmin\.css\.php/,
        weight: 95,
        provenance: "wappalyzer",
        source: { upstream: "webappanalyzer", technology: "phpMyAdmin" },
      },
    ],
    implies: [php],
  },
];
