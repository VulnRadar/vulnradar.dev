import { APP_NAME } from "@/lib/config/constants";
import { CONFIG_PRIVACY_UPDATED_AT } from "@/lib/config/config-values";
import { ownEmail } from "@/lib/config/own-email";
import { getSettings } from "@/lib/config/runtime-config";
import { BENCHMARK_MIN_HOSTS } from "@/lib/scanner/benchmark";
import { DocsBody } from "@/components/docs/docs-body";
import {
  LegalPageHeader,
  LegalChangeNote,
  LegalSection,
  LegalList,
  LegalToc,
} from "@/components/legal";
import { APP_URL, LegalValue, OPERATOR } from "@/components/legal/legal-value";
import { ContactBy } from "@/app/legal/contact-by";
import { InlineLink } from "@/components/shared/inline-link";

const SECTIONS = [
  { id: "information-we-collect", label: "1. Information We Collect" },
  { id: "browser-extension", label: "2. Browser Extension" },
  { id: "how-we-use-information", label: "3. How We Use Your Information" },
  { id: "third-party-providers", label: "4. Third-Party Service Providers" },
  { id: "data-storage-security", label: "5. Data Storage and Security" },
  { id: "data-retention", label: "6. Data Retention" },
  { id: "your-rights", label: "7. Your Rights" },
  { id: "cookies", label: "8. Cookies" },
  { id: "gdpr", label: "9. GDPR (EEA Residents)" },
  { id: "ccpa", label: "10. CCPA/CPRA (California Residents)" },
  { id: "childrens-privacy", label: "11. Children's Privacy" },
  { id: "modmail", label: "12. Support Messages (ModMail)" },
  {
    id: "after-deletion",
    label: "13. What We Keep After You Delete Your Account",
  },
  { id: "changes-to-policy", label: "14. Changes to This Policy" },
  { id: "contact", label: "15. Contact" },
];

