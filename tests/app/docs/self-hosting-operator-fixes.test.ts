import { describe, it, expect } from "vitest";
import { findElements } from "../../../scripts/knowledge/docs-source.mjs";
import { readFileSync } from "node:fs";
import { DOCS_PAGES } from "@/components/docs/docs-nav";

/**
 * The operator-facing claims on the three self-hosting pages, checked against
 * the code they describe.
 *
 * The install page, the production page and the upgrades page together are
 * what the old single page was. Every one of these was a command or a sentence
 * that sent someone the wrong way: a rollback that could not restore, a .env
 * that locked out the first admin, a restart that did not load the file just
 * edited. They read fine, so the only way to keep them right is to tie them to
 * the source of the thing they describe. Anything a page can render from a
 * constant already is.
 */

const read = (file: string) =>
  readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const page = read("app/docs/self-hosting/page.tsx");
const production = read("app/docs/self-hosting/production/page.tsx");
const upgrades = read("app/docs/self-hosting/upgrades/page.tsx");

/** JSX wraps prose across lines and splits it with {" "}. */
const flatten = (text: string) =>
  text
    .replace(/\{" "\}/g, " ")
    .replace(/\s+/g, " ")
    .replace(/&rsquo;/g, "'");
const flat = flatten(page);
const flatProduction = flatten(production);
const flatUpgrades = flatten(upgrades);

/** The same, with the inline-code tags gone, for sentences that contain one. */
const unwrap = (text: string) =>
  text.replace(/<\/?InlineCode>/g, "").replace(/\s+/g, " ");
const prose = unwrap(flat);
const proseProduction = unwrap(flatProduction);

/** The text between two markers. Fails loudly rather than slicing to nothing. */
function between(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start + from.length);
  expect(start, `marker "${from}"`).toBeGreaterThan(-1);
  expect(end, `marker "${to}"`).toBeGreaterThan(start);
  return text.slice(start, end);
}

describe("rolling back", () => {
  const rollback = between(upgrades, 'id="rollback"', 'id="migration"');
  const bundled = rollback.slice(0, rollback.indexOf("On a managed database"));
  const managed = between(rollback, "On a managed database", "The migrator");

  it("stops the app, restores with --replace, then goes back to the code", () => {
    const stop = bundled.indexOf("docker compose stop app");
    const restore = bundled.indexOf("node scripts/restore-db.mjs");
    const code = bundled.lastIndexOf("git checkout <previous-tag>");
    expect(stop).toBeGreaterThan(-1);
    expect(restore).toBeGreaterThan(stop);
    expect(code).toBeGreaterThan(restore);
    expect(bundled).toContain("--replace --yes");
  });

  it("restores the backup taken just before the upgrade, and says why", () => {
    const text = flatten(rollback);
    expect(text).toContain(
      "Roll back by restoring the backup you took just before the upgrade",
    );
    expect(text).toContain("API keys, webhook addresses and the secret");
  });

  it("does not describe --force as a way to replace a database", () => {
    for (const text of [page, production, upgrades]) {
      expect(text).not.toMatch(/`db:restore[^`]*--force/);
    }
    expect(rollback).not.toContain("--force");
    // It is named once, to say it is not the way.
    const restore = between(upgrades, 'id="restore"', 'id="upgrade"');
    expect(flatten(restore)).toContain("replaces nothing");
    expect(restore).not.toMatch(/--yes --force/);
  });

  it("drops and recreates the database only for a managed database", () => {
    expect(bundled).not.toContain("DROP DATABASE");
    expect(managed.replace(/\s+/g, " ")).toContain("DROP DATABASE vulnradar");
    expect(managed.replace(/\s+/g, " ")).toContain(
      "CREATE DATABASE vulnradar OWNER vulnradar",
    );
    expect(managed).toContain("DATABASE_URL");
    expect(managed).not.toContain("--replace");
  });

  it("stops the app before the managed database is dropped", () => {
    const stop = managed.indexOf("docker compose stop app");
    expect(stop).toBeGreaterThan(-1);
    expect(stop).toBeLessThan(managed.indexOf("DROP DATABASE"));
  });

  it("restores a backup that holds only a file and a key, and names the old sidecar format", () => {
    const text = flatUpgrades;
    expect(text).toContain("a new backup needs only the file and the key");
    expect(text).toContain("Only a backup made before 4.0.0 still needs");
    expect(text).not.toContain("Keep the sidecar file");
  });
});

