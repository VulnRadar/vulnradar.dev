# Third-party notices

VulnRadar is licensed under the GNU General Public License v3.0; the full text
is in `LICENSE`. Packages installed from npm keep their own licenses, which
ship inside each package. This file lists third-party material that is part of
this repository's own files instead.

The browser extension has its own list in `THIRD-PARTY.md` of its repository,
https://github.com/VulnRadar/vulnradar-extension.

## JetBrains Mono (the wordmark's letter shapes)

- Used in: the "VulnRadar" wordmark, `public/brand/source/vulnradar-wordmark.svg`,
  and every lockup drawn from it under `public/brand/`
- Typeface: JetBrains Mono SemiBold, version 2.304
- Copyright: 2020 The JetBrains Mono Project Authors
- Source: https://github.com/JetBrains/JetBrainsMono
- License: SIL Open Font License, Version 1.1 (https://scripts.sil.org/OFL)

The wordmark is the nine letters of "VulnRadar" set once in this typeface and
converted to vector paths. No font file, modified or not, is part of this
repository or of anything it ships.

## webappanalyzer (software fingerprint rules)

- Used in: the software inventory's fingerprint tables,
  `lib/scanner/inventory/fingerprints/`
- Source: https://github.com/enthec/webappanalyzer
- License: GNU General Public License v3.0, the same license as VulnRadar
- Copyright: the webappanalyzer contributors, continuing the Wappalyzer
  technology data

A few detection patterns were taken from this data set, one technology at a
time, never as a bulk import. Each was modified: rewritten as a VulnRadar
fingerprint rule with our own weight, and rewritten where needed so it runs in
linear time on untrusted pages, which the fingerprint tests check for every
pattern. Every such rule carries
`source: { upstream: "webappanalyzer", technology }` in the table, and
`tests/lib/scanner/inventory/third-party-notices.test.ts` keeps the list below
equal to those rules.

### Technologies taken

- Adminer
- Apache Traffic Server
- Atlassian Bitbucket
- Atlassian Confluence
- Atlassian Jira
- CakePHP
- Cherokee
- CodeIgniter
- CouchDB
- cPanel
- Discourse
- Gitea
- GlassFish
- GLPI
- H2O
- IBM HTTP Server
- Jenkins
- Kibana
- Laravel
- Liferay
- lighttpd
- Livewire
- MantisBT
- Metabase
- mod_jk
- mod_perl
- mod_wsgi
- Paymenter
- PHP
- phpMyAdmin
- Plesk
- PrestaShop
- PrivateBin
- Pterodactyl Panel
- Resin
- SPIP
- SquirrelMail
- TeamCity
- TornadoServer
- Trac
- TwistedWeb
- vBulletin
- WEBrick
- WooCommerce
- WordPress
- Zabbix
- Zope
