import Link from "next/link";

import { APP_NAME } from "@/lib/config/constants";
import CLIENT_VERSIONS from "@/lib/api/client-versions.json";
import {
  MIGRATION_GUIDE_PATH,
  retirementDetails,
  retirementMessage,
  successorLink,
} from "@/lib/api/deprecation";
import { OPS_IN_V3, V3_TO_V4, type MigrationChange } from "@/lib/api/migration";
import { OPERATIONS } from "@/lib/api/v4/operations";
import { PREFIX } from "@/lib/api/route-registry";
import { CONFIG_API_V3_SUNSET } from "@/lib/config/config-values";
import { DocsTocSpy } from "../../docs-toc-spy";
import {
  MovedAddressesCallout,
  MovedAddressesTable,
} from "../versioning/moved-addresses";
import { DocsBody } from "@/components/docs/docs-body";
import {
  CodeBlock,
  DocsCallout,
  DocsHero,
  DocsNextSteps,
  DocsRelated,
  DocsSection,
  DocsSubSection,
  DocsTable,
  InlineCode,
} from "@/components/docs";
import {
  MigrationText,
  changeAnchor,
  changeTitle,
} from "@/components/docs/api-differs-note";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

// An operation added since has no v3 path to move from.
const pathRows = OPERATIONS.filter((entry) => OPS_IN_V3.includes(entry.op)).map(
  (entry) => ({
    operation: <InlineCode>{entry.op}</InlineCode>,
    method: entry.method,
    v3: <InlineCode>{`${PREFIX.V3}${entry.template}`}</InlineCode>,
    v4: <InlineCode>{`${PREFIX.V4}${entry.template}`}</InlineCode>,
  }),
);

function ChangeBlock({ change }: { change: MigrationChange }) {
  const everyOperation = change.ops.length === OPS_IN_V3.length;
  return (
    <DocsSubSection id={changeAnchor(change.id)} title={changeTitle(change)}>
      <dl className="max-w-[68ch] space-y-3 text-sm">
        <div>
          <dt className="font-medium text-foreground">v3</dt>
          <dd className="text-muted-foreground">
            <MigrationText text={change.v3} />
          </dd>
        </div>
        <div>
          <dt className="font-medium text-foreground">v4</dt>
          <dd className="text-muted-foreground">
            <MigrationText text={change.v4} />
          </dd>
        </div>
        <div>
          <dt className="font-medium text-foreground">Why</dt>
          <dd className="text-muted-foreground">{change.why}</dd>
        </div>
        <div>
          <dt className="font-medium text-foreground">In your client</dt>
          <dd className="text-muted-foreground">
            <MigrationText text={change.clientImpact} />
          </dd>
        </div>
        <div>
          <dt className="font-medium text-foreground">Operations</dt>
          <dd className="text-muted-foreground">
            {everyOperation ? (
              "Every operation."
            ) : (
              <span className="flex flex-wrap gap-1.5">
                {change.ops.map((op) => (
                  <InlineCode key={op}>{op}</InlineCode>
                ))}
              </span>
            )}
          </dd>
        </div>
      </dl>
    </DocsSubSection>
  );
}

// Before the release sets the Sunset the sample names the placeholder, which
// is what retirementMessage prints for a value that is not a date.
const SUNSET = CONFIG_API_V3_SUNSET || "SUNSET_DATE";

const GONE_SAMPLE = `HTTP/1.1 410 Gone
Cache-Control: no-store
Link: ${successorLink(`${PREFIX.V4}/history`)}

${JSON.stringify(
  {
    error: retirementMessage(SUNSET),
    code: "API_VERSION_SUNSET",
    requestId: "7f3c9a1e2b4d",
    details: retirementDetails({
      sunset: SUNSET,
      successorPath: `${PREFIX.V4}/history`,
      brownout: false,
    }),
  },
  null,
  2,
)}`;

const CLIENT_ROWS = [
  {
    seen: "A pinned scan-gate Action, pointed at the v4 base, fails with no scan id in the reply.",
    why: `The v4 create answer has \`id\`, and an Action built for v3 reads \`scanId\`.`,
    fix: "Update the Action to the latest release. Changing only the base URL is not enough.",
  },
  {
    seen: "A client prints the 410 message and stops.",
    why: "The instance enforces the Sunset and the client still calls a v3 path.",
    fix: "Update the first-party client, or move your own code to the v4 path in the table above.",
  },
  {
    seen: "A 400 INVALID_ID on a path you used to call.",
    why: "The path carried a numeric scan id. v4 takes only the 32 character hex id.",
    fix: "Read `id` from the create answer or the history list, and store that.",
  },
];

