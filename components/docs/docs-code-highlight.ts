import { createCssVariablesTheme, createHighlighterCoreSync } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";
import bash from "shiki/langs/bash.mjs";
import diff from "shiki/langs/diff.mjs";
import dockerfile from "shiki/langs/dockerfile.mjs";
import dotenv from "shiki/langs/dotenv.mjs";
import html from "shiki/langs/html.mjs";
import http from "shiki/langs/http.mjs";
import ini from "shiki/langs/ini.mjs";
import javascript from "shiki/langs/javascript.mjs";
import json from "shiki/langs/json.mjs";
import nginx from "shiki/langs/nginx.mjs";
import python from "shiki/langs/python.mjs";
import sql from "shiki/langs/sql.mjs";
import toml from "shiki/langs/toml.mjs";
import tsx from "shiki/langs/tsx.mjs";
import typescript from "shiki/langs/typescript.mjs";
import yaml from "shiki/langs/yaml.mjs";
import {
  DOCS_CODE_THEME_NAME,
  DOCS_CODE_VARIABLE_PREFIX,
} from "./docs-code-theme";

/**
 * Server only, by where it is imported from: docs-code-block.tsx, which no
 * client component imports. A client file that reached this would ship the
 * grammars and the tokenizer to every reader, which is the thing this exists
 * to avoid, so tests/repo/docs-no-client-highlighter.test.ts walks the imports
 * of every "use client" file under the docs and fails if one gets here.
 *
 * Every grammar is imported by name rather than through the `shiki` bundle, so
 * the cost is the sixteen languages the docs use and nothing else, and the
 * JavaScript regex engine means no WebAssembly to load or to trace into the
 * image.
 */

const GRAMMARS = [
  bash,
  diff,
  dockerfile,
  dotenv,
  html,
  http,
  ini,
  javascript,
  json,
  nginx,
  python,
  sql,
  toml,
  tsx,
  typescript,
  yaml,
];

/** What a docs page writes in `language`, to the grammar that colours it. */
const LANGUAGE_IDS: Record<string, string> = {
  bash: "bash",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  diff: "diff",
  dockerfile: "dockerfile",
  env: "dotenv",
  dotenv: "dotenv",
  html: "html",
  http: "http",
  ini: "ini",
  javascript: "javascript",
  js: "javascript",
  json: "json",
  nginx: "nginx",
  python: "python",
  py: "python",
  sql: "sql",
  toml: "toml",
  tsx: "tsx",
  typescript: "typescript",
  ts: "typescript",
  yaml: "yaml",
  yml: "yaml",
};

export interface HighlightedToken {
  content: string;
  /** A `var(--docs-code-...)` reference, never a literal colour. */
  color?: string;
}

/** Built on first use, so a test that never renders a code block pays nothing. */
let highlighter: ReturnType<typeof createHighlighterCoreSync> | undefined;

function getHighlighter() {
  highlighter ??= createHighlighterCoreSync({
    themes: [
      createCssVariablesTheme({
        name: DOCS_CODE_THEME_NAME,
        variablePrefix: DOCS_CODE_VARIABLE_PREFIX,
        variableDefaults: {},
        fontStyle: false,
      }),
    ],
    langs: GRAMMARS,
    // forgiving: a pattern the JavaScript engine cannot express is skipped
    // rather than thrown, so one odd grammar rule costs a missing colour on a
    // token, never a docs page.
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  });
  return highlighter;
}

/** True for a language the docs highlight; anything else is shown as plain text. */
export function canHighlight(language: string): boolean {
  return language in LANGUAGE_IDS;
}

/**
 * The code as lines of coloured tokens, or null when the language is not one
 * the docs highlight or the tokenizer fails. Null is the plain-text path, and
 * a block that is plain is still a correct block.
 */
export function highlightLines(
  code: string,
  language: string,
): HighlightedToken[][] | null {
  const lang = LANGUAGE_IDS[language];
  if (!lang) return null;
  try {
    return getHighlighter()
      .codeToTokensBase(code, { lang, theme: DOCS_CODE_THEME_NAME })
      .map((line) =>
        line.map((token) => ({ content: token.content, color: token.color })),
      );
  } catch (error) {
    console.error(`docs code highlight failed for ${language}:`, error);
    return null;
  }
}