describe("the 4.0.0 upgrade notes", () => {
  const upgrade = flatten(between(upgrades, 'id="upgrade"', 'id="rollback"'));

  it("says the three changes that cannot be undone", () => {
    expect(upgrade).toContain("Upgrading to 4.0.0 cannot be undone");
    expect(upgrade).toContain("API keys are stored as a digest");
    expect(upgrade).toContain(
      "Webhook addresses and the secret admin settings",
    );
    expect(upgrade).toContain("loses staff single sign-on");
  });

  it("says everyone is signed out once, because of the cookie name", () => {
    expect(upgrade).toContain("Everyone is signed out once");
    expect(upgrade).toContain("__Host-vulnradar_session");
    expect(read("lib/changelog/data.ts")).toContain(
      "the session cookie is now __Host-vulnradar_session",
    );
  });

  it("puts the backup first and names the way back", () => {
    expect(upgrade).toContain("Take the backup in step 1");
  });
});

describe("backups", () => {
  it("says the offsite URL takes one object with the IV and tag inside it", () => {
    const row = between(
      upgrades,
      'name: "BACKUP_OFFSITE_UPLOAD_URL"',
      'title="Use a persistent volume"',
    );
    expect(row).toContain("exactly one object");
    expect(row).toContain("IV and auth tag inside it");
  });

  it("names the sidecar only as the older format", () => {
    const callout = between(
      upgrades,
      'title="Encryption and restore"',
      "Rehearse",
    );
    expect(callout.replace(/\s+/g, " ")).toContain("from before that format");
  });

  it("owns the key rotation whole, under the id the other pages link to", () => {
    expect(upgrades).toContain('id="key-rotation"');
    expect(upgrades).toContain(
      "node scripts/maintenance/db-rotate-key.mjs --apply",
    );
    expect(page).not.toContain('id="key-rotation"');
    expect(read("app/docs/config/page.tsx")).toContain(
      'href="/docs/self-hosting/upgrades#key-rotation"',
    );
    expect(read("app/docs/administration/page.tsx")).toContain(
      'href="/docs/self-hosting/upgrades#key-rotation"',
    );
  });

  it("schedules with cron without a terminal", () => {
    expect(upgrades).toContain(
      "docker compose exec -T app node scripts/backup-db.mjs",
    );
  });
});

describe("SMTP in the .env example", () => {
  const env = between(page, 'id="env"', 'id="docker"');

  it("leaves every SMTP line commented out", () => {
    for (const name of [
      "SMTP_HOST",
      "SMTP_PORT",
      "SMTP_USER",
      "SMTP_PASS",
      "SMTP_FROM",
    ]) {
      expect(env, name).toContain(`# ${name}=`);
      expect(env, name).not.toMatch(new RegExp(`^${name}=`, "m"));
    }
  });

  it("leaves the other optional keys commented out too", () => {
    // TURNSTILE_ENABLED is true for any non-empty site key, so a copied
    // placeholder refuses every sign-up, the first admin's included.
    expect(read("lib/config/client-constants.ts")).toContain(
      "TURNSTILE_ENABLED = !!process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY",
    );
    for (const name of [
      "DISCORD_CLIENT_ID",
      "NEXT_PUBLIC_TURNSTILE_SITE_KEY",
      "TURNSTILE_SECRET_KEY",
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
    ]) {
      expect(env, name).toContain(`# ${name}=`);
      expect(env, name).not.toMatch(new RegExp(`^${name}=`, "m"));
    }
  });

  it("explains the lock-out, which is what the signup code does", () => {
    expect(env).toContain('title="SMTP on/off changes sign-up"');
    expect(read("lib/auth/auth.ts")).toContain(
      "const autoVerify = !isEmailConfigured();",
    );
  });

  it("has a recovery row on the production page quoting the message login really sends", () => {
    expect(read("app/api/internal/auth/login/route.ts")).toContain(
      "Please verify your email",
    );
    expect(production).toContain(
      'symptom: "Cannot log in: Please verify your email"',
    );
    expect(production).toContain(
      "UPDATE users SET email_verified_at = NOW() WHERE email = '<your-email>'",
    );
    // The install page points at it rather than repeating the statement.
    expect(page).toContain("/docs/self-hosting/production#troubleshooting");
    expect(page).not.toContain("UPDATE users SET email_verified_at");
  });

  it("gives the email how-to on the production page, with the lock-out callout", () => {
    const email = between(production, 'id="email"', 'id="stripe"');
    expect(email).toContain("SMTP_HOST=smtp.yourdomain.com");
    expect(email).toContain("docker compose up -d app");
    expect(email).toContain("can lock you out");
    expect(flatten(email)).toContain(
      "Please verify your email before logging in.",
    );
  });
});

