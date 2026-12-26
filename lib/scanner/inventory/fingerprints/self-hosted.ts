import type { Fingerprint, Implied, Rule, RuleSource } from "../types";

/**
 * Applications people host themselves and that print their own version: build
 * servers, dashboards, wikis, trackers, webmail and forums.
 *
 * Every version pattern here was read in the product's own source or in
 * webappanalyzer (GPL-3.0, enthec/webappanalyzer; those rules carry `source`),
 * and each product has a hand-built fixture under tests/fixtures/inventory/.
 *
 * Where a version marker could belong to another product, its weight is under
 * the display floor, so it names nothing by itself and only counts once a
 * marker of the product is on the same page.
 */

const php: Implied = { name: "PHP", category: "language" };
const java: Implied = { name: "Java", category: "language" };
const python: Implied = { name: "Python", category: "runtime" };
const rails: Implied = { name: "Ruby on Rails", category: "framework" };

const upstream = (
  technology: string,
): { provenance: "wappalyzer"; source: RuleSource } => ({
  provenance: "wappalyzer",
  source: { upstream: "webappanalyzer", technology },
});

/** Only counts together with another marker of the same product. */
const SUPPORTING = 55;

const applicationName = (value: RegExp, technology: string): Rule => ({
  in: "meta",
  name: "application-name",
  match: value,
  weight: 90,
  ...upstream(technology),
});

