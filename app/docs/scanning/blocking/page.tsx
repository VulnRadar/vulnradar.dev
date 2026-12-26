import Link from "next/link";

import { APP_NAME, APP_REPO, ROUTES } from "@/lib/config/constants";
import { CONFIG_APP_URL } from "@/lib/config/config-values";
import { TARGET_PROOF_PATH_PREFIX } from "@/lib/domains/target-proof";
import { SCANNER_UA_PRODUCT } from "@/lib/scanner/user-agent";
import { DocsTocSpy } from "../../docs-toc-spy";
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
import { supportEmail } from "@/lib/config/support-email";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

/** The page-fetch User-Agent as the hosted service sends it, not as this build's APP_URL would. */
const HOSTED_UA = `Mozilla/5.0 (compatible; ${SCANNER_UA_PRODUCT}; +${CONFIG_APP_URL})`;

const CLOUDFLARE_EXPRESSION = `(lower(http.user_agent) contains "${APP_NAME.toLowerCase()}")`;

const NGINX_RULE = `# inside your server { } block
if ($http_user_agent ~* "${APP_NAME}") {
    return 403;
}`;

const APACHE_RULE = `# .htaccess or the vhost, needs mod_rewrite
RewriteEngine On
RewriteCond %{HTTP_USER_AGENT} ${APP_NAME} [NC]
RewriteRule ^ - [F]`;

const NEEDS_PROOF = [
  {
    feature: "Active probes",
    what: "Sends canary payloads through forms and endpoints",
    proof: (
      <>
        A verified domain, and the server the scan connects to has to answer{" "}
        <InlineCode>{TARGET_PROOF_PATH_PREFIX}&lt;token&gt;</InlineCode> with
        the domain&apos;s verification value. The scan then talks only to that
        proven address.
      </>
    ),
  },
  {
    feature: "Port sweep",
    what: "Opens raw TCP connections to a curated list of ports",
    proof: (
      <>
        A verified domain, and the server at the address being swept has to
        answer <InlineCode>{TARGET_PROOF_PATH_PREFIX}&lt;token&gt;</InlineCode>{" "}
        with the domain&apos;s verification value
      </>
    ),
  },
  {
    feature: "Form login",
    what: "Submits a username and password to the site's own login page",
    proof: (
      <>
        A verified domain, and the server the scan connects to has to answer{" "}
        <InlineCode>{TARGET_PROOF_PATH_PREFIX}&lt;token&gt;</InlineCode> with
        the domain&apos;s verification value. The scan then talks only to that
        proven address.
      </>
    ),
  },
];