describe("running without TLS", () => {
  const env = between(page, 'id="env"', 'id="docker"');

  it("offers the switch the middleware reads, commented out", () => {
    expect(read("middleware.ts")).toContain("process.env.ALLOW_INSECURE_HTTP");
    expect(env).toContain("# ALLOW_INSECURE_HTTP=1  # only for a trusted LAN");
    expect(env).not.toMatch(/^ALLOW_INSECURE_HTTP=/m);
    expect(env).toContain('title="No TLS yet?"');
  });

  it("names the bind address compose defaults to", () => {
    expect(read("docker-compose.yml")).toContain("${HOST_BIND:-127.0.0.1}:");
    expect(env).toContain("HOST_BIND=0.0.0.0");
  });

  it("puts HTTPS required before the file it applies to", () => {
    expect(env.indexOf('title="HTTPS required"')).toBeGreaterThan(-1);
    expect(env.indexOf('title="HTTPS required"')).toBeLessThan(
      env.indexOf("cp .env.example .env"),
    );
  });
});

describe("the nginx block", () => {
  const tls = between(production, 'id="tls"', 'id="database-tls"');

  it.each([
    "proxy_pass http://127.0.0.1:3000;",
    "proxy_set_header Host $host;",
    "proxy_set_header X-Real-IP $remote_addr;",
    "proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;",
    "proxy_set_header X-Forwarded-Proto $scheme;",
  ])("sets %s", (line) => {
    expect(tls).toContain(line);
  });

  it("comes after the Caddyfile and replaces the external link", () => {
    expect(tls.indexOf("reverse_proxy localhost:3000")).toBeLessThan(
      tls.indexOf("proxy_pass"),
    );
    expect(tls).not.toContain("nextjs.org/docs");
  });

  it.each(["Host", "X-Real-IP", "X-Forwarded-For", "X-Forwarded-Proto"])(
    "says what %s is for",
    (header) => {
      expect(tls).toContain(`<InlineCode>${header}</InlineCode>:`);
    },
  );

  it("names the two symptoms a missing header causes", () => {
    const text = unwrap(flatten(tls));
    expect(text).toContain("the browser reports too many redirects");
    expect(text).toContain("every visitor shares one rate-limit bucket");
  });

  it("describes headers the app really reads", () => {
    const utils = read("lib/api/request-utils.ts");
    expect(utils).toContain('h.get("x-forwarded-for")');
    expect(utils).toContain('h.get("x-real-ip")');
    expect(read("middleware.ts")).toContain('.get("x-forwarded-proto")');
  });

  it("names the plaintext-database warning and the switch that makes it a refusal", () => {
    const database = between(production, 'id="database-tls"', 'id="email"');
    const text = unwrap(flatten(database));
    expect(text).toContain("plaintext-database warning");
    expect(text).toContain("DATABASE_SSL_REQUIRED=true");
    expect(read("lib/database/pg-ssl.mjs")).toContain(
      `env.DATABASE_SSL_REQUIRED === "true"`,
    );
  });
});

describe("starting the app on a Node host", () => {
  const node = between(production, 'id="node-host"', 'id="renaming"');
  const start = unwrap(
    flatten(between(node, 'id="start-command"', 'id="systemd"')),
  );

  it("says to run npm start, and why next start is the wrong command", () => {
    expect(start).toContain("npm start runs server.mjs");
    expect(start).toContain("hand-written next start is the wrong command");
    expect(start).toContain(
      "skips the step that replaces a forged X-Forwarded-For",
    );
    expect(start).toContain(
      "choose the IP address that the per-IP limits and the audit rows use",
    );
    expect(start).toContain("the app prints an error at boot when it happens");
  });

  it("says -p and -H still work, and what TRUSTED_PROXY_CIDR is for", () => {
    expect(start).toContain(
      "-p and -H still work when you pass them to node server.mjs",
    );
    expect(start).toContain(
      "TRUSTED_PROXY_CIDR is what tells it which proxies to believe",
    );
    const server = read("server.mjs");
    expect(server).toContain('short: "p"');
    expect(server).toContain('short: "H"');
    expect(read("instrumentation.ts")).toContain(
      "Start it with \\`npm start\\` or \\`node server.mjs\\`",
    );
    expect(read("package.json")).toContain('"start": "node server.mjs"');
  });

  it("prints the words a hosting panel waits for", () => {
    // Pterodactyl marks the server as running when it sees this in the log.
    expect(read("server.mjs")).toContain("✓ Ready in ");
  });

  it("gives a real systemd unit", () => {
    expect(node).toContain('filename="/etc/systemd/system/vulnradar.service"');
    for (const line of [
      "User=",
      "WorkingDirectory=",
      "Environment=NODE_ENV=production",
      "Environment=PORT=3000",
      "ExecStart=/usr/bin/npm start",
      "Restart=on-failure",
    ]) {
      expect(node, line).toContain(line);
    }
    expect(node).toContain("sudo systemctl enable --now vulnradar");
  });

  it("gives the PM2 line for a script that exists", () => {
    expect(node).toContain(
      "pm2 start npm --name vulnradar --kill-timeout 40000 -- start",
    );
    expect(JSON.parse(read("package.json")).scripts.start).toBeDefined();
  });

  it("says serverless is not supported and has no Vercel card", () => {
    expect(unwrap(flatten(node))).toContain(
      "Serverless hosts are not supported.",
    );
    expect(production).not.toContain("Vercel");
  });
});

