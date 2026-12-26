"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ChevronDown, Send, Loader2, KeyRound } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ListSearchInput } from "@/components/shared/list-filter-bar";
import { useConfirm } from "@/components/shared/use-confirm";
import { cn } from "@/lib/ui/utils";
import { pluralize } from "@/lib/ui/plural";
import { API, APP_NAME } from "@/lib/config/client-constants";
import { apiPath } from "@/lib/api/api-path";
import { DocsHero } from "@/components/docs/docs-hero";
import { DocsSection, DocsSubSection } from "@/components/docs/docs-section";
import { DocsUiPath } from "@/components/docs/docs-ui-path";
import { DocsCallout } from "@/components/docs/docs-callout";
import { CodeBlockFrame } from "@/components/docs/docs-code-frame";
import { InlineCode } from "@/components/docs/docs-inline-code";
import { METHOD_COLORS } from "@/components/docs/docs-types";
import { PasswordToggle } from "@/components/auth/password-toggle";
import { useDocsContext } from "@/components/docs/docs-shell";
import { toc } from "@/components/docs/toc/api-playground";
import {
  absoluteBaseUrl,
  buildRequestUrl,
  buildExample,
  findOperationBySlug,
  hasRequestBody,
  operationAuth,
  operationSlug,
  pathParamNames,
  resolveRef,
} from "@/lib/api/playground";
import {
  CODE_LANGUAGES,
  buildCodeSample,
  type OperationAuth,
} from "@/lib/api/code-samples";

interface Param {
  name: string;
  in: "path" | "query" | string;
  required?: boolean;
  description?: string;
}

interface Operation {
  method: string;
  path: string;
  slug: string;
  tag: string;
  auth: OperationAuth;
  summary?: string;
  description?: string;
  params: Param[];
  requestExample?: string;
  /** Set for an operation whose path item names its own server. */
  baseUrl?: string;
}

interface Group {
  name: string;
  description?: string;
  ops: Operation[];
}

/** The parts of our own OpenAPI document this page reads. */
type SpecParam = Param & { $ref?: string };

interface SpecOperation {
  parameters?: SpecParam[];
  requestBody?: { content?: Record<string, { schema?: unknown }> };
  tags?: string[];
  summary?: string;
  description?: string;
  security?: Record<string, string[]>[];
}

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

type SpecPath = Partial<Record<(typeof METHODS)[number], SpecOperation>> & {
  parameters?: SpecParam[];
  servers?: { url?: string }[];
};

interface Spec {
  servers?: { url?: string }[];
  paths?: Record<string, SpecPath>;
  tags?: { name: string; description?: string }[];
  security?: Record<string, string[]>[];
}

const AUTH_LABEL: Record<OperationAuth, string> = {
  key: "API key",
  session: "Session only",
  public: "Public",
};

const AUTH_TONE: Record<OperationAuth, string> = {
  key: "border-primary/30 bg-primary/10 text-primary",
  session: "border-border bg-muted text-muted-foreground",
  public:
    "border-[hsl(var(--success))]/30 bg-[hsl(var(--success))]/10 text-[hsl(var(--success))]",
};

/**
 * The playground carried its own method palette, and it did not agree with
 * the one the API reference next door uses: GET was brand blue here and
 * --severity-low there, DELETE was --severity-high here and
 * --severity-critical there, and PATCH had no colour of its own at all. Two
 * pages a click apart, showing the same endpoints, colouring the methods
 * differently. One table now, from components/docs/docs-types.ts; the spec
 * gives methods in lower case, so the lookup uppercases.
 */
function methodTone(method: string): string {
  const key = method.toUpperCase() as keyof typeof METHOD_COLORS;
  return METHOD_COLORS[key] ?? "border-border bg-muted text-foreground";
}

