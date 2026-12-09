import type { CSSProperties } from "react";

/**
 * How highlighted code is coloured, in one place the server (which names the
 * variables) and the client frame (which defines them) both read.
 *
 * The highlighter paints every token with `var(--docs-code-token-keyword)` and
 * so on, and the frame sets those variables to the app's own colour tokens.
 * One theme therefore serves both modes: `--primary-text` and `--severity-*`
 * are re-pitched per theme in app/globals.css, so a token is dark in light
 * mode and light in dark mode without a second set of highlighted HTML.
 * tests/components/docs/docs-code-theme.test.ts holds every pairing to 4.5:1
 * on each surface a code block sits on, in both themes.
 */
export const DOCS_CODE_THEME_NAME = "docs-code";
export const DOCS_CODE_VARIABLE_PREFIX = "--docs-code-";

/** Shiki's variable name (without the prefix) to the app token it is drawn in. */
export const DOCS_CODE_TOKENS = {
  foreground: "foreground",
  "token-comment": "muted-foreground",
  "token-punctuation": "muted-foreground",
  "token-keyword": "primary-text",
  "token-link": "primary-text",
  "token-function": "severity-low",
  "token-string": "severity-medium",
  "token-string-expression": "severity-medium",
  "token-constant": "severity-high",
  "token-parameter": "foreground",
} as const;

export const DOCS_CODE_STYLE = Object.fromEntries(
  Object.entries(DOCS_CODE_TOKENS).map(([name, token]) => [
    `${DOCS_CODE_VARIABLE_PREFIX}${name}`,
    `hsl(var(--${token}))`,
  ]),
) as CSSProperties;