describe("the Upgrade section", () => {
  const updates = between(upgrades, 'id="upgrade"', 'id="in-app-updater"');

  it("has one tab for each install type", () => {
    expect(updates).toContain('title="Upgrading to 4.0.0');
    expect(updates).toContain('label: "Image"');
    expect(updates).toContain('label: "Source"');
  });

  it("gives the image install the five real steps", () => {
    const image = between(updates, 'id: "image"', 'id: "source"');
    const order = [
      "node scripts/backup-db.mjs",
      "image: ghcr.io/vulnradar/vulnradar:v<new>",
      "docker compose pull app",
      "node scripts/migrate/migrate.mjs --dry-run",
      "docker compose run --rm app node scripts/migrate/migrate.mjs\n",
      "docker compose up -d",
    ].map((step) => image.indexOf(step));
    expect(order.every((at) => at > -1)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("names the image docker-compose.yml actually pulls", () => {
    expect(read("docker-compose.yml")).toMatch(
      /image: ghcr\.io\/vulnradar\/vulnradar:v/,
    );
  });

  it("moves a checkout to the release tag and never to main", () => {
    expect(updates).toContain("git fetch --tags && git rebase v<new>");
    expect(updates).not.toContain("git pull");
    expect(flat).toContain("git switch -c local-config v${APP_VERSION}");
    expect(flat).toContain("git add lib/config/config-values.ts");
    expect(flatten(updates)).toContain("local-config");
  });

  it("says the updater is off in the published image", () => {
    expect(read("Dockerfile")).toContain("ENV VULNRADAR_UPDATER_DISABLED=true");
    expect(updates).toContain("VULNRADAR_UPDATER_DISABLED");
    const updater = between(upgrades, 'id="in-app-updater"', 'id="rollback"');
    expect(updater).toContain("VULNRADAR_UPDATER_DISABLED=true");
    expect(flatten(updater)).toContain("and then for a second factor");
  });

  it("keeps the staff SSO note, with its link", () => {
    expect(updates).toContain("STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED");
    expect(updates).toContain("/docs/administration#staff-sso");
  });
});

describe("the troubleshooting tables", () => {
  const rowsOf = (source: string) =>
    between(source, "const TROUBLESHOOTING_ROWS", "\n];\n")
      .split("symptom:")
      .slice(1);

  it("leads the install page with the restart-after-schema-lines row", () => {
    const [first] = rowsOf(page);
    expect(first).toContain("Container restarts after Schema version lines");
    expect(first).toContain("DATABASE_URL or DATABASE_SSL wrong");
    expect(first).toContain("docker compose logs postgres");
  });

  it("no longer suggests editing the required schema version", () => {
    expect(page).not.toContain("CONFIG_MIN_SCHEMA_VERSION");
    expect(page).not.toContain("upgrade CONFIG_MIN_SCHEMA_VERSION");
  });

  it.each(["Too many redirects", "Everyone is rate limited together"])(
    "has a row for %s on the production page",
    (symptom) => {
      expect(production).toContain(`symptom: "${symptom}"`);
    },
  );

  it.each([
    ["the install page", page],
    ["the production page", production],
  ])("links each row on %s to a section that exists", (_name, source) => {
    const rows = rowsOf(source);
    expect(rows.length).toBeGreaterThanOrEqual(6);
    for (const row of rows) {
      // A row points at a section of its own page with SectionLink, or at
      // another page with a Link.
      const anchors = [...row.matchAll(/anchor="([a-z-]+)"/g)].map((m) => m[1]);
      const links = [...row.matchAll(/href="(\/docs\/[^"]+)"/g)].map(
        (m) => m[1],
      );
      expect(anchors.length + links.length, row.slice(0, 60)).toBeGreaterThan(
        0,
      );
      for (const anchor of anchors) {
        expect(source, anchor).toContain(`id="${anchor}"`);
      }
    }
  });
});

describe("secrets and hosts", () => {
  it("generates every secret with openssl", () => {
    for (const text of [page, production]) {
      expect(text).toContain("openssl rand -hex 32");
      expect(text).not.toContain("randomBytes");
    }
  });

  it("asks for git or curl, not Node, on the host", () => {
    const prerequisites = between(flat, 'id="prerequisites"', 'id="clone"');
    expect(prerequisites).toContain("git for your own build, or curl");
    expect(prerequisites).not.toContain("Node.js");
  });

  it("says how to protect .env and drops the Docker secrets advice", () => {
    expect(prose).toContain(
      "Lock the file down (chmod 600 .env, outside any web root); the app reads plain environment variables only.",
    );
    expect(page).not.toContain("Docker secrets");
  });

  it("puts the hardening items on the production checklist, with no SQL", () => {
    const checklist = between(production, "const CHECKLIST = [", "];");
    expect(checklist).toContain("openssl rand -hex 32");
    expect(checklist).toContain("chmod 600 .env");
    expect(checklist).toContain("Require 2FA for staff");
    expect(checklist).toContain("one restore has been tested");
    expect(checklist).toContain("TLS only");
    expect(production).not.toMatch(/UPDATE users\s+SET role/);
  });

  it("quotes the limits docker-compose.yml sets", () => {
    const compose = read("docker-compose.yml");
    const limits = (service: string, next: string) =>
      between(compose, `  ${service}:\n`, next).match(
        /memory: (\S+)\s+cpus: "(\d+)\.0"/,
      );
    const postgres = limits("postgres", "  app:\n");
    const app = limits("app", "volumes:\n  postgres_data");
    expect(postgres).not.toBeNull();
    expect(app).not.toBeNull();
    expect(prose).toContain(
      `the app at ${app?.[1]} of memory and ${app?.[2]} CPUs, Postgres at ${postgres?.[1]} and ${postgres?.[2]} CPU`,
    );
  });
});

describe("prebuilt image or your own build", () => {
  const section = between(flat, 'id="image-or-build"', 'id="hardware"');

  it("states where the URL comes from and what a NEXT_PUBLIC value costs", () => {
    expect(section).toContain("The GHCR image takes your URL when it starts");
    expect(section).toContain("docker compose up -d --build");
  });

  it("describes what the publish workflow really bakes in", () => {
    const workflow = read(".github/workflows/docker-publish.yml");
    expect(workflow).toContain("NEXT_PUBLIC_APP_URL=");
    expect(workflow).not.toContain("NEXT_PUBLIC_TURNSTILE_SITE_KEY=");
    expect(workflow).not.toContain("NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=");
  });

  it("takes the compose file from a release tag", () => {
    expect(section).toContain("/v${APP_VERSION}/docker-compose.yml");
    expect(section).toContain("/v${APP_VERSION}/.env.example");
  });

  it("puts the step that differs in tabs, sharing one choice across the page", () => {
    expect(section).toContain('group="self-host-path"');
    expect(between(page, 'id="start"', 'id="health"')).toContain(
      'group="self-host-path"',
    );
    expect(upgrades).toContain('group="self-host-path"');
  });
});

describe("applying a .env change", () => {
  it("explains why restart is not enough", () => {
    expect(prose).toContain(
      "restart reuses the container's old environment; up -d recreates it with the new .env",
    );
    expect(proseProduction).toContain(
      "restart reuses the container's old environment; up -d recreates it with the new .env",
    );
  });

  it("never tells anyone to restart after a .env edit", () => {
    for (const text of [prose, proseProduction]) {
      expect(/\.env,? and restart/i.test(text)).toBe(false);
    }
    expect(page.includes("Re-copy from Stripe dashboard, restart app")).toBe(
      false,
    );
  });

  it("only names docker compose restart beside a warning", () => {
    for (const text of [prose, proseProduction]) {
      for (const m of text.matchAll(/docker compose restart app/g)) {
        const around = text.slice(
          Math.max(0, (m.index ?? 0) - 200),
          (m.index ?? 0) + 200,
        );
        expect(around).toContain("does not reload .env");
      }
    }
  });

  it("registers the Stripe webhook, applies it with up -d and never restart", () => {
    const stripe = between(production, 'id="stripe"', 'id="ai"');
    expect(stripe).toContain("REQUIRED_EVENTS.map");
    expect(stripe).toContain("STRIPE_WEBHOOK_SECRET");
    expect(unwrap(flatten(stripe))).toContain(
      "docker compose up -d app. Not docker compose restart app, which does not reload .env",
    );
  });
});

describe("every command block says where it runs", () => {
  const FILES = [
    "app/docs/self-hosting/page.tsx",
    "app/docs/self-hosting/production/page.tsx",
    "app/docs/self-hosting/upgrades/page.tsx",
    "app/docs/contributing/page.tsx",
  ];

  it.each(FILES)("%s has a shell on every bash block", (file) => {
    const source = read(file);
    const bare = findElements(source, "CodeBlock").filter(
      (el: { attrs: string }) =>
        /language="(?:bash|sh|shell)"/.test(el.attrs) &&
        !/\bshell="(?:host|container)"/.test(el.attrs),
    );
    expect(
      bare.map((el: { attrs: string }) =>
        el.attrs.replace(/\s+/g, " ").slice(0, 80),
      ),
    ).toEqual([]);
  });
});

describe("the pages are in the registry as a path", () => {
  it("lists install, production and upgrades in that order, in one group", () => {
    const hrefs = DOCS_PAGES.map((p) => p.href);
    const at = hrefs.indexOf("/docs/self-hosting");
    expect(hrefs.slice(at, at + 3)).toEqual([
      "/docs/self-hosting",
      "/docs/self-hosting/production",
      "/docs/self-hosting/upgrades",
    ]);
  });
});

describe("anchors other pages depend on", () => {
  it.each([
    "overview",
    "image-or-build",
    "hardware",
    "prerequisites",
    "clone",
    "env",
    "docker",
    "managed-postgres",
    "start",
    "health",
    "api-v3-sunset",
    "operations",
    "admin",
    "network-egress",
    "troubleshooting",
    "locked-out",
  ])("keeps #%s on the install page", (id) => {
    expect(page).toContain(`id="${id}"`);
  });

  it.each([
    "tls",
    "client-ips",
    "email",
    "stripe",
    "ai",
    "node-host",
    "renaming",
    "checklist",
    "troubleshooting",
  ])("has #%s on the production page", (id) => {
    expect(production).toContain(`id="${id}"`);
  });

  it.each([
    "backups",
    "key-rotation",
    "restore",
    "upgrade",
    "in-app-updater",
    "rollback",
    "migration",
    "version",
  ])("has #%s on the upgrades page", (id) => {
    expect(upgrades).toContain(`id="${id}"`);
  });

  it("maps every anchor that left the install page", async () => {
    const { MOVED_ANCHORS } = await import("@/lib/docs/moved-anchors");
    const mapped = MOVED_ANCHORS["/docs/self-hosting"];
    for (const id of [
      "tls",
      "stripe",
      "ai",
      "renaming",
      "security",
      "backups",
      "key-rotation",
      "updates",
      "in-app-updater",
    ]) {
      expect(mapped[id], id).toBeDefined();
      expect(page, id).not.toContain(`id="${id}"`);
    }
  });
});

describe("a proxy the app does not trust", () => {
  const upgradeProse = unwrap(flatUpgrades);

  it("is on the 4.0 upgrade page, with the variable that fixes it", () => {
    const section = between(
      upgradeProse,
      'id="other-operator-actions"',
      "Staff two-step sign-in",
    );
    expect(section).toContain("TRUSTED_PROXY_CIDR");
    expect(section).toContain("server's own public address");
    expect(section).toContain("only when that address is your own proxy");
  });

  it("tells the production reader to check the address before trusting it", () => {
    const section = between(
      proseProduction,
      'id="client-ips"',
      'id="database-tls"',
    );
    expect(section).toContain("TRUSTED_PROXY_CIDR=203.0.113.7/32");
    expect(section).toContain("Anyone who can reach the app's port can send");
    expect(section).toContain("do not recognise it, change nothing");
    // The ranges the page names are the ones the front server trusts.
    for (const range of ["172.16.0.0/12", "192.168.0.0/16"]) {
      expect(section).toContain(range);
      expect(read("lib/server/http-front.mjs")).toContain(range);
    }
  });
});
