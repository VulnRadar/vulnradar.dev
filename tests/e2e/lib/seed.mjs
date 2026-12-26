/**
 * Seeds the layout gate's database: every account the route lists sign in as,
 * and the scans, teams, shares, tickets and notifications their pages show.
 *
 * It writes straight to the tables the booted app created, the way the audit's
 * throwaway database was filled, because going through the API would spend
 * the sign-in and scan rate limits and run real scans. Every host is a .test
 * name (RFC 2606), so nothing the pages trigger can reach a real site.
 *
 * Signing in is a session row and its cookie, the pair lib/auth/auth.ts's
 * createSession writes, so no test logs in through the form.
 *
 * Findings are real checks from lib/scanner/checks-data, so the result pages
 * render the catalogue's own titles, evidence and fix steps.
 */
import {
  createCipheriv,
  createHash,
  randomBytes,
  scryptSync,
} from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import pg from "pg";
import {
  ONE_PER_RUN,
  RUN_THEMES,
  RUN_WIDTHS,
  ownAccountKey,
} from "./personas.mjs";

/** The password of every seeded account, for the states that ask for it. */
export const E2E_PASSWORD = "layout-gate-password-1";

const ROOT = path.resolve(import.meta.dirname, "..", "..", "..");
const DAY = 24 * 60 * 60 * 1000;
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const hex = (n) => randomBytes(n).toString("hex");
const daysAgo = (d) => new Date(Date.now() - d * DAY);
const daysAhead = (d) => new Date(Date.now() + d * DAY);

// The format lib/auth/password-hash.ts verifies. A lower N than production
// keeps seeding fast; verifyPassword reads the cost from the stored string.
function passwordHash(password) {
  const salt = hex(16);
  const n = 16384;
  const hash = scryptSync(password, salt, 64, {
    N: n,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  }).toString("hex");
  return `${n}:8:1:${salt}:${hash}`;
}

// lib/auth/crypto.ts's encryptApiKey: AES-256-GCM, iv | ciphertext | tag.
function encrypt(plaintext, keyHex) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(keyHex, "hex"), iv);
  const body = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64");
}

/** Every check in the catalogue, by severity, in a stable order. */
function loadCatalogue() {
  const dir = path.join(ROOT, "lib", "scanner", "checks-data");
  const bySeverity = { critical: [], high: [], medium: [], low: [], info: [] };
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith(".json")) continue;
    const data = JSON.parse(readFileSync(path.join(dir, file), "utf8"));
    const checks = Array.isArray(data)
      ? data
      : (data.checks ?? Object.values(data));
    for (const c of checks) {
      if (c && c.id && bySeverity[c.severity]) bySeverity[c.severity].push(c);
    }
  }
  for (const list of Object.values(bySeverity)) {
    list.sort((a, b) => (a.id < b.id ? -1 : 1));
  }
  return bySeverity;
}

const CATALOGUE = loadCatalogue();

function finding(check) {
  return {
    id: check.id,
    title: check.title,
    severity: check.severity,
    category: check.category,
    description: check.description,
    evidence: check.evidence,
    riskImpact: check.riskImpact,
    explanation: check.explanation,
    fixSteps: check.fixSteps ?? [],
    codeExamples: check.codeExamples ?? [],
    references: check.references ?? [],
    ...(check.cwe ? { cwe: check.cwe } : {}),
    ...(check.owasp ? { owasp: check.owasp } : {}),
    confidence: 90,
  };
}

/**
 * Findings by count per severity. `offset` picks a different slice of each
 * severity's checks, so two scans of one host can share some findings and
 * differ on others (the compare diff needs new, fixed and unchanged rows).
 */
function findings(counts, offset = 0) {
  const out = [];
  for (const [severity, n] of Object.entries(counts)) {
    const list = CATALOGUE[severity];
    for (let i = 0; i < n; i++)
      out.push(finding(list[(offset + i) % list.length]));
  }
  return out;
}