export default function MigrateV4Page() {
  return (
    <DocsBody page="api-migrate-v4">
      <DocsTocSpy />
      <DocsHero
        id="overview"
        title="Migrating to API v4"
        description={`Every difference between the v3 and v4 ${APP_NAME} API, the path of each operation in both, and what to change in each client. v3 keeps answering while you do it.`}
        stats={[
          { value: String(V3_TO_V4.length), label: "Differences" },
          { value: String(OPERATIONS.length), label: "Operations in v4" },
        ]}
      />

      <DocsRelated
        api={
          <>
            <Link href="/docs/api/versioning" className={LINK}>
              API Versioning
            </Link>{" "}
            has the support window, the headers a v3 answer carries and the
            switch that retires it.
          </>
        }
        settings={
          <>
            <InlineCode>API_V3_SUNSET_ENFORCE</InlineCode> decides whether your
            instance answers 410 after the Sunset. It is off unless you set it.
          </>
        }
      />

      <MovedAddressesCallout />

      <DocsSection id="what-to-do" title="What you have to do">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Nothing breaks on the day v4 launches. A v3 path is an alias for the
          same operation, so an installed extension, a pinned Action and a
          script you wrote last year keep working through the window the{" "}
          <Link href="/docs/api/versioning#windows" className={LINK}>
            versioning page
          </Link>{" "}
          describes. Once it is announced, every v3 answer says so in its
          headers.
        </p>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Moving is two steps. Swap the prefix, using the table below. Then make
          the {V3_TO_V4.length} changes in{" "}
          <a href="#changes" className={LINK}>
            What changed
          </a>
          , mostly renamed keys, and a status code you accept as a range instead
          of as one number. The{" "}
          <Link href="/changelog/4.0.0" className={LINK}>
            4.0.0 summary
          </Link>{" "}
          lists the other things that change when you upgrade.
        </p>
        <DocsCallout variant="info" title="Using a first-party client?">
          <p>
            If you use the extension, the CLI, the Action or the GitLab
            template, you do not edit anything: update it. The{" "}
            <a href="#clients" className={LINK}>
              client sections
            </a>{" "}
            say how.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="paths" title="Paths">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Every v4 path is its v3 path with the prefix changed. The operation
          names are the operation ids in the OpenAPI document at{" "}
          <InlineCode>{`${PREFIX.V4}/openapi.json`}</InlineCode>.{" "}
          <InlineCode>auth.me</InlineCode> answers a key only on v4.
        </p>
        <DocsTable
          caption="Each operation, its method, and its path in v3 and v4"
          columns={[
            { key: "operation", header: "Operation" },
            { key: "method", header: "Method", className: "w-[12%]" },
            { key: "v3", header: "v3 path" },
            { key: "v4", header: "v4 path" },
          ]}
          data={pathRows}
        />
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The web app&apos;s own routes moved to{" "}
          <InlineCode>{PREFIX.INTERNAL}</InlineCode>. They are not part of this
          table because they never were part of the API: they take a browser
          session, not a key.
        </p>
      </DocsSection>

      <DocsSection id="changes" title="What changed">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          B1 to B6 are the six contract changes. The rest are smaller and each
          touches one or two operations. The operation cards in the{" "}
          <Link href="/docs/api" className={LINK}>
            API reference
          </Link>{" "}
          show the ones that apply to them.
        </p>
        <div className="space-y-8">
          {V3_TO_V4.map((change) => (
            <ChangeBlock key={change.id} change={change} />
          ))}
        </div>
      </DocsSection>

      <DocsSection id="clients" title="Client by client">
        <DocsSubSection id="client-extension" title="Browser extension">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Update to the latest release, {CLIENT_VERSIONS.extension.latest}.
            Browsers update extensions on their own. There is nothing to
            configure: the address is built in. An older copy keeps working
            through the window, and a 410 does not clear the key it has stored,
            so updating is all it needs.
          </p>
        </DocsSubSection>
        <DocsSubSection id="client-cli" title="CLI">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Update to the latest release, {CLIENT_VERSIONS.cli.latest}. If you
            pin it in CI, change the pin. A self-hosted server needs its v4 base
            in <InlineCode>--api-base</InlineCode> or{" "}
            <InlineCode>VULNRADAR_API_BASE</InlineCode>. The CLI reads both v3
            and v4 replies, so a self-hosted server older than 4.0 works with
            its v3 base.
          </p>
          <CodeBlock
            language="bash"
            code={`VULNRADAR_API_BASE=https://scanner.example.com${PREFIX.V4} \\
  VULNRADAR_TOKEN=vr_live_... npx vulnradar scan https://example.com`}
          />
        </DocsSubSection>
        <DocsSubSection id="client-action" title="GitHub Action">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Move the pin to the latest <InlineCode>scan-gate</InlineCode>{" "}
            release. Its default base is the v4 one, and it reads v3 and v4
            replies, so a self-hosted server on either works. On a self-hosted
            server set <InlineCode>api-base-url</InlineCode> to that
            server&apos;s v4 base. Do not change the base on an old pin and stop
            there: the v4 create answer has no <InlineCode>scanId</InlineCode>,
            so the job fails reading it.
          </p>
          <CodeBlock
            language="yaml"
            code={`with:
  api-base-url: https://scanner.example.com${PREFIX.V4}`}
          />
        </DocsSubSection>
        <DocsSubSection id="client-gitlab" title="GitLab template">
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Take the template from the release you run, or copy its job again.
            It reads v3 and v4 replies and logs a line when the server calls its
            API version deprecated. Set <InlineCode>VR_API_BASE</InlineCode> to
            your server&apos;s v4 base.
          </p>
        </DocsSubSection>
        <DocsSubSection id="client-http" title="Raw HTTP and your own client">
          <ol className="max-w-[68ch] list-decimal space-y-2 pl-6 text-sm text-muted-foreground">
            <li>
              Change the prefix in your base URL, once, from the{" "}
              <a href="#paths" className={LINK}>
                path table
              </a>
              .
            </li>
            <li>
              Read <InlineCode>id</InlineCode> where you read{" "}
              <InlineCode>scanId</InlineCode> or{" "}
              <InlineCode>publicId</InlineCode>, and treat it as a string of 32
              hex characters.
            </li>
            <li>
              Accept any 2xx from a create and poll the{" "}
              <InlineCode>Location</InlineCode> header. A create answers 202.
            </li>
            <li>
              Branch on <InlineCode>code</InlineCode> in an error, and read{" "}
              <InlineCode>details</InlineCode> as an object.
            </li>
            <li>
              Rename <InlineCode>findings_count</InlineCode>,{" "}
              <InlineCode>scanned_at</InlineCode> and{" "}
              <InlineCode>error_message</InlineCode> in history rows, and treat{" "}
              <InlineCode>null</InlineCode> as unlimited in a quota.
            </li>
            <li>
              Send <InlineCode>X-VulnRadar-Client</InlineCode> so a key still on
              v3 can be spotted before the Sunset.
            </li>
          </ol>
        </DocsSubSection>
      </DocsSection>

      <DocsSection
        id="moved"
        title={`Addresses that moved out of ${PREFIX.V3}`}
      >
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          These are not API operations but addresses that Stripe, the sign-in
          providers, load balancers, mailboxes and other people&apos;s pages
          hold. In 4.0.0 they moved to addresses with no version in them. The
          old ones are served by the same code until v3 retires, with the same
          headers as every other v3 answer, and then stop like the rest of v3.
        </p>
        <MovedAddressesTable />
      </DocsSection>

      <DocsSection id="the-410" title="What the 410 says">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          An instance that enforces the Sunset answers a v3 path with 410 and
          the code <InlineCode>API_VERSION_SUNSET</InlineCode>, after the Sunset
          and during a brownout window before it. The message is one sentence
          meant to be printed as it is by a client that cannot be updated in
          time: it says update first, because a client merely pointed at the new
          prefix fails in a more confusing way. The link to this page is in{" "}
          <InlineCode>details.migrationGuide</InlineCode>.
        </p>
        <CodeBlock code={GONE_SAMPLE} language="http" title="A 410 answer" />
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          A 410 is never sent for a permanent URL or for a v3 path that reaches
          one of the web app&apos;s own routes.{" "}
          <InlineCode>{`${PREFIX.V3}/finding-types`}</InlineCode> is not one of
          them: it retires with v3, so call{" "}
          <InlineCode>{`${PREFIX.V4}/finding-types`}</InlineCode>. The old v3
          address of a permanent URL does get it, with the new address in{" "}
          <InlineCode>details.successor</InlineCode>. During a brownout it
          carries <InlineCode>Retry-After</InlineCode> and{" "}
          <InlineCode>details.brownout</InlineCode> is true, which is a cue to
          retry later and not to give up. The answer is never cached.
        </p>
        <DocsTable
          caption="What you see, why, and what to do"
          columns={[
            { key: "seen", header: "What you see", className: "w-[34%]" },
            { key: "why", header: "Why" },
            { key: "fix", header: "What to do" },
          ]}
          data={CLIENT_ROWS.map((row) => ({
            seen: row.seen,
            why: <MigrationText text={row.why} />,
            fix: <MigrationText text={row.fix} />,
          }))}
        />
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The error codes are listed on{" "}
          <Link href="/docs/api/errors" className={LINK}>
            API Errors
          </Link>
          . Read this page at {MIGRATION_GUIDE_PATH} on any instance: it is the
          address the headers and the 410 point at.
        </p>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/api/versioning",
              label: "API Versioning",
              reason: "How long v3 is supported and which URLs never move.",
            },
            {
              href: "/docs/api/quickstart",
              label: "API quickstart",
              reason: "Start a scan on v4 and read the findings.",
            },
            {
              href: "/docs/api/errors",
              label: "API Errors",
              reason: "Every code, including the 410.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