function flattenOperations(spec: Spec): {
  baseUrl: string;
  groups: Group[];
  ops: Operation[];
} {
  const rawBase: string = spec.servers?.[0]?.url ?? "";
  // The spec's own server is relative, which is right for fetch() and useless
  // in a snippet someone copies out of the page.
  const baseUrl = rawBase
    ? absoluteBaseUrl(rawBase, window.location.origin)
    : "";
  const ops: Operation[] = [];
  for (const [path, item] of Object.entries(spec.paths ?? {})) {
    // A parameter may be a $ref to components.parameters, as the scan id is.
    const resolveParam = (p: SpecParam): Param =>
      p.$ref ? ((resolveRef(spec, p.$ref) as Param) ?? p) : p;
    const pathParams = (item.parameters ?? []).map(resolveParam);
    // The permanent URLs sit outside /api/v4, so their path item names the
    // server they answer on. Sending them to the document's own server asks
    // /api/v4 for a path it does not have.
    const ownServer: string | undefined = item.servers?.[0]?.url;
    const opBase = ownServer
      ? absoluteBaseUrl(ownServer, window.location.origin)
      : undefined;
    for (const method of METHODS) {
      const op = item[method];
      if (!op) continue;
      const opParams = (op.parameters ?? []).map(resolveParam);
      const declared = [...pathParams, ...opParams];
      const declaredNames = new Set(declared.map((p) => p.name));
      const params: Param[] = [...declared];
      for (const name of pathParamNames(path)) {
        if (!declaredNames.has(name))
          params.push({ name, in: "path", required: true });
      }

      let requestExample: string | undefined;
      const schema = op.requestBody?.content?.["application/json"]?.schema;
      if (schema) {
        try {
          requestExample = JSON.stringify(buildExample(spec, schema), null, 2);
        } catch {
          requestExample = "{}";
        }
      }

      ops.push({
        method,
        path,
        slug: operationSlug(method, path),
        tag: op.tags?.[0] ?? "Other",
        auth: operationAuth(op, spec.security),
        summary: op.summary,
        description: op.description,
        params,
        requestExample,
        baseUrl: opBase,
      });
    }
  }

  // The spec's tags are the groups, in the order the spec lists them, so this
  // page and the reference agree on what belongs together.
  const declaredTags = spec.tags ?? [];
  const names = [
    ...declaredTags.map((t) => t.name),
    ...ops
      .map((o) => o.tag)
      .filter((t) => !declaredTags.some((d) => d.name === t)),
  ];
  const groups = [...new Set(names)]
    .map((name) => ({
      name,
      description: declaredTags.find((t) => t.name === name)?.description,
      ops: ops.filter((o) => o.tag === name),
    }))
    .filter((g) => g.ops.length > 0);
  return { baseUrl, groups, ops };
}

function matchesFilter(op: Operation, needle: string): boolean {
  if (!needle) return true;
  const hay =
    `${op.method} ${op.path} ${op.summary ?? ""} ${op.tag} ${AUTH_LABEL[op.auth]}`.toLowerCase();
  return needle
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => hay.includes(word));
}

