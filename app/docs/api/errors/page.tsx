import Link from "next/link";
import { APP_NAME } from "@/lib/config/constants";
import {
  ERROR_CODE_NAMES,
  ERROR_CODES,
  defaultCodeForStatus,
  type ErrorCode,
} from "@/lib/api/error-codes";
import { DocsTocSpy } from "../../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  CodeBlock,
  DocsCallout,
  DocsHero,
  DocsSection,
  DocsTable,
  InlineCode,
} from "@/components/docs";
import { ERROR_GUIDE, RETRY_LABEL } from "./error-guide";

function waitFor(code: ErrorCode): string {
  const spec = ERROR_CODES[code];
  return "retryAfter" in spec ? ` (${spec.retryAfter} seconds)` : "";
}

// The registry's own order is the order it was written in, which groups codes
// by what went wrong. The table reads in status order instead, because a
// reader arriving from a response is holding a number.
const rows = [...ERROR_CODE_NAMES]
  .sort((a, b) => ERROR_CODES[a].statuses[0] - ERROR_CODES[b].statuses[0])
  .map((code) => {
    const guide = ERROR_GUIDE[code];
    return {
      code: <InlineCode>{code}</InlineCode>,
      status: ERROR_CODES[code].statuses.join(", "),
      retry: `${RETRY_LABEL[guide.retry]}${waitFor(code)}`,
      where: guide.where,
      action: `${ERROR_CODES[code].meaning} ${guide.action}`,
    };
  });

export default function ApiErrorsPage() {
  return (
    <DocsBody page="api-errors">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="API Errors"
        description={`Every error code the ${APP_NAME} API can return, the status it travels with, whether to retry, and what to do about it. The table is generated from the same list the server checks, so it cannot list a code the API does not send.`}
        stats={[
          { value: String(ERROR_CODE_NAMES.length), label: "Error codes" },
          { value: "429 and 503", label: "Always send Retry-After" },
        ]}
      />

      <DocsSection id="overview" title="Overview">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          A failed call answers with a non-2xx status and a JSON body that
          always has a human message and a machine code. Branch on the code, not
          on the message: messages are written for people and get reworded, the
          codes are a closed list that only grows.
        </p>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          These codes are the v4 contract, and they are also what the edge sends
          when it refuses a request before any route runs (a body over the size
          limit, a cross-origin write, an unknown path). A scan that was
          accepted and then failed is not an error response: it is a{" "}
          <InlineCode>200</InlineCode> whose scan has{" "}
          <InlineCode>status: &quot;failed&quot;</InlineCode>. Routes the web
          app owns keep their own bodies and are not covered here.
        </p>
      </DocsSection>

      <DocsSection id="envelope" title="The error body">
        <CodeBlock
          code={`HTTP/1.1 429 Too Many Requests
Retry-After: 43200
X-Request-Id: 7f3c9a1e2b4d

{
  "error": "Daily scan limit reached.",
  "code": "DAILY_LIMIT",
  "requestId": "7f3c9a1e2b4d",
  "details": {
    "limit": 150,
    "used": 150,
    "remaining": 0,
    "resetsAt": "2026-11-01T00:00:00.000Z"
  }
}`}
          language="http"
        />
        <ul className="list-disc space-y-2 pl-6 text-sm text-muted-foreground">
          <li>
            <InlineCode>error</InlineCode> is a sentence you can show a person.
          </li>
          <li>
            <InlineCode>code</InlineCode> is one of the values in the table
            below. A client must treat a code it does not know as the generic
            code of the HTTP status: a{" "}
            <InlineCode>{defaultCodeForStatus(404)}</InlineCode> for a 404,{" "}
            <InlineCode>{defaultCodeForStatus(429)}</InlineCode> for a 429,{" "}
            <InlineCode>{defaultCodeForStatus(503)}</InlineCode> for a 503.
          </li>
          <li>
            <InlineCode>requestId</InlineCode> is the{" "}
            <InlineCode>X-Request-Id</InlineCode> header. Quote it when you ask
            for support and the request can be found.
          </li>
          <li>
            <InlineCode>details</InlineCode> is present only when there is
            something to say, and it is always an object: the validation
            problems for <InlineCode>INVALID_REQUEST</InlineCode>, the quota
            numbers for a limit, the reason for <InlineCode>BLOCKED</InlineCode>
            .
          </li>
        </ul>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Every 401 carries{" "}
          <InlineCode>
            WWW-Authenticate: Bearer realm=&quot;VulnRadar&quot;
          </InlineCode>
          .
        </p>
      </DocsSection>

      <DocsSection id="handling" title="What to retry">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Almost nothing is worth retrying as it stands: a 4xx means the request
          or the account has to change first. The exceptions are the limits and
          the two 503 codes, and each of them says how long to wait. The{" "}
          <Link
            href="/docs/rate-limits"
            className="text-primary underline-offset-2 hover:underline"
          >
            Rate Limits
          </Link>{" "}
          page has the numbers behind each limit and a backoff sample that
          honours <InlineCode>Retry-After</InlineCode>.
        </p>
        <ul className="list-disc space-y-2 pl-6 text-sm text-muted-foreground">
          <li>
            <strong className="text-foreground">429 and 503</strong> always send{" "}
            <InlineCode>Retry-After</InlineCode> in whole seconds. Wait at least
            that long; do not retry on your own shorter schedule.
          </li>
          <li>
            <strong className="text-foreground">500</strong> has no wait. Retry
            a few times on a growing delay, then stop and report the{" "}
            <InlineCode>requestId</InlineCode>.
          </li>
          <li>
            <strong className="text-foreground">Everything else</strong> is a
            decision for a person or a different request. Surface the message.
          </li>
        </ul>
        <DocsCallout variant="info" title="A spent quota is not a fault">
          <p>
            <InlineCode>DAILY_LIMIT</InlineCode> and{" "}
            <InlineCode>API_QUOTA_EXCEEDED</InlineCode> mean a budget is used
            up, and retrying every few seconds until it resets only makes noise.
            Stop the batch, and resume after the time in{" "}
            <InlineCode>Retry-After</InlineCode>.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="codes" title="Error codes">
        <DocsTable
          caption="Every error code, its HTTP status, whether to retry, where it comes from and what to do"
          columns={[
            { key: "code", header: "Code" },
            { key: "status", header: "Status" },
            { key: "retry", header: "Retry" },
            { key: "where", header: "Raised by" },
            { key: "action", header: "What it means and what to do" },
          ]}
          data={rows}
        />
      </DocsSection>
    </DocsBody>
  );
}