export default async function PrivacyPage() {
  // Every window in section 6 is rendered from the setting the cleanup pass
  // actually reads (lib/database/cleanup.ts), never from a literal typed into
  // this page. These are runtime-tier settings an operator can change from
  // Admin -> Settings, so a hardcoded "90 days" here is a promise the running
  // deployment may already be breaking.
  //
  // String-valued keys are read apart from the number-valued ones: one
  // getSettings call mixing the two widens every field to `string | number`
  // and the date below stops typechecking. Both read the same cached snapshot.
  const {
    CLEANUP_API_USAGE_RETENTION_DAYS: apiUsageDays,
    AI_CHAT_HISTORY_DAYS: aiChatDays,
    CLEANUP_REVOKED_API_KEYS_RETENTION_DAYS: revokedKeyDays,
    CLEANUP_DATA_REQUESTS_RETENTION_DAYS: dataRequestDays,
    CLEANUP_SECURITY_ALERTS_RETENTION_DAYS: securityAlertDays,
    CLEANUP_SCAN_FINDING_FEEDBACK_RETENTION_DAYS: feedbackDays,
    CLEANUP_USER_NOTIFICATIONS_RETENTION_DAYS: notificationDays,
    CLEANUP_EMAIL_LOG_RETENTION_DAYS: emailLogDays,
    CLEANUP_ADMIN_USER_NOTES_RETENTION_DAYS: adminNoteDays,
    CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS: auditLogDays,
    CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS: systemEventDays,
    CLEANUP_SYSTEM_ERROR_LOGS_RETENTION_DAYS: errorLogDays,
    REFERRAL_ATTRIBUTION_DAYS: referralCookieDays,
  } = await getSettings([
    "CLEANUP_API_USAGE_RETENTION_DAYS",
    "AI_CHAT_HISTORY_DAYS",
    "CLEANUP_REVOKED_API_KEYS_RETENTION_DAYS",
    "CLEANUP_DATA_REQUESTS_RETENTION_DAYS",
    "CLEANUP_SECURITY_ALERTS_RETENTION_DAYS",
    "CLEANUP_SCAN_FINDING_FEEDBACK_RETENTION_DAYS",
    "CLEANUP_USER_NOTIFICATIONS_RETENTION_DAYS",
    "CLEANUP_EMAIL_LOG_RETENTION_DAYS",
    "CLEANUP_ADMIN_USER_NOTES_RETENTION_DAYS",
    "CLEANUP_ADMIN_AUDIT_LOG_RETENTION_DAYS",
    "CLEANUP_SYSTEM_EVENTS_RETENTION_DAYS",
    "CLEANUP_SYSTEM_ERROR_LOGS_RETENTION_DAYS",
    "REFERRAL_ATTRIBUTION_DAYS",
  ] as const);
  const { postalAddress } = OPERATOR;
  const legalEmail = await ownEmail("LEGAL_EMAIL");
  const legalContact = (
    <ContactBy address={legalEmail}>our legal team</ContactBy>
  );
  const rightsContact = (
    <>
      {legalEmail ? "email" : "contact"} us {legalContact}
    </>
  );
  return (
    <DocsBody page="legal-privacy" as="article" className="space-y-8">
      <LegalPageHeader
        title="Privacy Policy"
        lastUpdated={CONFIG_PRIVACY_UPDATED_AT}
        type="privacy"
      />

      <LegalChangeNote
        effectiveDate={CONFIG_PRIVACY_UPDATED_AT}
        items={[
          ...(OPERATOR.name
            ? [
                <>
                  VulnRadar is operated by{" "}
                  <LegalValue>{OPERATOR.name}</LegalValue>, which is now named
                  as the company responsible for your data.
                </>,
              ]
            : []),
          <>
            New section 13 explains what is kept after you delete your account
            and why, including the records Stripe keeps.
          </>,
          <>
            Gravatar: we send a hash of your email address to Gravatar when you
            sign up with a password.
          </>,
          <>Cloudflare is listed as a proxy and subprocessor.</>,
          <>
            Scan history is kept until you delete it or your account, unless a
            retention period is set for your plan.
          </>,
          <>
            Billing name and address: collected through Stripe when you
            subscribe, start a trial or buy credits. Stripe keeps it with your
            payment records, and {APP_NAME} keeps no copy.
          </>,
          <>
            New: the{" "}
            <InlineLink href="/legal/refunds">Refund Policy</InlineLink> and a
            rewritten <InlineLink href="/legal/dmca">DMCA Policy</InlineLink>.
          </>,
        ]}
      />

      <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
        This Privacy Policy describes how {APP_NAME} (&quot;we&quot;,
        &quot;us&quot;, &quot;our&quot;) collects, uses, and protects your
        personal information when you use our Service at {APP_URL}.{" "}
        {OPERATOR.legalPartyAtStart} controls the personal data this policy
        describes, and is the party that answers for it.
      </p>

      <LegalToc items={SECTIONS} />

      <LegalSection
        id="information-we-collect"
        title="1. Information We Collect"
      >
        <p className="font-medium text-foreground">Account Information</p>
        <LegalList
          items={[
            <>
              <strong>Name</strong>: provided at registration.
            </>,
            <>
              <strong>Email address</strong>: used for account identification
              and login.
            </>,
            <>
              <strong>Password</strong>: stored as a salted, cryptographically
              hashed value using scrypt.
            </>,
            <>
              <strong>Two-factor authentication data</strong>: if enabled, your
              TOTP secret, encrypted, and your backup recovery codes, hashed the
              same way as your password (one-way, so we cannot recover a lost
              backup code any more than we can recover a lost password).
            </>,
            <>
              <strong>Google sign-in profile</strong>: version 4.0 removed
              Google sign-in and deleted the Google ID, email address, name and
              photo address it had stored.
            </>,
          ]}
        />

        <p className="font-medium text-foreground mt-4">Usage Data</p>
        <LegalList
          items={[
            <>
              <strong>Scan history</strong>: URLs you scan, scan results, and
              timestamps. If you assign a scan (or an API key, webhook, or
              scheduled scan) to a team, co-members of that team whose role
              grants read access can view it, and co-members whose role grants
              write access can modify or delete it. Each team&apos;s{" "}
              <InlineLink href="/teams">Members page</InlineLink> shows exactly
              what each role can do.
            </>,
            <>
              <strong>API usage</strong>: timestamps of API requests made with
              your API keys.
            </>,
            <>
              <strong>Session data</strong>: session tokens stored as HTTP-only
              cookies.
            </>,
            <>
              <strong>IP address and browser user agent</strong>: recorded
              against each sign-in session (so you can see and revoke your own
              sessions from{" "}
              <InlineLink href="/profile?tab=security">
                Profile &gt; Security
              </InlineLink>
              ), against a device you mark as trusted, and against a security
              alert or an administrative action when one is raised. They are not
              used to profile you or build an advertising audience.
            </>,
            <>
              <strong>AI chat messages</strong>: if you use the AI assistant,
              your messages and its replies are stored so the conversation can
              continue across page loads. The assistant can look up your own
              account to answer you: your recent scans and their findings, your
              plan and today&apos;s scan quota, your scan totals, the name,
              prefix and state of your API keys (never the key itself), and your
              verified domains. It does not look up anyone else&apos;s account,
              and it does not do it while a staff member is signed in as you.
              For each reply we also keep a record of which tools it called, how
              long each took and how it ended, not what they returned. That
              record is deleted with the conversation (see Section 6) and is in
              your data export.
            </>,
          ]}
        />

        <p className="font-medium text-foreground mt-4">
          Data We Do NOT Collect
        </p>
        <LegalList
          items={[
            "We do not use analytics, tracking pixels, or third-party advertising cookies.",
            "We do not sell, rent, or share your personal information for marketing purposes.",
            <>
              We do not collect data about websites you scan beyond what is
              necessary for the scan report. Producing that report does send the
              URL or hostname you scanned to the threat-intelligence and
              vulnerability-database services listed in Section 4, and the
              optional live browser viewer and browser-based authenticated login
              route that one scan through a third-party remote-browser provider.
              Nothing beyond the scan itself is shared.
            </>,
            <>
              Login credentials you provide for an authenticated scan are used
              only in memory for that single scan and are never written to our
              database or logs.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection id="browser-extension" title="2. Browser Extension">
        <p>
          The VulnRadar browser extension (Chrome and Firefox) connects to your
          {" " + APP_NAME} account using an API key you generate and paste into
          the extension&apos;s Options page. It talks to {APP_URL} only (or to
          the instance a self-hosted build points at) and sends nothing to any
          other origin. It has no analytics, telemetry or third-party scripts,
          and it does not run in private windows.
        </p>
        <p>
          Nothing about a page is sent until you agree, once, to the scanning
          rules: only scan sites you own or have permission to test, the
          responsibility is yours, and you accept these policies. Your agreement
          (its version and time) is stored on your device and not sent to us.
        </p>
        <p className="font-medium text-foreground mt-4">
          What the extension sends to our servers
        </p>
        <LegalList
          items={[
            <>
              <strong>Your API key</strong>, as a Bearer token, to authenticate
              you. Besides that, the extension checks your key and account when
              the browser starts and whenever its popup or Options page opens,
              asks for the site&apos;s version, fetches your scan history,
              follows a running scan and downloads a report you export. None of
              those sends a page address.
            </>,
            <>
              <strong>The address of a page you scan yourself</strong> (the
              popup, a rescan, the right-click &quot;Scan this link&quot; menu
              item, or the on-page card&apos;s &quot;Scan this site&quot;
              button), without the part after <code>#</code> and without any
              user name and password in it. The scan is saved to your account
              history like any other scan.
            </>,
            <>
              <strong>Site Alerts</strong> (on by default): for each public page
              you open, at most once every 45 seconds per site, its hostname and
              its address{" "}
              <strong>without the query string or the part after #</strong>. A
              path with a secret in it (a long token, a UUID or a JWT as one
              segment, as in a password-reset or sign-in link) is cut to the
              site&apos;s root. The lookup only reads existing scans: it does
              not start a scan and we do not store the address. The site name
              and the address without its query string are kept on your device
              for a short time so the card can come back.
            </>,
            <>
              <strong>Auto-scan</strong> (off by default): the page address
              without the part after <code>#</code>. It skips the major search
              engines (so searches you make there are not sent), the local names
              listed below, and any address with a token, code, key, secret,
              signature, OTP, reset or session in its query string or a secret
              in its path. It never runs active probing or the port sweep, and
              it runs at most once per site per cooldown (6 hours unless you
              change it).
            </>,
          ]}
        />
        <p>
          Site Alerts and auto-scan never send anything for localhost, an IP
          address, or a name ending in <code>.localhost</code>,{" "}
          <code>.local</code>, <code>.internal</code>, <code>.lan</code>,{" "}
          <code>.test</code> or <code>.home.arpa</code>, or with no dot at all.
          Another internal name with a dot, such as wiki.company.com, is treated
          like any public site, so mute it from its card or turn Site Alerts off
          if you do not want it looked up. Turning off both Site Alerts switches
          stops those lookups everywhere.
        </p>
        <p>
          Every scan the extension starts is sent as private, so its findings
          are not published on the site&apos;s public page, whatever your
          account&apos;s default is. The extension cannot publish a scan; you do
          that on the website.
        </p>
        <p className="font-medium text-foreground mt-4">
          Data categories the extension declares to Firefox
        </p>
        <p>
          Firefox asks every extension to declare what kinds of data it
          collects. Ours declares four, and they are the same four described
          above, in plain words:
        </p>
        <LegalList
          items={[
            <>
              <strong>Browsing activity</strong>: the pages Site Alerts looks up
              and auto-scan scans.
            </>,
            <>
              <strong>Authentication information</strong>: your API key.
            </>,
            <>
              <strong>Website content</strong>: the links you right-click to
              scan.
            </>,
            <>
              <strong>Search terms</strong>: the address of a search results
              page, when you scan one yourself. Site Alerts drops the query
              string and auto-scan skips the major search engines, so neither
              sends your searches.
            </>,
          ]}
        />
        <p className="font-medium text-foreground mt-4">
          What the extension does NOT do
        </p>
        <LegalList
          items={[
            "It does not read, copy, or send the content of the pages you visit (text, images, forms, or scripts), or their titles, or your cookies.",
            "It checks, on your device only, whether a page has a cookie that looks like a sign-in, so the scan prompt can mention that a signed-in page may look different to the scanner. That check is never sent anywhere.",
            "It does not monitor clicks, keystrokes, mouse movement, or scrolling on any page.",
            "It does not run any code it fetches at runtime; everything it executes ships inside the extension package you installed from the Chrome Web Store or Firefox Add-ons.",
          ]}
        />
        <p className="font-medium text-foreground mt-4">
          What is stored on your device
        </p>
        <p>
          The extension keeps the following in the browser&apos;s own extension
          storage (
          <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
            browser.storage.local
          </code>
          ), on your device only, not synced across devices and not encrypted:
          your API key with your account email, name, user id, plan, role,
          two-factor state and avatar address; your settings, including allow
          and block lists, muted and snoozed sites; your agreement to the
          scanning rules; your recent scan history and last results (addresses
          and findings), and a scan in progress; rate-limit figures and
          auto-scan times; and the sites Site Alerts looked up, with their
          cached results.
        </p>
        <p>
          Options, Privacy, &quot;Clear cache&quot; removes all of it. Signing
          out removes the key, your account details and the scan data, and keeps
          your settings. Uninstalling the extension deletes everything. None of
          this touches the account or scan history stored on our servers,
          covered under Section 1 above and deleted the same way whether or not
          you ever installed the extension.
        </p>
        <p>
          This describes version 0.3.0 and later. Earlier versions filter less:
          Site Alerts can send a page path as it is, even when it holds a token,
          a scan you start yourself sends the whole address including the part
          after <code>#</code> and any user name and password, and the oldest
          versions also look up pages in private windows and on local addresses.
          Update the extension from its store to get the behaviour described
          here.
        </p>
      </LegalSection>

      <LegalSection
        id="how-we-use-information"
        title="3. How We Use Your Information"
      >
        <LegalList
          items={[
            "To provide, maintain, and improve the Service.",
            "To authenticate your identity and manage your sessions.",
            "To enforce our Terms of Service and prevent abuse.",
            "To respond to data export requests when you initiate them.",
            "To send transactional emails (password resets, account notifications, team invitations).",
            <>
              <strong>To improve the AI assistant</strong>: when you use{" "}
              {APP_NAME}&apos;s own AI (not a provider key you connected
              yourself), staff may review conversation transcripts and use them
              to fix bad responses, tune the assistant&apos;s prompts, and,
              where we do so, to train or fine-tune the underlying AI models.
              The chat assistant always runs on the key the operator configured,
              never on a provider account you connected. Your own connected
              provider account (Profile &gt; AI settings) is used only for scan
              verification, scan summaries and repo code review: those requests
              go directly to the provider you chose and are not reviewed or used
              by us.
            </>,
            <>
              <strong>To provide account support</strong>: an admin responding
              to a support request can temporarily sign in as your account
              (impersonation) to reproduce or fix the issue you reported. This
              requires the admin&apos;s own password, is logged to the admin
              audit trail, ends automatically after one hour, and shows a
              persistent on-screen banner in your account for as long as it is
              active.
            </>,
          ]}
        />
        <p className="mt-2">
          <strong className="text-foreground">Benchmarks and reminders:</strong>{" "}
          the comparison on a scan result (&quot;lower risk than most sites
          scanned here&quot;) is worked out from danger scores alone, one per
          site, across every account. It is not shown at all until at least{" "}
          {BENCHMARK_MIN_HOSTS} sites count, and it never names, counts or links
          any other site. We send at most one reminder to watch a site, ever,
          and one note after each long absence. You can switch them off under
          Notifications or from the link in the email.
        </p>
      </LegalSection>

      <LegalSection
        id="third-party-providers"
        title="4. Third-Party Service Providers"
      >
        <p>
          We may share your information with service providers who help us
          operate the Service. These providers only have access to your data as
          necessary to perform their functions:
        </p>
        <LegalList
          items={[
            <>
              <strong>Payment Processing (Stripe)</strong>: If you subscribe to
              a paid plan, Stripe processes your payment. We do not store credit
              card numbers. When you subscribe, start a trial or buy credits, we
              collect your billing name and address through our payment
              processor, Stripe, which stores it with your payment details so it
              appears on your invoices and receipts; {APP_NAME} does not keep
              its own copy.
            </>,
            <>
              <strong>Email Service (SMTP Provider)</strong>: We use an email
              service for transactional emails. Only your email and name are
              shared.
            </>,
            <>
              <strong>Discord OAuth (Optional)</strong>: If you sign in with
              Discord, we receive basic account information. If you turn on
              Discord roles, we store that choice and the IDs of the roles we
              gave you; we remove those roles when you turn it off, unlink
              Discord or delete your account, and may keep your Discord ID for
              up to 7 days to finish removing them.
            </>,
            <>
              <strong>GitHub OAuth (Optional)</strong>: If you sign in with
              GitHub, we receive basic account information (email address and
              profile). If you additionally connect a GitHub account for
              repo-based AI code review, we store your GitHub username, user ID,
              granted OAuth scopes, and an encrypted copy of the access token.
              GitHub&apos;s OAuth apps have no read-only scope for private
              repositories, so the token is technically capable of read/write
              access to whatever repos you authorize, even though the feature
              itself only reads the files you select, with one exception: when
              you choose to create a GitHub issue from a scan, we use the token
              to write that issue to the repository you pick.
            </>,
            <>
              <strong>Cloudflare (proxy and CDN)</strong>: traffic to the
              Service passes through Cloudflare, which acts as a proxy and a
              subprocessor. It handles the requests you make, including your IP
              address and the pages you ask for, in order to deliver the Service
              and filter abusive traffic.
            </>,
            <>
              <strong>Cloudflare Turnstile (CAPTCHA)</strong>: Cloudflare may
              collect limited device data to prevent abuse.
            </>,
            <>
              <strong>Gravatar</strong>: when you sign up with an email and
              password, our server sends an MD5 hash of your email address to
              Gravatar (gravatar.com) to check whether you have a Gravatar
              profile picture. If you do, we save its address as your avatar,
              and your browser then loads the image from Gravatar whenever your
              avatar is shown. Gravatar receives the hash, and your IP address
              when your browser fetches the image. No other account details are
              sent.
            </>,
            <>
              <strong>Threat reputation lookups</strong>: a scan checks the
              target against public abuse feeds, which means the URL or its
              hostname leaves our infrastructure. Google Web Risk receives the
              full URL and URLhaus (abuse.ch) receives the hostname, both only
              when the operator has configured a key for them. Quad9 receives
              the hostname on every scan: it is a public security DNS resolver
              that needs no key, so the lookup is a plain DNS query and cannot
              be turned off by leaving a key unset. None of these receive your
              account, your email, or anything else about you.
            </>,
            <>
              <strong>Scam check</strong>: a scan, and the link box on the Link
              Checker page, ask the public registry when the site&apos;s domain
              was registered. The registry receives only the domain name. When
              you paste a link into the box, our server opens it and follows its
              redirects, then runs the threat reputation lookups above on the
              first and last address, without anything after a question mark.
              Those lookups also send the hostname to Cloudflare&apos;s public
              DNS resolver. We do not store the link. To limit abuse, we keep a
              short-lived count of checks by IP address and by site.
            </>,
            <>
              <strong>Scam reports</strong>: you can report a link as a scam, or
              tell us that a site we warned about is not one, without an
              account. We store the link without anything after a question mark,
              the type of scam you picked, your note if you write one, and the
              date. We do not ask for your name or email, and we do not store
              your IP address or your account with the report; a short-lived
              count of reports by IP address limits abuse. If you are signed in
              and have verified the site&apos;s domain, the report says that it
              came from the site&apos;s owner. Only our staff see reports, and
              they are deleted after 180 days. When our staff confirm a scam or
              clear a site, we keep that decision with the link or site name and
              the date.
            </>,
            <>
              <strong>Vulnerability databases (OSV.dev and the NVD)</strong>:
              when a scan fingerprints a server, framework, or library version,
              that component name and version is sent to OSV.dev and the NVD
              REST API to correlate it with known CVEs. Names and version
              numbers only: neither receives the URL you scanned or anything
              about your account.
            </>,
            <>
              <strong>Remote Browser Sessions (Browserbase, Optional)</strong>:
              Used when you open the live scan viewer or when authenticated
              scanning uses browser-based login. Browserbase runs a short-lived
              (a few minutes) remote browser session to do this and may record
              video and network logs of that session under its own retention
              policy. The URL you are scanning, and for browser-based login the
              login page itself, is sent to Browserbase to open the session.
              Only used if the operator has Browserbase configured.
            </>,
            <>
              <strong>
                AI Chat Assistant &amp; Scan Verification (Optional)
              </strong>
              : If enabled, messages you send to the AI assistant, scan findings
              submitted for AI verification, and, if you use the GitHub repo AI
              code review feature, the source files you select from a connected
              repo, are forwarded to a configured AI provider (for example
              OpenAI, Anthropic, or a self-hosted model, depending on how the
              operator has configured it) to generate a response. You can also
              connect your own AI provider account from Profile &gt; AI
              settings, in which case scan verification, scan summaries and repo
              code review go directly to the provider you choose using your own
              API key instead. The chat assistant is not one of those: it always
              uses the operator&apos;s key.
            </>,
          ]}
        />
        <p className="mt-3">
          <strong className="text-foreground">Self-Hosted Database</strong>: Our
          database is self-hosted and managed directly by us.
        </p>
      </LegalSection>

      <LegalSection
        id="data-storage-security"
        title="5. Data Storage and Security"
      >
        <p>
          Your data is stored in a PostgreSQL database hosted on our own
          infrastructure. Passwords are hashed using scrypt with random salts.
          Session tokens are cryptographically random values, and the database
          keeps only a SHA-256 hash of each one, so a copy of the sessions table
          cannot be used to sign in as anyone. API keys you generate are kept
          only as a one-way SHA-256 digest, so the raw key is shown to you once,
          at creation, and cannot be shown again.
        </p>
        <p className="mt-2">
          <strong className="text-foreground">Security Disclaimer:</strong>{" "}
          While we implement industry-standard security measures, no method of
          transmission over the Internet is completely secure.
        </p>
        <p className="mt-2 text-xs">
          Implementation detail for the curious: see the{" "}
          <InlineLink href="/docs/architecture#auth">
            Authentication section
          </InlineLink>{" "}
          of the architecture docs.
        </p>
      </LegalSection>

      <LegalSection id="data-retention" title="6. Data Retention">
        <LegalList
          items={[
            <>
              <strong>Scan history:</strong> kept until you delete it or delete
              your account, unless a retention period is set for your plan. The
              period for each plan is an administrator setting, and where one is
              set, a cleanup job deletes scans older than it. Deleting your
              account deletes your scan history immediately.
            </>,
            <>
              <strong>API usage logs:</strong> {apiUsageDays} days, then
              automatically deleted.
            </>,
            <>
              <strong>AI chat history:</strong> {aiChatDays} days, then
              automatically deleted. Deleting your account deletes it
              immediately rather than waiting for that window.
            </>,
            <>
              <strong>Expired sessions:</strong> removed by an automatic cleanup
              pass that runs every few minutes, and again on every server start;
              an expired session stops working immediately regardless of when
              the row is actually deleted.
            </>,
            <>
              <strong>Revoked API keys:</strong> {revokedKeyDays} days after
              revocation, then automatically deleted.
            </>,
            <>
              <strong>Data export requests:</strong> {dataRequestDays} days,
              then automatically deleted.
            </>,
            <>
              <strong>Billing and invoice history:</strong> kept for as long as
              your account exists and deleted when you delete your account. A
              record of each payment is kept after that for accounting, in
              anonymised form: the amount, currency, dates, plan and the Stripe
              ids of the customer, subscription, invoice and payment, with no
              name, no email and no link to your account. See{" "}
              <InlineLink href="#after-deletion">section 13</InlineLink> for
              what is kept after deletion.
            </>,
            <>
              <strong>Referral program:</strong> if you join, we keep your
              referral code and, for each day, a count of how many times your
              link was opened. The count is a number and nothing else: nothing
              about who opened the link is stored. Each account created with a
              referral code adds one record holding keyed hashes of that
              account&apos;s email address (in a normalised form, so plus-tags
              and Gmail dots count as one address) and of the network it signed
              up from (the first three parts of an IPv4 address, or the first 48
              bits of an IPv6 one), and, once it pays, a keyed hash of the
              card&apos;s fingerprint as Stripe reports it. The hashes are keyed
              with a server secret, so the table on its own reveals no address,
              network or card. Your code and its daily counts go when you delete
              your account. The records stay after either account is deleted,
              with the link to the account removed, because they are what stops
              one person being rewarded twice. The person who referred you never
              sees who you are.
            </>,
            <>
              <strong>Free trials:</strong> if you start a free trial, we keep a
              record of it: the plan, its dates and how it ended, with keyed
              hashes of your email address (normalised the same way) and of your
              card&apos;s fingerprint as Stripe reports it. The card itself is
              never stored here. The hashes are keyed with a server secret, so
              the record on its own reveals no address or card. It stays after
              you delete your account, with the link to the account removed,
              because it is what limits each person to one free trial.
            </>,
            <>
              <strong>Security alerts:</strong> {securityAlertDays} days, then
              automatically deleted; deleting your account deletes them
              immediately.
            </>,
            <>
              <strong>Finding feedback:</strong> if you mark a finding confirmed
              or not applicable, that verdict and any notes you add are kept for{" "}
              {feedbackDays} days, then automatically deleted. A false positive
              you mark, and any verdict set automatically by AI verification, is
              kept until you change it or delete your account, because a false
              positive you marked is what keeps that finding hidden. Deleting
              your account deletes every entry immediately rather than waiting
              for that window, because each one carries the URL you scanned and
              whatever you typed into the notes field.
            </>,
            <>
              <strong>In-app notifications:</strong> the notification-bell feed
              (e.g. &quot;your scheduled scan finished&quot;) is kept for{" "}
              {notificationDays} days, then automatically deleted; deleting your
              account deletes them immediately.
            </>,
            <>
              <strong>Email delivery logs:</strong> a record that an email was
              attempted (recipient address, subject line, delivery status, and a
              redacted preview of the content, with links, codes, and tokens
              stripped out) is kept for {emailLogDays} days for deliverability
              troubleshooting, then automatically deleted. This table has no
              account column and is keyed only by the recipient address, so
              deleting your account purges it by that address instead, and the
              rows go at the same time as everything else.
            </>,
            <>
              <strong>Admin notes:</strong> {adminNoteDays} days, then
              automatically deleted.
            </>,
            <>
              <strong>Admin audit log:</strong> entries recording what a staff
              member did to an account move from the active table to a
              permanent, indefinite compliance archive after {auditLogDays}{" "}
              days, rather than being deleted, so the platform keeps a lasting
              record of what administrative action was taken and by whom. If you
              delete your account, any entries still in the active table that
              reference you as the target of an admin action are de-identified
              (the link to your account is removed, the record of what happened
              is kept). Entries already moved to the archive before you delete
              your account keep their original data, since the archive exists
              specifically as an immutable historical record. If you are a staff
              member and your account is deleted, what you did as staff stays in
              the log under the name &quot;Former staff member&quot;, with no
              name, address or id.
            </>,
            <>
              <strong>Audit log, system events:</strong> the log also records
              what the platform itself did, such as a worker failing, a payment
              failing, an account being locked out or an API key changing.
              Routine events are kept {systemEventDays} days, and warnings and
              critical events {auditLogDays} days, then deleted. These are not
              archived. The ones about your own account (a lockout, a payment
              failure, a plan or key change, a schedule switched off, a domain
              downgraded) are in your data export by name and time only.
            </>,
            <>
              <strong>System error logs:</strong> when a server-side error
              occurs, the diagnostic message is captured for troubleshooting
              with secrets and email addresses automatically redacted before
              storage. These logs are visible only to administrators and are
              kept for {errorLogDays} days, then automatically deleted.
            </>,
          ]}
        />
        <p className="mt-4">
          <strong className="text-foreground">Backups:</strong> deleting your
          account removes your data from the live database at once. Encrypted
          database backups keep a copy of it until they are pruned. On the
          server, scheduled backups are kept 14 days by default (
          <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
            BACKUP_RETENTION_DAYS
          </code>
          ) and the backups taken before a database upgrade 90 days (
          <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
            MIGRATION_BACKUP_RETENTION_DAYS
          </code>
          ). A copy sent to off-site backup storage follows the retention set
          for that storage under Admin, Backups, which can be longer, and the
          newest copy there is kept until a newer one replaces it. A backup is
          only ever restored whole, after an outage, and never to bring back one
          account, so a deleted account stays deleted. If you run your own copy
          of {APP_NAME}, every one of these is yours to set.
        </p>
      </LegalSection>

      <LegalSection id="your-rights" title="7. Your Rights">
        <p>You have the right to:</p>
        <LegalList
          items={[
            <>
              <strong>Access your data</strong>: Request a full export from your
              profile page.
            </>,
            <>
              <strong>Correct your data</strong>: Update your name, email, or
              password from your profile page.
            </>,
            <>
              <strong>Delete your data</strong>: Permanently delete your account
              from your profile page.
            </>,
            <>
              <strong>Export your data</strong>: Download a JSON file via the
              data export feature.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection id="cookies" title="8. Cookies">
        <p>
          Every cookie we set is strictly functional: none are used for
          advertising, tracking, or third-party analytics, so none of them
          require your consent.
        </p>
        <p className="font-medium text-foreground mt-4">
          HTTP-only (not readable by page scripts)
        </p>
        <LegalList
          items={[
            <>
              <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
                __Host-vulnradar_session
              </code>
              : maintains your login state. The __Host- prefix means your
              browser accepts it only from this exact site, never from another
              subdomain. A self-hosted install running without HTTPS drops the
              prefix, because a browser accepts it only over HTTPS.
            </>,
            <>
              <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
                vulnradar_2fa_pending
              </code>
              : short-lived, set only mid-login while a two-factor code is being
              verified.
            </>,
            <>
              <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
                vulnradar_device_trusted
              </code>
              : remembers a device you marked as trusted so you are not asked
              for a two-factor code on it again.
            </>,
            <>
              <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
                vulnradar_step_up
              </code>
              : short-lived (10 minutes), set when an account that has no
              password confirms a security change with a code from its email.
            </>,
            <>
              <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
                __Host-vr_oauth_nonce
              </code>{" "}
              /{" "}
              <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
                __Host-vr_discord_nonce
              </code>
              : short-lived, set while an OAuth sign-in (GitHub or Discord) is
              in progress to protect the flow against CSRF. Like the session
              cookie, they have no prefix without HTTPS.
            </>,
            <>
              <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
                oauth_pending_login
              </code>{" "}
              /{" "}
              <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
                discord_pending_login
              </code>
              : short-lived (5 minutes), set only mid-login if you sign in with
              an OAuth provider and two-factor authentication is required to
              finish.
            </>,
            <>
              <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
                __Host-vr_ref
              </code>
              : set only when you open someone&apos;s referral link. It holds
              that referral code and nothing else, so the discount the link
              offers still applies if you sign up a few days later. It lasts{" "}
              {referralCookieDays} days and is removed when you create an
              account. Without HTTPS it is called{" "}
              <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
                vr_ref
              </code>
              .
            </>,
            <>
              Staff-only, when applicable:{" "}
              <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
                __Host-staff_oidc_nonce
              </code>{" "}
              (staff single sign-on) and{" "}
              <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
                __Host-imp_return_session
              </code>{" "}
              (lets an administrator return to their own session after a logged,
              time-limited impersonation; without HTTPS it has no prefix
              either).
            </>,
          ]}
        />
        <p className="font-medium text-foreground mt-4">
          Preference cookies (not HTTP-only, no personal data)
        </p>
        <LegalList
          items={[
            <>
              <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
                vulnradar_last_seen_version
              </code>
              : remembers the last app version you saw so the &quot;what&apos;s
              new&quot; notification does not reappear.
            </>,
            <>
              <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
                post_verify_redirect
              </code>
              : holds the page on this site you were heading to when you signed
              up, so verifying your email can take you back there. It is only
              sent to the email verification page and lasts as long as the
              verification link.
            </>,
            "A per-notification dismissal cookie so a banner or announcement you closed does not reappear.",
            <>
              <code className="text-xs bg-muted px-1.5 py-0.5 rounded-md">
                vr_plan_change_dismissed
              </code>
              : remembers that you closed the notice about upcoming plan
              changes, so it does not reappear. It holds only the date the
              changes apply and lasts one year.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection id="gdpr" title="9. Your Rights Under GDPR (EEA Residents)">
        <p>
          If you are in the European Economic Area, you have these rights under
          GDPR:
        </p>
        <LegalList
          items={[
            <>
              <strong>Right of Access (Article 15)</strong> - Request a copy of
              your personal data.
            </>,
            <>
              <strong>Right to Rectification (Article 16)</strong> - Request
              correction of inaccurate data.
            </>,
            <>
              <strong>Right to Erasure (Article 17)</strong> - Request deletion
              of your data.
            </>,
            <>
              <strong>Right to Restriction (Article 18)</strong> - Request we
              restrict processing.
            </>,
            <>
              <strong>Right to Data Portability (Article 20)</strong> - Request
              data in machine-readable format.
            </>,
            <>
              <strong>Right to Object (Article 21)</strong> - Object to
              processing of your data.
            </>,
          ]}
        />
        <p className="mt-3">
          <strong className="text-foreground">
            How to exercise your rights:
          </strong>{" "}
          Use your{" "}
          <InlineLink href="/profile?tab=data">Profile settings</InlineLink> or{" "}
          {rightsContact}.
        </p>
      </LegalSection>

      <LegalSection
        id="ccpa"
        title="10. Your Rights Under CCPA/CPRA (California Residents)"
      >
        <p>California residents have these rights:</p>
        <LegalList
          items={[
            <>
              <strong>Right to Know</strong> - Request information about data we
              collect.
            </>,
            <>
              <strong>Right to Delete</strong> - Request deletion of your
              personal information.
            </>,
            <>
              <strong>Right to Correct</strong> - Request correction of
              inaccurate data.
            </>,
            <>
              <strong>Right to Opt-Out</strong> - We do not sell or share your
              personal information.
            </>,
            <>
              <strong>Right to Non-Discrimination</strong> - We will not
              discriminate for exercising rights.
            </>,
          ]}
        />
        <p className="mt-3">
          <strong className="text-foreground">
            Do Not Sell My Personal Information:
          </strong>{" "}
          We do not sell your personal information or share it for cross-context
          behavioral advertising.
        </p>
      </LegalSection>

      <LegalSection id="childrens-privacy" title="11. Children's Privacy">
        <p>
          The Service is intended for users 13 years of age and older. We do not
          knowingly collect personal information from children under 13. If we
          learn we have collected such information, we will delete it as quickly
          as possible.
        </p>
      </LegalSection>

      <LegalSection id="modmail" title="12. Support Messages (ModMail)">
        <p>
          This section applies only if you message {APP_NAME}&apos;s support bot
          on Discord and open a ticket.
        </p>
        <LegalList
          items={[
            <>
              <strong>Where the conversation goes</strong>: it is copied into a
              staff channel on our Discord server. Staff with access to that
              channel read it and may add private notes.
            </>,
            <>
              <strong>What we keep</strong>: when the ticket is closed, the
              channel is deleted and we keep a transcript in our database: your
              Discord user ID and username, the channel name, when the ticket
              was opened and closed, who closed it, and each message&apos;s
              text, time, author ID and name, plus links to attachments. The
              attachment files stay on Discord, so the links may stop working.
              Staff notes are not saved.
            </>,
            <>
              <strong>Blacklist</strong>: if you are blacklisted from the bot,
              we keep your user ID and the reason until the entry is removed.
              Each change is also posted to a staff log channel.
            </>,
            <>
              <strong>Bot logs</strong>: the bot&apos;s server logs can contain
              user IDs and error details. Only a limited number of recent log
              files are kept.
            </>,
            <>
              <strong>Retention</strong>: closed-ticket transcripts are kept
              until you ask for them to be deleted. They do not expire
              automatically.
            </>,
            <>
              <strong>Your access and deletion</strong>: you can read your own
              closed tickets at{" "}
              <InlineLink href="https://modmail.vulnradar.dev">
                modmail.vulnradar.dev
              </InlineLink>{" "}
              and ask there for your data to be deleted. When an administrator
              approves, your tickets, their messages, your sign-ins and your
              account record are removed. The record of your request, the
              administrators&apos; activity log and any blacklist entry remain.
            </>,
            <>
              <strong>Who can see closed tickets</strong>: you, the
              dashboard&apos;s administrators, and those who run the server and
              database.
            </>,
            <>
              <strong>Discord</strong>: Discord also processes these messages
              under its own{" "}
              <InlineLink href="https://discord.com/privacy">
                privacy policy
              </InlineLink>
              , and your direct messages with the bot remain in your Discord
              history.
            </>,
          ]}
        />
      </LegalSection>

      <LegalSection
        id="after-deletion"
        title="13. What We Keep After You Delete Your Account"
      >
        <p>
          When you delete your account, everything tied to it is deleted as
          described in section 6. A payment record is the exception, and it
          exists in two places.
        </p>
        <LegalList
          items={[
            <>
              <strong>Our side:</strong> an anonymised payment record. It holds
              the amount, currency, dates, plan and the Stripe ids of the
              customer, subscription, invoice and payment, with no name, no
              email and no link to your account.
            </>,
            <>
              <strong>Stripe:</strong> we do not delete your customer record at
              Stripe. Stripe, as our payment processor, keeps the payment and
              invoice records, including your name, your email and the billing
              name and address you give at checkout. That is the record tax and
              accounting law requires.
            </>,
          ]}
        />
        <p>
          <strong className="text-foreground">Why:</strong> tax, accounting and
          other legal obligations, resolving disputes and chargebacks,
          preventing fraud, and establishing or defending legal claims.
        </p>
        <p>
          <strong className="text-foreground">How long:</strong> these records
          are kept for as long as the law requires, typically up to 7 years for
          tax and accounting records, and then deleted.
        </p>
      </LegalSection>

      <LegalSection id="changes-to-policy" title="14. Changes to This Policy">
        <p>
          We may update this Privacy Policy at any time. When we make material
          changes, we will notify you by displaying a prominent notice within
          the Service or by sending you an email.
        </p>
      </LegalSection>

      <LegalSection id="contact" title="15. Contact">
        <p>
          For questions about this Privacy Policy, please contact us{" "}
          {legalContact}.{postalAddress}
        </p>
      </LegalSection>
    </DocsBody>
  );
}
