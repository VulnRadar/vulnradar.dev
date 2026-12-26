# Docs translations

The docs pages are written in English JSX and stay that way. In another
language, `<DocsBody page="...">` hands each block of text on the page to
`lib/docs/translations/<locale>/<page>.json`, keyed by the English text. No
entry means the English shows, so a page can be translated in parts.

## Translate a page

1. List its messages:

   ```bash
   node scripts/docs/extract-translations.mjs scanning
   ```

   Without a name it does every page. It writes
   `out/docs-translations/<page>.json` (not committed): every English message,
   and per language what is `missing`, `unused` (the English changed or went)
   and `broken` (the tags do not match).

2. Write `lib/docs/translations/<locale>/<page>.json`, one object:
   `{ "English message": "translation" }`. Copy the English exactly as listed.
   Skip what is already in `_frame.json`: it is not listed as missing.

3. Run the command again. It also rewrites `catalog.ts`, which has to list
   every file here. After merging two branches, run it once more instead of
   merging `catalog.ts` by hand.

4. Check it:

   ```bash
   npx vitest run --maxWorkers=1 tests/components/docs/docs-translate.test.tsx
   ```

## Writing a message

- `<1>text</1>` is a link or bold text in the sentence: translate what is
  inside, and move it where the sentence needs it. `<2/>` is something that is
  not translated here (code, a menu path): move it, keep it. Use every tag
  once. A translation whose tags do not match is not shown.
- A number, a host, an operation (`GET /scan`) and the product's name may
  change without the English being translated again, so keep each one that is in
  the English and write it the same way. `10,000` stays `10,000`: the page
  regroups it for the reader (`10.000`).
- `{name}` is filled in by the component. Keep it.
- Everything is plain text. HTML in a translation shows as text.

## The legal pages

They work the same way, as `legal-terms`, `legal-privacy` and so on. The list has
a sentence once for each way it can read (operator named or not, an address or
the contact page): translate every one. `<1/>` there is often the operator, an
address or a date, which never goes in these files. Keep a clause's number
("7. ") as it is.

## Never translate

Product and plan names (VulnRadar, Vera, Free, Pro, Team, Business), URLs, paths,
headers, commands, code, setting names, ids and API field names. A field name
that is listed as a message is copied as it is.

Name a menu, tab or button the way the app does in that language: look it up in
`lib/i18n/messages/<locale>`. Use the same form of address as those files (de du,
es tú, fr vous, pt-BR você, ja です/ます), and no em dashes.

## `_frame.json`

The words around every page: menus, contents lists, search and the labels of
`components/docs`. Pages fall back to it. It is sent to the browser with every
docs page in that language, so add a word only when many pages use it. A new
menu entry, contents entry or `t("...")` in a docs component needs its words
here in every language, and the test above fails without them.

## What stays English

Page titles and descriptions for search engines, JSON-LD, the Markdown copies
(`/md/docs`, `llms.txt`) and what Vera reads. The API playground is a client
page without `DocsBody`; its words would need `useDocsText`.
