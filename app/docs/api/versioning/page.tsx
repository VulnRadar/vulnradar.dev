import Link from "next/link";

import { APP_NAME, API_CURRENT_VERSION } from "@/lib/config/constants";
import {
  CONFIG_API_CURRENT_VERSION,
  CONFIG_API_SUPPORTED_VERSIONS,
} from "@/lib/config/config-values";
import {
  MIGRATION_GUIDE_PATH,
  currentSchedule,
  deprecationHeaders,
} from "@/lib/api/deprecation";
import { PERMALINKS, PREFIX } from "@/lib/api/route-registry";
import {
  MOVED_RETIRE_ON,
  MovedAddressesCallout,
  MovedAddressesTable,
} from "./moved-addresses";
import CLIENT_VERSIONS from "@/lib/api/client-versions.json";
import { DocsTocSpy } from "../../docs-toc-spy";
import {
  CodeBlock,
  DocsCallout,
  DocsHero,
  DocsNextSteps,
  DocsSection,
  DocsTable,
  InlineCode,
} from "@/components/docs";
import {
  EXAMPLE_SCHEDULE,
  PERMALINK_NOTES,
  SUCCESSOR_MIN_MONTHS,
  V3_SUPPORT_MONTHS,
  v3Window,
} from "./versioning-data";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

const WINDOW = v3Window();

// Before the release sets the dates the page still has to show what the
// headers look like, so it formats an example schedule with the same code the
// middleware uses.
const SCHEDULE = WINDOW.announced ? currentSchedule() : EXAMPLE_SCHEDULE;

const HEALTH_SAMPLE = JSON.stringify(
  {
    status: "ok",
    api: {
      current: CONFIG_API_CURRENT_VERSION,
      supported: CONFIG_API_SUPPORTED_VERSIONS,
      deprecated: [{ version: "v3", sunset: SCHEDULE.sunset }],
    },
    clients: CLIENT_VERSIONS,
  },
  null,
  2,
);

const SAMPLE_HEADERS = deprecationHeaders({
  successorPath: `${PREFIX.V4}/history`,
  schedule: SCHEDULE,
})!;

const HEADERS_SAMPLE = [
  "HTTP/1.1 200 OK",
  `Deprecation: ${SAMPLE_HEADERS.get("Deprecation")}`,
  `Sunset: ${SAMPLE_HEADERS.get("Sunset")}`,
  ...(SAMPLE_HEADERS.get("Link") ?? "")
    .split(/,\s(?=<)/)
    .map((link) => `Link: ${link}`),
].join(String.fromCharCode(10));

const WINDOW_ROWS = [
  {
    version: <InlineCode>{PREFIX.V4}</InlineCode>,
    status: "Current",
    deprecated: "Not deprecated",
    ends: `Supported until a successor exists, then for at least ${SUCCESSOR_MIN_MONTHS} months after that successor launches.`,
  },
  {
    version: <InlineCode>{PREFIX.V3}</InlineCode>,
    status: "Deprecated",
    deprecated: WINDOW.deprecatedOn ?? "Set by the 4.0.0 release",
    ends: WINDOW.announced
      ? `Sunset on ${WINDOW.sunsetOn}, ${V3_SUPPORT_MONTHS} calendar months after it was deprecated.`
      : `${V3_SUPPORT_MONTHS} calendar months after it is deprecated.`,
  },
];

const PROMISE_ROWS = [
  {
    kind: "Within a version",
    changes:
      "A new endpoint. A new optional request field or query parameter. A new key in a response object. A new error code.",
    client:
      "Ignore keys you do not know. Treat a code you do not know as the generic code of its HTTP status.",
  },
  {
    kind: "Needs a new version",
    changes:
      "Removing or renaming an endpoint, a field or a parameter. Changing what a field means or its type. Changing a status code, the credential an operation takes, or the shape of an error.",
    client: `Nothing, until you choose to move. The old version keeps answering for its window.`,
  },
  {
    kind: "Applies to every version at once",
    changes:
      "Who may do something: key scopes, terms acceptance, ownership, quotas, which targets may be scanned.",
    client:
      "A tightened gate is announced in the release notes, not given a window. A rule one version lacks is a rule nobody has.",
  },
];

const HEADER_ROWS = [
  {
    header: <InlineCode>Deprecation</InlineCode>,
    meaning:
      "The moment the version was deprecated, as a Unix timestamp with a leading @.",
  },
  {
    header: <InlineCode>Sunset</InlineCode>,
    meaning:
      "The date after which this instance may refuse the version, as an HTTP date.",
  },
  {
    header: <InlineCode>Link</InlineCode>,
    meaning: (
      <>
        Two of them: <InlineCode>rel=&quot;deprecation&quot;</InlineCode> points
        at the{" "}
        <Link href={MIGRATION_GUIDE_PATH} className={LINK}>
          migration guide
        </Link>
        , and <InlineCode>rel=&quot;successor-version&quot;</InlineCode> names
        the same operation on v4 with your path parameters kept.
      </>
    ),
  },
];