function summaryOf(list) {
  const s = { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
  for (const f of list) s[f.severity] += 1;
  return { ...s, total: list.length };
}

const RESPONSE_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  server: "nginx",
  "x-content-type-options": "nosniff",
  "cache-control": "no-cache",
};

/** One completed scan: the counts decide its verdict (clean, caution, exploitable). */
const CLEAN = { info: 3 };
const CAUTION = { medium: 2, low: 3, info: 2 };
const EXPLOITABLE = { critical: 1, high: 2, medium: 3, low: 2, info: 2 };
// shop.example.test's latest scan: 17 findings across all five severities.
const SEVENTEEN = { critical: 1, high: 3, medium: 5, low: 4, info: 4 };

/**
 * `client` is anything with pg's query(text, values) and end(); left out, a pg
 * client for `databaseUrl` is opened.
 */
export async function seed({ databaseUrl, encryptionKey, client: given }) {
  const client = given ?? new pg.Client({ connectionString: databaseUrl });
  if (!given) await client.connect();
  const q = (text, values) => client.query(text, values);
  const one = async (text, values) => (await q(text, values)).rows[0];

  const passwordHashValue = passwordHash(E2E_PASSWORD);
  const accounts = {};
  const values = {};

  async function user(key, fields = {}) {
    const email = `${key}@layout-gate.test`;
    const row = await one(
      `INSERT INTO users (email, password_hash, name, role, plan, email_verified_at,
         tos_accepted_at, onboarding_completed, ui_state)
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7, $8)
       RETURNING id`,
      [
        email,
        passwordHashValue,
        fields.name ??
          key.replace(
            /(^|-)(\w)/g,
            (_, s, c) => `${s ? " " : ""}${c.toUpperCase()}`,
          ),
        fields.role ?? "user",
        fields.plan ?? "free",
        fields.unverified ? null : new Date(),
        fields.onboarding ?? true,
        JSON.stringify(fields.uiState ?? {}),
      ],
    );
    const token = hex(32);
    await q(
      `INSERT INTO sessions (id, user_id, expires_at, user_agent)
       VALUES ($1, $2, NOW() + INTERVAL '7 days', 'layout gate')`,
      [sha256(token), row.id],
    );
    accounts[key] = { id: row.id, email, sessionToken: token };
    return row.id;
  }

  async function scan(userId, host, counts, opts = {}) {
    const list = opts.failed ? [] : findings(counts, opts.offset ?? 0);
    const row = await one(
      `INSERT INTO scan_history (user_id, url, summary, findings, findings_count, duration,
         response_headers, notes, scanned_at, status, error_message, failure_kind,
         is_public, result_meta, team_id, share_token, share_expires_at,
         share_publicly_listed, categories_total, categories_completed)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, 18, 18)
       RETURNING id, public_id`,
      [
        userId,
        `https://${host}/`,
        JSON.stringify(summaryOf(list)),
        JSON.stringify(list),
        list.length,
        opts.failed ? 0 : 2400,
        opts.failed ? null : JSON.stringify(RESPONSE_HEADERS),
        opts.notes ?? null,
        opts.at ?? new Date(),
        opts.failed ? "failed" : "completed",
        opts.failed ? "The site did not answer within the time limit." : null,
        opts.failed ? "timeout" : null,
        opts.isPublic ?? true,
        JSON.stringify({
          scoreVersion: opts.scoreVersion ?? 3,
          ...(opts.incomplete ? { incomplete: ["dns"] } : {}),
        }),
        opts.teamId ?? null,
        opts.shareToken ?? null,
        opts.shareExpires ?? null,
        opts.listed ?? false,
      ],
    );
    return row;
  }

  async function team(ownerId, name, members = []) {
    const row = await one(
      `INSERT INTO teams (name, slug, owner_id) VALUES ($1, $2, $3) RETURNING id`,
      [
        name,
        `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${hex(3)}`,
        ownerId,
      ],
    );
    await q(
      `INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'owner')`,
      [row.id, ownerId],
    );
    for (const [userId, role] of members) {
      await q(
        `INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, $3)`,
        [row.id, userId, role],
      );
    }
    return row.id;
  }

  async function invite(teamId, email, role, invitedBy) {
    await q(
      `INSERT INTO team_invites (team_id, email, role, token, invited_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '6 days')`,
      [teamId, email, role, hex(32), invitedBy],
    );
  }

  try {
    await q("BEGIN");

    // Accounts. Plans set the team caps lib/billing/plan-limits.ts reads:
    // free and core own no team, pro one with three seats, elite three.
    const member = await user("member", {
      name: "Priya Nair",
      plan: "team",
    });
    const colleague = await user("colleague", {
      name: "Dana Okafor",
      plan: "team",
    });
    const kettleAdmin = await user("kettle-admin", {
      name: "Sam Rivera",
      plan: "pro",
    });
    const kettleMember = await user("kettle-member", { name: "Lee Park" });
    const viewer = await user("viewer", { name: "Ana Costa" });
    await user("fresh", { onboarding: false });
    await user("free");
    await user("teamless", { plan: "pro" });
    await user("business", { plan: "business" });
    await user("invitee", { plan: "pro" });
    const solo = await user("solo", { plan: "pro" });
    const seats = await user("seats-full", { plan: "pro" });
    const watcher = await user("watcher", { plan: "pro" });
    const watched = await user("watched", { plan: "pro" });
    const profile = await user("profile", {
      name: "Rae Kim",
      plan: "pro",
    });
    await user("profile-plain", { plan: "pro" });
    await user("profile-email", { plan: "pro" });
    for (const as of ONE_PER_RUN)
      for (const theme of RUN_THEMES)
        for (const width of RUN_WIDTHS)
          await user(ownAccountKey(as, theme, width), { plan: "pro" });
    const staff = await user("staff", {
      name: "Morgan Admin",
      role: "admin",
      plan: "team",
    });
    await user("ref-never");
    const refJoined = await user("ref-joined", { plan: "pro" });
    const refLeft = await user("ref-left");
    await user("ref-unverified", { unverified: true });
    const trialUsed = await user("trial-used");
    const trialEnding = await user("trial-ending", { plan: "pro" });

    // A page of ordinary accounts, so the admin user list is long enough to
    // scroll (ui-refresh-admin task 1b).
    for (let i = 1; i <= 40; i++)
      await user(`filler-${String(i).padStart(2, "0")}`);

    // Teams. Kettle Labs is the member's: an admin, a member and a viewer,
    // two pending invites. The member is an operator of Harbor Ops and a
    // viewer of Quarry Studio, and has two invitations of their own waiting.
    const kettle = await team(member, "Kettle Labs", [
      [kettleAdmin, "admin"],
      [kettleMember, "member"],
      [viewer, "viewer"],
    ]);
    await invite(kettle, "jordan@kettle.test", "member", member);
    await invite(kettle, "alex@kettle.test", "viewer", member);
    await team(colleague, "Harbor Ops", [[member, "operator"]]);
    await team(colleague, "Quarry Studio", [[member, "viewer"]]);
    const northwind = await team(colleague, "Northwind");
    const signal = await team(kettleAdmin, "Signal Desk");
    await invite(northwind, accounts.member.email, "manager", colleague);
    await invite(signal, accounts.member.email, "viewer", kettleAdmin);
    await invite(kettle, accounts.invitee.email, "viewer", member);
    const soloTeam = await team(solo, "Just Me");
    const fullTeam = await team(seats, "Full House", [
      [await user("seat-one"), "member"],
      [await user("seat-two"), "viewer"],
    ]);
    await invite(fullTeam, "seat-three@full.test", "viewer", seats);
    await invite(fullTeam, "seat-four@full.test", "viewer", seats);
    const profileTeam = await team(profile, "Rae's Lab", [
      [await user("lab-one"), "admin"],
      [await user("lab-two"), "member"],
      [await user("lab-three"), "viewer"],
    ]);
    values.teamId = kettle;
    values.soloTeamId = soloTeam;
    values.fullTeamId = fullTeam;
    values.profileTeamId = profileTeam;

    // The member's scans: sixty-odd over fifteen hosts, so history pages, the
    // asset summary has all three verdicts and the badge page has every case.
    const hosts = [
      ["docs.kettle.test", CLEAN],
      ["status.kettle.test", CLEAN],
      ["cdn.kettle.test", CLEAN],
      ["mail.kettle.test", CLEAN],
      ["blog.kettle.test", CLEAN],
      ["api.kettle.test", CAUTION],
      ["app.kettle.test", CAUTION],
      ["auth.kettle.test", CAUTION],
      ["admin.kettle.test", CAUTION],
      ["files.kettle.test", CAUTION],
      ["legacy.kettle.test", EXPLOITABLE],
      ["www.kettle.test", CLEAN],
    ];
    let n = 0;
    for (const [host, counts] of hosts) {
      for (let i = 0; i < 4; i++) {
        await scan(member, host, counts, { at: daysAgo(40 - n), offset: i });
        n++;
      }
    }
    // The host report needs six public scans of one host for the trend chart.
    let latestStatus = null;
    for (let i = 0; i < 2; i++) {
      const row = await scan(member, "status.kettle.test", CLEAN, {
        at: daysAgo(3 + i),
      });
      latestStatus ??= row;
    }
    // Inserting scans straight into scan_history skips the write a finished
    // scan makes to host_reputation, and /host/{hostname} reads only that
    // table: without this row it is the "has not been scanned yet" page.
    await q(
      `INSERT INTO host_reputation
         (host, danger_score, severity_counts, last_scanned_at, source_scan_id,
          findings, response_headers, result_meta, scanned_url)
       VALUES ($1, 0, $2, $3, $4, $5, $6, $7, $8)`,
      [
        "status.kettle.test",
        JSON.stringify(summaryOf(findings(CLEAN))),
        daysAgo(3),
        latestStatus.id,
        JSON.stringify(findings(CLEAN)),
        JSON.stringify(RESPONSE_HEADERS),
        JSON.stringify({ scoreVersion: 3 }),
        "https://status.kettle.test/",
      ],
    );
    await scan(member, "old-scale.test", CAUTION, {
      at: daysAgo(90),
      scoreVersion: 1,
    });
    await scan(member, "private-only.test", CAUTION, {
      isPublic: false,
      at: daysAgo(6),
    });
    await scan(member, "private-only.test", CAUTION, {
      isPublic: false,
      at: daysAgo(5),
    });

    // shop.example.test: four scans, one failed, one incomplete, and two
    // completed ones whose findings overlap, differ and change severity, so
    // every group of the compare diff shows. The latest has 17 findings.
    await scan(
      member,
      "shop.example.test",
      {},
      { failed: true, at: daysAgo(4) },
    );
    await scan(member, "shop.example.test", CAUTION, {
      incomplete: true,
      at: daysAgo(3),
    });
    const scanA = await scan(
      member,
      "shop.example.test",
      { critical: 1, high: 2, medium: 4, low: 4, info: 3 },
      {
        at: daysAgo(2),
        offset: 2,
      },
    );
    const scanB = await scan(member, "shop.example.test", SEVENTEEN, {
      at: daysAgo(1),
      notes: "Checkout moved behind the new CDN on Monday.",
      teamId: kettle,
    });
    values.scanIdA = scanA.public_id;
    values.scanIdB = scanB.public_id;
    values.scanId = scanB.public_id;
    values.findingId = CATALOGUE.critical[0].id;
    values.memberId = member;
    // More history than the account panel shows at once, or its list has only
    // the rows the pages opened before it happened to write.
    for (let i = 1; i <= 10; i++)
      await q(
        `INSERT INTO admin_audit_log (admin_id, target_user_id, action, created_at)
         VALUES ($1, $2, 'view_user_detail', $3)`,
        [staff, member, daysAgo(i)],
      );
    values.hostname = "status.kettle.test";
    await q(
      `INSERT INTO scan_tags (user_id, scan_id, tag) VALUES ($1, $2, 'checkout'), ($1, $2, 'production'), ($1, $2, 'pci')`,
      [
        member,
        (
          await one("SELECT id FROM scan_history WHERE public_id = $1", [
            scanB.public_id,
          ])
        ).id,
      ],
    );

    // Five shares: one exploitable expiring in two days, two with warnings
    // (one listed publicly), two clean that never expire.
    const shareToken = hex(32);
    await scan(member, "shared.kettle.test", SEVENTEEN, {
      at: daysAgo(1),
      shareToken,
      notes: "Shared with the vendor for the March review.",
      listed: true,
    });
    await scan(member, "pay.kettle.test", EXPLOITABLE, {
      shareToken: hex(32),
      shareExpires: daysAhead(2),
    });
    await scan(member, "shop.kettle.test", CAUTION, {
      shareToken: hex(32),
      listed: true,
    });
    await scan(member, "cart.kettle.test", CAUTION, { shareToken: hex(32) });
    await scan(member, "help.kettle.test", CLEAN, { shareToken: hex(32) });
    values.token = shareToken;
    await q(
      `INSERT INTO host_badges (user_id, url, badge_token, scope)
       VALUES ($1, 'https://docs.kettle.test/', $2, 'user')`,
      [member, hex(24)],
    );

    // Support: three of the member's own tickets and one a teammate shared.
    async function ticket(owner, subject, status, messages) {
      const t = await one(
        `INSERT INTO support_tickets (user_id, subject, category, status, last_message_at)
         VALUES ($1, $2, 'other', $3, NOW()) RETURNING id`,
        [owner, subject, status],
      );
      for (const [i, [isStaff, body]] of messages.entries()) {
        await q(
          `INSERT INTO support_ticket_messages (ticket_id, author_user_id, is_staff, body, created_at)
           VALUES ($1, $2, $3, $4, NOW() - make_interval(mins => $5))`,
          [
            t.id,
            isStaff ? staff : owner,
            isStaff,
            body,
            (messages.length - i) * 30,
          ],
        );
      }
      return t.id;
    }
    values.ticketId = await ticket(
      member,
      "Scheduled scan skipped twice this week",
      "awaiting_user",
      [
        [
          false,
          "Our weekly scan of shop.example.test was skipped on Monday and again on Wednesday.",
        ],
        [
          true,
          "Both runs hit the concurrent scan cap while a deep scan was running. Can you tell me when the deep scan is scheduled?",
        ],
        [false, "It runs every Monday at 02:00 our time."],
        [
          true,
          "Thanks. Moving the weekly scan an hour later will keep them apart. Want me to do that for you?",
        ],
      ],
    );
    await ticket(
      member,
      "Export to PDF cuts off long evidence",
      "awaiting_staff",
      [
        [
          false,
          "The PDF export truncates the evidence block on the CSP finding.",
        ],
        [true, "We can see it too and are looking into it."],
      ],
    );
    await ticket(member, "Invoice address change", "resolved", [
      [false, "Can the invoice show our new address?"],
      [true, "Done, the next invoice will carry it."],
      [false, "Thank you."],
      [true, "Anything else?"],
      [false, "That is all."],
    ]);
    const sharedTicket = await ticket(
      colleague,
      "Team scans missing from the dashboard",
      "awaiting_staff",
      [[false, "Scans shared with Harbor Ops do not show on my dashboard."]],
    );
    await q(
      `INSERT INTO support_ticket_shares (ticket_id, shared_with_user_id, shared_by_user_id) VALUES ($1, $2, $3)`,
      [sharedTicket, member, colleague],
    );

    // Notifications of each kind the bell renders.
    const notify = (type, title, message, extra = {}) =>
      q(
        `INSERT INTO user_notifications (user_id, type, title, message, action_label, action_url, related_type, related_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [
          member,
          type,
          title,
          message,
          extra.label ?? null,
          extra.url ?? null,
          extra.relatedType ?? null,
          extra.relatedId ?? null,
        ],
      );
    const northwindInvite = await one(
      `SELECT id FROM team_invites WHERE team_id = $1 AND email = $2`,
      [northwind, accounts.member.email],
    );
    await notify(
      "team_invite",
      "Invitation to Northwind",
      "Dana Okafor invited you to join Northwind as a manager.",
      {
        relatedType: "team_invite",
        relatedId: northwindInvite.id,
      },
    );
    await notify(
      "support_reply",
      "Support replied",
      "There is a new answer on your ticket.",
      {
        label: "Open ticket",
        url: `/support?ticket=${values.ticketId}`,
      },
    );
    await notify(
      "cert_expiry",
      "Certificate expires in 9 days",
      "The certificate for shop.example.test expires soon.",
    );
    await notify(
      "domain_reverify_failed",
      "Domain check failed",
      "We could not find the verification record for kettle.test.",
    );
    await q(
      `INSERT INTO admin_notifications (cookie_id, title, message, type, variant, audience, is_active, is_dismissible, action_label, action_url)
       VALUES ($1, 'Maintenance on Sunday', 'Scans pause for ten minutes at 03:00 on Sunday.', 'bell', 'info', 'authenticated', true, true, NULL, NULL),
              ($2, 'New scan engine', 'The scanner has a new set of checks. Read what changed.', 'banner', 'info', 'all', true, true, 'Read the changelog', '/changelog'),
              ($3, 'Docs moved', 'The API reference has a new home.', 'toast', 'info', 'all', true, true, 'Open the docs', '/docs/api')`,
      [hex(8), hex(8), hex(8)],
    );

    // First run: one finished scan and no schedule (the watch card), and three
    // watched sites, one paused and one failing.
    await scan(watcher, "watch-me.test", CAUTION, { at: daysAgo(0) });
    for (const [host, active, failures] of [
      ["watched-one.test", true, 0],
      ["watched-two.test", false, 0],
      ["watched-three.test", true, 3],
    ]) {
      await scan(watched, host, CAUTION, { at: daysAgo(2) });
      await q(
        `INSERT INTO scheduled_scans (user_id, url, frequency, active, next_run_at, last_run_at, consecutive_failures, last_outcome, watch)
         VALUES ($1, $2, 'weekly', $3, NOW() + INTERVAL '5 days', NOW() - INTERVAL '2 days', $4, $5, true)`,
        [
          watched,
          `https://${host}/`,
          active,
          failures,
          failures ? "failed" : "completed",
        ],
      );
    }
    for (const host of ["team-one.test", "team-two.test"]) {
      await scan(seats, host, CAUTION, { at: daysAgo(1) });
    }

    // The profile account: everything the settings tabs show.
    await q(
      `UPDATE users SET pending_email = 'rae.new@layout-gate.test', totp_enabled = true,
         two_factor_method = 'app', totp_secret = $2, backup_codes = $3,
         avatar_url = $4, github_id = '9001', github_login = 'rae-kim', github_name = 'Rae Kim',
         discord_id = '4242', discord_username = 'raekim',
         scans_private_by_default = false
       WHERE id = $1`,
      [
        profile,
        encrypt("JBSWY3DPEHPK3PXP", encryptionKey),
        JSON.stringify([passwordHash(hex(8)), passwordHash(hex(8))]),
        `/api/v3/avatar/${profile}`,
      ],
    );
    // A 1x1 PNG, the smallest picture the avatar route serves.
    await q(
      `INSERT INTO user_avatars (user_id, image_data, content_type) VALUES ($1, decode($2, 'base64'), 'image/png')`,
      [
        profile,
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      ],
    );
    await q(
      `INSERT INTO sessions (id, user_id, expires_at, ip_address, user_agent)
       VALUES ($1, $2, NOW() + INTERVAL '5 days', '198.51.100.7', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)')`,
      [sha256(hex(32)), profile],
    );
    await q(
      `INSERT INTO device_trust (user_id, device_fingerprint, device_name, ip_address, user_agent, expires_at)
       VALUES ($1, $2, 'Firefox on Linux', '198.51.100.7', 'Mozilla/5.0 (X11; Linux x86_64)', NOW() + INTERVAL '20 days')`,
      [profile, sha256(hex(16))],
    );
    await q(
      `INSERT INTO github_connections (user_id, github_user_id, github_username, access_token_encrypted, scopes)
       VALUES ($1, 9001, 'rae-kim', $2, 'repo,read:user')`,
      [profile, encrypt(`gho_${hex(18)}`, encryptionKey)],
    );
    await q(
      `INSERT INTO discord_connections (user_id, discord_id, discord_username, access_token)
       VALUES ($1, '4242', 'raekim', $2)`,
      [profile, encrypt(hex(16), encryptionKey)],
    );
    for (const [name, scopes, expires] of [
      [
        "CI pipeline",
        JSON.stringify(["scan:write", "scan:read"]),
        daysAhead(5),
      ],
      ["Old integration", null, null],
    ]) {
      const raw = `vr_live_${hex(20)}`;
      await q(
        `INSERT INTO api_keys (user_id, key_hash, key_prefix, name, scopes, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [profile, sha256(raw), raw.slice(0, 12), name, scopes, expires],
      );
    }
    await q(
      `INSERT INTO webhooks (user_id, url, url_encrypted, url_host, name, type, active)
       VALUES ($1, '', $2, 'hooks.rae.test', 'Release channel', 'generic', false)`,
      [profile, encrypt("https://hooks.rae.test/vulnradar", encryptionKey)],
    );
    for (const [host, active] of [
      ["rae.test", true],
      ["staging.rae.test", false],
    ]) {
      await q(
        `INSERT INTO scheduled_scans (user_id, url, frequency, active, next_run_at) VALUES ($1, $2, 'weekly', $3, NOW() + INTERVAL '3 days')`,
        [profile, `https://${host}/`, active],
      );
    }
    await q(
      `INSERT INTO user_ai_configs (user_id, use_vulnradar_ai, provider, model_id, api_key_encrypted)
       VALUES ($1, false, 'openai', 'gpt-4o-mini', $2)`,
      [profile, encrypt(`sk-${hex(20)}`, encryptionKey)],
    );
    await q(
      `INSERT INTO notification_preferences (user_id, email_product_updates) VALUES ($1, false)`,
      [profile],
    );
    await q(
      `INSERT INTO data_requests (user_id, status, requested_at) VALUES ($1, 'completed', NOW() - INTERVAL '2 hours')`,
      [profile],
    );
    for (const [amount, ago] of [
      [900, 3],
      [900, 33],
    ]) {
      await q(
        `INSERT INTO billing_history (user_id, stripe_invoice_id, amount_cents, status, description, created_at)
         VALUES ($1, $2, $3, 'paid', 'Pro Supporter, monthly', NOW() - make_interval(days => $4))`,
        [profile, `in_${hex(10)}`, amount, ago],
      );
    }

    // Referrals: a joined member with link opens, sign-ups, a pending and a
    // paid reward, and one row per state for the admin tab; a member who left.
    const code = "KETTLE5";
    await q(
      `INSERT INTO referral_codes (user_id, code, terms_version, joined_at) VALUES ($1, $2, '1.1', NOW() - INTERVAL '60 days')`,
      [refJoined, code],
    );
    await q(
      `INSERT INTO referral_codes (user_id, code, terms_version, joined_at, left_at, disabled_at, disabled_reason)
       VALUES ($1, 'LEFTME1', '1.1', NOW() - INTERVAL '90 days', NOW() - INTERVAL '10 days', NOW() - INTERVAL '10 days', 'left')`,
      [refLeft],
    );
    for (let d = 0; d < 6; d++) {
      await q(
        `INSERT INTO referral_click_days (code, day, clicks) VALUES ($1, CURRENT_DATE - $2::int, 5)`,
        [code, d],
      );
    }
    const states = [
      ["signed_up", {}],
      ["signed_up", {}],
      ["converted", { converted_at: daysAgo(10) }],
      [
        "pending_payout",
        {
          converted_at: daysAgo(20),
          payout_due_at: daysAhead(10),
          reward_cents: 500,
        },
      ],
      [
        "paid",
        {
          converted_at: daysAgo(60),
          paid_at: daysAgo(30),
          reward_cents: 750,
          credit_expires_at: daysAhead(90),
        },
      ],
      [
        "reversed",
        {
          converted_at: daysAgo(40),
          reversed_at: daysAgo(35),
          reward_cents: 500,
        },
      ],
      ["rejected", { reject_reason: "self_referral" }],
    ];
    for (const [i, [state, extra]] of states.entries()) {
      const referee = await user(`referee-${i + 1}`);
      await q(
        `INSERT INTO referrals (referrer_user_id, referee_user_id, referee_email_hash, code, state, source,
           converted_at, payout_due_at, reward_cents, paid_at, credit_expires_at, reversed_at, reject_reason,
           plan, billing_interval, first_paid_cents)
         VALUES ($1, $2, $3, $4, $5, 'link', $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          refJoined,
          referee,
          sha256(accounts[`referee-${i + 1}`].email),
          code,
          state,
          extra.converted_at ?? null,
          extra.payout_due_at ?? null,
          extra.reward_cents ?? null,
          extra.paid_at ?? null,
          extra.credit_expires_at ?? null,
          extra.reversed_at ?? null,
          extra.reject_reason ?? null,
          extra.converted_at ? "pro" : null,
          extra.converted_at ? "month" : null,
          extra.converted_at ? 500 : null,
        ],
      );
    }
    values.referralCode = code;

    // Trials: one account that already had its trial, one whose trial ends
    // inside the reminder window (lib/billing/trial-offer.ts reads both here).
    await q(
      `INSERT INTO trial_claims (user_id, email_hash, card_fp_hash, plan, billing_interval, state, trial_end)
       VALUES ($1, $2, $3, 'pro', 'month', 'ended', NOW() - INTERVAL '30 days')`,
      [trialUsed, sha256(accounts["trial-used"].email), sha256("card-used")],
    );
    await q(
      `INSERT INTO trial_claims (user_id, email_hash, card_fp_hash, plan, billing_interval, state, trial_end)
       VALUES ($1, $2, $3, 'pro', 'month', 'trialing', NOW() + INTERVAL '40 hours')`,
      [
        trialEnding,
        sha256(accounts["trial-ending"].email),
        sha256("card-ending"),
      ],
    );
    await q(
      `UPDATE users SET subscription_status = 'trialing', billing_interval = 'month',
         current_period_end = NOW() + INTERVAL '40 hours' WHERE id = $1`,
      [trialEnding],
    );
    // The reminder sits in the dashboard's stats view; an account with no
    // scan gets the first-run panel instead and never sees it.
    await scan(trialEnding, "trial.example.test", CLEAN, { at: daysAgo(2) });

    await q("COMMIT");
  } catch (err) {
    await q("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    await client.end();
  }

  // What /demo?url=example.com shows: the demo scan is answered in the
  // browser (tests/e2e/routes), so the server never scans example.com.
  const demoFindings = findings(EXPLOITABLE);
  const fixtures = {
    demoScan: {
      url: "https://example.com",
      scannedAt: new Date().toISOString(),
      duration: 2400,
      findings: demoFindings,
      summary: summaryOf(demoFindings),
      responseHeaders: RESPONSE_HEADERS,
      remaining: 2,
    },
  };

  return { accounts, values, fixtures, password: E2E_PASSWORD };
}
