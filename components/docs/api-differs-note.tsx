import Link from "next/link";

import { V3_TO_V4, type MigrationChange } from "@/lib/api/migration";
import type { OpName } from "@/lib/api/v4/types";
import { InlineCode } from "./docs-inline-code";

/**
 * A short name for each row of V3_TO_V4, which carries an id and an area but
 * no title. Keyed by the row's id, and a test fails for a row that has none,
 * so a new difference cannot reach the guide without a name to link to.
 */
export const CHANGE_TITLES: Readonly<Record<string, string>> = {
  B1: "One scan id",
  B2: "One error shape",
  B3: "camelCase keys",
  B4: "Creates answer 202",
  B5: "Unlimited is null",
  B6: "A closed Scan resource",
  "bulk-rows": "Bulk rows",
  "verify-batch-findings": "Verify-batch input checks",
  "scan-status-result": "Failed and cancelled scans",
  "verify-result": "The verify answer",
  "auth-me": "auth/me takes a key only",
};

export function changeAnchor(id: string): string {
  return `change-${id.toLowerCase()}`;
}

export function changeTitle(change: MigrationChange): string {
  return CHANGE_TITLES[change.id] ?? change.id;
}

/** The migration notes quote field names between backticks; this renders them as code. */
export function MigrationText({ text }: { text: string }) {
  return (
    <>
      {text.split("\u0060").map((part, i) =>
        // Backticks pair up, so every odd piece sits between a pair.
        i % 2 === 1 ? (
          <InlineCode key={i}>{part}</InlineCode>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

/**
 * What changed for one operation between API v3 and API v4, rendered from the
 * same rows as /docs/api/migrate-v4 so the card and the guide cannot disagree.
 * A server component on purpose: it reads lib/api/migration.ts, which is data,
 * and ships none of it to the browser.
 */
export function DiffersFromV3({ op }: { op: OpName }) {
  const changes = V3_TO_V4.filter((change) => change.ops.includes(op));
  if (changes.length === 0) return null;

  return (
    <aside
      aria-label={`How ${op} differs from v3`}
      className="rounded-lg border border-border/50 bg-card/50 p-4 text-sm"
    >
      <p className="font-medium text-foreground">Differs from v3</p>
      <ul className="mt-3 list-none space-y-3 pl-0">
        {changes.map((change) => (
          <li key={change.id} className="space-y-1">
            <Link
              href={`/docs/api/migrate-v4#${changeAnchor(change.id)}`}
              className="-my-1.5 block w-fit rounded-sm py-1.5 font-medium text-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
            >
              {changeTitle(change)}
            </Link>
            <p className="leading-relaxed text-foreground">
              <MigrationText text={change.v4} />
            </p>
            <p className="leading-relaxed text-muted-foreground">
              <span className="font-medium">v3:</span>{" "}
              <MigrationText text={change.v3} />
            </p>
          </li>
        ))}
      </ul>
    </aside>
  );
}
