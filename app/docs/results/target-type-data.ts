import result from "@/lib/i18n/messages/en/result.json";
import { CATEGORY_META } from "@/lib/scanner/category-meta";
import { profileFor } from "@/lib/scanner/scan-profile";
import { TARGET_TYPES } from "@/lib/scanner/target-type";
import {
  ALL_CATEGORIES,
  type Category,
  type TargetType,
} from "@/lib/scanner/types";

/**
 * The target type part of /docs/results, read off the profile table in
 * lib/scanner/scan-profile.ts and the names the result shows. The page holds
 * prose and layout; tests/app/docs/results-claims.test.ts holds every row
 * here to profileFor, so a profile that changes changes the page.
 */

/** What the classifier (lib/scanner/target-type.ts) reads to decide a type. */
export const TYPE_SIGNAL: Readonly<Record<TargetType, string>> = {
  website: "An HTML page that is none of the kinds below.",
  spa: "An HTML page whose body is an empty mount node, or a notice asking for JavaScript, filled in by script bundles.",
  "static-site":
    "An HTML page from a host that only serves files (GitHub Pages, Netlify, Cloudflare Pages and the like), with no cookie and no form posting back.",
  "rest-api":
    "An answer labelled as JSON whose body parses as JSON, or a 401 or 403 that names its scheme in WWW-Authenticate with a JSON body.",
  graphql:
    "A /graphql address that answers with a GraphQL errors or data envelope.",
  "openapi-api":
    "An OpenAPI or Swagger document, or a Link header pointing at one (rel=service-desc or describedby).",
  "grpc-web":
    "An application/grpc-web content type, or a grpc-status header on an answer that is not a page.",
  "mail-only":
    "Nothing serves HTTP (no A or AAAA record, or the connection is refused), and the name has MX records.",
  "dns-only": "Nothing serves HTTP and the name has no MX record either.",
  "redirect-only": "The address sends every visitor to another site.",
  unknown:
    "None of the above: an empty answer, an error, a refusal or a file that is neither a page nor an API answer.",
};

/** A type as the result and the scan form name it. */
export function typeName(type: TargetType): string {
  const key = type
    .split("-")
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("");
  return (result as Record<string, string>)[`targetType${key}`];
}

function names(categories: readonly Category[]): string {
  const labels = categories.map((c) => CATEGORY_META[c].label);
  return labels.length < 2
    ? labels.join("")
    : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

/** What a sure or chosen type runs, in words. */
export function runsText(type: TargetType): string {
  const skip = profileFor(type, "high").skipCategories;
  if (skip.length === 0) return "Every category";
  const runs = ALL_CATEGORIES.filter((c) => !skip.includes(c));
  return runs.length < skip.length
    ? `Only ${names(runs)}`
    : `Every category but ${names(skip)}`;
}

/** How many checks a sure or chosen type sets aside, in words. */
export function notApplicableText(type: TargetType): string {
  const count = profileFor(type, "high").notApplicableIds.size;
  return count === 0 ? "None" : `${count} browser-only checks`;
}

export function targetTypeRows() {
  return TARGET_TYPES.map((type) => ({
    name: typeName(type),
    id: type,
    signal: TYPE_SIGNAL[type],
    runs: runsText(type),
    notApplicable: notApplicableText(type),
  }));
}
