import Link from "next/link";
import { APP_NAME, APP_URL } from "@/lib/config/constants";
import { FROZEN } from "@/lib/api/frozen-paths";
import {
  CONFIG_RATE_LIMIT_PUBLIC_SCANS_ATTEMPTS,
  CONFIG_RATE_LIMIT_PUBLIC_SCANS_WINDOW_MINUTES,
} from "@/lib/config/config-values";
import {
  verificationRecordName,
  verificationRecordValue,
} from "@/lib/domains/verification";
import { targetProofPath } from "@/lib/domains/target-proof-path";
import { EXPIRY_PRESETS } from "@/components/scanner/share-expiry";
import { DocsBody } from "@/components/docs/docs-body";
import { DocsPublicByDefault } from "@/components/docs/docs-public-by-default";
import { DocsTocSpy } from "../docs-toc-spy";
import {
  CodeBlock,
  DocsCallout,
  DocsHero,
  DocsNextSteps,
  DocsRelated,
  DocsSection,
  DocsStep,
  DocsSteps,
  DocsSubSection,
  DocsTable,
  DocsUiPath,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

const EXPIRY_WORDS = EXPIRY_PRESETS.map((preset) => preset.label).join(", ");

// Stands in for a domain's 64-character token in the examples below.
const TOKEN = "YOUR_TOKEN";
const PROOF_PATH = targetProofPath(TOKEN);
const PROOF_BODY = verificationRecordValue(TOKEN);

export default function SharingDocsPage() {
  return (
    <DocsBody page="sharing">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Sharing and public pages"
        description="A completed scan does not have to stay in your history. Hand someone a read-only link, list it in a public directory, publish a stable per-host report, or drop a live badge in a README. Each one has its own switch."
      />

      <DocsRelated
        app={
          <>
            Scan menu, <DocsUiPath to="shared" />, <DocsUiPath to="badge" />
          </>
        }
        api="Manage this in the app. There is no public API for it yet."
        settings={
          <Link href="/docs/config#feature-flags" className={LINK}>
            Feature flags
          </Link>
        }
      />

      <DocsSection id="who-can-see" title="Who can see your scan results">
        <DocsPublicByDefault />
        <DocsTable
          caption="The three public surfaces of a scan, who can reach each one, what they see, and what controls it"
          columns={[
            { key: "surface", header: "Surface" },
            { key: "who", header: "Who can reach it" },
            { key: "sees", header: "What they see", className: "w-[30%]" },
            {
              key: "control",
              header: "What controls it",
              className: "w-[30%]",
            },
          ]}
          data={[
            {
              surface: "Share link",
              who: "Anyone who has the URL, no account needed. It is listed in the directory below only if you turn that on.",
              sees: "The whole report on your own scan: findings, severity summary, response headers, tags, any note you attached, who ran it, and any finding note you switched on for shared pages. The rest of your remediation tracking stays private.",
              control:
                "Created from the scan's menu, revoked there or on the Shared reports page.",
            },
            {
              surface: "Public Scans directory",
              who: "Anyone, browsable. Off until you turn it on for a link.",
              sees: "The report the link points to, or less of it on a site its owner has not verified.",
              control: "The listing switch on that link.",
            },
            {
              surface: "Host page, /host/<hostname>",
              who: "Anyone, no account. Off by default for a new account.",
              sees: "The host's latest public scan: score, findings, headers and the rest of the result panels, or less on a site its owner has not verified. Never a private scan.",
              control: (
                <>
                  <DocsUiPath to="profile.privacy" />, Scans are public by
                  default, or Keep this scan private on the scan form. A scan
                  with a login attached stays private until you switch Keep this
                  scan private off for it.
                </>
              ),
            },
          ]}
        />
        <DocsCallout variant="warning" title="A foreign badge scan is redacted">
          <p>
            A live security badge set to update from anyone&apos;s scan can show
            a public scan someone <em>else</em> ran. That person never consented
            to being named because a stranger&apos;s badge picked up their scan,
            so for a foreign scan the viewer shows only the aggregate findings:
            the note is blanked, the identity becomes &quot;Community scan&quot;
            with no avatar and a plain user role, and profile badges are
            skipped. A share link you create for your own scan redacts nothing.
          </p>
        </DocsCallout>

        <DocsSubSection id="unverified-sites" title="Sites nobody verified">
          <p>
            Anyone can scan a public website, so a report can exist before the
            site&apos;s owner has heard of it. Until the person who ran the scan
            verifies the domain, a stranger sees the grade, the risk score and
            the results for headers, TLS, DNS and email records. Exposed files,
            secrets, code findings, software with known CVEs, the results of
            active tests and the scan&apos;s notes and tags stay hidden, and the
            page says so.
          </p>
          <p>
            This covers the host page, links listed in Public Scans, badge
            pages, the public lists, the API and search previews, for old scans
            too. The person who ran the scan and its teams still see everything,
            and so does anyone they send an unlisted share link. A badge page
            also shows the whole report once the badge&apos;s owner has verified
            the domain.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="share-links" title="Share one scan with a link">
        <DocsSteps>
          <DocsStep title="Open the scan's menu and choose Share this scan">
            <p>
              Only the person who ran a scan can publish it. The scan has to be
              finished: one that has not completed cannot be shared.
            </p>
          </DocsStep>
          <DocsStep title="Decide whether it is listed">
            <p>
              List in Public Scans starts off, so only someone with this exact
              link can open the report. Turn it on and the scan is also
              browsable in the directory below.
            </p>
          </DocsStep>
          <DocsStep title="Set the expiry and copy the link">
            <p>
              Link expires offers {EXPIRY_WORDS}. A link made without choosing
              never expires, and choosing an expiry is free on every plan. Press
              Copy and send it. Anyone with it reads the report without logging
              in.
            </p>
          </DocsStep>
          <DocsStep title="Revoke it when it has done its job">
            <p>
              Open <DocsUiPath to="shared" /> and use Revoke in the row menu.
              The link stops working at once for everyone who has it, and the
              scan leaves the directory with it.
            </p>
          </DocsStep>
        </DocsSteps>

        <DocsSubSection id="expiry" title="Expiry and revocation">
          <p>
            An expired link behaves exactly like a revoked one: its findings
            never reach a response. Sharing again a scan that still has a live
            link gives you the same link, so one you already handed out stays
            valid. Only once a link has lapsed does the next share replace it
            with a fresh one.
          </p>
        </DocsSubSection>

        <DocsSubSection id="who-can-publish" title="Who can publish a link">
          <p>
            A teammate with write access on a scan can still revoke its link and
            edit its notes, but cannot create the link, list it or make the scan
            public: that stays with the person who ran it. Anyone without write
            access, including a team admin looking for a teammate&apos;s private
            personal scan, gets a plain not found, so nothing confirms the scan
            exists.
          </p>
        </DocsSubSection>

        <DocsSubSection id="managing-links" title="Managing your links">
          <p>
            <DocsUiPath to="shared" /> lists every one of your links that still
            works. Each row can open the share modal, turn its public listing on
            or off, or revoke it.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="public-scans" title="The Public Scans directory">
        <p>
          The{" "}
          <Link href="/public-scans" className={LINK}>
            Public Scans
          </Link>{" "}
          directory is a most-recent-first list of scans someone chose to make
          discoverable, open to anyone without an account. Each entry links
          straight to its read-only report. A scan appears only when all three
          of these hold.
        </p>
        <DocsTable
          caption="The conditions a scan must meet to appear in the Public Scans directory"
          columns={[
            { key: "condition", header: "Condition" },
            { key: "meaning", header: "What it means", className: "w-full" },
          ]}
          data={[
            {
              condition: "It has a live share link",
              meaning:
                "Revoke the link and the scan drops out of the directory too.",
            },
            {
              condition: "List in Public Scans is on",
              meaning:
                "The listing switch is per link, and separate from the host page.",
            },
            {
              condition: "The link has not expired",
              meaning: "The same live check the viewer uses.",
            },
          ]}
        />

        <DocsSubSection
          id="listing-default"
          title="What sets the listing switch"
        >
          <p>
            A new link starts unlisted. There is no account setting that lists
            new links for you: a link appears in Public Scans only when the
            request that makes it asks for listing, or when you turn on List in
            Public Scans for that link afterwards.
          </p>
          <p>
            After that, the listing only changes through the switch on that
            link, in the share modal or the row menu on the Shared reports page.
            It needs a live link, and only the person who ran the scan can flip
            it.
          </p>
          <DocsCallout variant="info" title="Directory rate limit">
            <p>
              The directory is open to anyone, so there is no session or key to
              throttle against. It is limited per IP to{" "}
              {CONFIG_RATE_LIMIT_PUBLIC_SCANS_ATTEMPTS} requests every{" "}
              {CONFIG_RATE_LIMIT_PUBLIC_SCANS_WINDOW_MINUTES} minute; over that
              returns a <InlineCode>429</InlineCode> with a{" "}
              <InlineCode>Retry-After</InlineCode> header.
            </p>
          </DocsCallout>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="host-reports" title="Per-host reports">
        <p>
          <InlineCode>/host/&lt;hostname&gt;</InlineCode> is a public, crawlable
          report for a host, in the spirit of securityheaders.com or SSL Labs.
          It shows a host&apos;s most recent{" "}
          <strong className="text-foreground">public</strong> scan: the danger
          score, severity counts, findings, response headers, SSL grade, DNS,
          ports, software inventory, auto-tags, and an AI summary if the owner
          generated one. What the score and grade mean is on{" "}
          <Link href="/docs/results" className={LINK}>
            How a scan is scored
          </Link>
          , and the exports of a report are on{" "}
          <Link href="/docs/reports" className={LINK}>
            Reports and exports
          </Link>
          . On a site its owner has not verified, the page shows less: see{" "}
          <Link href="#unverified-sites" className={LINK}>
            Sites nobody verified
          </Link>
          .
        </p>

        <DocsCallout variant="info" title="It never reflects a private scan">
          <p>
            A private scan never feeds the host page, and flipping a scan from
            public to private removes what it published. A scan with a login
            attached lands here only when its own request asks for that, which
            on the scan form means you switched Keep this scan private off after
            adding a login. A host nobody has publicly scanned shows as unknown,
            and a bare IP address is not a valid host page.
          </p>
        </DocsCallout>

        <DocsSubSection id="host-trend" title="The danger-score trend">
          <p>
            The report also charts the host&apos;s danger score over time, from
            up to its 30 most recent public, completed scans, oldest to newest.
            It matches the host with its <InlineCode>www.</InlineCode> form, so{" "}
            <InlineCode>example.com</InlineCode> and{" "}
            <InlineCode>www.example.com</InlineCode> both count while{" "}
            <InlineCode>evil.example.com</InlineCode> does not.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="assets" title="Assets and attack surface">
        <p>
          Two signed-in views sit next to History and Public Scans and roll
          per-scan data up to the host and portfolio level.
        </p>

        <DocsSubSection
          id="assets-hosts"
          title="Assets: hosts you have scanned"
        >
          <p>
            The{" "}
            <Link href="/assets" className={LINK}>
              Assets
            </Link>{" "}
            page groups your scans by host, most-recently-scanned first, with
            each host&apos;s latest safety verdict and scan count. A scope
            toggle switches what you are looking at:
          </p>
          <ul>
            <li>
              <strong className="text-foreground">My scans</strong> (the
              default) groups your own scans by host, within your plan&apos;s
              history window, the same way your history list does. GitHub repo
              scans are left out, since they have their own view.
            </li>
            <li>
              <strong className="text-foreground">All public hosts</strong>{" "}
              shows only what is already public on a host page, capped at 500
              hosts so the list stays a browse and not a dump. Your own private
              scans never appear here.
            </li>
          </ul>
        </DocsSubSection>

        <DocsSubSection
          id="attack-surface"
          title="Attack surface: verified domains"
        >
          <p>
            The{" "}
            <Link href="/attack-surface" className={LINK}>
              Attack surface
            </Link>{" "}
            page is your verified-domain portfolio, and it is where you add and
            verify a domain. Verifying a domain proves you control its DNS: a
            verified apex covers every subdomain beneath it and gives you the
            site-owner controls below. Active probing, port sweeps and form
            logins also need each server you scan to serve a{" "}
            <Link href="#server-token" className={LINK}>
              token file
            </Link>
            .
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection
        id="domain-owner-controls"
        title="Verified domains and site-owner controls"
      >
        <p>
          Anyone can point {APP_NAME} at your site and leave the result public,
          so owning the domain comes with a say over those reports. Ownership is
          proved with DNS: add the domain on the{" "}
          <Link href="/attack-surface" className={LINK}>
            Attack surface
          </Link>{" "}
          page, publish the TXT record it shows you (for example.com, at{" "}
          <InlineCode>{verificationRecordName("example.com")}</InlineCode>), and
          verify. A verified apex covers every subdomain beneath it.
        </p>
        <p>
          Open <strong className="text-foreground">Manage</strong> on the
          verified domain. It lists every scan of that domain a stranger could
          already read, whoever ran it: scans marked public and scans with a
          share link. A private scan someone else ran is not listed, and the
          list does not say who ran anything except to flag your own.
        </p>

        <DocsTable
          caption="What each site-owner control does and what it leaves alone"
          columns={[
            { key: "control", header: "Control" },
            { key: "does", header: "What it does", className: "w-[52%]" },
            { key: "leaves", header: "What it leaves alone" },
          ]}
          data={[
            {
              control: "Unpublish",
              does: "For one scan or all of them: clears the public flag and removes the snapshot it produced from /host/<hostname>.",
              leaves:
                "The report stays in its owner's private history. A live share link keeps working, and it is the share link that puts a scan in the Public Scans directory, so revoke that too.",
            },
            {
              control: "Revoke share links",
              does: "Every /shared/<token> link for the scan stops working for everyone holding it, and the scan drops off the Public Scans directory.",
              leaves:
                "The scan is not deleted and can be shared again later. This does not change what the host page shows.",
            },
            {
              control: "Block scanning",
              does: "Refuses every new scan of the domain and of any host beneath it, from every account, including yours.",
              leaves:
                "Existing results are untouched, so unpublish those separately. Allow scanning on the same page lifts it.",
            },
          ]}
        />

        <ul>
          <li>
            <strong className="text-foreground">
              Who holds these controls:
            </strong>{" "}
            the account that verified the domain. A teammate who can see a
            team-shared domain cannot use them, because they reach into scans
            other accounts ran.
          </li>
          <li>
            <strong className="text-foreground">
              You control exposure, not other people&apos;s data:
            </strong>{" "}
            a domain owner cannot delete a scan another account ran. It stays in
            that account&apos;s history, out of public view.
          </li>
        </ul>

        <DocsCallout
          variant="warning"
          title="A staff block cannot be lifted here"
        >
          <p>
            If staff blocked the domain, Manage shows the block with no way to
            lift it, and trying to lift it anyway answers{" "}
            <InlineCode>409</InlineCode>. Proving you own a domain is not an
            answer to why staff stopped it being scanned, so open a{" "}
            <Link href="/docs/support" className={LINK}>
              support ticket
            </Link>{" "}
            if you think it is a mistake.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="server-token" title="Proving the server: the token file">
        <p>
          The DNS record proves you control the domain&apos;s names, and a name
          can point at any server, including one that is not yours. So
          everything that sends attack-shaped traffic or your password to a
          server also asks that server to answer for itself, by serving your
          token at a fixed path. The proof is taken again at the start of every
          such scan, scheduled runs included, so leave the file in place.
        </p>

        <DocsTable
          caption="What each feature needs: the DNS record alone, or the DNS record and the token file"
          columns={[
            { key: "feature", header: "Feature", className: "w-[44%]" },
            { key: "dns", header: "DNS record" },
            { key: "file", header: "Token file on the server" },
          ]}
          data={[
            {
              feature:
                "Site-owner controls: unpublish, revoke share links, block scanning",
              dns: "Required",
              file: "Not needed",
            },
            {
              feature: "Active probes",
              dns: "Required",
              file: "Required",
            },
            {
              feature: "Port sweep",
              dns: "Required",
              file: "Required",
            },
            {
              feature:
                "Form login (signed-in scan, Deep scan and page discovery)",
              dns: "Required",
              file: "Required",
            },
            {
              feature: "Scanning past the hourly per-site limit",
              dns: "Required",
              file: "Required",
            },
            {
              feature:
                "Ordinary scans, header or cookie sign-in, subdomain discovery",
              dns: "Not needed",
              file: "Not needed",
            },
          ]}
        />

        <DocsSubSection
          id="server-token-where"
          title="Where the token comes from"
        >
          <p>
            It is the same token as the DNS record. The TXT value you published
            reads <InlineCode>{PROOF_BODY}</InlineCode>, and the token is the
            64-character string after the <InlineCode>=</InlineCode>. The Attack
            surface page shows the value when you add a domain. If you no longer
            have it, read the record back from DNS:
          </p>
          <CodeBlock
            shell="host"
            language="bash"
            code={`dig +short TXT ${verificationRecordName("example.com")}`}
          />
        </DocsSubSection>

        <DocsSubSection
          id="server-token-rules"
          title="What the server must answer"
        >
          <ul>
            <li>
              <strong className="text-foreground">Path:</strong>{" "}
              <InlineCode>{PROOF_PATH}</InlineCode>, with your token in place of{" "}
              {TOKEN}, on every host you scan this way. Verifying{" "}
              <InlineCode>example.com</InlineCode> covers{" "}
              <InlineCode>app.example.com</InlineCode>, but it is{" "}
              <InlineCode>app.example.com</InlineCode> that has to serve the
              file when you probe it. A port sweep also accepts the file on the
              domain you verified, as long as both names point at the same
              address.
            </li>
            <li>
              <strong className="text-foreground">Response:</strong> status{" "}
              <InlineCode>200</InlineCode>, with a line in the body that is
              exactly <InlineCode>{PROOF_BODY}</InlineCode>. Spaces around it
              and other lines are fine; only the first 4 KB are read, and the
              content type does not matter.
            </li>
            <li>
              <strong className="text-foreground">No redirects:</strong> https
              is tried first, then plain http, and a redirect is never followed.
              A host that sends everything on port 80 to https is fine as long
              as the https answer is the file itself; a redirect to www or to
              another path counts as no answer.
            </li>
            <li>
              <strong className="text-foreground">The address:</strong> the
              check goes to the address the name resolves to, and the scan then
              uses that address and no other. The name must resolve only to
              public addresses, and if it is a CNAME, every name in the chain
              must be inside the domain you verified. A name aliased to a CDN or
              SaaS host outside it is refused, because a file served on a shared
              edge does not make that edge yours.
            </li>
            <li>
              <strong className="text-foreground">Timing:</strong> each attempt
              gives up after 5 seconds.
            </li>
          </ul>
          <p>
            When the check fails, the scan is refused with{" "}
            <InlineCode>DOMAIN_NOT_VERIFIED</InlineCode> and a message naming
            the address it asked and the exact text it expected.
          </p>
        </DocsSubSection>

        <DocsSubSection id="server-token-examples" title="Serving it">
          <p>
            nginx, inside the <InlineCode>server</InlineCode> block for the
            host:
          </p>
          <CodeBlock
            language="nginx"
            code={`location = ${PROOF_PATH} {
    default_type text/plain;
    return 200 "${PROOF_BODY}\\n";
}`}
          />
          <p>
            Apache, or any server that serves a document root: write the file
            into it. Check that no rewrite rule redirects{" "}
            <InlineCode>/.well-known/</InlineCode> before you verify.
          </p>
          <CodeBlock
            shell="host"
            language="bash"
            code={`mkdir -p /var/www/html/.well-known/vulnradar-verify
echo "${PROOF_BODY}" > /var/www/html${PROOF_PATH}`}
          />
          <p>
            A static host (Netlify, Vercel, Cloudflare Pages, S3 and the like):
            add a file named after your token in a{" "}
            <InlineCode>.well-known/vulnradar-verify/</InlineCode> folder of the
            site you publish, holding the value on one line. Some site
            generators leave out folders whose names start with a dot; Jekyll,
            and so GitHub Pages, needs{" "}
            <InlineCode>include: [&quot;.well-known&quot;]</InlineCode> in{" "}
            <InlineCode>_config.yml</InlineCode>.
          </p>
          <p>Check it the way the scanner will, with no redirects followed:</p>
          <CodeBlock
            shell="host"
            language="bash"
            code={`curl -i https://app.example.com${PROOF_PATH}`}
          />
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="badges" title="Security badges">
        <p>
          A badge is an SVG image that reads &quot;Secured by {APP_NAME}&quot;
          alongside the site&rsquo;s latest{" "}
          <Link href="/docs/results#grade" className={LINK}>
            grade
          </Link>{" "}
          (<InlineCode>A+</InlineCode> through <InlineCode>F</InlineCode>) and
          scan date, linking through to the full read-only report. The verdict
          is the colour of the right-hand half: green, amber or red. A badge
          made from 4.0.0 on uses darker shades of those so all of its text
          meets WCAG AA contrast; a badge embedded before that keeps its
          original look. What a badge shows is saved with it on the server, so
          editing the image link cannot restyle it. A badge is tied to a{" "}
          <em>URL</em>, not to one frozen scan: every time you scan that URL
          again, the same embedded image updates on its own. Paste the snippet
          once and leave it.
        </p>

        <DocsSteps>
          <DocsStep title="Pick a scan on the Badge page">
            <p>
              Open <DocsUiPath to="badge" /> and choose a scan of the URL. It
              issues an auto-updating token for that URL. Asking twice returns
              the same one, so your embed code never has to change.
            </p>
          </DocsStep>
          <DocsStep title="Copy a snippet">
            <p>
              HTML, Markdown and Image URL each have a Copy button. Paste it
              into the README or page.
            </p>
            <CodeBlock
              filename="HTML"
              language="html"
              code={`<a href="${APP_URL}/shared/YOUR_TOKEN" target="_blank" rel="noopener noreferrer" style="display: inline-block;"><img src="${APP_URL}${FROZEN.BADGE}/YOUR_TOKEN" alt="Secured by ${APP_NAME}" style="border: 0;"/></a>`}
            />
            <CodeBlock
              filename="Markdown"
              language="text"
              code={`[![Secured by ${APP_NAME}](${APP_URL}${FROZEN.BADGE}/YOUR_TOKEN)](${APP_URL}/shared/YOUR_TOKEN)`}
            />
          </DocsStep>
          <DocsStep title="Check it shows">
            <p>
              The image lives at{" "}
              <InlineCode>{FROZEN.BADGE}/&lt;token&gt;</InlineCode> and the
              click-through goes to{" "}
              <InlineCode>/shared/&lt;token&gt;</InlineCode>. The image is
              cached for at most five minutes, so a fresh scan may take up to
              that long to show through a CDN.
            </p>
          </DocsStep>
        </DocsSteps>

        <DocsSubSection id="badge-scope" title="Your scans or anyone's">
          <p>
            The switch Update from anyone&apos;s scan decides which scan a badge
            reflects, and you can flip it any time without regenerating the
            token.
          </p>
          <DocsTable
            caption="Badge scope options and which scan each one resolves to"
            columns={[
              { key: "scope", header: "Switch" },
              { key: "resolves", header: "Resolves to", className: "w-full" },
            ]}
            data={[
              {
                scope: "Off (the default)",
                resolves:
                  "Only your own completed scans of that URL that are public and were not run behind a login. The badge follows your newest such scan, so a later private or logged-in rescan never shows through it.",
              },
              {
                scope: "On",
                resolves:
                  "The newest completed scan of that URL by anyone, but only if that scan is public and was not run behind a login. Lets the badge stay current when other people scan the URL too.",
              },
            ]}
          />
          <DocsCallout
            variant="info"
            title="Updating from anyone's scan keeps other people private"
          >
            <p>
              When the badge resolves to a scan you did not run, only the
              findings summary is shown. That scan&apos;s notes, the tags its
              owner typed and the identity of whoever ran it stay private; only
              the tags generated from its findings are shown. Because the scan
              has to be public and not signed-in, a private or logged-in scan
              can never be pulled in this way.
            </p>
          </DocsCallout>
          <p>
            Turning a badge off stops its token from resolving without touching
            the scan itself, and an expired or revoked token renders a neutral
            &quot;Link Expired&quot; image instead of a verdict.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="limits" title="Limits and gotchas">
        <DocsTable
          caption="Sharing limits and what happens when you reach one"
          columns={[
            { key: "limit", header: "Limit" },
            { key: "value", header: "Value" },
            { key: "happens", header: "What happens", className: "w-[50%]" },
          ]}
          data={[
            {
              limit: "Link expiry",
              value: EXPIRY_WORDS,
              happens: "After it the link answers like a revoked one.",
            },
            {
              limit: "Who can publish",
              value: "The person who ran the scan",
              happens:
                "A teammate can revoke and edit notes, but cannot create, list or publish.",
            },
            {
              limit: "Directory requests",
              value: `${CONFIG_RATE_LIMIT_PUBLIC_SCANS_ATTEMPTS} per ${CONFIG_RATE_LIMIT_PUBLIC_SCANS_WINDOW_MINUTES} minute per IP`,
              happens: "429 with a Retry-After header.",
            },
            {
              limit: "Hosts in the public browse",
              value: "500",
              happens: "The list stops there. It is a browse, not an export.",
            },
            {
              limit: "Badge image cache",
              value: "5 minutes",
              happens: "A fresh scan can take that long to show through a CDN.",
            },
          ]}
        />
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/reports",
              label: "Reports and exports",
              reason:
                "Export a scan as SARIF, PDF or Markdown instead of a link.",
            },
            {
              href: "/docs/teams",
              label: "Teams",
              reason:
                "Share with the people you work with rather than the web.",
            },
            {
              href: "/docs/account-security",
              label: "Account and sign-in",
              reason: "The privacy defaults that decide what new scans do.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
