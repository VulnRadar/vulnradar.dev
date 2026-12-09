// The /docs home's title and description. They sit here, not in layout.tsx,
// because a layout may export only what Next allows, and both the layout's
// pageMetadata call and the page's own JSON-LD node read them: the node cannot
// drift from the head.
export const DOCS_HOME_TITLE = "Docs: Scanning, the API and Self-Hosting";
export const DOCS_HOME_DESCRIPTION =
  "Three ways into the docs: use the scanner, build on the API, or run your own server. Each is a short path read in order, with one shared reference shelf.";
