/**
 * The rows behind lib/docs/redirects.ts, in a .mjs file because next.config.mjs
 * reads them under plain node. The engines range allows Node 22 releases that
 * cannot load a .ts file, and a config that fails to import takes the whole
 * start with it. Everything else imports the typed copy from redirects.ts.
 *
 * @typedef {{ source: string, destination: string, permanent: true }} DocsRedirect
 */

/** @type {DocsRedirect[]} */
export const DOCS_REDIRECTS = [
  // Someone who searches for the setup guide wants to install it, so it lands
  // on the install page. Running it from source is /docs/contributing.
  {
    source: "/docs/setup",
    destination: "/docs/self-hosting",
    permanent: true,
  },
  // What is left of the developer page after the SDK half moved to /docs/sdk
  // is the contributor guide.
  {
    source: "/docs/developers",
    destination: "/docs/contributing",
    permanent: true,
  },
];
