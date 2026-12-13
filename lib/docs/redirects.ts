import { DOCS_REDIRECTS as ROWS } from "./redirects.mjs";

/**
 * Docs routes that have moved. Each row is a 308 through next.config's
 * redirects(), and the repo test treats a source here as a live link.
 *
 * The rows are in redirects.mjs, which next.config.mjs can import under any
 * Node 22; this is the typed way to read them.
 *
 * A move lands in one commit: the new page, its row there, and a MOVED_ANCHORS
 * entry for any section that went to a different page (a hash never reaches
 * the server, so a redirect cannot forward it).
 */
export interface DocsRedirect {
  source: string;
  destination: string;
  permanent: true;
}

export const DOCS_REDIRECTS: DocsRedirect[] = ROWS;