export default function BlockingDocsPage() {
  return (
    <DocsBody page="scanning-blocking">
      <DocsTocSpy />
      <DocsHero
        id="top"
        title="Blocking VulnRadar"
        description={`If you do not want ${APP_NAME} scanning your site, you can say so at four levels: a robots.txt group, a rule on your own server or CDN, a block on the hosted service, or both of the last two. This page has the exact strings and what each one does and does not stop.`}
      />

      <DocsRelated
        app={
          <>
            Domain, Manage, Block scanning, see{" "}
            <Link href="/docs/sharing#domain-owner-controls" className={LINK}>
              site-owner controls
            </Link>
          </>
        }
        api={
          <>
            No endpoint. A blocked target is refused with{" "}
            <InlineCode>BLOCKED</InlineCode>, an unverified one with{" "}
            <InlineCode>DOMAIN_NOT_VERIFIED</InlineCode>.
          </>
        }
        settings="Your own robots.txt group and server rules. A self-hosted copy puts its own address in the User-Agent."
      />

      <DocsSection id="user-agent" title="What to match on">
        <p>
          Every HTTP request the scanner sends to a target carries a User-Agent
          containing <InlineCode>{SCANNER_UA_PRODUCT}</InlineCode>. The page
          fetch, the TLS and header probes and the exposed-file checks send this
          string as the hosted service at {CONFIG_APP_URL} sends it:
        </p>
        <CodeBlock language="text" code={HOSTED_UA} />
        <p>
          The URL at the end is the instance&apos;s own address. A self-hosted
          copy puts its own address there, so the string tells you whose scanner
          it is. The crawler adds <InlineCode>(Crawler)</InlineCode> after the
          product token, and an authenticated login or an active probe say what
          they are doing in the same place, so one contains-match on{" "}
          <InlineCode>{APP_NAME}</InlineCode> covers all of them.
        </p>
        <p>
          Two steps do not match: the optional screenshot and opening the login
          page of a form login run in a hosted browser and send that
          browser&apos;s own User-Agent. The full list is on{" "}
          <Link
            href="/docs/troubleshooting#recognising-traffic"
            className={LINK}
          >
            Troubleshooting Scans
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="robots" title="robots.txt">
        <p>
          The crawler reads <InlineCode>/robots.txt</InlineCode> before it
          discovers pages for a Deep scan. Add a group that names it:
        </p>
        <CodeBlock
          language="text"
          filename="robots.txt"
          code={`User-agent: ${APP_NAME}\nDisallow: /`}
        />
        <ul>
          <li>
            Only a group that names <InlineCode>{APP_NAME}</InlineCode> is
            honored. <InlineCode>User-agent: *</InlineCode> is skipped on
            purpose, so a site&apos;s general bot policy does not quietly narrow
            a scan someone asked for.
          </li>
          <li>
            It limits crawl discovery only. A URL typed straight into the scan
            form is scanned whatever robots.txt says. If you need a refusal, use
            one of the next two sections.
          </li>
        </ul>
      </DocsSection>

      <DocsSection id="rules" title="Ready-to-paste rules">
        <p>
          These refuse the request before it reaches your application, so they
          cover a scan someone typed in directly. All three match without regard
          to case.
        </p>

        <DocsSubSection id="cloudflare" title="Cloudflare">
          <p>
            Security, Security rules, Custom rules, Create rule. Choose Edit
            expression, paste this, and set the action to Block:
          </p>
          <CodeBlock language="text" code={CLOUDFLARE_EXPRESSION} />
        </DocsSubSection>

        <DocsSubSection id="nginx" title="nginx">
          <CodeBlock language="nginx" code={NGINX_RULE} />
        </DocsSubSection>

        <DocsSubSection id="apache" title="Apache">
          <CodeBlock language="text" code={APACHE_RULE} />
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="hosted" title="On vulnradar.dev">
        <p>
          A rule on your server stops requests reaching you. A block on the
          hosted service stops the scan from being started at all, and it is
          enforced on every scan route: single, bulk, crawl and signed-in.
        </p>
        <ul>
          <li>
            <strong className="text-foreground">
              If you can verify the domain,
            </strong>{" "}
            do it yourself. Verify it with a DNS TXT record, open Manage on the
            domain and choose Block scanning. It refuses every new scan of the
            domain and its subdomains from every account, and Allow scanning
            lifts it. Details are under{" "}
            <Link href="/docs/sharing#domain-owner-controls" className={LINK}>
              site-owner controls
            </Link>
            .
          </li>
          <li>
            <strong className="text-foreground">If you cannot,</strong> ask us.
            Use the{" "}
            <Link href={ROUTES.CONTACT} className={LINK}>
              contact page
            </Link>{" "}
            or write to <InlineCode>{supportEmail()}</InlineCode> with the
            domain you want blocked and how you control it. Staff can block a
            host outright, and a staff block is not one the verified-owner
            controls can lift.
          </li>
        </ul>
        <p>
          A blocked target is refused before the scan starts and costs the
          person who tried it no daily quota. Results that already exist are not
          deleted by either route.
        </p>
      </DocsSection>

      <DocsSection id="needs-proof" title="What needs proof you own the site">
        <p>
          A normal scan reads what any visitor&apos;s browser sees: the page,
          the TLS handshake, the DNS records and a short list of well-known
          paths. The features that send something a site owner may not want are
          refused with a 403 unless the account has verified the domain and
          shown it controls the server itself, by serving a token file the scan
          fetches first:
        </p>
        <DocsTable
          caption="Scan features that need proof you own the site"
          columns={[
            { key: "feature", header: "Feature" },
            { key: "what", header: "What it does", className: "w-[40%]" },
            { key: "proof", header: "What it needs" },
          ]}
          data={NEEDS_PROOF}
        />
        <p>
          The same gate applies to scheduled scans, which prove the server again
          on every run, so a schedule cannot turn these on for a server the
          account does not control. Owning a domain is not enough on its own: a
          name pointed at someone else&apos;s server fails the token check. A
          signed-in scan with a header or cookie you already hold needs no
          verification, since the caller is using a session of their own.
        </p>
      </DocsSection>

      <DocsSection id="limits" title="What blocking cannot do">
        <p>
          {APP_NAME} is GPL-3.0 open source at{" "}
          <a href={`https://github.com/${APP_REPO}`} className={LINK}>
            its repository
          </a>
          . Anyone can run a copy, and a modified copy can change its
          User-Agent, ignore robots.txt or drop the block list. So:
        </p>
        <ul>
          <li>
            A User-Agent rule stops honest copies, hosted or self-hosted. It
            does not stop someone who deliberately disguises a scanner, the same
            as with any open-source tool.
          </li>
          <li>
            The block list and the verified-domain gates run on the instance
            that scans. They bind the hosted service and an unmodified
            self-hosted copy, and nothing else.
          </li>
          <li>
            If you need to keep determined traffic out, that is a job for rate
            limits, authentication and your WAF&apos;s own bot detection, not
            for a name in a header.
          </li>
        </ul>
        <DocsCallout variant="info" title="The hosted service has no IP list">
          <p>
            The hosted service does not publish its scan addresses, so there is
            no IP allowlist or blocklist to build. Match on the User-Agent.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="abuse" title="Reporting abuse">
        <p>
          The address in the User-Agent tells you whose copy sent the request.
          If it is {CONFIG_APP_URL}, that is the hosted service: send the time,
          your domain and a log line to the{" "}
          <Link href={ROUTES.CONTACT} className={LINK}>
            contact page
          </Link>{" "}
          or <InlineCode>{supportEmail()}</InlineCode>. If it is some other
          address, that is a self-hosted copy run by somebody else, and its
          operator is the one to contact. We do not run it and cannot stop it.
        </p>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/scanning#sends-and-refuses",
              label: "What the scanner sends and refuses",
              reason: "The short version of what a scan touches.",
            },
            {
              href: "/docs/sharing#domain-owner-controls",
              label: "Site-owner controls",
              reason: "Verify a domain, unpublish scans and block scanning.",
            },
            {
              href: "/docs/troubleshooting",
              label: "Troubleshooting Scans",
              reason: "Every failure message, with its cause and fix.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