export const selfHostedFingerprints: readonly Fingerprint[] = [
  {
    name: "Jenkins",
    category: "application",
    // Weekly releases have two parts ("2.300"), long-term ones three.
    rules: [
      {
        in: "header",
        name: "x-jenkins",
        match: /^(\d+\.\d+(?:\.\d+)?)/,
        version: { group: 1, minComponents: 2 },
        weight: 99,
        ...upstream("Jenkins"),
      },
    ],
    implies: [java],
  },
  {
    name: "TeamCity",
    category: "application",
    rules: [
      {
        in: "html",
        match:
          /<span class="versionTag"><span class="vWord">Version<\/span> (\d+\.\d+(?:\.\d+)?)/,
        version: { group: 1, minComponents: 2 },
        weight: 95,
        ...upstream("TeamCity"),
      },
      applicationName(/^TeamCity$/, "TeamCity"),
    ],
    implies: [java],
  },
  {
    name: "Gitea",
    category: "application",
    rules: [
      // Forgejo, a fork, keeps this cookie, so it supports and never decides.
      {
        in: "cookie",
        name: "i_like_gitea",
        weight: SUPPORTING,
        ...upstream("Gitea"),
      },
      {
        in: "html",
        match:
          /(?:©|Powered by) Gitea(?:\s{0,40}<\/a>)?\s{1,40}Version:\s{0,40}(\d+\.\d+\.\d+)/,
        version: { group: 1 },
        weight: 97,
        ...upstream("Gitea"),
      },
    ],
  },
  {
    name: "Bitbucket",
    category: "application",
    rules: [
      {
        in: "html",
        match:
          /Atlassian Bitbucket <span title="[^"]{1,64}" id="product-version"[^>]{0,200}> v(\d+\.\d+\.\d+)</,
        version: { group: 1 },
        weight: 97,
        ...upstream("Atlassian Bitbucket"),
      },
      applicationName(/^Bitbucket$/, "Atlassian Bitbucket"),
    ],
    implies: [java],
  },
  {
    name: "Jira",
    category: "application",
    rules: [
      applicationName(/^JIRA$/i, "Atlassian Jira"),
      {
        in: "html",
        match:
          /<meta name="application-name" content="JIRA" data-name="jira" data-version="(\d+\.\d+\.\d+)"/,
        version: { group: 1 },
        weight: 97,
        ...upstream("Atlassian Jira"),
      },
    ],
    implies: [java],
  },
  {
    name: "Confluence",
    category: "application",
    rules: [
      {
        in: "header",
        name: "x-confluence-request-time",
        weight: 97,
        ...upstream("Atlassian Confluence"),
      },
      {
        in: "html",
        match: /Printed by Atlassian Confluence (\d+\.\d+\.\d+)/,
        version: { group: 1 },
        weight: 95,
        ...upstream("Atlassian Confluence"),
      },
    ],
    implies: [java],
  },
  {
    name: "Trac",
    category: "application",
    rules: [
      {
        in: "html",
        match:
          /Powered by <a href="[^"]{0,200}"><strong>Trac(?:[ /](\d+\.\d+(?:\.\d+)?))?/,
        version: { group: 1, minComponents: 2 },
        weight: 95,
        ...upstream("Trac"),
      },
      { in: "cookie", name: "trac_session", weight: 90, ...upstream("Trac") },
    ],
    implies: [python],
  },
  {
    name: "MantisBT",
    category: "application",
    rules: [
      {
        in: "html",
        match: />(?:Powered by )?MantisBT\s{1,4}(\d+\.\d+\.\d+)/,
        version: { group: 1 },
        weight: 96,
        provenance: "fixture",
      },
      {
        in: "asset",
        match: /\/css\/ace-mantis\.css(?:\?|$)/,
        weight: 92,
        ...upstream("MantisBT"),
      },
    ],
    implies: [php],
  },
  {
    name: "Grafana",
    category: "application",
    rules: [
      {
        in: "html",
        match: /window\.grafanaBootData\s{0,8}=/,
        weight: 97,
        provenance: "fixture",
      },
      {
        in: "html",
        match: /"buildInfo":\{[^{}]{0,600}"version":"(\d+\.\d+\.\d+)/,
        version: { group: 1 },
        weight: SUPPORTING,
        provenance: "fixture",
      },
    ],
  },
  {
    name: "Kibana",
    category: "application",
    rules: [
      {
        in: "header",
        name: "kbn-name",
        weight: 97,
        ...upstream("Kibana"),
      },
      {
        in: "header",
        name: "kbn-version",
        match: /^(\d+\.\d+\.\d+)$/,
        version: { group: 1 },
        weight: 98,
        ...upstream("Kibana"),
      },
      {
        in: "html",
        match:
          /<kbn-injected-metadata data="\{&quot;version&quot;:&quot;(\d+\.\d+\.\d+)/,
        version: { group: 1 },
        weight: 98,
        provenance: "fixture",
      },
    ],
  },
  {
    name: "Metabase",
    category: "application",
    rules: [
      {
        in: "attr",
        tag: "script",
        name: "id",
        match: /^_metabaseBootstrap$/,
        weight: 97,
        ...upstream("Metabase"),
      },
      {
        in: "html",
        match: /"version":\{[^{}]{0,200}"tag":"v(\d+\.\d+(?:\.\d+){0,2})"/,
        version: { group: 1 },
        weight: SUPPORTING,
        ...upstream("Metabase"),
      },
    ],
    implies: [java],
  },
  {
    name: "Apache Superset",
    category: "application",
    rules: [
      {
        in: "title",
        match: /(?:^|\s)Superset$/,
        weight: 80,
        provenance: "fixture",
      },
      {
        in: "html",
        match:
          /(?:&#34;|&quot;)version_string(?:&#34;|&quot;): ?(?:&#34;|&quot;)(\d+\.\d+\.\d+)/,
        version: { group: 1 },
        weight: SUPPORTING,
        provenance: "fixture",
      },
    ],
    implies: [python],
  },
  {
    name: "Cacti",
    category: "application",
    rules: [
      {
        in: "html",
        match:
          /<div class='versionInfo'>Version (\d+\.\d+\.\d+) \| \(c\) 2004-\d{4} - The Cacti Group/,
        version: { group: 1 },
        weight: 98,
        provenance: "fixture",
      },
    ],
    implies: [php],
  },
  {
    name: "Zabbix",
    category: "application",
    rules: [
      {
        in: "asset",
        match: /\/jsLoader\.php\?ver=(\d+\.\d+\.\d+)/,
        version: { group: 1 },
        weight: 95,
        provenance: "fixture",
      },
      {
        in: "meta",
        name: "author",
        match: /^Zabbix SIA$/i,
        weight: 90,
        ...upstream("Zabbix"),
      },
    ],
    implies: [php],
  },
  {
    name: "GLPI",
    category: "application",
    rules: [
      {
        in: "attr",
        tag: "input",
        name: "name",
        match: /^_glpi_csrf_token$/,
        weight: 95,
        ...upstream("GLPI"),
      },
      {
        in: "asset",
        match: /\/js\/common(?:\.min)?\.js\?v=(\d+\.\d+\.\d+)$/,
        version: { group: 1 },
        weight: 40,
        ...upstream("GLPI"),
      },
    ],
    implies: [php],
  },
  {
    name: "Consul",
    category: "application",
    rules: [
      {
        in: "comment",
        match: /^<!--\s{0,8}CONSUL_VERSION: (\d+\.\d+\.\d+)/,
        version: { group: 1 },
        weight: 98,
        provenance: "fixture",
      },
      {
        in: "title",
        match: /^Consul by HashiCorp$/,
        weight: 90,
        provenance: "fixture",
      },
    ],
  },
  {
    name: "InfluxDB",
    category: "application",
    rules: [
      {
        in: "header",
        name: "x-influxdb-version",
        match: /^v?(\d+\.\d+\.\d+)/,
        version: { group: 1 },
        weight: 99,
        provenance: "fixture",
      },
    ],
  },
  {
    name: "Discourse",
    category: "application",
    // Most sites follow the beta channel ("2.8.0.beta9"), which is shown and
    // never looked up.
    rules: [
      {
        in: "meta",
        name: "generator",
        match: /^Discourse(?: (\d+\.\d+\.\d+(?:\.beta\d{1,3})?))?(?=\s|$)/,
        version: { group: 1 },
        weight: 99,
        ...upstream("Discourse"),
      },
    ],
    implies: [rails],
  },
  {
    name: "vBulletin",
    category: "application",
    rules: [
      {
        in: "meta",
        name: "generator",
        match: /^vBulletin(?: (\d+\.\d+\.\d+))?/,
        version: { group: 1 },
        weight: 98,
        ...upstream("vBulletin"),
      },
    ],
    implies: [php],
  },
  {
    name: "PrivateBin",
    category: "application",
    rules: [
      {
        in: "asset",
        match: /\/js\/privatebin\.js(?:\?(\d+\.\d+\.\d+))?/,
        version: { group: 1 },
        weight: 96,
        ...upstream("PrivateBin"),
      },
    ],
    implies: [php],
  },
  {
    name: "SquirrelMail",
    category: "application",
    rules: [
      {
        in: "html",
        match: /<small>SquirrelMail version (\d+\.\d+\.\d+)/,
        version: { group: 1 },
        weight: 96,
        ...upstream("SquirrelMail"),
      },
    ],
    implies: [php],
  },
  {
    name: "Liferay",
    category: "cms",
    // Liferay DXP shares the header and has its own numbering, so only the
    // Portal edition's version is read.
    rules: [
      {
        in: "header",
        name: "liferay-portal",
        match: /^Liferay\b/,
        weight: 98,
        ...upstream("Liferay"),
      },
      {
        in: "header",
        name: "liferay-portal",
        match:
          /^Liferay (?:Community Edition Portal|Portal(?: Community Edition)?) (\d+\.\d+\.\d+)/,
        version: { group: 1 },
        weight: 98,
        ...upstream("Liferay"),
      },
    ],
    implies: [java],
  },
  {
    name: "SPIP",
    category: "cms",
    rules: [
      {
        in: "header",
        name: "composed-by",
        match: /^SPIP (\d+\.\d+\.\d+) @/,
        version: { group: 1 },
        weight: 98,
        ...upstream("SPIP"),
      },
      { in: "header", name: "x-spip-cache", weight: 95, ...upstream("SPIP") },
      {
        in: "meta",
        name: "generator",
        match: /^SPIP(?: (\d+\.\d+\.\d+))?(?=\s|$)/,
        version: { group: 1 },
        weight: 97,
        ...upstream("SPIP"),
      },
    ],
    implies: [php],
  },
  {
    name: "Adminer",
    category: "panel",
    rules: [
      {
        in: "html",
        match: /Adminer<\/a> <span class="version">(\d+\.\d+\.\d+)<\/span>/,
        version: { group: 1 },
        weight: 98,
        ...upstream("Adminer"),
      },
    ],
    implies: [php],
  },
  {
    name: "Webmin",
    category: "panel",
    rules: [
      {
        in: "title",
        match: /^Login to Webmin$/,
        weight: 92,
        provenance: "fixture",
      },
      // Usermin sends the same banner with its own numbering.
      {
        in: "header",
        name: "server",
        match: /^MiniServ\/(\d+\.\d+)/,
        version: { group: 1, minComponents: 2 },
        weight: SUPPORTING,
        provenance: "fixture",
      },
    ],
  },
];