export default function ApiPlaygroundPage() {
  const { setActiveSection } = useDocsContext();
  const [spec, setSpec] = useState<Spec | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [filter, setFilter] = useState("");
  // The language the code samples render in, shared across every endpoint so
  // picking "Python" once shows Python everywhere.
  const [lang, setLang] = useState<string>(CODE_LANGUAGES[0].id);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const { confirm, confirmDialog } = useConfirm();

  useEffect(() => {
    let cancelled = false;
    fetch(API.OPENAPI)
      .then((r) =>
        r.ok ? r.json() : Promise.reject(new Error(String(r.status))),
      )
      .then((data) => {
        if (!cancelled) setSpec(data);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load the API spec. Try again.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Wire the right-rail TOC's active highlight. The Setup and Endpoints
  // sections render regardless of the spec fetch, so attach on mount rather
  // than waiting for (or being defeated by a failed) spec load.
  useEffect(() => {
    observerRef.current = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) setActiveSection(entry.target.id);
        });
      },
      { rootMargin: "-20% 0px -70% 0px", threshold: 0 },
    );
    for (const { id } of toc) {
      const el = document.getElementById(id);
      if (el) observerRef.current.observe(el);
    }
    return () => observerRef.current?.disconnect();
  }, [setActiveSection]);

  const { baseUrl, groups, ops } = useMemo(
    () =>
      spec
        ? flattenOperations(spec)
        : { baseUrl: "", groups: [] as Group[], ops: [] as Operation[] },
    [spec],
  );

  // ?op=<id> is how a reference card links here. The spec only exists once the
  // client has fetched it, so this never runs during the server render.
  const focused = useMemo(
    () =>
      ops.length > 0
        ? findOperationBySlug(
            ops,
            new URLSearchParams(window.location.search).get("op"),
          )
        : undefined,
    [ops],
  );

  const visibleGroups = groups
    .map((g) => ({ ...g, ops: g.ops.filter((o) => matchesFilter(o, filter)) }))
    .filter((g) => g.ops.length > 0);
  const visibleCount = visibleGroups.reduce((n, g) => n + g.ops.length, 0);

  function askBeforeSending(op: Operation, send: () => Promise<void>) {
    if (op.method === "delete") {
      confirm({
        title: "Send this DELETE?",
        description: (
          <>
            <InlineCode>DELETE {op.path}</InlineCode> runs against your real
            account{op.summary ? `: ${op.summary.toLowerCase()}` : ""}. What it
            removes does not come back.
          </>
        ),
        confirmLabel: "Send DELETE",
        danger: true,
        onConfirm: send,
      });
      return;
    }
    if (op.method === "post" && op.path === "/scan") {
      confirm({
        title: "Start a real scan?",
        description: (
          <>
            <InlineCode>POST /scan</InlineCode> starts an actual scan of the URL
            in the body and counts one scan against your daily quota, the same
            as scanning from the dashboard.
          </>
        ),
        confirmLabel: "Start scan",
        onConfirm: send,
      });
      return;
    }
    void send();
  }

  return (
    <div className="space-y-12 sm:space-y-16">
      <DocsHero
        title="API Playground"
        description={`Send real requests to the ${APP_NAME} API from your browser and copy the same call as ready-to-run code in your language. Driven by the live OpenAPI spec, so it never drifts from the real API.`}
      />

      <DocsSection id="setup" title="Setup">
        <div className="flex flex-col gap-4">
          <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
            Paste an API key to send calls that take one. Make it under{" "}
            <DocsUiPath to="profile.developer.apiKeys" /> with{" "}
            <strong className="text-foreground">Create key</strong>. The key
            stays in this browser tab, is sent only to{" "}
            <InlineCode>{baseUrl || apiPath("")}</InlineCode>, and is never
            stored or logged. Operations marked{" "}
            <strong className="text-foreground">Public</strong> need no key and
            are sent without one. Prefer the raw contract? The{" "}
            <Link
              href={API.OPENAPI}
              className="text-primary underline-offset-2 hover:underline"
            >
              OpenAPI 3.1 spec
            </Link>{" "}
            is JSON you can import into Postman, Insomnia, or Bruno.
          </p>

          <DocsCallout variant="warning" title="These are real calls">
            <p>
              Requests run against your own account. A{" "}
              <InlineCode>POST /scan</InlineCode> starts an actual scan and
              counts against your quota, and a <InlineCode>DELETE</InlineCode>{" "}
              removes real data, so both ask before they send.
            </p>
          </DocsCallout>

          <div className="flex flex-col gap-1.5">
            <label htmlFor="api-key" className="text-sm font-medium">
              API key
            </label>
            <div className="relative max-w-md">
              <KeyRound
                aria-hidden
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                id="api-key"
                name="apiKey"
                type={showKey ? "text" : "password"}
                autoComplete="off"
                placeholder="vr_live_..."
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                className="px-9 font-mono text-base sm:text-sm"
              />
              <PasswordToggle
                shown={showKey}
                onToggle={() => setShowKey((s) => !s)}
                label="key"
                sizeClassName="right-1 h-7 w-7"
              />
            </div>
          </div>
        </div>
      </DocsSection>

      <DocsSection id="endpoints" title="Endpoints">
        {/* Wrapped rather than a bare <p>: DocsSection sets the paragraph
            directly after its heading as the section lead, and an error that
            only sometimes renders would inherit that treatment and lose its
            colour. role="alert" also announces it, which a paragraph that
            appears after a failed fetch was not doing. */}
        {error && (
          <div
            role="alert"
            className="text-sm text-[hsl(var(--severity-high))]"
          >
            {error}
          </div>
        )}

        {!spec && !error && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            Loading the API spec...
          </div>
        )}

        {spec && (
          <div className="flex flex-col gap-6">
            <div className="flex flex-col gap-2">
              <ListSearchInput
                value={filter}
                onChange={setFilter}
                placeholder="Filter by path, method, group or auth"
                label="Filter operations"
                className="max-w-md flex-none"
              />
              <p
                role="status"
                className="text-xs text-muted-foreground tabular-nums"
              >
                {filter
                  ? `${visibleCount} of ${pluralize(ops.length, "operation")}`
                  : pluralize(ops.length, "operation")}
              </p>
            </div>

            {visibleGroups.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Nothing matches that filter.
              </p>
            )}

            {visibleGroups.map((group) => (
              <DocsSubSection
                key={group.name}
                id={`group-${group.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`}
                title={group.name}
              >
                {group.description && (
                  <p className="text-xs text-muted-foreground">
                    {group.description}
                  </p>
                )}
                <div className="flex flex-col gap-2.5">
                  {group.ops.map((op) => (
                    <OperationCard
                      key={op.slug}
                      op={op}
                      baseUrl={op.baseUrl ?? baseUrl}
                      apiKey={apiKey}
                      lang={lang}
                      onLangChange={setLang}
                      focused={focused?.slug === op.slug}
                      askBeforeSending={askBeforeSending}
                    />
                  ))}
                </div>
              </DocsSubSection>
            ))}
          </div>
        )}
      </DocsSection>
      {confirmDialog}
    </div>
  );
}