const permalinkRows = PERMALINKS.map((link) => ({
  url: <InlineCode>{link.template}</InlineCode>,
  what: PERMALINK_NOTES[link.template] ?? "",
}));

export default function ApiVersioningPage() {
  return (
    <div className="space-y-12 sm:space-y-16">
      <DocsTocSpy />
      <DocsHero
        id="overview"
        title="API Versioning"
        description={`How the ${APP_NAME} API changes without breaking you: what a version promises, how long each one is supported, how to stay on one, which addresses moved out of ${PREFIX.V3}, and which URLs never move.`}
        stats={[
          { value: API_CURRENT_VERSION, label: "Current version" },
          {
            value: CONFIG_API_SUPPORTED_VERSIONS.join(", "),
            label: "Answered by this server",
          },
        ]}
      />

      <MovedAddressesCallout />

      <DocsSection id="promise" title="The compatibility promise">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The version is the first segment of the path:{" "}
          <InlineCode>{PREFIX.V4}</InlineCode> is the contract this
          documentation describes. Inside a version the API only grows, so code
          that works today keeps working. Anything that could break it ships as
          a new version.
        </p>
        <DocsTable
          caption="What changes inside a version, what needs a new one, and what you do about each"
          columns={[
            { key: "kind", header: "Kind of change", className: "w-[22%]" },
            { key: "changes", header: "What it covers" },
            { key: "client", header: "What your client does" },
          ]}
          data={PROMISE_ROWS}
        />
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Routes under <InlineCode>{PREFIX.INTERNAL}</InlineCode> belong to the
          web app. They carry no contract, never accept an API key, and may
          change in any release. Do not call them.
        </p>
      </DocsSection>

      <DocsSection id="windows" title="Support windows">
        <DocsTable
          caption="Each API version, its status and how long it is supported"
          columns={[
            { key: "version", header: "Version", className: "w-[16%]" },
            { key: "status", header: "Status", className: "w-[14%]" },
            { key: "deprecated", header: "Deprecated on" },
            { key: "ends", header: "Support ends" },
          ]}
          data={WINDOW_ROWS}
        />
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          v3 is supported for {V3_SUPPORT_MONTHS} months after v4 launches. The
          Sunset date is the deprecation date plus those calendar months, not a
          count of days, so it lands on the same day of the month. A successor
          to v4 gets at least {SUCCESSOR_MIN_MONTHS} months, and that is a
          minimum: the release notes name the real date when it is announced.
        </p>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          From the day v3 is deprecated, every answer from a v3 path that has a
          v4 equivalent carries three headers, and so do the web app routes the
          3.9.1 documentation listed, which have no v4 successor to name. They
          are absent before that day, and they are never sent on a v4 path, a
          permanent URL, or <InlineCode>{PREFIX.V3}/finding-types</InlineCode>.
          The old v3 addresses of the permanent URLs carry them too, with the
          new address as the successor.
        </p>
        <CodeBlock
          code={HEADERS_SAMPLE}
          language="http"
          title={
            WINDOW.announced
              ? "Headers on a v3 answer"
              : "Headers on a v3 answer (example dates)"
          }
        />
        <DocsTable
          caption="The headers a deprecated version sends"
          columns={[
            { key: "header", header: "Header", className: "w-[22%]" },
            { key: "meaning", header: "What it says" },
          ]}
          data={HEADER_ROWS}
        />
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          To read the dates without making a call that could be refused, ask{" "}
          <InlineCode>GET /api/health</InlineCode>. It is anonymous, rate
          limited per address, and lists a version under{" "}
          <InlineCode>api.deprecated</InlineCode> only once it has a date. The
          same block is in <InlineCode>GET /api/version</InlineCode>.
        </p>
        <CodeBlock
          code={HEALTH_SAMPLE}
          title={
            WINDOW.announced
              ? "GET /api/health"
              : "GET /api/health (example dates)"
          }
        />
        {WINDOW.brownouts.length > 0 && (
          <DocsCallout variant="warning" title="Scheduled brownouts">
            <p>
              On an instance that enforces the Sunset, v3 answers 410 during
              these windows, so a caller finds out before the real date:{" "}
              {WINDOW.brownouts.map((b) => `${b.from} to ${b.to}`).join("; ")}.
            </p>
          </DocsCallout>
        )}
      </DocsSection>

      <DocsSection id="pinning" title="Pinning a version">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          There is no version header and no default version. The prefix you call
          is the version you get, and the server never moves your calls to
          another one. A client built for v3 stays on v3 until you ship one for
          v4.
        </p>
        <ul className="list-disc space-y-2 pl-6 text-sm text-muted-foreground">
          <li>
            Put the prefix in one place, a base URL setting, so a move is one
            change and not a search through your code.
          </li>
          <li>
            Check <InlineCode>GET /api/health</InlineCode> when you start, and
            warn when your version is listed under{" "}
            <InlineCode>api.deprecated</InlineCode> or your release is below{" "}
            <InlineCode>clients.&lt;name&gt;.minimum</InlineCode>. Warn, do not
            switch: a version changes the shape of every answer.
          </li>
          <li>
            Send <InlineCode>X-VulnRadar-Client: yourtool/1.0</InlineCode>, up
            to 64 characters of letters, digits, dots, underscores, slashes and
            hyphens. The server records which API version and client each key
            last used, so the key&apos;s owner can see a key still on v3 before
            the Sunset.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="enforcement" title="The enforcement switch">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The Sunset date is a statement. Whether an instance acts on it is the{" "}
          <InlineCode>API_V3_SUNSET_ENFORCE</InlineCode> environment variable,
          and it is off unless you set it to exactly{" "}
          <InlineCode>true</InlineCode>.
        </p>
        <ul className="list-disc space-y-2 pl-6 text-sm text-muted-foreground">
          <li>
            <strong className="text-foreground">Off</strong>, which is the
            default for a self-hosted instance: v3 keeps answering after the
            Sunset, with the same headers, which then name a date in the past.
            Nothing is cut off on a date you did not choose.
          </li>
          <li>
            <strong className="text-foreground">On</strong>: after the Sunset,
            and inside any brownout window before it, a v3 path that has a v4
            equivalent answers <InlineCode>410</InlineCode> with the code{" "}
            <InlineCode>API_VERSION_SUNSET</InlineCode>. The hosted service sets
            it. What that answer says is on the{" "}
            <Link href={`${MIGRATION_GUIDE_PATH}#the-410`} className={LINK}>
              migration page
            </Link>
            .
          </li>
        </ul>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The dates are read at the edge, before any route runs, so they are
          constants in the build and not settings you can edit at runtime.
        </p>
      </DocsSection>

      <DocsSection
        id="moved"
        title={`Addresses that moved out of ${PREFIX.V3}`}
      >
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Until 4.0.0 the addresses that outside systems hold lived under{" "}
          <InlineCode>{PREFIX.V3}</InlineCode>, which tied them to one API
          version: retiring v3 would have meant keeping part of it forever, and
          the same again for every later version. In 4.0.0 they moved to
          addresses with no version in them, so no future version can move them
          again.
        </p>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Everything this server writes uses the new address from 4.0.0 on: the
          sign-in redirect it sends to GitHub, Discord and your identity
          provider, the Stripe endpoint it registers, unsubscribe links, avatar
          and badge addresses, and the health check in the image. The old
          address is served by the same code, so it answers exactly as before,
          with the same signature, state and token checks. It is never a
          redirect: Stripe and the sign-in providers expect the answer itself.
          It retires with v3 {MOVED_RETIRE_ON}: until then it carries the{" "}
          <InlineCode>Deprecation</InlineCode> and{" "}
          <InlineCode>Sunset</InlineCode> headers with the new address as the
          successor, and on an instance that enforces the Sunset it then answers
          410.
        </p>
        <MovedAddressesTable />
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          A self-hosted server tells its operator when an outside system still
          calls an old address: one line in the server log an hour per address,
          and a row on the admin Overview while one was used in the last 30
          days. The step-by-step changes for Stripe and each sign-in console are
          in{" "}
          <Link
            href="/docs/self-hosting/upgrades#moved-addresses"
            className={LINK}
          >
            the upgrade guide
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="permanent" title="What permanent means">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Some URLs are registered or saved somewhere this server cannot reach:
          an OAuth console, Stripe, an email already delivered, a README badge.
          None of them carries an API version, so none retires with one. They
          carry no <InlineCode>Deprecation</InlineCode> or{" "}
          <InlineCode>Sunset</InlineCode> header and never answer 410, even with
          enforcement on.
        </p>
        <DocsTable
          caption={`The ${PERMALINKS.length} URLs that never move`}
          columns={[
            { key: "url", header: "URL", className: "w-[44%]" },
            { key: "what", header: "What it is for" },
          ]}
          data={permalinkRows}
        />
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The catalogue of checks is a versioned operation like the rest: call{" "}
          <InlineCode>GET {PREFIX.V4}/finding-types</InlineCode>. Its old
          address <InlineCode>GET {PREFIX.V3}/finding-types</InlineCode> is
          permanent for a different reason: it is anonymous and read-only and
          its answer is the same on v3 and v4, so it keeps answering with no
          headers and no 410, and a script that only needs the catalogue never
          breaks. New code should still call the v4 one.
        </p>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/api/migrate-v4",
              label: "Migrating to API v4",
              reason:
                "Every difference from v3, with the change each client needs.",
            },
            {
              href: "/docs/api/errors",
              label: "API Errors",
              reason: "The closed list of error codes, including the 410.",
            },
            {
              href: "/docs/api/quickstart",
              label: "API quickstart",
              reason: "Start a scan on v4 with a key.",
            },
          ]}
        />
      </DocsSection>
    </div>
  );
}
