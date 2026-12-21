/**
 * A stored result.apiQuality exactly as the API quality pass writes it: the
 * pass's own report (buildApiQuality) over the weak-open-api corpus case, its
 * scanned answer and its answer to a path that does not exist, with the stack
 * trace finding the case names. Real item ids, and the grade and score the
 * grader gives them: eleven of fourteen items checked, at least one in every
 * state.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { buildApiQuality } from "@/lib/scanner/api-quality";
import type { ApiAnswer } from "@/lib/scanner/api-quality/items";

const CASE = path.resolve(
  __dirname,
  "../../fixtures/scanner-corpus/api-quality/weak-open-api",
);

function answer(file: string): ApiAnswer {
  const raw = JSON.parse(readFileSync(path.join(CASE, file), "utf8")) as {
    url: string;
    status: number;
    headers: Record<string, string>;
    body: string;
  };
  // The not-found answer is a template the corpus fills with the asked path.
  const fill = (text: string) => text.replaceAll("{{path}}", "vr-not-found");
  return {
    url: fill(raw.url),
    status: raw.status,
    headers: new Headers(raw.headers),
    body: fill(raw.body),
  };
}

const main = answer("response.json");

const REPORT = buildApiQuality(
  {
    url: main.url,
    targetType: "rest-api",
    main,
    notFound: answer("not-found.json"),
    openapi: {
      document: null,
      asked: ["/openapi.json", "/swagger.json"],
      matches: [],
      answers: [],
    },
    methods: { selected: false },
    graphqlDepth: { selected: false },
    introspectionProbed: false,
  },
  new Set(["exposed-stack-trace"]),
);

export const ITEMS = REPORT.items;

export function apiQuality(overrides: Record<string, unknown> = {}) {
  return { ...REPORT, ...overrides };
}