function AuthBadge({ auth }: { auth: OperationAuth }) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center rounded-md border px-2 py-0.5 text-[11px] font-medium",
        AUTH_TONE[auth],
      )}
    >
      {AUTH_LABEL[auth]}
    </span>
  );
}

function OperationCard({
  op,
  baseUrl,
  apiKey,
  lang,
  onLangChange,
  focused,
  askBeforeSending,
}: {
  op: Operation;
  baseUrl: string;
  apiKey: string;
  lang: string;
  onLangChange: (lang: string) => void;
  focused: boolean;
  askBeforeSending: (op: Operation, send: () => Promise<void>) => void;
}) {
  const [open, setOpen] = useState(focused);
  const [pathParams, setPathParams] = useState<Record<string, string>>({});
  const [queryParams, setQueryParams] = useState<Record<string, string>>({});
  const [body, setBody] = useState(op.requestExample ?? "");
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<{ status: number; text: string } | null>(
    null,
  );
  const [sendError, setSendError] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  // Every card renders its own body textarea, so the label's htmlFor needs an
  // id unique to this card rather than a shared literal.
  const bodyId = useId();

  useEffect(() => {
    if (focused) cardRef.current?.scrollIntoView({ block: "start" });
  }, [focused]);

  const pathP = op.params.filter((p) => p.in === "path");
  const queryP = op.params.filter((p) => p.in === "query");
  const hasBody = hasRequestBody(op.method, op.requestExample !== undefined);
  const needsKey = op.auth === "key";

  const url = buildRequestUrl(baseUrl, op.path, pathParams, queryParams);
  const sample = buildCodeSample(lang, {
    method: op.method,
    url,
    body: hasBody ? body : undefined,
    apiKey,
    auth: op.auth,
  });
  const sampleLang =
    CODE_LANGUAGES.find((l) => l.id === lang)?.highlight ?? "bash";

  async function send() {
    setSending(true);
    setSendError(null);
    setResult(null);
    try {
      const headers: Record<string, string> = {};
      // A key goes only to the operations that take one. A session operation
      // reads the cookie, and a stray Bearer header would make it answer for
      // the key (and refuse it) instead.
      if (needsKey && apiKey) headers.Authorization = `Bearer ${apiKey}`;
      if (hasBody) headers["Content-Type"] = "application/json";
      const res = await fetch(url, {
        method: op.method.toUpperCase(),
        headers,
        body: hasBody ? body : undefined,
        credentials: op.auth === "session" ? "same-origin" : "omit",
      });
      const raw = await res.text();
      let text = raw;
      try {
        text = JSON.stringify(JSON.parse(raw), null, 2);
      } catch {
        /* not JSON; show raw */
      }
      setResult({ status: res.status, text });
    } catch {
      setSendError("Request failed (network, CORS, or an invalid URL).");
    } finally {
      setSending(false);
    }
  }

  return (
    <div
      ref={cardRef}
      id={op.slug}
      className="scroll-mt-4 overflow-hidden rounded-lg border border-border bg-card"
    >
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        // flex-wrap, and the path takes its own line below sm. The path is the
        // row's only identifier and it is a string we wrote, not user data:
        // "/webhooks/{id}/rotate-secret" needs about 235px and a 320px screen
        // left it 158px after the method badge and the chevron, so two
        // endpoints clipped to the same visible text.
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/40"
      >
        <span
          className={cn(
            "inline-flex shrink-0 items-center rounded border px-2 py-0.5 text-[11px] font-semibold uppercase",
            methodTone(op.method),
          )}
        >
          {op.method}
        </span>
        <code className="min-w-0 flex-1 wrap-anywhere font-mono text-sm text-foreground">
          {op.path}
        </code>
        {/* lg, not sm. The summary is our copy too, and between 640 and
            1024px it was competing with the path for the same row. */}
        {op.summary && (
          <span className="hidden min-w-0 truncate text-xs text-muted-foreground lg:block">
            {op.summary}
          </span>
        )}
        <AuthBadge auth={op.auth} />
        <ChevronDown
          aria-hidden
          className={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
        />
      </button>

      {open && (
        <div className="flex flex-col gap-4 border-t border-border/60 px-3.5 py-3.5">
          {op.description && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {op.description}
            </p>
          )}

          {(pathP.length > 0 || queryP.length > 0 || hasBody) && (
            <div className="flex flex-col gap-3">
              {pathP.map((p) => (
                <ParamField
                  key={`path-${p.name}`}
                  label={`${p.name} (path)`}
                  value={pathParams[p.name] ?? ""}
                  onChange={(v) =>
                    setPathParams((s) => ({ ...s, [p.name]: v }))
                  }
                  hint={p.description}
                />
              ))}
              {queryP.map((p) => (
                <ParamField
                  key={`query-${p.name}`}
                  label={`${p.name} (query${p.required ? ", required" : ""})`}
                  value={queryParams[p.name] ?? ""}
                  onChange={(v) =>
                    setQueryParams((s) => ({ ...s, [p.name]: v }))
                  }
                  hint={p.description}
                />
              ))}

              {hasBody && (
                <div className="flex flex-col gap-1">
                  <label
                    htmlFor={bodyId}
                    className="text-xs font-medium text-muted-foreground"
                  >
                    Request body (JSON)
                  </label>
                  <textarea
                    id={bodyId}
                    value={body}
                    onChange={(e) => setBody(e.target.value)}
                    spellCheck={false}
                    rows={Math.min(12, body.split("\n").length + 1)}
                    className="rounded-md border border-input bg-background px-2.5 py-2 font-mono text-base sm:text-sm text-foreground focus-visible:outline-hidden focus-visible:border-foreground/35"
                  />
                </div>
              )}
            </div>
          )}

          {/* Code sample, in the shared language selection. */}
          <div className="flex flex-col gap-1.5">
            {/* a11y (SC 4.1.2): this was role="tablist" / role="tab" /
                aria-selected, but there is no role="tabpanel" anywhere in the
                file and no aria-controls, so the tab contract was announced
                and never honoured: assistive tech offered tab navigation into
                panels that do not exist. It is a set of toggle buttons that
                re-render one code block, so it is described as one. */}
            <div
              role="group"
              aria-label="Code sample language"
              className="flex flex-wrap gap-1"
            >
              {CODE_LANGUAGES.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  aria-pressed={lang === l.id}
                  onClick={() => onLangChange(l.id)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                    lang === l.id
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {l.label}
                </button>
              ))}
            </div>
            <CodeBlockFrame code={sample} language={sampleLang} />
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              onClick={() => askBeforeSending(op, send)}
              disabled={sending || (needsKey && !apiKey)}
              className="h-8 gap-1.5"
            >
              {sending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
              ) : (
                <Send className="h-3.5 w-3.5" aria-hidden />
              )}
              Send request
            </Button>
            {needsKey && !apiKey && (
              <span className="text-xs text-muted-foreground">
                Enter an API key above to send.
              </span>
            )}
            {op.auth === "session" && (
              <span className="text-xs text-muted-foreground">
                Sent with your signed-in session. Signed out, it comes back 401.
              </span>
            )}
          </div>

          {sendError && (
            <p
              role="alert"
              className="text-xs text-[hsl(var(--severity-high))]"
            >
              {sendError}
            </p>
          )}

          {result && (
            <div role="status" className="flex flex-col gap-1">
              <span
                className={cn(
                  "w-fit rounded px-2 py-0.5 text-[11px] font-semibold",
                  result.status < 300
                    ? "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))]"
                    : "bg-[hsl(var(--severity-high))]/10 text-[hsl(var(--severity-high))]",
                )}
              >
                HTTP {result.status}
              </span>
              <pre className="max-h-80 overflow-auto rounded-md border border-border bg-background px-3 py-2 font-mono text-xs text-foreground">
                {result.text}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ParamField({
  label,
  value,
  onChange,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  hint?: string;
}) {
  // a11y: an expanded endpoint card stacks four or five of these, so a label
  // with no htmlFor left a screen-reader user hearing that many unnamed text
  // boxes. useId() because the component renders once per parameter per card
  // and a static id would collide across all of them.
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <Input
        id={id}
        aria-describedby={hint ? hintId : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-8 text-xs"
      />
      {hint && (
        <p id={hintId} className="text-[11px] text-muted-foreground">
          {hint}
        </p>
      )}
    </div>
  );
}
