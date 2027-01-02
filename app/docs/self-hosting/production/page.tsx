import type { ReactNode } from "react";
import Link from "next/link";
import { APP_NAME, APP_SLUG } from "@/lib/config/constants";
import { REQUIRED_EVENTS } from "@/lib/billing/stripe-webhook-events";
import { internalPath } from "@/lib/api/api-path";
import { FROZEN } from "@/lib/api/frozen-paths";
import { DocsTocSpy } from "../../docs-toc-spy";
import { DocsBody } from "@/components/docs/docs-body";
import {
  CodeBlock,
  DocsCallout,
  DocsHero,
  DocsNextSteps,
  DocsPrerequisites,
  DocsRelated,
  DocsSection,
  DocsSubSection,
  DocsTable,
  InlineCode,
} from "@/components/docs";

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

/** One troubleshooting row. The fix can hold a link to the section that fixes it. */
type TroubleshootingRow = {
  symptom: string;
  cause: string;
  fix: ReactNode;
};

function SectionLink({
  anchor,
  children,
}: {
  anchor: string;
  children: ReactNode;
}) {
  return (
    <a href={`#${anchor}`} className={LINK}>
      {children}
    </a>
  );
}

const TROUBLESHOOTING_ROWS: TroubleshootingRow[] = [
  {
    symptom: "Too many redirects",
    cause:
      "The proxy does not send X-Forwarded-Proto: https, so the app keeps redirecting to https",
    fix: (
      <>
        Add the header, see <SectionLink anchor="tls">TLS</SectionLink>. With no
        TLS at all, set ALLOW_INSECURE_HTTP=1 in .env, see{" "}
        <Link href="/docs/self-hosting#env" className={LINK}>
          Create .env
        </Link>
        .
      </>
    ),
  },
  {
    symptom: "Everyone is rate limited together",
    cause:
      "The app sees one address for every visitor: X-Forwarded-For is missing, the proxy reaches the app from an address it does not trust, or a second proxy sits in front and TRUSTED_PROXY_CIDR is unset",
    fix: (
      <>
        Send the header, and set TRUSTED_PROXY_CIDR behind a CDN. Both are in{" "}
        <SectionLink anchor="tls">TLS</SectionLink>. If the log or System Health
        names an untrusted address, see{" "}
        <SectionLink anchor="client-ips">client IPs</SectionLink>. If the app
        was started with <InlineCode>next start</InlineCode>, see{" "}
        <SectionLink anchor="start-command">
          Start it with npm start
        </SectionLink>
        .
      </>
    ),
  },
  {
    symptom: "502 from reverse proxy",
    cause: "App not listening on the expected port",
    fix: (
      <>
        Check APP_PORT (default 3000) and{" "}
        <InlineCode>docker compose ps</InlineCode>, then the proxy target in{" "}
        <SectionLink anchor="tls">TLS</SectionLink>.
      </>
    ),
  },
  {
    symptom: "Cannot log in: Please verify your email",
    cause:
      "SMTP was set when the account was created, and the verification mail never arrived",
    fix: (
      <>
        In psql (
        <InlineCode>
          docker compose exec postgres psql -U vulnradar -d vulnradar
        </InlineCode>
        ), run{" "}
        <InlineCode>
          {
            "UPDATE users SET email_verified_at = NOW() WHERE email = '<your-email>'"
          }
        </InlineCode>
        . Then fix or comment out the SMTP lines, see{" "}
        <SectionLink anchor="email">Email (SMTP)</SectionLink>.
      </>
    ),
  },
  {
    symptom: "Login succeeds but 2FA code never arrives",
    cause: "SMTP not configured",
    fix: (
      <>
        Set SMTP_HOST/PORT/USER/PASS/FROM in .env, then{" "}
        <InlineCode>docker compose up -d app</InlineCode>. If you are already
        locked out, clear 2FA from the database, see{" "}
        <Link href="/docs/self-hosting#locked-out" className={LINK}>
          Locked out of your own instance
        </Link>
        . <InlineCode>{internalPath("/auth/2fa/disable")}</InlineCode> needs a
        completed login and cannot help here.
      </>
    ),
  },
  {
    symptom: "Stripe webhook 400s",
    cause: "Wrong signing secret or missing STRIPE_WEBHOOK_SECRET",
    fix: (
      <>
        Re-copy it from the Stripe dashboard into .env, then{" "}
        <InlineCode>docker compose up -d app</InlineCode>. See{" "}
        <SectionLink anchor="stripe">Stripe billing</SectionLink>.
      </>
    ),
  },
];

