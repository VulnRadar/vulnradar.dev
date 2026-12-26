"use client";

import { cn } from "@/lib/ui/utils";
import { useDocsText } from "./docs-context";
import { InlineCode } from "./docs-inline-code";
import type { EndpointParam } from "./docs-types";

/**
 * From sm up a table scrolls inside its own box. A table that widens the page
 * breaks the whole layout at 375px, and the reader loses the navigation as
 * well as the table. Below sm the same rows are stacked definition blocks
 * instead (StackedRows), because a scroller there hid the description column
 * off-screen on eight of ten pages.
 *
 * The wrapper is focusable so the scroll is reachable without a pointer.
 */
function TableScroller({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scroll container has to take focus to be scrolled from the keyboard
      tabIndex={0}
      className={cn(
        "relative hidden overflow-x-auto rounded-lg border border-border/50 sm:block",
        "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** The phone layout of a table: one block per row, divided by hairlines. */
function StackedRows({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "divide-y divide-border/50 rounded-lg border border-border/50 sm:hidden",
        className,
      )}
    >
      {children}
    </div>
  );
}

const stackedRow = "space-y-1.5 px-3 py-3";
const stackedText = "text-[13px] leading-relaxed text-muted-foreground";
const stackedMono = "font-mono text-[11px] text-muted-foreground";

const headCell =
  "whitespace-nowrap px-3 py-2.5 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground";
// 13px, not 12px. Docs prose is 14px and the tables carry the same kind of
// sentence, so text-xs made the reference material the least readable thing
// on the page. leading-relaxed matters more here than in prose: a description
// cell wraps to three or four lines against a narrow column.
const bodyCell =
  "px-3 py-2.5 align-top text-[13px] leading-relaxed text-muted-foreground";
// The key column. Every docs table is a lookup (a plan, a status, a constant,
// an endpoint, an error code) and the reader scans one column to find their
// row, so that column is a row header, not another muted cell.
const keyCell =
  "px-3 py-2.5 text-left align-top text-[13px] font-medium leading-relaxed text-foreground wrap-break-word";
// Reading a wide row means tracking across a 900px table. The hairline rules
// give you the row; the hover tint tells you which one your pointer is on.
const bodyRow = "border-t border-border/50 transition-colors hover:bg-muted/40";

interface Column {
  key: string;
  header: string;
  className?: string;
}

interface DocsTableProps<T extends Record<string, unknown>> {
  columns: Column[];
  data: T[];
  /** Describes the table for screen readers. Not shown. */
  caption?: string;
  className?: string;
}

/**
 * Columns that describe the key rather than add to it, so on a phone they sit
 * on one mono line under the key instead of taking a row each: on the settings
 * registry, Tier and Type on every one of ~280 rows.
 */
const STACKED_META_COLUMNS = new Set(["tier", "type"]);

export function DocsTable<T extends Record<string, unknown>>({
  columns,
  data,
  caption,
  className,
}: DocsTableProps<T>) {
  const [keyColumn, ...rest] = columns;
  const meta = rest.filter((col) => STACKED_META_COLUMNS.has(col.key));
  const details = rest.filter((col) => !STACKED_META_COLUMNS.has(col.key));
  // A key that is a sentence (an error message, a symptom) was squeezed to a
  // word per line beside a long description, and each page fixed it with its
  // own width. A third of the table, unless the call site sized the column.
  const sentenceKeys =
    !/\bw-/.test(keyColumn.className ?? "") &&
    data.some((row) => {
      const value = row[keyColumn.key];
      return typeof value === "string" && value.length > 24;
    });
  const keyClass = cn(sentenceKeys && "w-[30%]", keyColumn.className);
  const text = (row: T, col: Column) => String(row[col.key] ?? "");
  // A cell is a value to print or a node (a link). Not isValidElement: a server
  // page's elements can reach this client component as deferred references,
  // which fail that check and printed as "[object Object]" on /docs/checks.
  const cell = (row: T, col: Column): React.ReactNode => {
    const value = row[col.key];
    return value !== null && typeof value === "object"
      ? (value as React.ReactNode)
      : text(row, col);
  };

  return (
    <>
      <StackedRows className={className}>
        {data.map((row, i) => (
          <div key={i} className={stackedRow}>
            <div
              className={cn(
                "text-[13px] font-medium leading-relaxed text-foreground wrap-anywhere",
                keyColumn.className,
                // A column's nowrap and width are for the table; here they
                // would push a long key past the edge of the phone.
                "w-auto whitespace-normal",
              )}
            >
              {cell(row, keyColumn)}
            </div>
            {meta.length > 0 && (
              <div className={stackedMono}>
                {meta.map((col) => text(row, col)).join(", ")}
              </div>
            )}
            <dl className="space-y-1.5">
              {details.map((col) => (
                <div key={col.key}>
                  <dt className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                    {col.header}
                  </dt>
                  <dd className={cn(stackedText, "wrap-anywhere")}>
                    {cell(row, col)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </StackedRows>
      <TableScroller className={className}>
        <table className="w-full border-collapse text-sm">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead className="bg-muted/40">
            <tr>
              {columns.map((col, colIndex) => (
                <th
                  key={col.key}
                  scope="col"
                  className={cn(
                    headCell,
                    colIndex === 0 ? keyClass : col.className,
                  )}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.map((row, i) => (
              <tr key={i} className={bodyRow}>
                {columns.map((col, colIndex) =>
                  colIndex === 0 ? (
                    <th
                      key={col.key}
                      scope="row"
                      className={cn(keyCell, keyClass)}
                    >
                      {cell(row, col)}
                    </th>
                  ) : (
                    <td key={col.key} className={cn(bodyCell, col.className)}>
                      {cell(row, col)}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroller>
    </>
  );
}

/**
 * Parameter, type, required, default, description. This is the shape people
 * scan an API reference for, and it reads far faster than the same facts in
 * a sentence.
 */
export function ParamTable({
  params,
  caption,
  className,
}: {
  params: EndpointParam[];
  caption?: string;
  className?: string;
}) {
  const t = useDocsText();
  const showDefault = params.some((p) => p.default !== undefined);

  return (
    <>
      <StackedRows className={className}>
        <dl className="divide-y divide-border/50">
          {params.map((param) => (
            <div key={param.name} className={stackedRow}>
              <dt className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <InlineCode className="wrap-anywhere text-[13px]">
                  {param.name}
                </InlineCode>
                <span className={stackedMono}>{param.type}</span>
                {param.required && (
                  <span className="rounded-full border border-border px-1.5 text-[11px] font-medium text-foreground">
                    {t("required")}
                  </span>
                )}
              </dt>
              {param.default !== undefined && (
                <dd className={stackedMono}>
                  {t("Default: ")}
                  {param.default}
                </dd>
              )}
              <dd className={stackedText}>{param.description}</dd>
            </div>
          ))}
        </dl>
      </StackedRows>
      <TableScroller className={className}>
        <table className="w-full border-collapse text-sm">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead className="bg-muted/40">
            <tr>
              <th scope="col" className={headCell}>
                {t("Parameter")}
              </th>
              <th scope="col" className={headCell}>
                {t("Type")}
              </th>
              <th scope="col" className={headCell}>
                {t("Required")}
              </th>
              {showDefault && (
                <th scope="col" className={headCell}>
                  {t("Default")}
                </th>
              )}
              <th scope="col" className={cn(headCell, "w-full")}>
                {t("Description")}
              </th>
            </tr>
          </thead>
          <tbody>
            {params.map((param) => (
              <tr key={param.name} className={bodyRow}>
                <th
                  scope="row"
                  className="px-3 py-2.5 text-left align-top font-normal"
                >
                  <InlineCode className="wrap-break-word text-[13px]">
                    {param.name}
                  </InlineCode>
                </th>
                <td className={cn(bodyCell, "whitespace-nowrap font-mono")}>
                  {param.type}
                </td>
                <td className={cn(bodyCell, "whitespace-nowrap")}>
                  {param.required ? (
                    <span className="font-medium text-foreground">
                      {t("Yes")}
                    </span>
                  ) : (
                    t("No")
                  )}
                </td>
                {showDefault && (
                  <td className={cn(bodyCell, "whitespace-nowrap font-mono")}>
                    {param.default ?? t("none")}
                  </td>
                )}
                <td className={bodyCell}>{param.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroller>
    </>
  );
}

interface EndpointTableRow {
  endpoint: string;
  method: string;
  description: string;
  /**
   * Anchor for the endpoint's full reference further down the page. The
   * index on /docs/api was captioned "with a link to its full reference" and
   * had none: the fastest route from the summary table to the card was to
   * read the path, then scroll thirty cards looking for it again.
   */
  href?: string;
}

/**
 * The endpoint path, linked to its card when it has one. The link is a 24px
 * target on its own (the code chip inside it is only about 22px tall), because
 * this is the one column a reader taps to get anywhere.
 */
function EndpointCell({ row }: { row: EndpointTableRow }) {
  if (!row.href) {
    return <InlineCode className="wrap-anywhere">{row.endpoint}</InlineCode>;
  }
  return (
    <a
      href={row.href}
      className="inline-flex min-h-6 items-center rounded-sm underline-offset-4 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
    >
      <InlineCode className="wrap-anywhere text-primary">
        {row.endpoint}
      </InlineCode>
    </a>
  );
}

export function EndpointTable({
  endpoints,
  caption,
  className,
}: {
  endpoints: EndpointTableRow[];
  caption?: string;
  className?: string;
}) {
  const t = useDocsText();
  return (
    <>
      <StackedRows className={className}>
        {endpoints.map((row, i) => (
          <div key={i} className={stackedRow}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-mono text-[13px] font-medium text-foreground">
                {row.method}
              </span>
              <EndpointCell row={row} />
            </div>
            <p className={cn(stackedText, "wrap-anywhere")}>
              {row.description}
            </p>
          </div>
        ))}
      </StackedRows>
      <TableScroller className={className}>
        <table className="w-full border-collapse text-sm">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead className="bg-muted/40">
            <tr>
              <th scope="col" className={headCell}>
                {t("Method")}
              </th>
              <th scope="col" className={headCell}>
                {t("Endpoint")}
              </th>
              <th scope="col" className={cn(headCell, "w-full")}>
                {t("Description")}
              </th>
            </tr>
          </thead>
          <tbody>
            {endpoints.map((row, i) => (
              <tr key={i} className={bodyRow}>
                <td
                  className={cn(
                    bodyCell,
                    "whitespace-nowrap font-mono font-medium text-foreground",
                  )}
                >
                  {row.method}
                </td>
                <td className="min-w-0 px-3 py-2.5 align-top">
                  <EndpointCell row={row} />
                </td>
                <td className={bodyCell}>{row.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroller>
    </>
  );
}

interface FieldTableRow {
  field: string;
  type: string;
  description: string;
}

export function FieldTable({
  fields,
  caption,
  className,
}: {
  fields: FieldTableRow[];
  caption?: string;
  className?: string;
}) {
  const t = useDocsText();
  return (
    <>
      <StackedRows className={className}>
        <dl className="divide-y divide-border/50">
          {fields.map((row, i) => (
            <div key={i} className={stackedRow}>
              <dt className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <InlineCode className="wrap-anywhere text-[13px]">
                  {row.field}
                </InlineCode>
                <span className={stackedMono}>{row.type}</span>
              </dt>
              <dd className={stackedText}>{row.description}</dd>
            </div>
          ))}
        </dl>
      </StackedRows>
      <TableScroller className={className}>
        <table className="w-full border-collapse text-sm">
          {caption && <caption className="sr-only">{caption}</caption>}
          <thead className="bg-muted/40">
            <tr>
              <th scope="col" className={headCell}>
                {t("Field")}
              </th>
              <th scope="col" className={headCell}>
                {t("Type")}
              </th>
              <th scope="col" className={cn(headCell, "w-full")}>
                {t("Description")}
              </th>
            </tr>
          </thead>
          <tbody>
            {fields.map((row, i) => (
              <tr key={i} className={bodyRow}>
                <th
                  scope="row"
                  className="px-3 py-2.5 text-left align-top font-normal"
                >
                  <InlineCode className="wrap-break-word text-[13px]">
                    {row.field}
                  </InlineCode>
                </th>
                <td className={cn(bodyCell, "whitespace-nowrap font-mono")}>
                  {row.type}
                </td>
                <td className={bodyCell}>{row.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableScroller>
    </>
  );
}