const CHECKLIST = [
  "TLS only: a reverse proxy terminates it, ALLOW_INSECURE_HTTP is not set, and the app port is reachable only from the proxy",
  "Secrets are random: openssl rand -hex 32 for API_KEY_ENCRYPTION_KEY and POSTGRES_PASSWORD",
  "chmod 600 .env, outside any web root",
  "Require 2FA for staff is on, once every staff account has enrolled",
  "Backups run daily, a copy leaves the host, and one restore has been tested",
  "TRUSTED_PROXY_CIDR lists every proxy in front of the app, and nothing else",
  "A database on another host is reached over TLS, with DATABASE_SSL=true and DATABASE_SSL_REQUIRED=true",
  "SMTP credentials use an app-specific password",
  "Stripe uses restricted keys (only required permissions, including Disputes write)",
  "Discord OAuth redirect URI is HTTPS",
  "CONFIG_BILLING_ENABLED = false if you do not need paid tiers",
  "https://yourdomain.com/.well-known/security.txt is reachable",
  "Cloudflare Turnstile enabled to prevent signup abuse",
  "For a high-security deployment, consider enabling session and/or API key IP binding in Admin, Settings, Authentication (off by default)",
];

export default function ProductionPage() {
  return (
    <DocsBody page="self-hosting-production">
      <DocsTocSpy />
      <DocsHero
        title="Going to production"
        description={`Put a working ${APP_NAME} install behind TLS, turn on the services you use, and close what a public server leaves open.`}
      />

      <DocsRelated
        app={
          <>
            Admin, Settings for the values that apply without a restart, see{" "}
            <Link href="/docs/administration#settings" className={LINK}>
              Administration
            </Link>
          </>
        }
        settings={
          <>
            <InlineCode>NEXT_PUBLIC_APP_URL</InlineCode>,{" "}
            <InlineCode>TRUSTED_PROXY_CIDR</InlineCode>,{" "}
            <InlineCode>SMTP_*</InlineCode>, <InlineCode>STRIPE_*</InlineCode>{" "}
            and <InlineCode>AI_*</InlineCode>, in{" "}
            <Link href="/docs/config#layer-2" className={LINK}>
              Configuration
            </Link>
          </>
        }
      />

      <DocsSection id="before" title="Before you start">
        <DocsPrerequisites
          time="About an hour, most of it waiting for DNS and certificates."
          need={
            <>
              A working install from{" "}
              <Link href="/docs/self-hosting" className={LINK}>
                the install page
              </Link>
              , a domain pointing at the server, and ports 80 and 443 open.
              Every command here runs on the host, in the folder that holds{" "}
              <InlineCode>docker-compose.yml</InlineCode>.
            </>
          }
          costs="Nothing from the product. Your domain, certificate and mail relay may cost."
        />
        <p>
          After any edit to <InlineCode>.env</InlineCode>, apply it with{" "}
          <InlineCode>docker compose up -d app</InlineCode>: restart reuses the
          container&rsquo;s old environment; up -d recreates it with the new
          .env.
        </p>
      </DocsSection>

      <DocsSection id="tls" title="TLS behind a reverse proxy">
        <p>
          {APP_NAME} does not terminate TLS itself. Put a reverse proxy in
          front. Minimal Caddy config:
        </p>
        <CodeBlock
          language="caddyfile"
          code={`scanner.yourdomain.com {
    reverse_proxy localhost:3000
    encode zstd gzip
}`}
        />
        <p>Caddy auto-provisions a Let&apos;s Encrypt certificate.</p>
        <p>The same thing in nginx, which leaves certificates to you:</p>
        <CodeBlock
          language="nginx"
          code={`server {
    listen 443 ssl;
    server_name scanner.yourdomain.com;

    ssl_certificate     /etc/letsencrypt/live/scanner.yourdomain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/scanner.yourdomain.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}`}
        />
        <p>
          Caddy sets the forwarded headers for you. In nginx, each one does a
          job:
        </p>
        <ul>
          <li>
            <InlineCode>Host</InlineCode>: without it the app takes{" "}
            <InlineCode>127.0.0.1:3000</InlineCode> for its own address, so a
            redirect built from the request sends the browser there, and a form
            post fails the CSRF check unless{" "}
            <InlineCode>NEXT_PUBLIC_APP_URL</InlineCode> is exact.
          </li>
          <li>
            <InlineCode>X-Real-IP</InlineCode>: the fallback when{" "}
            <InlineCode>X-Forwarded-For</InlineCode> holds no usable address.
            Without it, that one bad header leaves the visitor with no address
            at all.
          </li>
          <li>
            <InlineCode>X-Forwarded-For</InlineCode>: without it Next.js fills
            in the proxy&rsquo;s own address, so every visitor shares one
            rate-limit bucket and the audit log records nginx.
          </li>
          <li>
            <InlineCode>X-Forwarded-Proto</InlineCode>: without it Next.js
            assumes <InlineCode>http</InlineCode>, the app redirects to https,
            nginx proxies that back, and the browser reports too many redirects.
          </li>
        </ul>
        <p>
          The two symptoms to know are a browser that reports too many
          redirects, and every visitor sharing one rate limit. Both have a row,
          with the fix, under{" "}
          <SectionLink anchor="troubleshooting">Troubleshooting</SectionLink>.
        </p>
        <DocsSubSection
          id="client-ips"
          title="Client IPs behind more than one proxy"
        >
          <p>
            Rate limits, session and API key IP binding, and the audit log all
            read the visitor&rsquo;s address from{" "}
            <InlineCode>X-Forwarded-For</InlineCode>. Left unset, the app takes
            the right-most entry, which is correct with exactly one proxy in
            front of it: the Caddy above appends the visitor&rsquo;s address,
            and a visitor cannot forge the entry their proxy adds last. Put a
            second hop in front, such as a CDN ahead of Caddy, and the
            right-most entry becomes the CDN&rsquo;s edge address instead, so
            every visitor arriving through the same edge shares one rate-limit
            bucket. Set <InlineCode>TRUSTED_PROXY_CIDR</InlineCode> to the
            ranges of every proxy between the internet and the app, and the app
            walks the header from the right, skipping those, and uses the first
            address that is not one of yours.
          </p>
          <CodeBlock
            language="env"
            code={`# .env: your proxies' ranges, comma-separated
TRUSTED_PROXY_CIDR=10.0.0.0/8,172.16.0.0/12,192.168.0.0/16`}
          />
          <p>
            The list also decides whose header is read at all. Unset, that is
            loopback, <InlineCode>172.16.0.0/12</InlineCode> and{" "}
            <InlineCode>192.168.0.0/16</InlineCode>. A proxy that connects from
            anywhere else is ignored, and that includes nginx on the same server
            when it reaches the app over the server&rsquo;s public address, as
            on a Pterodactyl-style panel. The app says so once in its log and
            under System Health in the admin panel, with the address and the
            line to add, such as{" "}
            <InlineCode>TRUSTED_PROXY_CIDR=203.0.113.7/32</InlineCode>.
          </p>
          <p>
            Compare the address with your own server&rsquo;s before you add it.
            Anyone who can reach the app&rsquo;s port can send the header
            themselves and have their address named there, and an address you
            trust can tell the app it is anybody. If you run no proxy, or do not
            recognise it, change nothing and close the port to outsiders.
          </p>
          <p>
            List only ranges you control or your CDN publishes. A range that
            covers the public internet lets a visitor put any address they like
            in the header and have it believed. None of this holds if the app
            was started with a hand-written <InlineCode>next start</InlineCode>:
            see{" "}
            <SectionLink anchor="start-command">
              Start it with npm start
            </SectionLink>
            .
          </p>
        </DocsSubSection>
        <DocsSubSection id="database-tls" title="TLS to the database">
          <p>
            The bundled Postgres talks to the app on the compose network, which
            never leaves the host. A database on another machine, including a
            provider&rsquo;s, has to be reached over TLS. With{" "}
            <InlineCode>DATABASE_SSL=true</InlineCode> the app verifies the
            certificate. When <InlineCode>DATABASE_URL</InlineCode> reaches a
            remote database with neither that nor{" "}
            <InlineCode>sslmode=require</InlineCode>,{" "}
            <InlineCode>verify-ca</InlineCode> or{" "}
            <InlineCode>verify-full</InlineCode> in the URL, the app logs a
            plaintext-database warning at startup and shows it on the admin
            System Health overview. Set{" "}
            <InlineCode>DATABASE_SSL_REQUIRED=true</InlineCode> to make that
            warning a refusal to start in production. A socket, localhost or a
            single-label name such as the compose service{" "}
            <InlineCode>postgres</InlineCode> counts as local. A database on the
            same machine reached through its public address does not, because
            the app cannot tell that address from a remote one: use{" "}
            <InlineCode>localhost</InlineCode> there if the app can reach it.
            The details are in{" "}
            <Link href="/docs/config#database" className={LINK}>
              Configuration, Database
            </Link>
            .
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="email" title="Email (SMTP)">
        <p>
          {APP_NAME} sends password resets, address verification, emailed
          sign-in codes, scan alerts and billing notices through the SMTP relay
          you give it. With none configured it sends nothing, and new accounts
          are verified as they are created. Add the relay to{" "}
          <InlineCode>.env</InlineCode> once you have working credentials:
        </p>
        <CodeBlock
          language="env"
          code={`SMTP_HOST=smtp.yourdomain.com
SMTP_PORT=587
SMTP_USER=<your-relay-user>
SMTP_PASS=<your-relay-password>
SMTP_FROM=<an address on your domain>`}
          title=".env"
        />
        <CodeBlock
          shell="host"
          language="bash"
          code="docker compose up -d app"
          title="Then apply it"
        />
        <DocsCallout
          variant="warning"
          title="Setting SMTP changes sign-up, and can lock you out"
        >
          <p>
            With <InlineCode>SMTP_HOST</InlineCode>,{" "}
            <InlineCode>SMTP_USER</InlineCode> and{" "}
            <InlineCode>SMTP_PASS</InlineCode> set, the app believes it can send
            mail and every new account has to confirm its address before it can
            sign in. Nothing tests those values, so placeholders count: the mail
            never arrives and login refuses the account with &ldquo;Please
            verify your email before logging in.&rdquo; That includes the first
            account, which is your admin. Leave the lines commented out until
            the credentials work. Already locked out? See{" "}
            <SectionLink anchor="troubleshooting">Troubleshooting</SectionLink>.
          </p>
        </DocsCallout>
        <p>
          Check it with a password reset to an address you control. Admin, Email
          logs lists every attempt with the mail server&rsquo;s answer, which
          says the relay accepted or rejected the message, not that it arrived.
          Spam filters read the name the server gives when it greets the relay,
          so if your sending address does not resolve to your app URL&rsquo;s
          host, set <InlineCode>SMTP_EHLO_NAME</InlineCode> as described in{" "}
          <Link href="/docs/config#smtp" className={LINK}>
            Configuration, Email (SMTP)
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="stripe" title="Stripe billing">
        <DocsCallout variant="info">
          Skip this section if{" "}
          <InlineCode>CONFIG_BILLING_ENABLED = false</InlineCode>.
        </DocsCallout>

        <DocsSubSection
          id="stripe-dashboard"
          title="Option A: Stripe dashboard"
        >
          <ol>
            <li>
              In the Stripe dashboard, create a webhook:
              <ul>
                <li>
                  URL:{" "}
                  <InlineCode>
                    https://scanner.yourdomain.com{FROZEN.STRIPE_WEBHOOK}
                  </InlineCode>
                </li>
                <li>
                  Events, rendered from <InlineCode>REQUIRED_EVENTS</InlineCode>{" "}
                  in{" "}
                  <InlineCode>lib/billing/stripe-webhook-events.ts</InlineCode>{" "}
                  rather than restated, because an event the handler acts on but
                  that you did not subscribe to simply never arrives:{" "}
                  {REQUIRED_EVENTS.map((event, i) => (
                    <span key={event}>
                      <InlineCode>{event}</InlineCode>
                      {i < REQUIRED_EVENTS.length - 1 ? ", " : ""}
                    </span>
                  ))}
                </li>
              </ul>
            </li>
            <li>
              Copy the signing secret into{" "}
              <InlineCode>STRIPE_WEBHOOK_SECRET</InlineCode> in{" "}
              <InlineCode>.env</InlineCode>.
            </li>
            <li>
              <InlineCode>docker compose up -d app</InlineCode>. Not{" "}
              <InlineCode>docker compose restart app</InlineCode>, which does
              not reload .env: restart reuses the container&rsquo;s old
              environment; up -d recreates it with the new .env.
            </li>
          </ol>
        </DocsSubSection>

        <DocsSubSection
          id="stripe-endpoint"
          title="Option B: from the admin panel"
        >
          <p>
            Admin &gt; Revenue has a Stripe setup panel until the first webhook
            event arrives. Its <strong>Create webhook endpoint</strong> button
            calls{" "}
            <InlineCode>
              POST {internalPath("/stripe/setup-webhook")}
            </InlineCode>
            , which registers the endpoint in Stripe with the events above. It
            asks for your admin password and a second factor first, because it
            writes to your live Stripe account.
          </p>
          <p>
            It never returns the signing secret, not even on the call that
            creates the endpoint: a secret in a response ends up in browser
            history, proxy logs and terminal scrollback. Read it from Stripe
            instead:
          </p>
          <ol>
            <li>
              In the Stripe dashboard open Developers &gt; Webhooks and select
              the endpoint ending in{" "}
              <InlineCode>{FROZEN.STRIPE_WEBHOOK}</InlineCode>.
            </li>
            <li>
              Reveal its <strong>Signing secret</strong> and copy it into{" "}
              <InlineCode>STRIPE_WEBHOOK_SECRET</InlineCode> in{" "}
              <InlineCode>.env</InlineCode>.
            </li>
            <li>
              <InlineCode>docker compose up -d app</InlineCode>.
            </li>
          </ol>
          <p>
            Once the secret is set the route answers{" "}
            <InlineCode>{`{ success: true, configured: true }`}</InlineCode>{" "}
            without calling Stripe. <strong>Create products and prices</strong>{" "}
            beside it does the same for the plan catalog, behind the same
            confirmation.
          </p>
          <DocsCallout
            variant="info"
            title="When the event list gets backfilled onto a live endpoint"
          >
            <p>
              That route is the only code that compares the endpoint&rsquo;s
              events with the list above and adds what is missing, and it only
              gets that far while <InlineCode>STRIPE_WEBHOOK_SECRET</InlineCode>{" "}
              is still unset. Once the secret is in{" "}
              <InlineCode>.env</InlineCode> it answers{" "}
              <InlineCode>configured: true</InlineCode> without calling Stripe,
              and nothing runs it at boot, so a restart never re-checks
              anything. When a release adds an event to the list, add it to the
              existing endpoint in the Stripe dashboard yourself.
            </p>
          </DocsCallout>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="ai" title="AI providers">
        <p>
          Chat, finding verification, and audit summaries are off unless you
          point them at an AI endpoint. Add to <InlineCode>.env</InlineCode>:{" "}
          <InlineCode>AI_BASE_URL</InlineCode> (or the{" "}
          <InlineCode>AI_PROVIDER</InlineCode> shorthand),{" "}
          <InlineCode>AI_MODEL</InlineCode>, and{" "}
          <InlineCode>AI_API_KEY</InlineCode>. Full variable reference and a
          real per-model context-window / max-output-token table are on{" "}
          <Link
            href="/docs/config#ai-models"
            className="text-primary underline-offset-2 hover:underline"
          >
            Configuration → AI Providers & Models
          </Link>
          . The model can also be picked in the admin panel, on the AI tab of
          System Settings, with no restart.
        </p>
        <DocsCallout variant="warning" title="Bring a real context window">
          <p>
            These features load actual scan output into the prompt, not a short
            chat message. As a floor, use a model with around{" "}
            <strong className="text-foreground">300,000 tokens</strong> of
            context. A small local model, e.g. Ollama&rsquo;s default{" "}
            <InlineCode>llama3.2</InlineCode>, does not have that headroom and
            will degrade or break outright once enough context is loaded.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="offsite-backups" title="Off-site backups">
        <p>
          A backup that sits on the machine it protects goes down with that
          machine. Admin, Backup, Off-site copies sends every backup the app
          makes (the Back up now button and the scheduled run) to storage you
          choose, on top of the local backup directory. A super admin sets
          targets up. Any admin who can open the Backup tab can test a target,
          list what it holds and sync now.
        </p>

        <DocsSubSection id="offsite-targets" title="Targets and presets">
          <p>
            Pick a provider, fill the form, press Test, then switch the target
            on. Test writes a small probe file named{" "}
            <InlineCode>vulnradar-probe-&lt;random&gt;</InlineCode>, reads its
            size back and deletes it, on the form as it stands, before you save
            anything. Each backup goes to every target that is on. The panel
            shows how many may be on at once.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong className="text-foreground">S3-compatible:</strong> AWS
              S3, Cloudflare R2, Backblaze B2, Wasabi, MinIO, DigitalOcean
              Spaces, Akamai (Linode) Object Storage, Hetzner Object Storage,
              Scaleway, OVHcloud, Vultr, IDrive e2, Storj (S3 gateway) and
              Custom S3-compatible. A preset only fills in the endpoint pattern
              and the addressing style, and tells you where that provider hands
              out keys. It is the same code underneath.
            </li>
            <li>
              <strong className="text-foreground">Azure Blob Storage:</strong>{" "}
              account, container, an optional prefix, and either a SAS token or
              the account key.
            </li>
            <li>
              <strong className="text-foreground">SFTP:</strong> host, user,
              password or private key, a remote folder and a pinned host key,
              see below.
            </li>
            <li>
              <strong className="text-foreground">WebDAV:</strong> a base URL, a
              user and a password or app password. The Nextcloud and ownCloud
              presets fill in the <InlineCode>remote.php/dav/files</InlineCode>{" "}
              path for you.
            </li>
          </ul>
          <p>
            Credentials are sealed with{" "}
            <InlineCode>API_KEY_ENCRYPTION_KEY</InlineCode> and never shown
            again: the form says Saved, ends in the last four characters, and an
            empty field keeps what is stored. If that key changes and the stored
            secret can no longer be opened, the target is skipped and asks for
            the secret again.
          </p>
        </DocsSubSection>

        <DocsSubSection
          id="offsite-encryption"
          title="Only encrypted backups leave"
        >
          <p>
            Backups are encrypted with{" "}
            <InlineCode>BACKUP_ENCRYPTION_KEY</InlineCode>, or with{" "}
            <InlineCode>API_KEY_ENCRYPTION_KEY</InlineCode> when it is not set,
            and only an encrypted file is uploaded. With neither key nothing is
            uploaded, the run records that the off-site copy was skipped because
            backups are not encrypted, and the switches in the panel stay off. A
            separate <InlineCode>BACKUP_ENCRYPTION_KEY</InlineCode> is
            recommended, and the panel says so while the fallback is in use: the
            fallback also locks the saved target passwords, so one leaked key
            would open both. Objects are named{" "}
            <InlineCode>&lt;folder&gt;/&lt;the local file name&gt;</InlineCode>,
            and the file name carries its timestamp, so an upload never
            overwrites an earlier one. A target that fails is marked with its
            last error and counts as a failed run for the scheduled backup
            alert. The other targets still get their copy.
          </p>
        </DocsSubSection>

        <DocsSubSection id="offsite-retention" title="Retention">
          <p>
            Each target can keep the newest N backups, delete the ones older
            than D days, or both. It runs after a successful upload and only
            looks inside the target&apos;s own folder, at names that match the
            backup file pattern from end to end. Anything else in the bucket or
            folder is left alone, even when it is old, and so is a sibling
            folder whose name starts with yours (
            <InlineCode>backups</InlineCode> and{" "}
            <InlineCode>backups-old</InlineCode>). Deleting a target in the
            panel never deletes remote files.
          </p>
        </DocsSubSection>

        <DocsSubSection
          id="offsite-private-network"
          title="Storage on your own network"
        >
          <p>
            By default a target must resolve to a public address. A MinIO or
            Nextcloud on your LAN needs the private network allowance, which
            only a super admin can switch on. The panel asks first, because it
            lets the server connect to addresses on its own network for that
            target, and the change is written to the audit log. Link-local and
            cloud metadata addresses are refused whatever the allowance says,
            and redirects are not followed.
          </p>
        </DocsSubSection>

        <DocsSubSection id="offsite-sftp" title="SFTP host key pinning">
          <p>
            There is no accept-unknown-key option. With no key pinned, Test
            connects, shows the fingerprint the server offered and uploads
            nothing. Compare it with the one on the server before you pin it:
          </p>
          <CodeBlock
            shell="host"
            language="bash"
            code="ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub"
            title="On the SFTP server"
          />
          <p>
            Pin it, save, and any other key is refused before the login
            completes.
          </p>
        </DocsSubSection>

        <DocsSubSection
          id="offsite-cli"
          title="The standalone script keeps its own upload"
        >
          <p>
            <InlineCode>node scripts/backup-db.mjs</InlineCode> from cron or the
            command line still uses{" "}
            <InlineCode>BACKUP_OFFSITE_UPLOAD_URL</InlineCode>, a single
            presigned URL. That is a fine stop-gap, but it expires (an S3
            presigned URL lasts at most seven days) and every backup overwrites
            the same object, so it is not a history. Targets apply to backups
            the app makes itself.
          </p>
        </DocsSubSection>

        <DocsSubSection
          id="offsite-restore"
          title="Restoring when the database is gone"
        >
          <p>
            With the app running, Backups under a target lists what it holds.
            Download saves the encrypted file in your browser, and Fetch to this
            server copies it into the backup directory and shows the command to
            run. No button replaces a live database: the restore stays a
            terminal command with its own prompts.
          </p>
          <p>
            When the database itself is gone the app cannot start, so there is
            no panel. Download the object from your provider&apos;s console or
            with its own tool, set the same key the backup was made with (
            <InlineCode>BACKUP_ENCRYPTION_KEY</InlineCode>, or{" "}
            <InlineCode>API_KEY_ENCRYPTION_KEY</InlineCode> if it was made
            without one), and run the same command against the file:
          </p>
          <CodeBlock
            shell="host"
            language="bash"
            code="node scripts/restore-db.mjs --file=./backups/<the file you downloaded>"
            title="Restore"
          />
          <p>
            The flags and what a restore does are on{" "}
            <Link href="/docs/self-hosting/upgrades#restore" className={LINK}>
              Restore a backup
            </Link>
            . Try it once on a throwaway database before you need it.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="node-host" title="Running on a Node host">
        <p>
          <strong className="text-foreground">
            Serverless hosts are not supported.
          </strong>{" "}
          Background workers and detached scans never run there. Docker is the
          supported way to run {APP_NAME}. A Linux server with Node 22 LTS and
          PostgreSQL 14+ works too: clone the release tag, install with{" "}
          <InlineCode>npm ci</InlineCode>, fill in <InlineCode>.env</InlineCode>
          , run <InlineCode>npm run build</InlineCode>, then keep it running
          under systemd or PM2 behind the reverse proxy above.
        </p>

        <DocsSubSection id="start-command" title="Start it with npm start">
          <p>
            <InlineCode>npm start</InlineCode> runs{" "}
            <InlineCode>server.mjs</InlineCode>, the same process the image
            runs. Use it, or <InlineCode>node server.mjs</InlineCode>, in every
            service file, panel startup command and process manager. A
            hand-written <InlineCode>next start</InlineCode> is the wrong
            command: it skips the step that replaces a forged{" "}
            <InlineCode>X-Forwarded-For</InlineCode>, so a client can choose the
            IP address that the per-IP limits and the audit rows use, and the
            app prints an error at boot when it happens.{" "}
            <InlineCode>-p</InlineCode> and <InlineCode>-H</InlineCode> still
            work when you pass them to <InlineCode>node server.mjs</InlineCode>,
            and <InlineCode>TRUSTED_PROXY_CIDR</InlineCode> is what tells it
            which proxies to believe.
          </p>
        </DocsSubSection>

        <DocsSubSection id="systemd" title="systemd">
          <CodeBlock
            code={`[Unit]
Description=${APP_NAME} server
After=network.target postgresql.service

[Service]
User=vulnradar
WorkingDirectory=/opt/${APP_SLUG}.dev
Environment=NODE_ENV=production
Environment=PORT=3000
ExecStart=/usr/bin/npm start
Restart=on-failure
# An update builds the new version. If that runs out of memory, only the build stops.
OOMPolicy=continue

[Install]
WantedBy=multi-user.target`}
            language="ini"
            filename="/etc/systemd/system/vulnradar.service"
          />
          <p>
            Set <InlineCode>User</InlineCode> and{" "}
            <InlineCode>WorkingDirectory</InlineCode> for your server, and the{" "}
            <InlineCode>ExecStart</InlineCode> path to what{" "}
            <InlineCode>which npm</InlineCode> prints. The app reads{" "}
            <InlineCode>.env</InlineCode> from the working directory. Then:
          </p>
          <CodeBlock
            shell="host"
            code={`sudo systemctl daemon-reload
sudo systemctl enable --now vulnradar`}
            language="bash"
          />
        </DocsSubSection>

        <DocsSubSection id="pm2" title="PM2">
          <CodeBlock
            shell="host"
            code="pm2 start npm --name vulnradar --kill-timeout 40000 -- start"
            language="bash"
          />
          <p>
            A restart gives running requests and scans up to 30 seconds to
            finish, and PM2 kills the process after 1.6 seconds unless told
            otherwise, so the timeout matches the 40 second grace period in the
            compose files.
          </p>
        </DocsSubSection>
      </DocsSection>

      <DocsSection id="renaming" title="Renaming a fork">
        <p>
          GPL-3.0 makes a rebranded fork an expected use, so this is a real
          question rather than a discouraged one. Here is the honest scope of
          the work.
        </p>

        <DocsSubSection title="What one setting covers">
          <p>
            <InlineCode>CONFIG_APP_NAME</InlineCode> in{" "}
            <InlineCode>lib/config/config-values.ts</InlineCode> is exported as{" "}
            <InlineCode>APP_NAME</InlineCode>, and that one value already drives
            the application chrome, page titles and social cards, every email
            the app sends, all four report exporters (PDF, Markdown, SARIF and
            the compliance crosswalk), the scanner&rsquo;s own User-Agent on
            every outbound request, the comparison pages, and this
            documentation. Change it and rebuild, and those all follow.{" "}
            <InlineCode>CONFIG_APP_SLUG</InlineCode>,{" "}
            <InlineCode>CONFIG_APP_URL</InlineCode>,{" "}
            <InlineCode>CONFIG_LOGO_URL</InlineCode> and the support email
            constants sit alongside it and want the same treatment.
          </p>
        </DocsSubSection>

        <DocsSubSection title="What it does not cover">
          <p>
            Roughly two hundred further occurrences of the name are literal
            strings, of which maybe sixty are visible to a user of a renamed
            instance. The clusters worth doing, in order: the browser extension
            (which has its own constants file and its own store listing), the
            OAuth error strings in the sign-in callbacks, and the SDK sample
            code in the API reference. Everything else is either a comment or
            somewhere nobody looks.
          </p>
        </DocsSubSection>

        <DocsCallout variant="warning" title="Two things must not be renamed">
          <p>
            The webhook signature header is part of the wire protocol: every
            receiver your users have already written parses it by name, so
            renaming it breaks them silently. And the changelog is a historical
            record of releases that shipped under this name; templating it would
            rewrite history rather than rebrand it. Leave both alone.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="checklist" title="Hardening checklist">
        <p>
          Go through it once before you point real users at the instance, and
          again after a big upgrade. The first admin is already the highest
          role, so nothing here asks you to change a role in the database.
        </p>
        <ul className="list-none! space-y-2! pl-0!">
          {CHECKLIST.map((item) => (
            <li key={item} className="flex items-start gap-2">
              <input
                type="checkbox"
                className="mt-1 accent-primary"
                aria-label={item}
              />
              <span>{item}</span>
            </li>
          ))}
        </ul>
        <p>
          Staff two-factor is worth a line of its own. Even with Require 2FA for
          staff off, applying an update from the admin panel and starting an
          impersonation both ask for a second factor, a code from an
          authenticator app or a freshly emailed one.{" "}
          <Link href="/docs/administration#who" className={LINK}>
            Administration
          </Link>{" "}
          has the details.
        </p>
        <DocsCallout variant="info">
          <p>
            The full security policy and disclosure procedure live in{" "}
            <InlineCode>SECURITY.md</InlineCode> at the repo root and are served
            at <InlineCode>/.well-known/security.txt</InlineCode>.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="troubleshooting" title="Troubleshooting">
        <DocsTable
          caption="Symptoms of a production setup, their likely cause, and the fix"
          columns={[
            { key: "symptom", header: "Symptom" },
            { key: "cause", header: "Likely cause" },
            { key: "fix", header: "Fix" },
          ]}
          data={TROUBLESHOOTING_ROWS}
        />
        <p>
          Failures while installing, such as a container that restarts or a
          schema mismatch, are on{" "}
          <Link href="/docs/self-hosting#troubleshooting" className={LINK}>
            the install page
          </Link>
          . The health check is <InlineCode>{FROZEN.HEALTH}</InlineCode>,
          described under{" "}
          <Link href="/docs/self-hosting#health" className={LINK}>
            Health check
          </Link>
          .
        </p>
      </DocsSection>

      <DocsSection id="next" title="Next">
        <DocsNextSteps
          steps={[
            {
              href: "/docs/self-hosting/upgrades",
              label: "Backups, upgrades and rollback",
              reason:
                "Set up a backup you have restored once, before you need it.",
            },
            {
              href: "/docs/administration",
              label: "Administration",
              reason: "The admin panel, tab by tab, and who may use it.",
            },
            {
              href: "/docs/config",
              label: "Configuration",
              reason: "Every setting, and which layer it belongs to.",
            },
          ]}
        />
      </DocsSection>
    </DocsBody>
  );
}
