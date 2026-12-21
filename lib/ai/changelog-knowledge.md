# VulnRadar Changelog - AI Knowledge

_Auto-compiled from `lib/changelog/data.ts`._

This file is consumed by the AI system prompt at runtime so the
assistant can answer questions about specific versions, release
dates, and shipped features. When a user asks "what changed in
v2.3.0?" or "when was the API keys feature added?", answer from
this file. The latest release is always the first entry.

Versioning: major.minor.patch. The engine version (scanner rules)
and the app version (UI/backend) are tracked separately in the
config (see `lib/config/config-values.ts`).

Each release entry shows: version, date, title, summary, and every
change with its category tag and full description. Kinds of change:
breaking, security, added, improved, fixed, changed, performance,
removed, deprecated. Product areas (used from 4.0.0): engine, api,
admin, cli, extension, accessibility, selfhost.

---

## v4.0.0 - Unreleased **(highlights)**
**The Things That Were Written Down Twice**

The largest release since 3.0, and a pass over the whole product rather than one part of it. The theme that kept returning was facts written down in more than one place: a pagination parser copied seven times, a protocol list that silently dropped nine of the fifteen targets its sibling route accepts, API docs describing response shapes the routes do not return, and an example environment file that broke signup for anyone who copied it. Where a second copy earns its place it now has a test holding it to the first; where it did not, it is gone. Alongside that: admins can test a broadcast and save their own templates, the CLI's exit codes finally separate a failed security gate from a failed run, everything draggable works from the keyboard, and a set of performance fixes removed waiting that did not need to happen. Read Breaking Changes before upgrading.

### Changes
- [Share2] **[SECURITY]** **Sharing a Scan No Longer Lists It Publicly**
  Pressing Share now makes a private link and nothing else. A scan appears in the Public Scans directory only if you turn on List in Public Scans in the share window, whatever your old account setting says. The API follows the same rule: a share is listed only when the request sets publiclyListed to true. Scans you already listed stay listed, and you can unlist any of them from the share menu or the Shared page.
- [CreditCard] **[SECURITY]** **Stripe Setup Moves Into the Admin Panel**
  Creating the Stripe webhook endpoint and the plan products used to happen by opening an admin web address, which another site could trigger by sending a signed-in admin's browser to it. Both now run from a Stripe setup panel on Admin > Revenue, only for admins, after the admin password and a second factor, and a request from another site is refused. The webhook's signing secret is no longer shown by the app at all, not even when it creates the endpoint. Copy it from Developers > Webhooks > your endpoint > Signing secret in the Stripe dashboard into STRIPE_WEBHOOK_SECRET.
- [UserCog] **[SECURITY]** **Impersonating Staff Cannot Sign a User Out or Export Their Data**
  While staff are signed in as a user to look into a problem, they can no longer sign that user out of every device or download the user's full data export. Signing out everywhere also forgot the user's trusted devices and emailed them an alert that looked like a break-in. Both are refused with a message saying so. Staff who need either use the admin panel's own actions, which ask for a password and are recorded.
- [Lock] **[SECURITY]** **Account Responses Are No Longer Cached**
  Responses with account details, such as your profile, sessions and billing, did not tell browsers or proxies whether they could keep a copy, so a shared proxy or the browser's back button could show them again later. Every API response that does not choose otherwise now says not to store it. Public things that are meant to be cached, like badges, avatars and the API reference, keep their own settings.
- [Container] **[SELFHOST]** **The Docker Image No Longer Includes npm**
  The image came with npm, npx, corepack and yarn from its Node base, and the server never used any of them. The copy of npm also carried old versions of tar and cross-spawn with known security problems, which made the image fail vulnerability scans. They are removed, so the image only has Node. If you run VulnRadar from the Docker image, the database commands change: use docker compose run --rm app node scripts/migrate/migrate.mjs instead of npm run db:migrate, and node scripts/backup-db.mjs and node scripts/restore-db.mjs for backups and restores. The docs, the admin panel and the scripts' own help now show these commands. Installs from source can keep using npm run.
- [Image] **[IMPROVED]** **Share Cards Match the Site**
  The preview card that shows when a link to VulnRadar is pasted into Slack, Discord or a social post was an old hand-made picture of a different design, with a fake sample report. The home page card is now drawn from the same code as the check, host and shared-report cards, and shows the real result summary: a grade tile, the verdict, the findings bar and the risk score, SSL grade and check count. All four cards share one header, type scale and set of grade and severity colours taken from the app, and the check count on the home card is the real one.
- [ShieldCheck] **[SECURITY]** **A Docs Page for Sites That Want VulnRadar Out**
  Blocking VulnRadar is a new page under Scanning for website owners. It shows the exact User-Agent the scanner sends, a robots.txt group that keeps the crawler out of your pages, ready-to-paste rules for Cloudflare, nginx and Apache, and how to get a domain blocked on vulnradar.dev. It also says plainly what blocking cannot stop, since anyone can run their own copy of an open-source scanner, and which features only run against a domain the account has proved it owns.
- [CreditCard] **[ADDED]** **Billing Address at Checkout**
  Subscribing, starting a trial and buying credits now ask for your billing name and address, using Stripe's own address form, which knows which fields each country needs. It is saved on your Stripe customer record so your invoices show it, and the next checkout opens with it already filled in. VulnRadar does not keep a copy of it.
- [FileText] **[IMPROVED]** **VulnRadar Names Who Runs It**
  VulnRadar is now operated by WSLATL LLC, a Missouri company. The product, your account, your data and the free plan stay the same. The privacy policy and terms now name WSLATL LLC as the company responsible for VulnRadar. The footer, the legal pages, receipts and the pricing page name the company too, and the DMCA policy names a designated agent and answers at /dmca. Signed-in users see a one-time notice and nothing needs to be accepted again.
- [FileText] **[CHANGED]** **Refund Policy and Support Terms**
  There is now a Refund Policy at /refunds: your first purchase of a paid plan is refundable for 14 days, no questions asked. Renewals are not refundable, but you can cancel anytime and keep access to the end of the period. Unused credit packs are refundable within the same 14 days, used credits are not. The pricing FAQ and the billing docs said all purchases were final; they now say this instead. The Support Terms say support replies within 2 business days, Monday to Friday, US Central Time.
- [Heart] **[ADDED]** **An About Page and a Security Hall of Fame**
  /about says how VulnRadar started and who runs it. /security/hall-of-fame is where people who report valid vulnerabilities responsibly are thanked. No one is listed yet, and there is no paid bounty.
- [CreditCard] **[BREAKING]** **Four Plans: Free, Pro, Team and Business**
  Free, Core Supporter, Pro Supporter and Elite Supporter are replaced by Free at $0, Pro at $9, Team at $29 and Business at $79 a month, with two months free when billed yearly (ten monthly payments for the year). Every check runs on every plan, and every export (the compliance-mapped report included), diffing, the CLI, the GitHub Action, the basic badge, share-link expiry and email alerts stay free. Pro adds 10 monitored sites checked daily, Slack, Discord and Microsoft Teams alerts, an alert when a scan comes back worse, the badge builder, opening GitHub issues from findings, 200 scans a day and a bigger AI allowance. Team adds 30 sites every 6 hours and teams of up to 10 with roles. Business adds 100 sites checked hourly, teams of up to 50 and 7 years of history. Features that are not built yet, such as SSO or white-label reports, are not sold and are not on the pricing page.
- [Gauge] **[BREAKING]** **Nothing Is Unlimited Any More**
  Every limit on every plan is now a number. Scans a day are 20, 200, 750 and 2,000, scans at once 1, 3, 5 and 10, pages per deep scan 25, 100, 250 and 500, URLs per bulk scan 5, 25, 100 and 250, API requests a day 100, 5,000, 20,000 and 50,000, webhooks 1, 5, 25 and 100, and live-browser minutes a month 10, 60, 300 and 1,000. This replaces the 20,000 API requests a day cap that Elite was going to get: the old unlimited API keys, webhooks and scheduled scans on Elite become 25, 25 and 30 on Team. Free goes from 25 scans a day to 20, from 3 monitored sites to 2 and from 30 browser minutes to 10, and Pro Supporter's team and 3 seats are not on Pro.
- [Users] **[CHANGED]** **Where the Old Plans Went**
  Core Supporter and Pro Supporter accounts are now on Pro, and Elite Supporter accounts are now on Team. A migration rewrites the plan on your account the first time the new version starts, and a Stripe subscription bought before 4.0 is read as the new plan until it ends. Staff accounts without a higher paid or gifted plan are treated as Pro, which has no teams, so creating teams and inviting members stops for them. The super admin account is the exception: it is raised to Business, the top plan, as Elite was before. Existing teams and members stay.
- [CalendarClock] **[BREAKING]** **Nothing Changes Until the Plan-Changes Date**
  The new limits and gates start on a date an admin sets in Admin > Settings > Billing: 2027-03-02 as shipped, 60 days after the 4.0 release on January 1. Until then every account keeps the higher of its old and new limits, every feature that moves behind a plan stays on for everyone, and no scan history is deleted or hidden. Signed-in users see a notice on the dashboard and the Billing tab with the date and a link to their data export under Profile > Data, so you can take your history with you before anything changes.
- [Lock] **[BREAKING]** **What Moves Behind a Plan**
  From the plan-changes date, these need Pro: creating or switching a webhook to the Slack, Discord or Microsoft Teams format, the scan.regressed webhook event (the regression email stays free), saving custom badge options, and opening GitHub issues from findings. Every export format, the compliance-mapped report included, and choosing a share-link expiry stay free. Chat webhooks and saved badges you already have keep working: only creating or changing them is refused.
- [Database] **[BREAKING]** **Scan History Has a Window per Plan**
  Scan history is kept for 6 months on Free, 2 years on Pro, 3 years on Team and 7 years on Business, and you can still delete or unlist your own scans at any time. The window is enforced only from the plan-changes date, never before it, and never on an instance with billing turned off, so a self-hosted install keeps everything. Export first if you want older scans.
- [Globe] **[ADDED]** **Verified Domains Have a Limit**
  An account can now hold 3 verified domains on Free, 10 on Pro, 50 on Team and 200 on Business. Before 4.0 there was no cap. Domains you have already verified stay verified. The cap applies when you add another, and only from the plan-changes date.
- [Timer] **[CHANGED]** **How Often a Site Is Checked Is Part of the Plan**
  The fastest schedule a plan can run is weekly on Free, daily on Pro, every 6 hours on Team and hourly on Business, and the Free plan watches 2 sites, Pro 10, Team 30 and Business 100. After the plan-changes date a schedule past your plan's count is skipped and you get one email about it, and a schedule faster than your plan allows is slowed to the fastest cadence it allows and keeps running instead of being deleted.
- [Server] **[SELFHOST]** **Self-Hosted Installs With Billing Off Are Unaffected**
  With billing turned off nothing is gated and nothing is capped: every feature above stays on, no history is deleted, and no plan limit applies. The retention windows and the plan-changes date are admin settings, so an operator who does turn billing on can change any of these numbers.
- [Database] **[FIXED]** **The Policies Say How Long Scan History Is Kept**
  The Terms and the Privacy Policy said scan history was kept for as long as your account was active. It is kept until you delete it, unless a retention period is set for your plan, in which case a cleanup job deletes older scans. The Privacy Policy now also names Gravatar, which receives a hash of your email address when you sign up with a password, and Cloudflare, which proxies traffic to the site.
- [Bot] **[IMPROVED]** **Vera's Chat Bubble on Phones**
  Phones now get the same round chat bubble desktop has, sitting above the tab bar in the bottom right corner. Tap it and Vera opens full screen, the same as the Ask Vera tile in the More menu. It lifts clear of page action bars and the cookie notice. While a notification is showing the bubble slides away and the notification takes its corner, then the bubble comes back once the last one closes. An open chat is left alone.
- [Bot] **[FIXED]** **Vera's Replies Keep Their Spaces**
  When Vera looked something up partway through a reply, the words on either side of the lookup could run together, as in "I'lllook that up for you.Change them". Each part of a reply is now joined with a space, or a paragraph break after a lookup, in the chat and in the saved conversation.
- [Tag] **[FIXED]** **Plan Names in the Account Menu**
  The account menu showed the plan's internal id under your email. It now shows the plan's name, and so does the referral detail in the admin panel.
- [Bell] **[FIXED]** **No More Flashing 1 on the Bell**
  A staff notice you had already dismissed counted as unread for a moment on every page load, so the bell flashed a 1 and then cleared. A dismissed notice now stays out of the count from the start.
- [UserCog] **[FIXED]** **Banners No Longer Cover the Header**
  While staff impersonate an account, the warning bar at the top of the page covered the top edge of the site header. The impersonation bar, site notices and the cookie notice now all leave the header exactly the room they take.
- [ScanSearch] **[ENGINE]** **Two Checks Stop Reading Descriptions as Findings**
  The ViewState MAC check and the internal IP check fired on pages that only describe those problems, such as our own check catalogue. The ViewState check now needs a real __VIEWSTATE form field, and an internal address in page text counts only where a machine printed it: with a port, inside a URL, after a label, or in code, a link or a comment.
- [CalendarClock] **[API]** **Finding Types Retires With API v3**
  GET /api/v3/finding-types was the one v3 address meant to stay forever. It now retires with the rest of v3: it carries the Deprecation and Sunset headers with /api/v4/finding-types as its successor, and answers 410 on an instance that enforces the v3 sunset. The v4 address returns the same catalogue, so scripts only need the new path.
- [Shield] **[EXTENSION]** **Extension Privacy Section Matches the Extension**
  The privacy policy's browser extension section now says exactly what version 0.3.0 of the extension sends and keeps: Site Alerts drops the query string and the part after #, cuts a path that holds a secret (such as a password-reset link) down to the site's root, and never looks up local names like .local or .internal; a scan you start leaves out the part after # and any user name and password; and the list of what is stored on your device is now complete. It also says what older versions did differently.
- [Code] **[BREAKING]** **Command-Line Tool Now Tells Failed Checks From Failed Runs**
  Our command-line tool sends a signal when it finishes, so automated pipelines can react to it. It used to send the same signal whether your site failed a security check or the tool itself could not run, for example because of an expired key or a network problem. Now those are different signals, so a pipeline can tell a real problem with your site apart from a tool error. If your pipeline treats any failure the same way, nothing changes; if it checks for a specific number, you may need to update it to also handle the new one.
- [Webhook] **[BREAKING]** **Webhook Type Is Now Validated**
  A webhook sends your scan alerts straight to Discord or Slack. The setting for which kind of webhook it is used to accept anything typed into it, but delivery only actually understands Discord and Slack: a webhook saved with the type spelled "Discord" instead of "discord" silently sent plain data instead of a formatted message, while still reporting success. The system now checks this field and rejects anything that is not one of the valid options. If you set up a webhook, use one of those values, or leave the type out so it is worked out from the web address.
- [ShieldCheck] **[SECURITY]** **Active Probes and Form Logins Need the Server to Prove Itself**
  Verifying a domain proves you control its DNS, not every server a name in it points to: a verified owner could publish a record pointing at someone else's server and aim active probes or a form login at it. Those now also need the server itself to serve your verification token, the check port sweeps already used, and they connect only to the address that served it, so changing DNS afterwards cannot move them. A name that is an alias for another company's service is refused. Scheduled scans prove the server again on every run, and the per-target scan limit's exemption for owners asks for the same proof.
- [ShieldCheck] **[SECURITY]** **Subdomain Discovery No Longer Floods a Wildcard Server**
  A domain with a wildcard DNS record answers every name, so discovery used to send a request to the same server for every common name it tried, several hundred in all. Discovery now notices a wildcard, drops the names that only found it, and checks that server once. It also skips any discovered subdomain that has been blocked from scanning.
- [ShieldCheck] **[SECURITY]** **The Per-Site Scan Limit Counts the Server, Not Only the Name**
  The hourly limit on scans of one site was counted per domain name, so many cheap domains pointed at one server each got their own allowance. Each account now also has an allowance per server address, shared by every name it points at that address, so one account cannot multiply its budget for a server with extra domains. It is per account because thousands of unrelated sites share one address at Cloudflare, Fastly or CloudFront, and a shared allowance would let a few people scanning different sites lock everyone else out. Demo scans count per visitor. On top of that, each server address has a total across everyone, 2,000 scans an hour by default and adjustable in the admin settings, so many accounts each pointing a few names at one server still meet a limit.
- [ShieldCheck] **[SECURITY]** **A Lapsed Domain Verification Stops Counting Sooner**
  A verified domain whose DNS stopped answering stayed verified forever, because no answer was never treated as a failed check. One that has gone unconfirmed for twice the re-check interval is now marked as needing verification again. Blocking scans of your domain and unpublishing other people's scans of it also re-check the record first when it was last confirmed more than a day ago.
- [ShieldCheck] **[SECURITY]** **Deleting a Webhook No Longer Reveals Which Ones Exist**
  Deleting a webhook used to respond differently depending on whether its identifying code belonged to someone else or simply did not exist at all: one case returned "not found", the other returned "success". Comparing the two responses let someone work out which webhook codes were real. Both cases now return the same "not found" response. If you delete a webhook twice, the second attempt will now show as "not found" rather than "success", which is expected and not an error.
- [Lock] **[SECURITY]** **Completing a Password Reset Is Now Rate Limited**
  Requesting a password reset link was already limited to stop abuse, but actually using that link to set a new password was not limited at all. Each attempt to use a reset link ties up part of the database, so someone could send huge numbers of attempts and slow the service down for everyone, even though the reset codes themselves are far too long to guess. Completing a reset now shares the same limit as requesting one, closing that gap.
- [Lock] **[SECURITY]** **Scan Reports No Longer Store Your Actual Cookie Values**
  When the scanner found a problem with a cookie (a small piece of data websites use to keep you signed in) or with a pre-filled form field, it used to save the exact value as proof. For a sign-in cookie, that value can be used to access the account itself. This proof is kept with the scan and shown in the report and any exports. Cookie values are now replaced with just their length, and form values are hidden, while the report still shows enough detail to explain the problem. This is now checked automatically so it cannot be reintroduced by accident.
- [FileText] **[ADDED]** **Docs, Check Pages and Shared Reports as Markdown**
  AI tools and LLM agents can now read the documentation, every check page and category, and shared scan reports directly, without anyone exporting them. Add .md to the address of any of those pages to get it as plain Markdown, or ask for the page itself with an Accept header that prefers text/markdown. Each page links its Markdown version, and /llms.txt and /llms-full.txt list them. A shared report's Markdown follows the share link's rules: a revoked, expired or unknown link answers not found, it is kept out of search engines like the page, and it shows nothing the shared page does not.
- [ShieldCheck] **[ADDED]** **VulnRadar Scans Itself on Every Change**
  Every change to VulnRadar is now checked by scanning every page of our own public site with the same scanner customers use. If that scan finds a real problem, the change is stopped until it is fixed. Three known, harmless items are allowed through: two notes about a styling choice we made deliberately, and the description of our own API, which we publish on purpose. Everything else must come back clean, and the scanner is given no special treatment for being pointed at our own site.
- [Mail] **[ADDED]** **Send Yourself a Test Broadcast First**
  When staff write an announcement email to send to users, they can now send a test copy to themselves first, using the exact same layout and unsubscribe link a real recipient would see, before sending it to everyone. Sending a test does not save a draft, create a recipient list or add a history entry, so it can be tried as many times as needed. The test email's subject is marked [TEST] so it can never be mistaken for the real thing, and there is a limit on how many test sends can happen in a row.
- [FileText] **[ADDED]** **Save Your Own Broadcast Templates**
  Staff sending announcement emails used to be limited to seven built-in templates; adding another required a code change. They can now save the current subject and message as a new template, which then appears for every staff member to reuse. Saving under a name that already exists replaces that template rather than creating a duplicate. If a staff member leaves, the templates they created stay in place, and creating, changing or deleting a template is recorded for accountability.
- [Bot] **[ADDED]** **The Assistant Can See How Much of Your Limit Is Left**
  If you ask the in-app assistant why a scan will not start, it can now check exactly how much of your daily scan limit you have used, using the same figure that actually decides whether your next scan is allowed. Before, it could see your limit but not your usage, so it had to guess. It can also now tell you which specific problems a scan found, rather than only how many were high, medium or low severity.
- [Bot] **[IMPROVED]** **Vera Looks Things Up While It Answers**
  The in-app assistant now has tools. It searches the documentation, the feature list, the changelog and the legal pages itself and opens the page that answers the question, finds the scanner checks for a topic and reads one check's fix steps, and, for you only, opens your own scans, findings, plan and today's scan quota. Before, it only knew what a slash command or a keyword match had pasted in ahead of your question, so anything those missed was answered from memory, and a follow-up about a scan you had loaded earlier was answered from text that had already been trimmed away. While it looks something up, the chat shows what it is checking. Self-hosted models that cannot use tools still work: the assistant notices, answers without them, and attaches the best matching excerpts to each question instead.
- [Search] **[IMPROVED]** **Vera Finds Checks by Topic**
  Vera can list the scanner checks for a topic, a category or a severity, so asking which checks cover cookies no longer needs an exact check id. It also takes the id a finding carries in your scan, such as hsts-missing followed by its code, and offers the closest real ids when one is wrong. Asked what is new, it reads the latest published release rather than one still in progress, and says when a version you name has not been published yet.
- [Zap] **[PERFORMANCE]** **Vera's Docs Lookups Are Shorter**
  A docs search now returns a short excerpt from each of the best matching pages, one result per page, plus the text of the best one, and Vera opens a page in parts when it needs the rest. A search used to return every matching section whole, often more than 7,000 characters, and every later step of the same answer paid for that text again. Long release notes come back in parts the same way.
- [Sparkles] **[IMPROVED]** **Vera Answers Without Showing Its Working**
  Replies used to come with a "View reasoning" section holding the model's private working-out, and some models wrote it straight into the answer. The server now removes all of it before a reply leaves, so you only ever see the answer, and conversations saved before this change are shown the same way. Vera still thinks before answering where the model supports it; that thinking just stays private.
- [MessageSquare] **[IMPROVED]** **Vera Asks When It Does Not Understand**
  A message like "asdf" or "test" used to be matched against the documentation letter by letter, and the assistant would answer a question nobody asked: one reply explained a version manager that happens to be called asdf. It now says it did not catch what you need and offers a few things it can help with. It also answers general website security questions, such as which headers every site should send, which its own suggested questions were asking all along.
- [Bug] **[FIXED]** **MiniMax's Anthropic Address Works As Documented**
  Setting the AI address to https://api.minimax.io/anthropic, the address MiniMax gives for Anthropic-style tools, made every AI request fail with Not Found, because the app added /messages straight after it and MiniMax serves /anthropic/v1/messages. A bare /anthropic address now gets the /v1 it needs, for the assistant, finding checks and summaries alike, and an address that already names a version is left as it is.
- [Bug] **[FIXED]** **Activity Caption No Longer Covers the Scan Form**
  Once an account had scan activity, the line describing the activity chart for screen readers, the one that starts Scan activity from, showed on screen on top of the scan form. The hidden table that carries it now hides its caption too, and a test keeps any table from being hidden the way that let the caption through.
- [Bug] **[FIXED]** **Large Pages No Longer Report eval() Their Text Mentions**
  The scanner reads the first megabyte of a page. On a large page built with Next.js, the cut usually lands inside the block of page text the framework sends along with the HTML, and that half block was mistaken for the site's own code, so a page that merely mentioned eval() could be reported for running it. Our own check reference failed our own scan this way. A cut-off block of page text is now recognised for what it is, while any other cut-off script is still checked as code.
- [MessageSquare] **[ADDED]** **Tell Vera Whether a Reply Helped**
  Each of Vera's replies now has a thumbs up and a thumbs down. Pressing one again takes the vote back. Votes are visible only to the staff who review chats, next to the reply they are about, so an answer people keep marking unhelpful can be found and fixed. Your data export includes them.
- [Search] **[ADDED]** **Staff Can Find Chats That Went Wrong**
  The AI chats page in the admin panel now counts replies rated unhelpful and replies that failed over the last seven days, and either number filters the list to the conversations behind it. Opening a conversation shows, under each reply, which model wrote it, what it looked up first, roughly what it cost, how it ended and the reader's vote. A list that fails to load now says so instead of quietly showing the last page it had.
- [Bug] **[FIXED]** **Assistant Finds the Check You Ask About**
  Asking the assistant about a check id, for example csp-missing, was meant to explain that check and how to fix it, but the lookup never found any check: it searched a file whose headings were written differently from what it looked for. It now reads the check straight from the scanner's own definitions, fix steps and code examples included. A scan that failed or is still running is now reported as exactly that, instead of as a scan with no findings.
- [Bug] **[FIXED]** **Vera No Longer Names Checks That Do Not Exist**
  The assistant's built-in examples listed eleven check ids VulnRadar has never had, such as env-file-exposed and cookie-no-secure, so it told people to look for findings they could never get. The examples are now read from the scanner itself, and a test fails if one of them ever stops existing.
- [Shield] **[SECURITY]** **Chat Messages Can No Longer Carry Oversized Payloads**
  The chat used to accept large blocks of reference text from the browser on a much bigger allowance than ordinary messages, and anyone could claim that allowance by typing the block's opening tag, which made each message far more expensive to answer than it should be. Reference text is now added only by the server, and only to the message that asked for it, so a long conversation no longer re-sends whole documents with every question either.
- [ShieldCheck] **[SECURITY]** **Chat Replies No Longer Reveal the AI Provider's Address**
  Every chat reply carried a header with the address of the AI service the deployment uses. Nothing in the app read it, and on a self-hosted install it could reveal an internal address. It has been removed, and the assistant no longer passes your email address to the AI provider when it looks up your account.
- [Settings] **[FIXED]** **Turning AI Off Now Turns the Chat Off**
  Turning the assistant off under Profile, AI settings hid the chat button, but the chat itself still answered if it was called directly. It now refuses, the same as the other AI features do.
- [Languages] **[FIXED]** **Translated Support Replies Never Include the Model's Notes**
  Some AI models write their working-out into the answer itself. When one of those translated a support ticket, that working-out could end up in the translated message the other person read. It is now removed first, and a translation that fails is logged for staff instead of disappearing without a trace.
- [ServerCrash] **[IMPROVED]** **AI Verification Stops at a Wrong Key Instead of Logging Every Finding**
  When the AI provider refused the deployment's key or did not recognise the configured model, verifying a scan still sent every finding and logged one error for each, which buried the cause under dozens of identical rows. It now stops at the first refusal and logs one line that says to check the AI key and model. An endpoint that rejects the reasoning setting is likewise noted once, not on every call.
- [Activity] **[IMPROVED]** **Failed Scans Now Say Why They Failed**
  A scan that did not finish used to be recorded the same way whatever the reason: a scan you cancelled, one refused because a daily limit ran out, one that never got its turn in a bulk batch, and one that crashed inside the scanner all counted as the same kind of failure, which is how the admin health page could turn red when nothing was wrong. Each failed scan now records which of these it was, and scans that failed before this change are sorted into the right kind automatically on the next start.
- [Search] **[IMPROVED]** **Every Admin Audit Entry Can Be Read and Filtered**
  About a third of the actions written to the admin audit log had no readable label and no filter, so they showed up as raw internal names that could not be searched for. Every action now has a label and a category, including new Staff and Logs and data filters for staff invites, log clears, exports and backups, and a test fails if a new action is ever logged without one.
- [Shield] **[SECURITY]** **The Contact Form Has Its Own Rate Limit**
  The contact form shared one limit of 100 requests an hour with the whole API, so it could be used to send a lot of mail before anything stopped it. It now has its own much tighter limit, and creating support tickets and changing their status have limits of their own too. Each can be adjusted under Admin, Settings, Rate Limits.
- [Activity] **[FIXED]** **Scans That Stop Now Say Why**
  A scan you cancelled, one turned away by a daily limit, one a bulk batch never reached and one the scanner itself broke on are now recorded as different things, and the message you see follows the real reason. A database fault is no longer reported as your site timing out. The scan status API returns the reason as failureKind, and the admin Overview counts only real scanner failures, so a busy day of cancels no longer turns it red.
- [Globe] **[FIXED]** **A Site That Is Down No Longer Fails the Whole Scan**
  When a site refuses the connection, times out, serves a certificate the scanner rejects or redirects to another host, the scan now finishes the checks that do not need the page (DNS, TLS, reputation) and lists the page as not checked, instead of failing before any of them ran. A scheduled scan of a site that went down still emails you the first time, the same as before.
- [RefreshCw] **[FIXED]** **Redirecting Sites Stop Re-Alerting on Every Scan**
  A scan now keeps the address you asked for, so a site that redirects (HTTP to HTTPS, or the bare domain to www) is matched with its previous scan. Critical and high findings that have not changed no longer send a new alert email and webhook every time. Scans of plain-HTTP sites also no longer record the server's IP address as the scanned URL.
- [Bug] **[FIXED]** **Plain-HTTP Sites That Redirect Scan Properly**
  Scanning an http:// site that redirected to a page on itself, such as /login, failed with a 'redirect to a different host' error even though nothing left the site. The redirect is now followed on the same host.
- [Timer] **[FIXED]** **The Page Fetch Timeout Setting Works**
  The scan fetch timeout setting could only make a page fetch shorter, because a built-in 15 second limit always cut it off first. The setting now governs the fetch, up to two minutes, so slow sites can be scanned.
- [Gauge] **[IMPROVED]** **The Scanner Queue Shows Real Failures and Can Cancel a Scan**
  The admin Scanner Queue's Failed count now counts only scanner failures, with cancelled, refused and never-run scans counted on their own and failures grouped by reason. Each row links to its user and scan, failures show how long they really ran, and an admin can list the scans in progress and cancel one after confirming.
- [Layers] **[FIXED]** **Crawls Keep Their Results**
  A crawl that reaches its time limit now stops taking new pages, finishes with the pages it already scanned and is marked as partial, instead of failing and throwing them all away, and you are not charged for pages it never started. A crawl stopped by your daily limit counts what it skipped, and a cancelled crawl no longer leaves its page results behind in History.
- [Eye] **[FIXED]** **Pages Nobody Read Are No Longer Shown as Clean**
  A crawled page that could not be fetched, or answered with a bot challenge, was saved as a clean scan in History. It is now listed as a page that was not read, with the reason, including when it was the only page the crawl tried. A scan that finished without reading part of the site shows as Partly checked instead of Clean, and History's Clean filter no longer includes scans that are running, failed or were cancelled.
- [Database] **[FIXED]** **Your Last Real Result Stays Put**
  The dashboard, Assets and the badge builder now use each site's latest completed scan. A rescan that is still running, failed or was cancelled no longer wipes a site's findings or makes it look safe.
- [List] **[IMPROVED]** **An Easier History List With a Screen Reader**
  Each History row is now one button for the scan, with its tags and actions menu beside it rather than inside it. Severity counts say their severity aloud, and the filter menus announce the active choice.
- [ShieldCheck] **[SECURITY]** **Safer List Errors and a Limit on Badge Requests**
  Failure reasons in the History and dashboard lists are worded for people, the same as the scan status page, instead of the stored error text. The public badge image is now rate limited per address.
- [CalendarClock] **[FIXED]** **Hourly Schedules Run on Every Slot**
  Hourly and every-6-hours scheduled scans could skip most of their runs each day depending on the hour they were created. They now run on every slot, and schedules that were parked too far ahead are pulled back to their next slot when the app starts.
- [Globe] **[FIXED]** **A DNS Outage No Longer Revokes Verified Domains**
  A DNS timeout during the periodic domain re-check used to mark verified domains as needing verification again and switch off active scanning for them. A lookup that gets no answer now leaves the domain alone and is retried later. When a domain really loses its verification record, its owner now gets a notification.
- [Key] **[IMPROVED]** **Sign-In Failures Are Logged**
  When signing in with GitHub or Discord fails at the provider, the error log now records which provider, which step, the HTTP status and the provider's error code, so a wrong client secret or redirect address is visible to admins. Codes, tokens and response bodies are never logged.
- [Search] **[ADDED]** **Trace an Error to Its Request or Scan**
  Every row in Admin, Error Logs now shows the request and the scan it belongs to, and clicking either shows only that request's or scan's rows. Uncaught server errors record the method, path and route. During a burst of errors the panel now says how many were left out and which message repeated, instead of quietly looking complete.
- [Activity] **[ADDED]** **Background Worker Health on the Overview**
  The admin Overview now shows whether the cleanup, stale-scan, scheduled-scan, digest, domain re-check and backup workers are running. A worker goes red after three failures in a row and amber if it stops ticking, and a separate row counts scheduled scans more than 30 minutes overdue.
- [ScanSearch] **[ADDED]** **Admin Scan Inspector**
  Staff with scan access can open any scan from a user's recent scans and see its status, why it failed, the stored error, timings, result details and findings. Failed, cancelled and queued scans no longer show as 0 findings in that list, and every look is recorded in the audit log.
- [BarChart3] **[ADDED]** **Usage Meters, AI Spend and Credit Corrections for Admins**
  A user's admin panel now shows scans today, AI tokens and GitHub review tokens against their limits. The billing overview gains an AI usage section with the heaviest accounts. A wrong credit grant can be corrected with a Remove option that never goes below zero, needs a reason and your password, and records the balance before and after.
- [Users] **[IMPROVED]** **Admin Directory, Filters and a Faster Panel**
  The Staff tab now lists every staff role, including billing, security analyst, content manager and ops accounts that were missing. The user list filters by status, plan and role and finds an account by id. Audit log search and filters now cover the whole log rather than the rows on screen, each account has an Account history card, and opening a user is far lighter on the database.
- [Shield] **[SECURITY]** **Admin Deletions and Exports Tightened**
  Deleting a user's scans from the admin panel, or purging a blocked domain, now also removes the public host pages built from those scans, which used to stay online. Audit log export is limited to the roles that can use it. Password emails sent from the admin panel no longer carry an unsubscribe link.
- [Mail] **[SECURITY]** **The Contact Form No Longer Relays Strangers' Text**
  The staff email for a contact submission is now a short pointer to the admin contact inbox, with no message text and no reply-to address, and the confirmation no longer greets whatever name was typed. An old, unused landing-page contact endpoint, which could mail any text to any address, is removed. Both are the kind of thing spam filters score against the sending domain.
- [MailOpen] **[IMPROVED]** **Rejected Emails Can Be Traced**
  Email Logs now records each email's template, From address, mail relay, the relay's reply code and the step it refused, plus the message id on success. You can search by error or template, failed rows show their error, and a strip groups the last day's most common failure reasons. The server also introduces itself to the relay by your app's domain instead of a loopback address.
- [Zap] **[FIXED]** **Broadcast Text Is Built Quickly From Broken HTML**
  Turning an announcement's HTML into its plain-text version could take seconds on markup with thousands of broken tags. A tag left open that long now ends the text, the same way an unclosed comment does, so the conversion stays fast whatever it is given.
- [Bell] **[FIXED]** **One-Click Unsubscribe Only Turns Off Its Own Category**
  The Unsubscribe button Gmail and Yahoo show used to switch off every email category except security alerts, sign-in and password warnings included. It now turns off only the category of the message you clicked it on, and security notices no longer carry it. Tips and guides is now correctly off for accounts that never chose.
- [Mail] **[IMPROVED]** **Better Broadcast Emails, and Accounts Keep Their Language**
  The plain-text version of a broadcast now reads like the HTML one, with every link's address, and the header logo is an image Gmail and Outlook can show. New accounts, including ones created by signing in with GitHub or Discord and by staff invites, now keep the language they signed up in.
- [Monitor] **[FIXED]** **Long Scans No Longer Look Failed on the Dashboard**
  The dashboard now waits as long as the server's scan and crawl limits allow instead of a fixed few minutes. If it does stop waiting, it says the scan is still running and points you to History, instead of showing a failure for a scan that goes on to finish.
- [Lock] **[SECURITY]** **A Link Can No Longer Start a Scan for You**
  Opening a dashboard link with a site address in it now fills in the scan form and waits for you to press Scan. A scan only starts on its own after you chose Scan this site again or Scan on a discovered subdomain, so another site cannot spend your daily scans.
- [Eye] **[IMPROVED]** **Screen Readers Hear Scan Results, and Findings Keep Your Place**
  The dashboard announces when a scan completes, with its number of findings, or fails, in all six languages, and moves keyboard focus to the new view. A finding has its own heading and takes focus when you open it, and going back returns you to the row you came from.
- [Users] **[FIXED]** **Leaving a Team Works**
  The Leave team button failed for everyone but the owner: members and viewers were told they lacked permission and admins got a server error. Leaving now works as the docs describe. Team actions that the server refuses keep their confirmation open with the reason, renaming keeps your text when it fails, and the rename field fits on a phone.
- [ShieldCheck] **[SECURITY]** **The Alert Webhook Address Is Treated as a Secret**
  The admin alert webhook address is no longer shown after saving or written to the audit log, so staff below admin cannot read it. If you saved one before this release, rotate it.
- [Bell] **[FIXED]** **Admin-Only Notices Reach Admins Only**
  A site notice aimed at admins was also shown to support, billing, ops and every other staff role. It now reaches admin and super admin accounts only.
- [Shield] **[SECURITY]** **Host Report Previews Show Only Real Hostnames**
  The social preview image for a host report with no public scan printed whatever text was in the link. It now shows the hostname, or a generic title when the link is not one.
- [Settings] **[IMPROVED]** **Timeout Settings Say What They Affect**
  The admin help for the page fetch timeout and the two async-check timeouts now says which scans each one governs and how they relate.
- [BarChart3] **[FIXED]** **Billing Changes and Unmatched Payments Are Recorded**
  When Stripe no longer recognises a stored subscription and the billing page moves the account to its fallback plan, that is now logged with the user, the plan lost and the subscription, and staff get an alert. A Stripe payment or subscription that matches no account now raises a critical alert instead of a plain log line, or nothing.
- [ServerCrash] **[IMPROVED]** **Browser Session Problems Are Logged**
  A refused browser session release, a usage record that failed to save after a screenshot or sign-in scan, and database errors in the browser session endpoints now reach the admin error log with the session and user, instead of disappearing.
- [Shield] **[SECURITY]** **Support Tickets Cannot Flood the Inbox**
  Opening a ticket is limited per account, closing one no longer frees its slot at once, flipping a ticket between resolved and reopened is limited too, and staff get at most one reopen email per ticket per hour.
- [Search] **[ADDED]** **Search, Paging and Assignment in the Support Inbox**
  Staff can search tickets by subject, owner email or number, page through every ticket instead of stopping at 200, take a ticket with Assign to me, and filter to their own. Status changes and assignments appear in the audit log. Contact form messages can be read in the inbox too, with whether the staff email about each one was delivered.
- [Eye] **[FIXED]** **Support Tickets Keep Keyboard Focus**
  Opening a ticket, going back, starting a new one or sending a reply no longer drops keyboard and screen reader users to the top of the page. The reply box stays put while the thread reloads, a sent reply is announced, and messages written in another language are read in that language.
- [Filter] **[ADDED]** **Promoted Auto-Tag Rules Can Be Removed**
  Engine feedback now lists every auto-tag rule saved from an AI tag, with what it matches and who promoted it, and an admin can remove one after confirming. New scans stop getting the tag and the removal is audited. The AI tag candidates list loads with a fixed handful of queries however many tags exist, and its errors are traceable.
- [Menu] **[FIXED]** **The Navigation No Longer Hides Behind the Header Buttons**
  On tablets and small laptops the top navigation ran underneath the notification, language and theme buttons, which hid its last links in every language. The links now sit inline from 640 pixels wide, scrolling sideways when a translation does not fit, with language, theme and the rest in the account menu; phones use the tab bar. The public top bar also fits a 768 pixel tablet and a 375 pixel phone in French or German.
- [Layout] **[FIXED]** **A Failed Page Keeps the Header and a Way Back**
  When a page fails to load you now keep the header, footer and page heading, with a Back to scanner button next to Try again, instead of a bare error screen.
- [Bell] **[IMPROVED]** **Easier Notifications and Language Menu**
  Notification actions are bigger tap targets, each notification has one dismiss button, and focus moves to the next one when you dismiss. The language menu tells screen readers which language is selected, says when saving fails, and keeps keyboard focus after you choose.
- [Zap] **[IMPROVED]** **Less Code on Every Page**
  The command palette, the terms dialog, the Discord and GitHub prompts and the backup code reminder now load only when they are needed, so the landing and docs pages download less. The settings page downloads each tab when you open it, and the Repos page looks up only the repositories you picked instead of listing your whole GitHub account first.
- [Eye] **[FIXED]** **Focus Comes Back After a Dialog Closes**
  Cancelling, escaping or confirming a dialog now returns keyboard focus to the button that opened it, or to the page heading if that button is gone, and dropdown selects keep focus on their trigger. A failed save shows its reason inside the dialog instead of behind it.
- [Smartphone] **[FIXED]** **The Cookie Notice No Longer Hides Dialog Buttons**
  Tall dialogs, such as the crawl page picker, keep their footer buttons visible above the cookie notice on small screens.
- [Target] **[FIXED]** **One Tab Stop per Button**
  Buttons that link somewhere on the landing page, top bar, pricing, demo and footer were a button inside a link, so keyboard users tabbed through each one twice. Each is now a single link with a visible focus ring.
- [Table2] **[FIXED]** **The Pricing Table Keeps Its Labels on Phones**
  Scrolling the plan comparison table sideways on a phone now keeps the limit names pinned on the left, and the table can be scrolled from the keyboard. Pricing and the demo also match the landing page's sections and buttons.
- [FileText] **[FIXED]** **Docs and Legal Pages Work Better on Phones**
  The docs contents drawer opens below the header so its close button can be tapped, and the side rails stay below an announcement banner. The legal pages show the English-version notice only to readers in another language, under the title. Links on check pages and the legal index have proper tap targets, and check pages list their fix steps as a plain numbered list.
- [List] **[IMPROVED]** **The Changelog Loads on Request**
  The changelog no longer loads older releases as you scroll, so the footer is reachable straight away. A Load more releases button reads further back.
- [Columns3] **[FIXED]** **Compare Recovers From a Deleted Scan**
  Reopening a saved comparison whose scan you have since deleted left a blank Compare page with only an error. You now land on the host picker, and Compare in the navigation resets the page.
- [UserCheck] **[IMPROVED]** **Password Managers Now Recognise the Sign-In Field**
  The email box on the sign-in and sign-up pages was labelled in a way that password managers did not recognise as the username field they should pair with your saved password, so some password managers would not offer to fill it in automatically. It is labelled correctly now, and it was our own scanner that caught the problem on our own site.
- [Palette] **[IMPROVED]** **A Calmer, More Consistent Interface**
  A round of visual polish across the site: sections on the landing page are now separated by a subtle background change instead of a thin line, buttons visibly respond when you press them, and cards no longer have a mismatched drop shadow. Menus, checkboxes and tabs now share the same rounded corners as the rest of the interface, and marketing buttons are pill-shaped while buttons inside the app itself stay rectangular. On your first visit, the site now matches your device's light or dark setting, defaulting to dark if that cannot be detected.
- [Layers] **[IMPROVED]** **Every Pop-Up Panel Now Opens the Same Way**
  Pop-up panels, such as sign-in, confirmations, the quick search box and others, already looked the same but opened differently: some slid in, one zoomed, and others simply appeared with no animation at all. They now all open with the same smooth motion, so panels that are meant to look identical now also behave identically.
- [ServerCrash] **[IMPROVED]** **See Which Scans Failed, Not Just How Many**
  In the admin area, the scanner queue used to show only a number of failed scans, with nothing behind it. That number now expands to show the failures grouped by error message, so 25 identical timeouts no longer look the same as 25 unrelated problems. The details only load when opened, rather than being sent automatically every 45 seconds, which also stops customer web addresses being sent over the network unnecessarily. On the billing overview page, the list of overdue accounts now shows as cards on a phone screen instead of a wide table you had to scroll sideways to read.
- [Target] **[FIXED]** **Icons Now Line Up With the Text Beside Them**
  An icon placed next to a line of text was sitting slightly too high, about four pixels above where it should be, in 18 places across the app. The shared icon component has been corrected so icons now line up properly with the text beside them.
- [Layout] **[FIXED]** **The Pricing Page Fits Small Phones**
  On a narrow phone, the plan comparison table on the pricing page made the whole page wider than the screen: the page was drawn zoomed out, and the cookie notice at the bottom ran off the right edge with its button out of reach. The same hidden table label that caused it sat in the table on the homepage, in the documentation tables and on the comparison pages, and all of them now stay inside their own scrolling area.
- [Smartphone] **[FIXED]** **Pages No Longer Swipe Sideways on iPhone**
  Some pages could be dragged left and right on an iPhone even though nothing on screen was actually wider than the phone. This was caused by a mismatch in how two different page elements handled overflow. It is fixed, and every page now measures exactly the width of the screen.
- [Shield] **[FIXED]** **The Status Badge Uses the Correct Brand Colour**
  The small status badge that sites can embed to show their scan result was drawing its warning colour in a generic yellow, one shade off from the product's actual amber. Because this badge appears inside other people's websites and README files, there was no way to notice or correct it there. It now uses the correct brand colour directly, and an automated check compares it against the real colour rather than a copy that could drift.
- [Gauge] **[PERFORMANCE]** **Less Waiting on the Pages You Use Most**
  Several of the most-used pages, including the scan detail page, used to load two pieces of information one after another even though neither needed to wait for the other; they now load together. A bulk scan used to save each web address to the database one at a time while holding up other work behind it; it now saves them all in one step. Scans that require signing in to the target site used to briefly freeze the server for about a second each, slowing down everything else happening at the same time; they now run without causing that slowdown.
- [Download] **[PERFORMANCE]** **Audit Log Exports No Longer Strain the Server**
  Exporting the admin audit log, the record of who did what, used to load up to a year of entries into the server's memory all at once before building the file, which on a busy day could have slowed the whole site down for everyone. The export now builds the file in smaller pieces instead. You still get the complete log, and if something goes wrong partway through, the download stops rather than quietly producing a file that looks complete but is missing data.
- [Search] **[PERFORMANCE]** **The Public Scans Page Loads Faster**
  The public scans directory, the page listing scans people have chosen to make public, had to search through the entire scan history on every visit to work out which entries to show, then count them again separately. The database has now been set up to find exactly those entries directly. This page is public and read by search engines, so it was the page that needed the improvement most.
- [AlertTriangle] **[ENGINE]** **Bulk Scans No Longer Drop Addresses Without Explanation**
  Scanning many web addresses at once only recognised six of the fifteen address types the scanner actually supports. If your batch included an email server, file transfer, remote login or database address, for example, it was silently left out of the results with no error explaining why, even though scanning that same address on its own worked fine. Bulk scans now accept the same range as single scans, and if an address type genuinely is not supported, the error message now names all fifteen types that are.
- [ServerCrash] **[ENGINE]** **A Scan That Failed Silently Now Leaves a Record**
  In rare cases, usually when the database itself was having problems, the system could not even record that a scan had failed, and the error explaining why was simply discarded. The scan would then sit stuck as "pending" or "running" with nothing to explain what went wrong. Those situations are now written to the admin error log with the scan's id and the reason, without affecting the rest of the service.
- [ScanSearch] **[ENGINE]** **Secret Key Checks Now Look Inside the Page's Own Scripts**
  The checks that look for exposed secret keys used to strip out all script code from a page before searching it, so that example code shown on documentation pages would not trigger a false alarm. That also removed the page's own working scripts, which is exactly where a real leaked key usually appears, so a key accidentally left in a page's own script was never caught. The checks now look inside real scripts too, while still skipping example code blocks and technical data the page uses internally, so documentation pages still do not falsely report themselves.
- [Globe] **[ENGINE]** **Checks Judge the Page That Was Actually Loaded**
  If you scanned a plain http:// address that redirected to the secure https:// version, the scanner judged the secure page as if it had loaded over the insecure connection. A check that only matters for secure pages never ran, an unrelated warning about plain connections fired even though the site does redirect to safety, and two other checks were skipped entirely. The scanner now judges the actual page it ends up on, and your previous notes on existing findings still carry over, since problems stay tracked against the address you originally typed in.
- [Layers] **[ENGINE]** **One Misconfiguration, One Finding**
  Some newer checks were meant to combine with older, similar checks into one finding, but the matching setup on the older side was missing, so they never merged. One misconfigured cookie could show up as nine separate findings, one flawed policy as four, and some issues repeated two or three times over. These now correctly merge into a single finding that lists which checks agreed. This is now tested automatically, which caught seven merge rules that had silently stopped working.
- [ShieldCheck] **[ENGINE]** **Security Policy Checks Now Look in Both Places**
  A website's security policy, which restricts which scripts and resources it can load, can be set two different ways: as a hidden instruction in the page's code, or as a setting sent by the server. Eleven checks only looked at the server setting, so a site using the in-page version was wrongly told it had no policy at all. Both places are now checked. Several smaller accuracy fixes went in alongside this, including rules that only apply to the server version, which are still checked only there, and other logic errors that caused missed or incorrect results.
- [FileSearch] **[ENGINE]** **Talking About a Problem No Longer Counts as Having One**
  Scanning our own site, including articles that discuss security problems the way any security blog does, used to raise about 120 false alarms, a dozen marked critical, because the checks treated example code and terms mentioned in the text as if the site ran them. Any customer with a similar documentation page had the same problem. Checks now read a page the way a browser uses it: code that really runs, not words describing it in headings or paragraphs. Checks meant to look for written text, such as an error message, still do, and this is now tested both ways.
- [FileSearch] **[ENGINE]** **Five Exposed Services Are Now Recognised**
  Five real exposures seen in actual security breaches had no dedicated check before. The scanner can now recognise: a Go program's built-in diagnostics page left open to the public, which leaks internal data; Symfony's developer debug panel, which records other visitors' sign-in cookies; Grafana dashboards left open to signed-out visitors; and an Elasticsearch, OpenSearch or Jupyter server left open with no password, the last of which lets anyone run code on that machine. Each is only flagged when the real product responds in a way only it would, so an ordinary site is not wrongly flagged.
- [ShieldAlert] **[ENGINE]** **A Certificate That Does Not Match Your Site Is Now Flagged**
  If your site's security certificate did not actually cover your domain name, or came from an untrusted source, your security grade dropped to the worst score with no finding explaining why, since only expired or self-signed certificates had one. Both problems are now reported clearly, and a mismatched certificate now lists which names it does cover. Separately, a common email-authentication setup was undercounting its lookups, so it could go over the allowed limit unreported, and a record that sets no real policy was wrongly treated as passing.
- [ShieldAlert] **[ENGINE]** **Open Redirect Checks Now Catch a Common Half-Fix**
  The scanner actively tests whether a site can be tricked into redirecting visitors somewhere unexpected, a common phishing trick. It used to try only one method, and sites using a common half-fix, blocking full web addresses but allowing anything starting with a slash, which can still point to a different site, were wrongly marked as safe. The scanner now also tries that bypass, closing the gap, while still correctly ignoring a redirect that simply carries the test value harmlessly in its own web address.
- [ShieldAlert] **[ENGINE]** **One Outdated Library Now Gets One Finding, Rated Correctly**
  An outdated code library, such as an old jQuery, used to be reported as up to six separate findings, with anything past the fifth silently dropped. It is now one finding, listing every issue worst first and naming the one upgrade that fixes them all. The backup list used when the outside database is unreachable had its own problems: some versions were wrongly cleared, others blamed for issues already fixed, and every issue was rated high regardless of severity. The two systems that detect a site's libraries have also been merged into one fuller list. Because each library now has a single finding, the first scan after upgrading shows these findings with new identifiers: expect a one-time set of "new" and "resolved" library findings in comparisons and alert emails, and set any false positive or accepted risk you had recorded on the old library findings again.
- [Layers] **[ENGINE]** **Duplicate Findings Merge Across the Whole Scan**
  The system that merges duplicate findings into one used to only look at checks that read the page's content, so anything found later, such as domain, certificate and live network checks, never merged, even when it genuinely reported the same issue. That is fixed: merging now runs once more over the complete result. Separately, the free demo on our landing page used an older, simpler scanner that skipped this merging and several other checks, so it showed a noisier result than a real account gets for the same address. It now uses the same engine as an actual scan.
- [Globe] **[ENGINE]** **A Broken DNSSEC Setup Is Now Correctly Reported**
  DNSSEC is the system that proves a domain's DNS answers, the records that turn a domain name into an address, are genuine. If a domain's DNSSEC setup broke, usually after a routine key change left an old record at the registrar, the domain becomes unreachable for many internet users, yet the scanner reported nothing about it. Worse, its own lookups hit the same problem, so it misread the domain as never having DNSSEC at all. The scanner now works around this and reports a clear, high-severity finding for a broken DNSSEC setup, without confusing it with a server that is simply down.
- [Globe] **[ENGINE]** **Subdomain Takeover Warnings Are More Accurate**
  A "dangling DNS" warning means a domain record still points at a service you no longer control, which someone else could claim to impersonate your site. This check used to mistake a brief, unrelated DNS outage for a genuinely missing target, wrongly flagging live sites, and it only checked one type of address, missing sites reachable only by the newer kind. Both are fixed: a takeover warning now needs solid proof the target really does not exist, and a weaker case is reported as a separate, less alarming issue instead. Reports of missing email signing (DKIM) are also marked as less certain, since the scanner can only guess where a domain keeps it.
- [Bug] **[FIXED]** **Scripts Can No Longer Slip Past the Code Checks**
  The scanner deliberately skips a few kinds of script that a site did not write itself, such as the page data a Next.js site sends along with every page and a small script Cloudflare adds for bot protection. It used to recognise those by looking for a telltale word anywhere inside a script, so a real script with that word in a comment was skipped too, and anything dangerous in it went unreported. A script with an unrelated setting whose name happened to end in "type" or "src" was skipped the same way. The scanner now only skips a script when the whole script matches what Next.js or Cloudflare actually send, and reads each script's settings properly, so these scripts are checked like any other.
- [ShieldCheck] **[FIXED]** **Each Loose Security Policy Rule Gets Its Own Finding**
  A site's Content Security Policy is a list of rules saying where a page may load things from, one rule per kind of thing: scripts, styles, connections, frames and so on. Two checks looked for rules that allow anywhere at all, and when both fired they were merged into one finding. So a policy that allowed scripts from anywhere and also allowed connections to anywhere was reported as one problem naming only one of the two, and the other fix was easy to miss. The two checks now look at different rules, and the one covering connections, frames and the rest lists every rule that allows anywhere, not just the first it finds.
- [Zap] **[SECURITY]** **A Scanned Page Can No Longer Stall the Scanner for Minutes**
  Some checks read a page in a way that slowed down enormously on unusual pages, for example a page full of an unfinished comment, an unclosed image tag, or text that looks like the start of a login token. The time these checks needed grew with the square of the page's size, so a page built that way could hold up the scanner for many minutes and delay everyone else's scans. Eighteen checks and the sign-in form reader used by authenticated scans had this problem. They now read the page in a single pass. A new automated test now measures how each check's time grows with page size, including the page checks the older speed tests never measured, so this cannot quietly come back.
- [Package] **[FIXED]** **Outdated Library Checks Are More Accurate**
  The scanner looks at the code libraries a page loads, such as jQuery or Bootstrap, and warns when a version has known security problems. Several things made that less accurate. A site's own file that merely sat in a folder called "bootstrap" was reported as the Bootstrap library, with Bootstrap's security problems named against it; now the file has to actually be the library. WordPress sites were missed, because WordPress writes a library's version at the end of the address ("?ver=3.7.1") where the scanner never looked; it now reads that for the libraries WordPress itself ships. A test version such as 2.0.0-rc.1 was treated as newer than the finished 2.0.0, so sites on the finished release were warned about a problem fixed before it came out. Problems that have no fix yet now say so, instead of leaving the advice blank, and a problem rated only on the newest scoring system now counts toward how serious the finding is.
- [ShieldAlert] **[FIXED]** **An Unreachable Vulnerability Database No Longer Looks Like a Clean Result**
  Part of the outdated library check asks OSV.dev, a public database of known security problems, about each library it finds. When OSV.dev could not be reached, the scan quietly treated that as "no problems found", so a report could say a library was fine when it was never checked. A scan now says this part did not complete when none of those questions got an answer, the same way it already does for other parts that fail. The software list in a report shows "unknown" rather than "clean" for anything it could not look up, and it asks again on the next scan instead of remembering the failure for half an hour.
- [BookOpen] **[FIXED]** **Further Reading Links Now Match the Problem**
  Every finding ends with links to read more about the problem. For about 250 checks those links had been filled in with the same few pages regardless of the subject, so a finding about a server revealing its version pointed at a guide to forcing secure connections, and a leftover debug page pointed at an article about cross-site scripting. Each of those checks now links to material about its own subject: the matching reference page for the setting involved, the official description of the weakness, and the matching OWASP Top 10 category.
- [Mail] **[FIXED]** **Emails Look Right in Gmail, Apple Mail and on Small Phones**
  In most mail apps, the rounded box around every email and around its highlighted notes had square outline corners with a rounded fill inside, so a thin sliver of the background showed at each corner. Those boxes are now cleanly rounded. On narrow phones, about half of all emails were also wider than the screen and had to be scrolled sideways, because the links at the bottom, the row of severity counts in scan emails, or a long web address could not wrap onto a new line. Every email now fits a 320 pixel wide screen.
- [ShieldCheck] **[SECURITY]** **Shared Reports No Longer Reveal Staff Roles**
  A shared report and the public scans list showed the exact role of the person who shared it, such as Super Admin or Billing. That told anyone with the link which accounts have the most power, which makes them easier to target. Public pages now only say Staff.
- [Layout] **[FIXED]** **Pages Say When Something Failed to Load**
  Several pages treated a failed request as if there was simply nothing there. The badge page said you had no scans to badge, the attack surface page said you had no domains, and the admin staff list said there were no staff members. Two admin lists also kept showing their loading placeholder forever when a request was refused. Each now says the list could not be loaded and offers a Try again button. Accepting a team invite or dismissing a notification from the bell also now tells you when it did not work, instead of quietly doing nothing.
- [Users] **[IMPROVED]** **Easier to Use With a Screen Reader or Keyboard**
  A review of every page found places where people using a screen reader or a keyboard were left out. Pop-up notices, demo scan results, API test responses and copy confirmations are now announced. Buttons that showed only an icon on phones have names. The notification panel closes with Escape. Headings are in a sensible order on the sign-in, pricing and comparison pages. Several small buttons were enlarged to be easier to tap, and the support chat no longer types replies out word by word for people who have asked their device to reduce motion.
- [Search] **[FIXED]** **History Filters Survive a Reload**
  Filtering your scan history and moving to page 2 remembered the page but not the filters, so reloading or sharing the link showed page 2 of everything. The search, tag, severity, date and sort choices are now kept in the address too.
- [Layout] **[FIXED]** **Small Visual Fixes Across the Product**
  The pricing page showed visitors who were not signed in a greyed-out Current Plan button on the free plan instead of a way to sign up. The scanned web address at the top of a finished scan was smaller on the dashboard and in history than on shared reports, and all four now match. The support chat button could float in the middle of the screen on a first visit. Warning notices, such as the one saying a scanned page redirected, were almost invisible in the light theme and now stand out as they do in the dark theme.
- [Lock] **[SECURITY]** **Emails No Longer Show Codes or Webhook Secrets**
  Sign-in and billing code emails put the code itself in the subject line, which shows on a locked phone's notifications and in the inbox list. The code is now only inside the message. Emails about webhooks printed the full webhook address, and for Discord, Slack and most other services that address works as a password for posting to your channel; they now show only enough of it to recognise which webhook is meant.
- [Mail] **[IMPROVED]** **Easier-to-Read Emails**
  Small grey text in emails, such as the labels next to details, the footer and the line offering a link to copy if the button does not work, was too faint to read comfortably and is now brighter. The main button in every email now matches the buttons in the app, with dark text on light blue that is much easier to read than the white text it had before. Emails about a deleted scheduled scan or a changed team role now say what to do if the change was not expected, like the other notices already did.
- [Bug] **[FIXED]** **Letters No Longer Cut Off at the Bottom**
  In several places the bottoms of letters like g, p and y were cut off, most visibly in the website address at the top of a shared report and in the numbers across the top of a scan result. Headings now get enough room for the whole letter, everywhere in the app, and a test keeps it that way.
- [Bug] **[IMPROVED]** **Buttons Stay Still When You Click Them**
  Buttons used to shrink slightly when pressed, and a few arrows and badges grew or slid when you hovered over them. It looked jittery, especially on buttons that open a menu. Buttons now just change colour, and nothing jumps around under your cursor.
- [Bug] **[FIXED]** **Icons Lined Up in the Broadcast Composer**
  The icons on the "Start from a template" and "Fill from the newest changelog entry" buttons in the admin broadcast composer sat above the text instead of beside it. They are centred now.
- [Bug] **[SELFHOST]** **Restoring a Backup No Longer Fails at Random**
  Restoring a database backup on a self-hosted install could stop with a message saying the file was not made by VulnRadar, even though it was. It depended on timing: if the database was a little slow to respond, the first part of the file was skipped. Restores now read the whole file every time. If one failed for you before, running it again with this version will work.
- [Bug] **[FIXED]** **Small Text No Longer Double-Spaced**
  Short descriptions and help text under settings, cards and forms had far too much space between their lines, so a two-line note looked like two separate notes and long explanations stretched down the page. Text now uses the normal spacing for its size, so the same sentence looks the same wherever it appears.
- [Shield] **[SECURITY]** **Admin Settings No Longer Show or Log Secrets**
  Two admin settings hold secrets: the signing secret for admin alert webhooks and the client secret for staff single sign-on. The settings page used to load them into the browser and show them in plain text, and every change wrote the old and new secret into the admin audit log. Now the page only says whether a secret is saved, the box is write-only, the audit log records that it changed but not what it is, and settings exports leave it out. If you saved either secret before this update, older audit log entries still contain it, so replace that secret with a new one.
- [Wrench] **[ADMIN]** **A Settings Page You Can Actually Find Things In**
  The admin settings page was a long column of 294 fields, with each description squeezed into a narrow strip and its control floating at the far edge of the screen. It now has a search box that looks through every setting's name and description at once, a Changed only filter, and a side list of sections instead of a strip of tabs that wrapped onto two lines. Plan limits are a single table with a column per plan instead of sixty separate rows, and each rate limit and its time window sit on one line. Unsaved changes on any section are saved together, instead of only the section you happened to have open.
- [Wrench] **[ADMIN]** **Settings That Could Not Change Anything Are Now Read-Only**
  About forty settings, such as the app name, logo and social links, are built into the app, so saving them in the admin panel was recorded but never used. They are now shown read-only, with the exact setting to change in the configuration file and the environment variable that overrides it. Two settings that nothing used at all, a footer text and a light background colour, have been removed.
- [Bug] **[EXTENSION]** **Clearer Extension Messages When Something Goes Wrong**
  When the browser extension could not reach VulnRadar, because you were offline or a network blocked it, it showed a technical browser error like "Failed to fetch". It now says it could not reach VulnRadar or that the request took too long. On browser pages that cannot be scanned, such as settings or new tab pages, the popup now says so up front instead of offering a Scan button that could never work. The small Scanning badge on pages is also easier to read, and the privacy section now explains what the extension runs on each page and why it needs each permission.
- [Trash2] **[ADMIN]** **Blocked-Domain Cleanup Previews Exactly What It Deletes**
  When staff block a domain they can wipe every cached scan of it. The preview list and the delete used different matching rules for one shape of input, so a search could list scans that the delete then refused to touch, reporting zero removed. Both now use the same rule, and the rule that stops a pattern like "%.com" from being read as a wildcard is now tested against a real database rather than assumed.
- [Key] **[ADMIN]** **Support Can Revoke One API Key Instead of All of Them**
  If you told us one of your API keys had leaked, the only thing our support tools could do was revoke every key on your account, taking down every other integration you run along with the leaked one. Each key in the admin panel now has its own revoke control, which invalidates that key and leaves the rest working. It needs the same permission and the same password confirmation as before, and you are emailed about it the same way.
- [Shield] **[ADMIN]** **Security Alerts Show Which Account They Are About**
  Each security alert in the admin panel now names the account it concerns, links to that account, and gives the alert a readable name instead of an internal code. The Block user confirmation lists the account being blocked, so nobody is blocked without being named first.
- [Wrench] **[ADMIN]** **A Tidier, More Predictable Admin Panel**
  A sweep across every admin section. Buttons for viewing and renaming teams and staff are visible without hovering, and deleting a team is no longer the most prominent button in its row. Revoking a staff invite now asks first. Search boxes, table headers, dates and small labels look the same in every section, and no admin text is smaller than 11 pixels. Counts no longer flash zero while a page loads, lists that show only part of their results say so, the broadcast composer no longer moves a field when you pick a recipient, and pop-up messages on phones appear at the top of the screen instead of covering the Contents button.
- [Mail] **[FIXED]** **Smaller Email Fixes**
  The red Critical tag in finding emails is now easy to read on its dark background. The email that asks you to verify your address uses the same word throughout instead of switching between verify and confirm. The notice about a new API key no longer puts the key's name on your lock screen. Promotional emails show offer codes and bullet lists in the same style as every other email, including in dark mode.
- [Wrench] **[IMPROVED]** **Dashboard, History and Scan Results Polish**
  A sweep of the signed-in pages. Bulk scans now show their queuing progress, which never appeared before. On phones, the scan form now explains why port scanning is unavailable when the real reason is a scan that signs in first, not an unverified domain. History's filters match every other list, the whole search box is clickable, and filters only appear once you have enough scans to need them. Every copy button now waits the same length of time before resetting and tells screen reader users that the copy worked. Search boxes no longer show two clear buttons at once, and several small labels are easier to read.
- [Wrench] **[IMPROVED]** **Steadier Pages While They Load**
  Several pages jumped or changed shape when their content finished loading, because the placeholder shown while loading did not match the real layout. The placeholders for assets, repositories, hosts, credits, checkout, the dashboard, scan reports, pricing, public scans, shared links and the email preferences page are now drawn from the same rows, columns and line heights as the finished page, including the phone layout, so much less moves when the data arrives. Across the app and the admin panel, placeholders no longer pulse when your system asks for reduced motion, and each loading area is announced once to screen readers instead of twice. The same scan verdict reads Clean, Caution or Exploitable on every page, including the badge page, which said Safe and Unsafe. Closing a support ticket now asks first, because a closed ticket cannot be reopened. Dates on team invites, domains and repositories use the same format as the rest of the app.
- [ShieldCheck] **[CHANGED]** **Anything That Changes Your Data Asks First**
  About thirty controls across the app and the staff panel did what they did the moment you clicked them. They now ask first, and say what will happen: making a scan public or listing it in the public directory, signing out one session, removing a trusted device, removing your profile picture, scanning a site again, stopping a scan in progress, changing a teammate's role, cancelling an invite, applying a status to every selected finding at once, and setting a finding back to Open, which is the one that also clears its note, assignee and due date. On the staff side the same now applies to failing stuck scans, unlisting somebody's report, closing a support ticket, pausing a blocking rule, renaming a team, replacing a site-wide notice, and every quota reset. Switches that simply flip back, like pausing a webhook, still act immediately. Changing a teammate's role, setting a status for every selected finding and renaming a team in the staff panel now ask in their own dialog, which names the change and waits for Save, rather than with a second confirmation after the choice.
- [UserCog] **[FIXED]** **Your Settings Pages, Reviewed Screen by Screen**
  A pass over every tab of your account settings. Confirmations that could fail silently now stay open and say why, so a disconnect or a delete that did not work no longer looks like it did. Dates across the tabs are written the same way instead of three ways. Copy buttons announce themselves to screen readers, a refused password or code is announced inside its own dialog, and pressing Enter saves the password dialog from any of its fields. Leaving the Security tab while your one-time backup codes are on screen now asks first, because leaving was the last chance to see them. Panels that failed to load announce themselves, the schedule and webhook rows stop showing raw internal names, and a progress bar that could overflow its track is capped.
- [Bug] **[FIXED]** **Payment and Account Dialogs Behave**
  The billing verification step no longer jumps to 'check your email' before the code has actually been sent, and pressing Continue twice no longer sends two emails. Pressing Escape or clicking outside a dialog while it is saving no longer closes it and loses what you typed. Subscription prices show as $5/mo like the credit prices, instead of $5.00/mo. The upgrade prompt uses the full plan name, such as Pro Supporter, so it matches the pricing page. Back links on checkout pages are easier to tap on phones, the credit meter shows your remaining free allowance as its own section, and the terms prompt's full terms link now opens the Terms of Service instead of the disclaimer.
- [Lock] **[ENGINE]** **Fewer Repeated Requests to Your Site**
  Checking your site's security certificate used to involve four separate connections to your server, one per certificate-related check. If your site sits behind a service that can route different connections to different servers, the four checks could see four different certificates, and the report then described several at once. They now share a single connection, so every certificate finding describes the certificate your visitors actually see. The check that deliberately tests old, insecure connection versions still connects separately, since it must offer only those versions. Three other checks that each downloaded your page again, to look for outdated code libraries, open storage buckets and a reused security code, now share a single download as well.
- [Timer] **[FIXED]** **A Busy Site Is No Longer Mistaken for Your Own Limit**
  Three different refusals shared one screen, and its wording described only one of them: your plan's daily scans. So being told "that address has been scanned too many times in the last hour", a limit we apply to protect the site being scanned and count across everybody, came with a headline suggesting a higher plan would fix it. It would not. Each of the three now says what it actually is: your daily allowance, a busy address that clears within the hour, or your own scans already running. Only the first mentions plans.
- [CalendarClock] **[FIXED]** **A Scheduled Scan That Fails Now Tells You**
  Scheduled scans emailed you when they finished and said nothing at all when they could not run. A schedule whose target went offline, lost its DNS or stopped answering could fail every run for weeks in silence, while the whole point of it was watching the site for you. You now get one email the first time a run fails, saying what happened in plain language, and nothing further until a run succeeds and then fails again, so a site that stays down does not fill your inbox.
- [FileSearch] **[FIXED]** **Pages From a Site Scan Show Their Full Result**
  Scanning a whole site also saves each page as its own entry in your history, and those entries were saved with only their findings and how long they took. Opening one showed the duration and when it ran, and none of the risk score, site grade, certificate grade, confidence or number of checks that every other result shows. Each page is now saved with its own full set, worked out from that page's findings, and the whole-site result now shows how many checks ran, which it never did.
- [KeyRound] **[ENGINE]** **Encoded Fonts and Images Are No Longer Leaked AWS Keys**
  A font or image embedded in a page is stored as a long run of encoded text, and a stretch of it can happen to spell the start of an AWS access key. The scanner took any such stretch for a real key and reported two critical findings, a leaked key and the secret key beside it, on sites that leak neither. A key now has to stand on its own, use the characters real AWS keys use and look random, and a secret key has to be labeled as one or sit next to a real key ID. A genuinely leaked pair is still reported.
- [ShieldQuestion] **[ENGINE]** **A Site Behind a Bot Challenge Is No Longer Graded by the Challenge**
  Sites behind Cloudflare's bot protection answer an automated visitor with a "Just a moment" page instead of the site. The scanner graded that page as the site, so a scan reported the challenge page's missing headers and its timing data as the site's own findings. When the answer is a challenge now, the checks that read the page are skipped and the result says the page could not be checked and why. DNS, certificate and email results still come from the real site. The same applies to site scans, the homepage demo and signed-in scans.
- [Filter] **[ENGINE]** **Two Checks Stop Asking for Things You Cannot Do**
  A clickjacking check reported pages that X-Frame-Options already protected, and its fix was a JavaScript frame-buster, which a sandboxed frame switches off. It has been removed. The mail DANE check told domains whose mail Google or Microsoft hosts to publish a record inside Google's or Microsoft's DNS. It now looks only at mail servers inside your own domain, which are the ones you can publish a record for.
- [Timer] **[ENGINE]** **Private Server-Timing Is No Longer Reported as Exposed**
  Sending Server-Timing without Timing-Allow-Origin keeps those metrics away from other sites, which is the safe default, and the scanner reported exactly that as exposing them. It now reports only Timing-Allow-Origin: *, which does hand the metrics to every site.
- [Image] **[FIXED]** **Link Previews for Reports Load Again**
  The preview image shown when a host report or a shared scan link is posted in Slack, Discord or X failed to load for every report that had findings to count. It renders again, and a test now renders both cards so it cannot quietly break again.
- [Wifi] **[FIXED]** **A Scan Survives Your Connection Dropping**
  A scan runs on our servers and never needed your page open, but the dashboard stopped following it after about twelve seconds without a connection, and a reload left it empty while the scan finished out of sight. It now waits for your connection to come back and carries on from where the scan has got to, and reloading or coming back to the dashboard picks a running scan back up, or shows its result if it finished while you were away.
- [CalendarClock] **[ADDED]** **Scan Again or Schedule It From Any Result**
  Checking that a fix worked meant going back to the dashboard, pasting the URL and choosing the options again, and setting up a recurring scan of the same site meant finding a settings tab nothing pointed at. Every result's actions menu now has Scan this site again, which asks first because it spends one of today's scans, and Scan this site on a schedule, which opens the schedule form with the URL already filled in.
- [CircleSlash] **[FIXED]** **Cancelling a Scan Actually Stops It**
  Cancelling marked the scan stopped and left it running. The work carried on against the site, sometimes for another half a minute, and only the result was thrown away: a cancelled crawl kept fetching pages and saved every one of them. The flag that tells the scan to stop was being cleared by the very write that recorded the cancellation. A cancelled scan now stops taking new pages at once, and the request it already had in flight is cut off with it. The same applies when a scan is stopped for running too long.
- [ShieldAlert] **[FIXED]** **A Stopped Scan No Longer Reads as Clean**
  A scan you cancelled has no findings, and the recent-scans list on the dashboard read that as a clean result, in green. It now says what happened: Cancelled, or Did not finish, or Running. History says Cancelled too, rather than lumping a scan you stopped in with one that broke.
- [Link2] **[ENGINE]** **A Trailing Slash Is Not a Different Page**
  example.com/landing and example.com/landing/ are the same page, and the scanner treated them as two: a site scan could scan the page twice, list it twice and spend two of your scans on it. They are one page now in a site scan, while a different query string (?page=2 against ?page=3) still counts as the different page it is. The recent-scans list also shows the page you scanned rather than just the site, and no longer shows a bare "/" as if it were a path.
- [Languages] **[ADDED]** **VulnRadar Speaks Your Language**
  Pick a language from the account menu, the public site's top bar, or your profile: English, Spanish, French, German, Brazilian Portuguese or Japanese. The choice follows your account to any browser you sign in on, and a visitor without an account gets the language their browser asks for. Emails go out in it, and the AI assistant answers in it. Numbers and dates are formatted the way your language writes them, while the things you have to type or match exactly stay as they are: URLs, header names, finding IDs, code and config. Translation is being rolled out screen by screen, and anything not translated yet reads in English rather than breaking.
- [MessagesSquare] **[ADDED]** **Support Works in Any Language**
  Write to support in your own language and the thread works: your message is put in front of the team in theirs, and their reply comes back in yours, automatically, as it is sent. Either side can show the original of any message with one click, and the original is what is kept: a translation never replaces what somebody actually wrote. If no translation can be produced, the message is shown exactly as written rather than held back.
- [Layers] **[FIXED]** **A Crawl Reports Each Problem Once**
  Scanning a whole site repeated every problem once for every page it was found on, so a missing header on thirty pages became thirty findings. One real site came back with over three thousand findings where scanning its homepage found under a hundred, and the risk score and grade were worked out from the inflated list. A crawl now reports each problem once and shows how many pages it was seen on. Findings that genuinely differ from page to page are still reported separately.
- [Lock] **[FIXED]** **A Crawl That Gets Signed Out Says So**
  When you scan a site behind a login and the site drops your session partway through a multi-page crawl, every page after that point is scanned as a signed-out visitor. The result showed a badge saying the session was lost, but still counted as a complete scan: full confidence, no warning, and nothing saying the signed-in area had not been checked. It now counts as an unfinished scan and names the signed-in view as the part that was missed, the same as a single-page scan already did.
- [AlertTriangle] **[FIXED]** **A Partial Scan Now Says Which Part Is Missing**
  When a scan did not finish and found nothing, the page named the areas that were skipped. When it did not finish but found something, it said only that "some checks ran out of time" and never which, so the one reader with both a partial result and findings in it was the one reader who could not tell what was still unchecked. Both places now name the same areas, and the wording no longer says the checks timed out when a check failed instead.
- [Filter] **[ENGINE]** **Five Page Checks Stop Flagging Ordinary Pages**
  Five checks were producing false alarms on ordinary pages: a source-code download link was flagged as an exposed sensitive file; a field was flagged just because its name contained letters like "tax", like a checkout page's tax rate, and now needs a real card, ID or tax number filled in; a common code-loading technique was mistaken for a riskier one; an article merely mentioning a debugging address, without linking to it, was wrongly flagged; and an insecure setting was marked high severity even where nothing changed. All five now need real evidence before reporting a problem.
- [ShieldCheck] **[SECURITY]** **A Page Designed to Freeze the Scanner No Longer Can**
  Before reading a page, the scanner first checks whether it is looking at a real web page at all. A page could be deliberately built to make that first check run almost forever, and while it did, every other scan running on the same server had to wait behind it. The check now takes an amount of time based only on the size of the page, not what is in it. A similar slowdown in the admin tool that converts a broadcast email into plain text was fixed the same way. Both were caught by automated security scanning of our own code.
- [ShieldAlert] **[ENGINE]** **A Security Code That Never Changes Is Reported**
  Some sites protect their pages with a one-time code, called a nonce, that tells the browser which scripts are genuine. It only works if the code is new on every visit. When it stays the same, for example because a page was cached with it, anyone can read it and use it to slip their own script in. The scanner now loads such a page twice and reports a code that did not change, without printing the code itself.
- [Wrench] **[ADMIN]** **Grant Credits From the Admin Panel**
  Staff can now see a user's AI, GitHub review and browser session credit balances in the admin panel and add credits directly, for example to make up for a problem, without touching the database. Each grant needs a reason and the staff member's own password, is recorded in the audit log, has a sensible maximum, and staff cannot grant credits to their own account. Only admins and the billing role can do this.
- [ShieldAlert] **[BREAKING]** **A Misspelled Check Name No Longer Gives a Clean Result**
  When a scan is started from the API, the command-line tool or a pipeline, it can be limited to certain kinds of checks by name. A misspelled name used to match nothing, so the scan quietly ran no checks at all and reported no problems, which looked exactly like a clean site. A name the scanner does not recognise is now refused straight away, with the list of names it does accept. If an existing pipeline passes a name that was never valid, it will now stop with an error instead of passing, which is the point: it was never actually checking anything.
- [Mail] **[ENGINE]** **Mail Servers That No Longer Exist Are Reported**
  A domain's MX records tell the world which servers receive its email. When one of those servers no longer exists, mail can bounce, and if the missing server belonged to another company's domain, whoever registers that domain could start receiving your email, password resets included. The scan now reports mail servers that do not exist, and treats the second case as high severity. A server that simply did not answer in time is not counted as missing.
- [CheckCheck] **[ENGINE]** **Several Incorrect Results Corrected**
  A batch of accuracy fixes. Sites that had enabled a browser security feature were wrongly told they had not, because the check looked for the wrong term. Algolia's public search key, documented as public by Algolia itself, was wrongly reported as a leaked admin key at the highest severity. A check about token verification was over-broad and flagged safe code as critical, and documentation pages merely mentioning a sensitive file path were wrongly flagged as exposing it. Several real problems previously missed are now caught too, including insecure cookies hidden by a nearby secure one.
- [ScanSearch] **[ENGINE]** **Error Pages Are Now Recognised by Their Actual Content**
  Checks that detect a default "error" or "not found" page, which can reveal a misconfigured server or an unclaimed subdomain, used to look for a sentence describing the page rather than the page itself, so they could be fooled or could miss it. Each now looks for what that error page actually contains. A check for an unclaimed subdomain also now requires the page to be short, since a real "not registered" response is only a line or two. A separate mismatch that misread a styling detail as a hidden password field, wrongly flagging every properly styled sign-in form, was fixed too.
- [AlertTriangle] **[ENGINE]** **A Check That Breaks No Longer Reads as a Clean Scan**
  If one of the checks that reads a page crashed instead of finishing, the scan used to just carry on and report as if that check had run cleanly and found nothing, even though it never actually looked. The report now says plainly when part of a scan did not finish, lowers its confidence figure accordingly, and records which checks failed. It also stopped blaming every unfinished section on running out of time, since that is only one possible reason.
- [Database] **[API]** **Asking for a Page of Results Can No Longer Break a Request**
  Several parts of the API that return lists of results let you ask for a specific page and page size. Seven of these handled the numbers slightly differently, and three had bugs: asking for page zero could crash the request, a page size that was not a proper number could cause an error, and an extremely large page size was accepted and caused a different kind of failure. All seven now use the same, corrected logic.
- [FileText] **[API]** **The API Specification Now Lists Everything Scans Accept**
  The API's technical specification, which any tool built to generate code from our API, or our own interactive API tester, relies on, was missing several real options for starting a scan, described the settings for a website crawl incorrectly, and did not correctly describe how sign-in details for authenticated scans should be structured. All of this is now accurate, and the interactive API tester on our site no longer pre-fills an example request that would actually fail.
- [BookOpen] **[API]** **API Reference Corrections**
  The written API documentation was checked line by line against how the API actually behaves. The most important fix: scanning multiple linked pages on a site was documented as costing a single unit of your quota, but it actually costs one unit per page scanned, for every way of using the API. Several smaller inaccuracies were also corrected, including what one endpoint's response looks like, exactly what a delete action requires and who is allowed to use it, and how long certain cached results last. A few previously undocumented options are now documented too.
- [Puzzle] **[EXTENSION]** **The Extension's Permission List Now Matches Reality**
  The browser extension's documentation listed two permissions it does not actually use, and left out two that it does use, for right-click scanning and exporting reports. For a security tool, claiming access it does not have is just as misleading as hiding access it does have. The documented list now exactly matches what the extension actually requests from your browser.
- [Wrench] **[CLI]** **Command-Line Tool: Choose Scanners, Visibility and Teams**
  Our command-line tool, used to run scans from scripts and automated pipelines, previously started every scan with only default settings. It can now choose which categories of checks to run, whether the result is public or private, and which of your teams should be able to see it. If the server is temporarily rate limiting requests, the tool now waits and retries automatically instead of failing your build outright.
- [FileDown] **[CLI]** **Command-Line Tool Can Download Your Report**
  The website could export a scan as a SARIF file for GitHub code scanning, a PDF, a Markdown report, a spreadsheet, or the compliance crosswalk, but our command-line tool could not ask for any of them: a pipeline that wanted one had to make a second request of its own, with a second copy of your key. The tool now takes a report format and a file to write it to, including the choice of whether findings you marked a false positive or accepted are included. The file is fetched before the tool decides whether your thresholds were exceeded, so the run that fails your build still leaves the report behind for the step that uploads it.
- [Wrench] **[CLI]** **Pipeline Templates Now Match the Command-Line Tool**
  The ready-made templates for running scans in GitHub and GitLab pipelines behaved slightly differently from our command-line tool. A single failed status check used to fail the whole pipeline; it now takes five failures in a row. Like the tool, they fail the build only when a real threshold is exceeded, and separately report when the scan itself could not run, so a temporary outage does not silently block your pipeline while findings still can. The GitLab template's timeout now follows how long the scan is actually allowed to take.
- [Eye] **[EXTENSION]** **The Extension's Privacy Statements Now Match What It Sends**
  The browser extension's Site Alerts feature, on by default, checks every site you visit against our records, sending that site's address at most once every 45 seconds per site. The extension's own privacy settings and privacy policy described this incorrectly: they said it only happened when you chose to scan, called it optional when it is on by default, and said page titles were sent, which they are not. All three now correctly describe what the extension actually sends, that the check does not store your address, and how to turn it off.
- [Keyboard] **[ACCESSIBILITY]** **Everything Draggable Now Works From the Keyboard**
  Two features could previously only be used with a mouse. The profile picture cropping tool could only be repositioned by dragging; it can now also be moved with the arrow keys, holding Shift for bigger steps. The handles used to resize the assistant panel had no way to be reached or operated by keyboard; they can now be selected with the keyboard and adjusted with the arrow keys, Home and End.
- [Eye] **[ACCESSIBILITY]** **Menus That Claimed to Hide the Page Behind Them Now Do**
  When certain mobile menus were open, screen reader software was told the rest of the page was unavailable, but the rest of the page could actually still be reached, including by a swipe gesture. Opening one of these menus now genuinely blocks interaction with the page behind it, matching how every other pop-up panel on the site already worked. Two buttons that were smaller than the recommended minimum touch size were also made bigger.
- [Container] **[SELFHOST]** **The Example Configuration File No Longer Breaks Signup**
  The example configuration file for self-hosting the app included a placeholder captcha key, switched on, without its matching secret. Copying the example file exactly as the setup instructions describe, which is what most people do, turned the captcha on without properly configuring it, breaking sign-up, password reset and the contact form on a fresh install. That placeholder is now switched off like every other credential. A now-unnecessary database setup step was also removed from the quick-start guide, since the database creates itself automatically on first start.
- [Activity] **[SELFHOST]** **Self-Hosted Installs No Longer Show as Unhealthy**
  Self-hosted installs running in Docker were being reported as "unhealthy" even when working correctly. The app redirects insecure requests to a secure connection, and it was applying that rule even to its own internal health check, which does not use a secure connection, so the health check always failed. The health check is no longer redirected. This had been going unnoticed because the automated test that should have caught it was accepting the redirect as a success; it now requires a genuine successful response.
- [Container] **[SELFHOST]** **Self-Hosting Setup Now Matches What the Guide Describes**
  Three parts of the self-hosting guide did not match what actually happens. It had you set your database password in one setting, but the real setup uses a different one, so the bundled database could run on the example file's placeholder password instead of yours. An external, already-managed database was recommended but not actually supported; a separate configuration file for that case is now provided. And building from your own copy while following the guide's steps actually launched the published version instead of your changes; it now builds your own copy.
- [Lock] **[SELFHOST]** **Plain-HTTP Deployments Can Now Stay Signed In**
  Running the app without a secure connection, on a trusted internal network, is a documented option, but signing in never actually worked that way. The sign-in cookie was always marked as requiring a secure connection whenever the app ran in its normal production mode, and browsers refuse to keep a cookie like that over an insecure connection, so users were immediately signed back out. Eleven different places in the code set this cookie option inconsistently. They now all follow one single, correct rule, with an automated check to stop this drifting apart again.
- [Activity] **[SELFHOST]** **An Incomplete Test Run Can No Longer Pass Quietly**
  A safeguard exists to catch a test run where part of it silently failed to start, but it was only checking one portion of the tests, so a run that lost an entire section, the browser extension's tests, still looked complete. It now checks every section, so a broken test run can no longer be mistaken for a passing one.
- [Activity] **[ADMIN]** **Clear Stuck Scans From the Admin Panel**
  When a scan gets stuck past its normal time limit, the admin panel already showed a warning, but clearing it meant waiting for an automatic background sweep, restarting the server, or editing the database directly. An admin can now fail stuck scans directly from that warning, using the same safety rules as the automatic sweep, so it only touches scans old enough to be genuinely abandoned. The sweep itself was also fixed to account for large bulk scan batches, which had been wrongly treated as interrupted while still simply waiting their turn.
- [Mail] **[ADMIN]** **Resend a Verification Email From the Admin Panel**
  If someone never received their account verification email, staff previously could only mark the account as verified without actually confirming the person had access to that address, or ask the user to find the resend option themselves. The admin panel now has a Resend Verification button that sends a fresh verification link to the address on the account. This action is logged, requires the same staff permission as manual verification, and cannot be used on an address that is already verified.
- [ShieldAlert] **[ADMIN]** **The Updater Will Not Downgrade You**
  Self-hosted installs running a newer version than the latest official release, for example a build taken straight from active development, were still offered an "Update now" button. Using it would have installed the older release over the newer code, including running its setup steps and applying its database changes to a database structure it was never designed for. That button is now switched off in this situation and explains why, and the update process itself refuses to install anything older than the version already running.
- [Settings] **[SELFHOST]** **Clearer Self-Hosting Configuration**
  Several self-hosting instructions were corrected. One database security setting was documented as accepting a file path, but only the certificate's actual contents work; a path left the app unable to connect at all. Guidance on which AI models are supported understated how much context they need and pointed to models too small to meet it; the requirement and examples are now accurate. A placeholder payment key is now switched off like other credentials, and payment and captcha settings now warn that a pulled Docker image needs rebuilding before they take effect.
- [BookOpen] **[SELFHOST]** **Documentation Checked Against the Code**
  The self-hosting documentation was checked claim by claim against how the app actually behaves, and many small inaccuracies were corrected: when the app checks its database structure is up to date, exactly what each staff permission level can do, that a scan or support ticket can be shared with more than one team or teammate, how AI code review reports confidence, and how long a Discord sign-in link lasts, among others. Version numbers and similar facts are now automatically checked against the actual code so they cannot drift out of date again.
- [ShieldCheck] **[SELFHOST]** **A Release Is Only Published After It Passes Our Checks**
  Publishing a new release image never actually confirmed that the exact version of the code being released had passed our automated checks first. This meant a release tagged on a version that failed those checks, or tagged just before the checks finished running, could be built, signed and published anyway, and then offered to every self-hosted install as an update. The publishing process now waits for those checks to finish on that exact version and refuses to continue unless they passed.
- [GitMerge] **[SELFHOST]** **Our Own Testing Catches More Before a Release Ships**
  Several gaps in our own automated testing were closed. The tests were running against a different database version than the one the self-hosting setup actually uses; they now match. The browser extension gained the same check the main app has that catches a dependency file accidentally broken by being regenerated on Windows, which could otherwise break builds. New checks also make sure related facts that are recorded in more than one place, such as the app's version number, its pricing plan limits, and which payment events it listens for, stay consistent with each other.
- [Trash2] **[REMOVED]** **Checks That Could Never Report Anything Are Gone**
  Fifty checks had already been switched off in earlier releases for good reasons: duplicates, tests for things browsers no longer use, or a key meant to be public. Three more were listed but never built. All still counted toward our advertised total number of checks and had their own page in our checks catalogue, despite reporting nothing. They are now removed, and the advertised total stops counting them: with the new checks added elsewhere in this release, it stands at 1,110+, the number a scan actually runs. A further 111 pieces of detection code that could never run at all were also deleted, and this is now tested automatically so it cannot happen again.
- [Trash2] **[REMOVED]** **Removed Code That Nothing Used**
  About 260 lines of unused code were removed after checking that nothing in the app, its scripts, background workers or tests actually used them. This included a second, weaker copy of an internal helper function that was easy to accidentally use by mistake instead of the real one, and a helper that had been marked for removal five months earlier but still had a few callers, which now use the proper replacement instead. This is internal cleanup with no visible effect on how the product works.
- [ShieldAlert] **[CHANGED]** **Engine Version 3.5.0**
  The detection engine that powers every scan moves to version 3.5.0. Scan results may change for reasons described elsewhere in this update: pages are read the way a browser uses them, error pages are matched more accurately, checks judge the address actually reached after redirects, new certificate, DNS, mail and exposed-tool problems are reported, and checks that could never find anything are removed. Identifying codes for existing findings are unchanged, so your previous notes and automated rules still apply, with one exception: the outdated-library check now reports one finding per library instead of one per advisory, so those findings get new codes this one time. A site whose content security policy has wildcards in several places now gets one finding per place instead of a single finding that named only one of them.
- [Gauge] **[CHANGED]** **Four Findings Lowered to Low Severity**
  Four findings are now reported as low severity instead of medium, since each only shows a condition exists, not that it is exploitable: a wide-open cross-site sharing setting, which browsers already refuse to send sign-in details to anyway, published API documentation, an unusual network method being allowed, and a text-matching guess that a data-query feature might allow unauthorised access. Where the scanner can confirm the serious version, or probes the network method directly, it keeps medium severity. A pipeline set to fail on any medium finding will no longer trip on these four alone.
- [Mail] **[SECURITY]** **A Contact Reply No Longer Goes to a Hidden Second Address**
  The email address field on our contact form accepted more than an address: a sender could append instructions to it that quietly added a second, hidden recipient. Anyone on our side clicking Reply would then have sent a copy of the conversation to an address they never saw. The field now only accepts a plain email address, and anything else is shown as plain text with no working reply link.
- [Container] **[SECURITY]** **Release Images Can No Longer Be Built From Fork Code**
  The workflow that builds and signs our ARM Docker image trusted whichever run triggered it, which could have let a copy of the project supply the code that gets published as an official update if a later change opened that door. It now confirms the trigger came from a real push to our own repository first. There is no evidence this ever happened; the gap is closed.
- [Container] **[SELFHOST]** **Docker Setup No Longer Points at an Unpublished Image**
  The self-hosting guide downloaded its Docker Compose file from our development branch, which can name a version of the image we have not published yet. Anyone following the guide during that window got an immediate and confusing "manifest unknown" error. The guide now downloads the file from the release it belongs to, so the image it names always exists.
- [Database] **[SELFHOST]** **Manual Database Setup Now Works on Current PostgreSQL**
  The self-hosting guide's manual database steps failed on PostgreSQL 15 and later with a permission error, because newer versions changed who is allowed to create tables by default. The steps now create the database already owned by the application's own user, which works on every PostgreSQL version we support.
- [Key] **[ENGINE]** **Weak Certificate Keys Are Rated by How Weak They Are**
  Every certificate key under the modern minimum got the same warning and the same wording, whether it was small enough to be broken in practice or merely outdated. Keys small enough to be broken are now reported as critical. The rest stay high severity with accurate wording: out of date and no longer issued, but not known to be breakable.
- [MailOpen] **[ENGINE]** **Mail Servers Offering Encryption Are Not Reported as Plaintext**
  A mail server was reported as sending everything unencrypted, at high severity, purely because of the kind of address it was, even when it actually offered the standard encrypted upgrade. That false warning is gone. Findings about a mail, remote-login or database server now only appear once the scanner has connected and seen the real behaviour, rather than being assumed from the address.
- [Crosshair] **[ENGINE]** **The Cross-Site Scripting Probe Stops Confirming Safe Echoes**
  Our optional active probe reported a confirmed critical cross-site scripting vulnerability whenever its test marker appeared anywhere in the response, including inside a text box, a quoted value or the page title, where a browser would never run it. It now only confirms a finding when the marker lands somewhere it could actually execute, removing a real source of false criticals.
- [Package] **[CHANGED]** **Dependency Updates**
  Routine updates to the software the app is built on: the interface framework (React), the payment, email and data-validation libraries, the AI provider integrations, the icon set, code-quality tools, and the browser extension's build tools. This keeps the app's foundations current.
- [Globe] **[FIXED]** **Search Engines Now See One Home Page**
  The home address used to send every visitor on to /landing, while that page told search engines the home address was the real one. The two pointed at each other, so search engines could not settle on which address to list. The home page now loads at the home address itself, carrying the site name, icon and description that search results show.
- [FileSearch] **[IMPROVED]** **Search Results Describe Each Check in Its Own Words**
  Every check page's search description opened with the same few words, such as "High-severity headers finding.", so hundreds of results began identically and the part that matched a search came second or was cut off. Each description now opens with what the check detects. Pages that printed the same paragraph twice now print it once.
- [Layout] **[IMPROVED]** **Site Icon Works Everywhere It Appears**
  The site icon is now a solid square at every size browsers, phones and search results ask for, from 16 to 512 pixels, including a version Android can crop to its own shape. It used to be a single 32 pixel icon plus one large image with see-through corners, which iPhones filled with black on the home screen.
- [FileText] **[FIXED]** **Removed Check Pages Forward to Their Replacement**
  Check pages that earlier versions published and this release removed, because the checks behind them were retired or merged, no longer end in a page not found. Each old address now forwards to the check that covers the same problem, or to its category. The page for the template tag XSS check, removed in 3.8.1 before these forwards existed, now forwards to the code checks category too.
- [Shield] **[FIXED]** **Shared Reports Stay Out of Search Results**
  Shared scan reports were blocked from search engines in a way that also stopped them reading the instruction not to list the page, so a report linked from somewhere else could still be listed. Search engines can now read that instruction, and reports stay out. The public scans directory is no longer listed either.
- [Layout] **[CHANGED]** **Public Footer Links Only to Public Pages**
  The footer on public pages linked Scanner, History, Compare and Badges, which all need you to be signed in, so a signed-out visitor or a search engine that followed them landed on the sign-in page instead. The public footer no longer links them. The signed-in app has its own navigation to each.
- [Share2] **[CHANGED]** **Social Icons Link Straight to Our Profiles**
  The social icons across the site linked our short links, such as /discord, which redirect to the real profile, so search engines met a redirect on every page and reported it. The icons now link each profile directly, from the same setting the short links read, so changing an account is still one edit. The short links keep working for links shared outside the site. This reverses part of the 3.9.0 change that sent every on-site social link through a short link.
- [Zap] **[FIXED]** **A Tab Left Open Across an Update Reloads Itself**
  After an update, a page opened earlier could ask for files the update had replaced and land on an error screen. It now reloads once into the new version instead.
- [Heart] **[ADDED]** **Footer Credits Who Hosts the Site**
  The footer now names the company whose servers run this site. A self-hosted install names its own host, or removes the line, in its configuration before building.
- [AlertTriangle] **[API]** **Shared Error Codes for API v4**
  Errors from the new API carry a stable code from a closed list, the request id, and a Retry-After header on every 429 and 503. This release adds the list and the shared error shape, which every API v4 error uses. v3 errors sent through the shared API helpers keep every field they had and only gain the code and, where one is known, the request id.
- [CalendarClock] **[API]** **API v3 Retirement Headers Prepared**
  v3 calls to public operations, and to the session-only routes the old docs listed, can now carry the headers that announce API v3's retirement (Deprecation, Sunset and a link to the successor). An instance that opts in can answer a retired v3 call with 410. All of it stays off until the release sets the dates, and the 410 is never forced on self-hosted instances. v3 deprecation groundwork.
- [Link2] **[API]** **One Route Registry and Permanent URLs**
  The web app's own routes now live under /api/internal and the public API under /api/v4, and one list records which API paths are public, which never move (OAuth callbacks, the Stripe webhook, unsubscribe links, health, avatars and badges, now at addresses with no version in them) and which old /api/v3 addresses point at the new routes. Every /api/v3 URL still answers, through an internal rewrite rather than a redirect, so request bodies, cookies and query strings arrive unchanged.
- [KeyRound] **[FIXED]** **API Keys Accept Any Capitalisation of the Bearer Scheme**
  An Authorization header written as bearer, BEARER or with more than one space after the scheme now works on every endpoint that takes an API key. The HTTP standard says the scheme is case-insensitive, but the API used to treat a lowercase one as if no key had been sent and answer 401 for a valid key. All endpoints, and the request filter in front of them, now read the header through one shared parser, so a lowercase scheme is no longer refused as cross-site or redirected to the sign-in page either.
- [ShieldCheck] **[SECURITY]** **API Paths Ending in an Image Extension Get Every Request Check**
  A request to an API path ending in .svg, .png, .jpg, .jpeg, .gif or .webp used to skip the Origin check, the 1 MiB body limit, the sign-in redirect and maintenance mode. Every API path now goes through the same checks, whatever its last segment looks like. Static files such as images and icons are unaffected, and no real API URL ends in an image extension, so existing clients keep working.
- [LifeBuoy] **[FIXED]** **Support Ticket IDs Must Be Plain Numbers**
  Opening, replying to, sharing or translating a support ticket with an id such as 12.png, 12abc, 1.5 or 012 used to be read as ticket 12. These are now refused as an invalid ticket id, the same way any other bad id is, and so are numbers larger than a ticket id can be.
- [UserCheck] **[FIXED]** **Signed-In State Survives a Hiccup**
  A rate limit, a gateway error or a maintenance page while the app checks your session no longer drops you into the signed-out layout. Only a real sign-out does, and repeated failed checks now stop after three retries.
- [CreditCard] **[FIXED]** **Pricing Page Button for Signed-Out Visitors**
  The button at the bottom of the pricing page now offers Create an account to visitors who are not signed in, instead of Go to Scanner.
- [Lock] **[SECURITY]** **Site Alerts No Longer Sends Query Strings**
  The extension now looks a page up using only its address without the query string or fragment, so reset links, login links and tokens in a URL no longer leave the browser when a page loads. Nothing is looked up in private windows or for localhost, IP addresses and internal hostnames. Until the server matches stored scans on the address without a query string, a page whose public scan was stored with one shows the host-level result.
- [Timer] **[EXTENSION]** **Safer Auto-Scan With a Same-Site Cooldown**
  Auto-scan now skips private windows, private addresses and addresses that carry a token or key, drops the part after the hash, and never runs active probing or the port sweep. It also waits 6 hours before scanning the same site again, adjustable in the extension settings, on top of the limit between any two scans.
- [ShieldAlert] **[SECURITY]** **The On-Page Card Cannot Be Driven by the Page**
  The Site Alerts card can no longer be clicked by the page it appears on, and Scan this site scans the address the extension offered rather than one the page supplies. The extension also checks who sent each internal message before acting on it.
- [Puzzle] **[EXTENSION]** **Extension 0.2.3**
  The API key field is hidden and cleared once saved, settings changes no longer overwrite a refreshed key, and the extension now needs Chrome 120 or newer, runs only on http and https pages, and loads on Firefox for Android. The extension README and docs page now match what the extension does.
- [Code] **[BREAKING]** **CLI, Action and GitLab Gate Fail When the Scan Never Read the Page**
  The CLI and the GitHub Action now exit 3 when the site showed the scanner a bot challenge or the page could not be fetched, instead of passing with zero findings, and always say what was not checked. Pass --allow-incomplete (CLI) or fail-on-incomplete: never (Action) to accept a partial scan, or --fail-on-incomplete to also fail on any other skipped area. Pipelines that follow the main branch of the Action get this on their next run. The GitLab template adds VR_FAIL_ON_INCOMPLETE, which is off by default for this release so existing pipelines do not start failing; set it to blocking to opt in. Turning it on by default later will be a breaking change.
- [Filter] **[FIXED]** **CI Gates Ignore Findings You Marked as False Positives**
  The CLI, the GitHub Action and the GitLab template now count findings, leaving out the ones you marked as false positives, so a run no longer fails on something the dashboard and the reports hide. They print how many were left out. Use --include-suppressed, include-suppressed or VR_INCLUDE_SUPPRESSED to count them. A completed scan with no summary is now an error instead of zero findings.
- [CircleSlash] **[CLI]** **CLI Cancels Its Scan When Interrupted**
  Stopping the CLI with Ctrl-C or a CI cancel now cancels the scan it started and exits 130 or 143, so the re-run is not refused while the old scan holds your only scan slot. --cancel-on-timeout does the same when the timeout runs out. A busy scan slot is now waited out with a capped backoff that does not use up --timeout, and a spent daily quota is reported instead of retried.
- [FileText] **[CLI]** **CLI Output, Reports and Arguments**
  With --json or a report on stdout, progress goes to stderr so the output is one valid document. A report that cannot be downloaded or written no longer hides a failed gate, failed scans carry their failure kind in the message and the JSON failure document, polling shows progress and makes a last check at the deadline, a negative --max-critical or --max-high is rejected, --out creates its folder before the scan is charged, and a plain http:// API base to another host needs --allow-insecure.
- [Database] **[SELFHOST]** **Pre-Migration Backup Now Works in the Docker Image**
  The database dump that npm run db:migrate takes before changing the schema now goes to the pre-migration folder inside your backup directory (BACKUP_DIR, default ./backups). That is a directory the Docker image can write to and docker-compose already keeps as a volume, so migrating inside the container no longer fails before it starts. If the dump cannot be written, the migration stops without changing anything and says why. A new --skip-backup flag lets you migrate when the dump itself is the problem.
- [RefreshCw] **[SELFHOST]** **Restore Backups Taken Before a Key Rotation**
  npm run db:restore now falls back to PREVIOUS_API_KEY_ENCRYPTION_KEY when the current key does not open an encrypted backup, so backups taken before you rotated API_KEY_ENCRYPTION_KEY can still be restored.
- [Container] **[IMPROVED]** **One Node Version for the Repo, CI and the Image**
  The Node patch version is now read from .nvmrc by every CI and release job, and CI fails if the Dockerfile, .nvmrc, .node-version or the runner disagree. All of them move to Node 22.23.4.
- [Package] **[CLI]** **CLI Published to npm by the Release Workflow**
  Stable releases now publish the vulnradar CLI to npm with provenance, using npm trusted publishing instead of a stored token, when its version is not on the registry yet.
- [Network] **[SELFHOST]** **Self-Hosting Guide Lists Every Outbound Call**
  The self-hosting guide has a Network egress section naming each host the server contacts, what is sent to it, whether it needs a key, and what you see when a firewall blocks it. Blocked lookups show as unavailable, never as clean.
- [BookOpen] **[SELFHOST]** **Key Rotation, Health Check and Updater Documented**
  Added a step-by-step encryption key rotation runbook, a health check reference, an explanation of the in-app updater, the automatic pre-migration backup, and a note that a restart re-promotes the lowest-id verified, non-disabled account when no super admin exists. The configuration page now covers the OAuth redirect URIs to register, how the app URL is resolved behind a proxy, and the maintenance and debug environment variables.
- [Settings] **[ADMIN]** **Administration Guide Covers Incident Switches and Staff SSO**
  The administration docs now explain the four incident switches and who each one exempts, how to use maintenance mode when the database is down, how to set up staff SSO, and what every admin tab is for.
- [Wrench] **[FIXED]** **Stripe Event List and Updater Message Corrected**
  The environment template now lists all nine Stripe webhook events the app needs (it listed five), and the docs no longer claim the list is re-checked on every boot. When the in-app updater is disabled in the Docker image, it now tells you to change the image tag before pulling.
- [BookOpen] **[IMPROVED]** **Contributor Docs Match the Code**
  The README now says exactly what a self-hosted instance contacts, builds the image from your checkout so your config edits take effect, and describes how API keys are stored and the required encryption key accurately. The architecture page and the contributing guide lost directories that never existed, show the real request handling and Stripe event list, and gained steps for adding a docs page, translating, and the development-only switches.
- [Shield] **[SECURITY]** **Security Policy Covers 4.0.x**
  The supported-versions table now lists 4.0.x as supported, and a test fails the build if a minor release ships without moving the table.
- [Mail] **[FIXED]** **Staff Alert Emails Open the Support Inbox**
  The contact form alert now opens the contact messages view of the support inbox, and the support ticket alert opens the ticket itself. Before, both landed on the admin Overview page. Links in alerts that were already sent now find the right place too.
- [MailOpen] **[FIXED]** **Broadcast Preview Shows the Real Email Logo**
  The email preview in the admin broadcast composer now shows the same header logo recipients get. It used to show the SVG favicon, which Gmail and Outlook do not display.
- [Volume2] **[ACCESSIBILITY]** **Quieter Billing Notices for Screen Readers**
  The limit and cancellation notices on the billing tab are no longer read out as urgent alerts the moment the tab opens. They read as ordinary page content, and real errors elsewhere still interrupt as before.
- [Keyboard] **[ACCESSIBILITY]** **Focus Stays Where You Are**
  Closing a side sheet returns keyboard focus to the control that opened it. Loading the last batch on the changelog moves focus to the first new release instead of dropping it, and the Load more button keeps focus while it loads. The cookie notice hides itself while a dialog is open instead of sitting on top of it unclickable.
- [Target] **[ACCESSIBILITY]** **Bigger Targets on Public Pages**
  Back links, breadcrumbs, legal clause numbers, the changelog version chip and the links on the tools and comparison pages now meet the 24 pixel minimum tap size, and the Visit site buttons on shared and host pages are a single link instead of a button nested in one.
- [List] **[IMPROVED]** **One Heading Per Page in Repo Findings**
  Opening a finding on a repository scan no longer leaves two top-level headings on the page, and the troubleshooting docs now describe the per-request timeouts as adjustable defaults.
- [Languages] **[IMPROVED]** **Translation Files Split per Section**
  Each language's translation file is now split into one file per section of the interface, so several translations can be worked on at once. The words shown to readers are unchanged. A new check fails if any language is missing a string English has.
- [Globe] **[ADDED]** **Locale-Aware Dates, Numbers and Severity Words**
  Pages that are translated now show dates, relative times, numbers and the Critical, High, Medium, Low and Info labels in the reader's own language.
- [Zap] **[PERFORMANCE]** **Lighter Report Pages**
  Pages that show a scan report no longer download the PDF, SARIF, Markdown, CSV and compliance report writers or the share and AI dialogs until you use them. The language menu, the product tour's step text and the docs step lists also stay out of the pages that never need them.
- [Activity] **[PERFORMANCE]** **Calmer Live Browser Viewer**
  The live browser viewer no longer redraws itself every second. The countdown and the network list update on their own, and the session ends at its exact deadline.
- [Sun] **[FIXED]** **Top Bar and Theme Switch Load Correctly**
  The top bar shows the right sign-in or Dashboard button on the first paint instead of a grey placeholder, and the theme switch matches the stored theme on first load for light-theme visitors.
- [Bot] **[IMPROVED]** **One AI Availability Request**
  The chat widget, the dashboard and the scan menu now share one request that asks whether AI is available, instead of making two or three. Switching AI off in your profile shows in the scan menu and the dashboard at once.
- [Trash2] **[FIXED]** **Cleanup Keeps Going When One Table Fails**
  The scheduled database cleanup no longer stops at the first table it cannot prune, so one stuck table cannot leave rate limits, error logs, email logs and webhook deliveries to grow forever. Old scan history is now removed in batches with a time limit per run, so a large backlog drains over a few runs instead of failing every time.
- [Gauge] **[PERFORMANCE]** **Faster Share Lists and Scan History**
  The shares list, per-URL scan history and the webhook delivery cleanup now use indexes instead of reading whole tables. New indexes on the host and page inside each stored URL prepare public host pages and the browser extension's page lookup, including a scan stored with a query string or fragment. The indexes are built on the first start after upgrading.
- [ServerCrash] **[FIXED]** **Outages No Longer Look Like Wrong Passwords**
  When the database is failing, sign-in, sign-up and staff invites now answer with a server error instead of saying the password is wrong, treating the address as new, or saying an existing account does not exist.
- [Search] **[FIXED]** **Domain Matching and Re-Verification Fixes**
  Blocked-domain purges and the domain owner controls now read the host of a scan the same way, so a port, a query string or credentials in a URL can no longer hide a scan from a purge or make another site's scan look like the owner's. Domain re-verification now rotates past domains whose DNS never answers, so the domains behind them are still re-checked, and the live browser session limit stays exact when an admin changes it while sessions are open.
- [KeyRound] **[FIXED]** **Sign-In With GitHub or Discord No Longer Hangs on a Stalled Provider**
  The code exchange and profile lookups now give up after 10 seconds and send you back to the login page with the usual error, and a provider that answers with something that is not valid data is handled the same way instead of failing the request.
- [ShieldCheck] **[SECURITY]** **Stricter Sign-In and Verification Tokens**
  The signed tokens used for OAuth sign-in, Discord linking, the two-factor step and IP detection now accept only one spelling of their signature. Tokens already issued keep working. GitHub emails are also only treated as verified when GitHub says so explicitly.
- [UserCog] **[FIXED]** **Stopping an Impersonation Keeps the Admin Signed In for a Normal Session Length**
  Returning from an impersonated account used to restore the admin session as a cookie that disappeared when the browser closed. It now lasts as long as an ordinary login, never longer than the admin session itself. A stale session cookie also no longer breaks the credits pages.
- [Gauge] **[PERFORMANCE]** **Password Hashing Is Limited to Two at a Time**
  A burst of logins or signups can no longer run four memory-heavy password hashes at once and hold up DNS lookups and file reads behind them. Extra requests wait their turn in order.
- [Tag] **[FIXED]** **AI Tag Suggestions Survive Strict AI Providers**
  Tag suggestions are no longer lost when an AI provider rejects the reasoning option. The request is now sent again without it, the same way finding verification and scan summaries already worked.
- [KeyRound] **[SELFHOST]** **Unreadable Personal AI Keys Are Reported**
  When a saved personal AI key can no longer be decrypted, usually after the encryption key was rotated without setting PREVIOUS_API_KEY_ENCRYPTION_KEY, the server log now names the affected account and says how to recover, once per account. Before, the instance's own AI quietly answered in its place with no trace. A failed lookup of a user's AI settings is logged too.
- [Sparkles] **[IMPROVED]** **One Shared Request Path for AI Features**
  Finding verification, scan summaries, tag suggestions, repository review and translations now send their requests through one shared path, so a provider quirk or a new gateway header is fixed once for all of them. Failures from Anthropic-style providers now appear in the server log in the same format as every other provider.
- [RefreshCw] **[FIXED]** **Release Candidates Are Offered the Final Release**
  An install running a release candidate such as 4.0.0-rc.1 is now told that 4.0.0 is an update. The version check, the admin updater and the startup banner used to read the release candidate as the same version as the release and report it as up to date.
- [Radar] **[ENGINE]** **Scan Requests Name VulnRadar/1.0 Everywhere**
  Every request a scan sends to your site now carries VulnRadar/1.0 in its User-Agent, including the source map, MTA-STS policy and subdomain reachability requests that used to send none, so one rule on that token recognises all scan traffic.
- [ScanSearch] **[FIXED]** **Login Forms With Escaped Values Scan Correctly**
  Authenticated scans and active probes now decode numeric HTML entities in hidden form fields, form actions and CSRF meta tags. A token the site's template had escaped, such as a plus sign written as an entity, used to be sent back as literal entity text and rejected.
- [Timer] **[PERFORMANCE]** **Stalled Responses No Longer Hold a Scan Open**
  A site that answers an authenticated scan's login or verification request and then stalls the body is now cut off at that request's own timeout instead of holding the scan open. DNS checks also stop leaving a pending timer behind every lookup.
- [Timer] **[SELFHOST]** **Database Cleanup Runs on the Interval You Set**
  Changing the database cleanup interval had no effect: the cleanup always ran every five minutes, while the admin worker overview judged it against the interval you had set, so a healthy worker could be reported late. The cleanup now runs on the configured interval and the boot log says which one.
- [Radar] **[SECURITY]** **Path-Disclosure Check No Longer Stalls on Crafted Pages**
  A page made of repeated /opt/, /home/, /var/www or /usr/local path prefixes could hold the internal-path disclosure check for seconds to days. The check now reads each path in one pass and finishes in milliseconds on a full-size page.
- [ScanSearch] **[SECURITY]** **Schema, Compose and Cargo Detectors Handle Blank Lines in Linear Time**
  A response with a long run of blank lines after a GraphQL type, a compose version line or a Cargo package header made three detectors take seconds per scan, and minutes at the full body size. Each line is now matched on its own.
- [ScanSearch] **[SECURITY]** **Debug-Page and Timing Detectors No Longer Stall on Repeated Words**
  A page made of one word repeated many times could hold the Django and Laravel debug-page checks, the cross-site WebSocket check and the HMAC timing check for minutes on a full-size page. Each now finishes in milliseconds and reports exactly what it reported before.
- [Gauge] **[SECURITY]** **Pages of Unclosed Tags No Longer Exhaust Server Memory**
  A page made of tags that are never closed, which any scanned site can send, made the scanner hold about 1.4 GB of memory for six seconds while it read a full-size page, so a few such scans at once could take the server down. The same page now takes well under a second and about 60 MB.
- [Network] **[SECURITY]** **Scans Connect Only to the Address That Passed the Safety Check**
  The scanner now opens every connection, including the active probes and the subdomain discovery sources, to the exact address the safety check approved, for both http and https, and never looks the name up again. A domain that switches its DNS answer to an internal address mid-scan can no longer steer the scanner there, and plain-HTTP sites behind a CDN or a shared host are now scanned as themselves instead of being asked for by IP.
- [ShieldAlert] **[SECURITY]** **Azure Host Endpoint Refused as a Scan Target**
  The address Azure virtual machines use to reach their host's configuration service, known as WireServer, is now refused like other internal addresses, so a self-hosted instance on Azure cannot be made to read it.
- [Shield] **[SECURITY]** **Internal Addresses Refused in Every IPv6 Form**
  The scanner's address check now also recognises internal IPv4 addresses written in the older IPv4-compatible IPv6 form and in the 6to4 form, so a domain whose DNS answers with one of those can no longer pass as public. The same forms of a public address are still scanned.
- [Crosshair] **[FIXED]** **Active Probes Stay on the Host They Were Given**
  Active probes limited to one host no longer follow a redirect from the bare domain to its www host.
- [Server] **[SECURITY]** **Scanned Sites Can No Longer Exhaust Server Memory**
  A site could answer robots.txt, security.txt, the exposed-file probes, the MTA-STS policy, the active form probes or the page itself with an endless or compressed-bomb body, and the scanner would buffer all of it, which could take down every scan running at the time. Each of these reads now stops at a fixed size limit and a time limit and hangs up.
- [Mail] **[ENGINE]** **MTA-STS Policy Behind a Redirect Is Reported as Missing**
  RFC 8461 forbids following redirects when fetching an MTA-STS policy, so sending servers treat a redirected policy as absent. The scanner used to grade a same-host redirect as a valid policy and a redirect to another host as a connection failure. Both now produce the MTA-STS Policy File Missing finding.
- [KeyRound] **[SECURITY]** **OAuth Sign-In Only Opens an Account That Verified Its Email**
  Signing in with GitHub or Discord no longer opens an existing account that lists the same email address but never verified it. It also no longer replaces the provider account already connected to it. Such sign-ins are refused, and the sign-in page says the address is already in use.
- [UserCheck] **[SECURITY]** **Staff Invites Need a Verified Address**
  A staff invite now promotes an existing account only when that account has verified the invited email address. Otherwise the invite is refused, stays open, and a security alert is raised for admins.
- [Timer] **[PERFORMANCE]** **Faster Staff Invite Acceptance Under Load**
  Accepting a staff invite that creates a new account now hashes the password before taking any database lock, so a busy moment no longer holds a database connection while it waits.
- [Mail] **[SECURITY]** **Broadcasts Honour Unsubscribes**
  A broadcast sent with no category now reaches only people who have not turned off Product Updates, so the unsubscribe link in one announcement stops the next one. Disabled accounts never receive broadcasts, even when named as the single address.
- [MailOpen] **[ADMIN]** **Clearer Broadcast Audience**
  The broadcast composer's default category is now called General announcement and no longer claims to reach everyone. The recipient summary says which email preference decides who gets the message, and the administration docs describe the same rules.
- [Sparkles] **[SECURITY]** **AI Verification Reserves Credits Before It Runs**
  AI finding verification now sets aside the tokens a pass can use from your window allowance and AI credits before it starts, gives back what it did not use, and stops at the first finding your allowance cannot cover instead of spending past it. Two verifications started at once can no longer both draw on the same credits.
- [GitMerge] **[SECURITY]** **GitHub Repo Review Reserves Credits Before It Runs**
  A GitHub repo review now sets aside what it can use from your window allowance and GitHub review credits before any file is fetched, instead of starting on any positive balance, and the AI review stops at the files that allowance does not cover. Unused tokens go back to you when it finishes. A second review on the same account that has to set tokens aside while the first is still running is refused (HTTP 429) rather than waiting for it, so start it again once the first one finishes.
- [Timer] **[SECURITY]** **Verification Probe Reads a Capped Body**
  The live probe AI verification sends to the scanned site now stops reading the response at its snippet size and probe timeout, instead of downloading the whole body first.
- [ShieldCheck] **[SECURITY]** **False-Positive Marks Stay Private**
  Marking a finding as a false positive now changes only your own scan. A host's public reputation, which the browser extension and the public host page show to everyone, is only adjusted when you have verified ownership of that domain, and its tags are recalculated when it is. Before this, any account could make a site look safe by marking its findings as false positives.
- [CheckCheck] **[FIXED]** **Exact-Page Reputation Counts Match the Scan**
  The page-level reputation the extension checks first now counts severities from the findings the scan recorded, so they match the verdict shown beside them and no longer shrink when the person who ran the scan marks findings as false positives.
- [Share2] **[SECURITY]** **Badges Show the Site's Numbers, Not a Stranger's Verdicts**
  A badge set to show any public scan of its site could pick up a scan someone else ran, and showed that person's severity counts and danger score, which drop when they mark findings as false positives. For a scan run by someone else, both are now counted from its complete findings, and the link preview of the shared report uses the same counts.
- [Database] **[SELFHOST]** **Upgrading a v1 or v2 Database Works Again**
  Upgrading a database from schema 1.0.0 or 2.0.0 now completes. It used to fail and roll back on one step that copied scan team links before the column holding them existed, so no older install could upgrade. The migration tool now also checks every upgrade for this kind of ordering mistake before it changes anything.
- [Mail] **[SELFHOST]** **Self-Hosted Email Links Use Your Own Domain**
  On an instance running the published Docker image, the links in password-reset, verification and signup emails, staff and team invites, and every unsubscribe link pointed at vulnradar.dev, which sent live tokens to a domain the operator does not own. They now use APP_URL, then NEXT_PUBLIC_APP_URL, as the running container sees it, and never the URL saved in Admin > Settings. Both compose files already pass NEXT_PUBLIC_APP_URL from .env. With a plain docker run or Kubernetes, set one of the two when the container starts.
- [Key] **[FIXED]** **OAuth Redirects Follow the Runtime URL**
  GitHub, Discord and staff sign-in redirects on a pulled image were built from the URL baked in at build time. They now use the URL saved in Admin > Settings, then APP_URL, then NEXT_PUBLIC_APP_URL as the running container sees it, and still fall back to the address the request arrived on.
- [Lock] **[SECURITY]** **Only the Super Admin Can Change the Public URL**
  Saving or resetting the public application URL in Admin > Settings now needs the super admin, and every refused attempt is written to the audit log. The value must be an https address with nothing after the domain and port, and no user name or password. Plain http is accepted only for localhost and 127.0.0.1. The saved URL only decides where GitHub, Discord and staff sign-in return to. Links that carry a token never use it.
- [Settings] **[PERFORMANCE]** **Admin Setting Changes Reach Every Part of the Server at Once**
  The server kept several separate copies of the settings cache, so after an admin saved a change some requests could see the old value for up to 30 seconds. There is now one shared cache, and a save clears it everywhere.
- [Container] **[SELFHOST]** **Docker Quick Start Boots on a Fresh .env**
  The default docker compose stack restarted forever when the support and contact addresses were left empty, because startup checks treated an empty address as an invalid email. An empty optional setting now counts as not set, so the documented quick start boots.
- [Container] **[SELFHOST]** **Development Compose Reads Your Whole .env**
  The development compose file now passes every variable in .env to the app, as the production file already did. Before, it passed only about a dozen, so settings like OAuth sign-in or Browserbase were silently ignored in development.
- [Container] **[BREAKING]** **Compose Takes Mail and Turnstile Settings From .env Only**
  The production compose file used to pass the SMTP, contact, support and Turnstile settings from your shell as well as from .env. It now reads them only from .env, as the self-hosting docs already describe, so a value exported in the shell before docker compose up no longer reaches the app. If you set SMTP_* or TURNSTILE_* from your shell or your platform's variables, move them into .env before upgrading, or mail stops sending and signup fails its Turnstile check.
- [Smartphone] **[FIXED]** **Scan Settings No Longer Crash the Dashboard on Safari**
  Changing scan options on iPhone, iPad and Safari no longer takes the dashboard down. The form now updates the address bar once per change instead of eighteen times, and a browser that refuses the update just skips it.
- [Mail] **[SECURITY]** **Verification Links Only Work for the Address They Were Sent To**
  An email verification link now verifies only the address it was mailed to. If the account has moved to another address since, or the link is from before this change, it is treated as expired and asks for a new one. Changing your email also cancels every link sent to the old address at the same moment, so an old link can never verify the new address.
- [KeyRound] **[SECURITY]** **Email Changes Re-Check Your Password More Strictly**
  Changing your email or password now uses the same current-password check as the rest of the account settings, and refuses the change if your account cannot be looked up instead of letting it through. If the new verification email cannot be sent, the change still signs out your other sessions, and saving the change again sends a new link, at most one a day for each address.
- [ShieldCheck] **[SECURITY]** **Staff SSO Needs a Verified Address**
  Staff single sign-on now opens a staff account only when that account has verified the email address the identity provider matched. Otherwise it gives the usual generic refusal and files a security alert for admins, which the alerts panel labels as a refused staff SSO sign-in.
- [Lock] **[SECURITY]** **Sign-In Callbacks Refuse Unexpected States**
  The GitHub and Discord sign-in callbacks now refuse a signed state whose purpose or action they never issue, where they used to fall back to signing in. Connecting a Discord account also has to come from the same signed-in account that started it, and starting a Discord sign-in with any action other than connect or login is refused at once instead of after a trip through Discord.
- [Webhook] **[SECURITY]** **Webhook Type Detection Checks the Real Host**
  Auto-detecting a webhook's type now looks at the URL's actual host. A URL that only mentions Slack or Discord somewhere, such as in a longer hostname, a path or a query string, is no longer treated as Slack or Discord and gets the generic payload instead.
- [Package] **[ENGINE]** **Software Inventory Reads Where a Script Really Comes From**
  The software inventory used to list a vendor such as Tailwind, Stripe.js, Google Analytics, Hotjar or Intercom whenever its hostname appeared anywhere in the page. That included a lookalike host or the name sitting in another link's query string. It now compares each URL's whole hostname, so only code actually loaded from the vendor is listed. GitHub Pages is detected only when the Server header is exactly GitHub.com.
- [Target] **[FIXED]** **Tracker and Leaked-Webhook Findings Ignore Lookalike Hosts**
  Before this fix, the tracking-pixel-on-login-page finding and the leaked Slack webhook, Discord webhook and Firebase database findings could fire for a host that only contained the vendor's name. They now check the whole hostname. A real webhook is still reported when it appears inside another URL, and Discord's canary and ptb hosts still count.
- [FileSearch] **[SECURITY]** **Spec Import No Longer Invents Targets From Odd Parameter Names**
  An OpenAPI or Swagger file with a path parameter or server variable named __proto__, constructor or toString no longer imports a made-up "[object Object]" URL. Declared values for those names are used like any other.
- [Gauge] **[SECURITY]** **AI Verification and Repo Review Stay Inside What They Reserved**
  AI verification and AI code review now count every call at its worst case before sending it, so a page or repository full of emoji, CJK text or dense code can no longer make a call cost more than was set aside for it. A pass stops at the first call that would not fit and reports what was left unverified, instead of charging it afterwards. Counting the worst case means a repo review covers fewer files on the same allowance, though you are still charged only for what it really used.
- [FileText] **[SECURITY]** **Verification Logs No Longer Accept Forged Lines**
  Values from a verification request, a scanned site or an AI provider are escaped and shortened before they reach the admin error log, so line breaks in them can no longer add fake entries there. The scan summary, tag suggestion and reasoning notices log your own saved AI model and endpoint the same way, and a reply from your own endpoint that is not JSON is logged escaped too, with the stack that shows where it failed.
- [Code] **[API]** **AI-Verifying a Findings Array Refuses Only a Bad URL**
  POST /scan/verify-batch now answers 400, before any AI allowance is reserved, for a url that is not an http or https address. Before, such a url ended in a failed probe. A bare host such as example.com is still accepted, and so is every finding v3 took: any id, including a number, an empty one or none at all. A null element used to end the request with a server error; it now comes back unchanged, and nothing is sent to the AI for it. A finding with a field that cannot be converted to text is handed back unverified, as it was in 3.9.1, while the rest of the array is verified.
- [Link2] **[SECURITY]** **Scan Links Cannot Redirect Your Requests**
  A crafted History link could make your browser send your own signed-in requests, such as revoking an API key, to a different part of the API when you opened it or used the scan's menu. Scan ids from links are now accepted only in the shape VulnRadar issues, and every request for a scan is built from that checked id. Host report and shared scan pages encode the hostname or link token they put into a request the same way.
- [Search] **[SECURITY]** **Query Parameters Read Safely**
  Address-bar parameters are now read into an object that cannot be confused with built-in properties, so a parameter named like one is kept as typed and a missing one reads as missing.
- [Wrench] **[SECURITY]** **Spike Harness Builds in a Private Temporary Directory**
  The API routing spike harness now builds and serves its test app in a new private temporary directory for each run and removes it afterwards, instead of a fixed folder name that another account on a shared machine could create first.
- [BookOpen] **[SECURITY]** **Knowledge Compilers Write Through One File Handle**
  The docs and checks knowledge compilers now read the previous file's age and overwrite it through a single open file, so the two steps can no longer act on different files. The generated knowledge is unchanged.
- [ShieldAlert] **[SECURITY]** **Sign-In Redirect Stays on This Site**
  A sign-in link whose redirect hid a tab or line break between two slashes could send you to another website right after you signed in. The redirect now accepts only a page on this site, and anything else takes you to the dashboard.
- [Package] **[SECURITY]** **Release Workflow Only Trusts This Repository's Own Tags**
  The job that builds, signs and attaches release assets now runs only after a Docker publish started by a tag pushed to this repository, or a release published by hand. A pull request from a fork can no longer start it or get its own files signed as release assets. The tag must be a real version tag that exists in the repository before any step uses it.
- [Container] **[SECURITY]** **Stricter Tag Check on the Arm64 Image Build**
  The arm64 image workflow now checks the whole tag, not just how it starts, and checks out the tag itself, so a branch with the same name can never be what gets built.
- [GitMerge] **[SECURITY]** **Dependabot Auto-Merge Checks Who Opened the Pull Request**
  Patch updates are auto-merged only for pull requests Dependabot opened, using GitHub's documented check, instead of whoever triggered the latest run.
- [KeyRound] **[SECURITY]** **Admin Reset Links Use the Keyed Token Digest**
  Password reset links sent from the admin panel now store the same keyed token digest as the self-service reset flow, so they keep working when support for older reset links is removed.
- [Code] **[CLI]** **Ctrl-C Right After a Scan Starts Now Cancels It**
  The CLI now sets up its interrupt handling before it prints the Started scan line. A signal right after that line used to end the run without cancelling the scan, which kept your only scan slot busy until the scan finished. Once the line is printed, a SIGINT or SIGTERM always cancels the scan.
- [ShieldCheck] **[SECURITY]** **CLI Requests Stay on the Scan Endpoints**
  The CLI now uses the scan id from the API's reply only when it is letters, digits, hyphens and underscores, the rule the GitHub Action and the GitLab template follow, and otherwise exits 2 without printing the id. An id with a slash, a dot segment or a line break could send a request carrying your API key to another path on the API server, or add a line to the job log.
- [Code] **[CLI]** **The CLI Needs Node 22.12 or Newer**
  The CLI now reads its own version with a JSON import, which Node marks stable from 22.12. On earlier Node 22 releases that import printed an experimental warning on every run, so the package now asks for Node 22.12 or newer. Output and exit codes are unchanged.
- [ShieldCheck] **[SECURITY]** **GitHub Action No Longer Evaluates a Secrets Expression**
  The scan gate Action's message for an empty API key contained a live secrets expression, which the runner evaluated even though a composite action has no secrets context. The message is now plain text and still shows the secret to pass.
- [Wrench] **[FIXED]** **GitLab Gate Refuses Thresholds That Are Not Numbers**
  The GitLab CI template used to pass every scan when VR_MAX_CRITICAL or VR_MAX_HIGH was not a number. It now exits 2 before starting the scan, the same as the GitHub Action. VR_MAX_MEDIUM is checked the same way: empty or negative turns that check off.
- [ShieldAlert] **[SECURITY]** **Scan Gate Action and GitLab Template Take Only a Plain Scan Id**
  The GitHub Action and the GitLab CI template now use the scan id from the API's reply only when it is letters, digits, hyphens and underscores, and exit 2 otherwise. An id with a slash, a dot segment or a line break in it could send the status and report requests, with your API key, to another path on the API server, and in the Action could add an output of its own.
- [Link2] **[SECURITY]** **Every API Request Path Encodes Its Id**
  Staff invite tokens, session and trusted-device ids, domain and support ticket ids, the admin scan id and the sign-in provider are now encoded before they go into a request path, like scan ids and hostnames already were. A crafted value in a link can no longer point a signed-in request at a different endpoint, and a value made only of dots can no longer step up a level.
- [Share2] **[CHANGED]** **Scan Sharing, Summary and Delete Use Their Own Addresses**
  The web app now builds share, public listing, AI summary and delete requests for a scan from named endpoints instead of adding text to the scan's address, so they keep working when the scan endpoint moves to v4.
- [Sparkles] **[FIXED]** **AI Verification Starts With Less of Your Allowance Free**
  AI finding verification used to need room for one finding on a full-size page before it would start. On the free plan that meant a 429 after about 17k of the window's 80k tokens. It now needs only enough for one finding on an empty page, about 22k tokens with the default settings. Each call is still checked against the page it really fetched and is not sent if it would go past what was set aside, so you are never charged beyond your reservation. When the allowance or the provider stops a pass, the result says so, and the findings it did not reach are no longer described as timed out.
- [GitMerge] **[CHANGED]** **Large Repos Get a Partial AI Review Instead of a Refusal**
  A GitHub repo scan no longer refuses a repo that is larger than your remaining GitHub review allowance or the server's per-run AI review limit. The pattern-based secret scan checks every file within the file caps. The AI review covers as many files as the allowance and the limit allow, stops between batches, and the result says how many files it covered. On a paid plan, with your own AI key or with billing turned off, the scan still runs when not even the first batch fits, or when a paid plan's allowance for the window is already used up, and the result says the AI review did not run and why. On the free plan the scan is refused instead (HTTP 403), with nothing spent, whenever there is no AI batch it can pay for: today's free review is used and the credits left are below one batch, or no file in the repo is small enough for one batch under the per-run limit, free review used or not.
- [ShieldCheck] **[SECURITY]** **Repo Review Per-Run Limit Counts Dense Text at Its Worst Case**
  The per-run AI review limit on GitHub repo scans now counts one token per byte of what is sent, the same worst case the allowance uses. A repository full of CJK text or emoji can no longer send several times the limit on a free trial review, on your own AI key, or on a server with billing turned off.
- [Code] **[API]** **Repo Scan Response Reports AI Review Coverage**
  POST /api/v3/scan/github no longer answers 413 for a repo over the per-run AI review limit, or, on a paid plan, 403 when your allowance cannot cover the whole repo or is used up for the window. It returns the scan with aiReviewStoppedAtBudget, plus three new fields: aiReviewStoppedAtRunCap, aiReviewCoverage (files and batches reviewed of the total, plus batchesFailed for batches whose AI call failed and filesSkippedOverRunCap for files over the per-run limit on their own) and aiReviewAllowanceMessage. A 403 now means the free plan cannot pay for one AI batch: its free review is used and its GitHub review credits are below one batch, or no file in the repository fits one batch under the per-run limit. The v3 change is additive apart from those refusals.
- [KeyRound] **[SECURITY]** **One Live Password Reset Link at a Time**
  Two password reset requests for the same account made at the same moment could leave two working reset links. Asking for a new link, or a staff member sending one from the admin panel, now always replaces the previous link, so only the newest one works.
- [MailOpen] **[SECURITY]** **Old or Unrecognised Verification Links Say They Expired**
  An email verification link that is not recognised, including links created before the current link format, now says the link has expired and asks you to request a new one. It used to say the link was invalid or expired.
- [Mail] **[FIXED]** **New Email Addresses Are Checked Properly**
  Signing up now sends the verification email to the same cleaned-up address the account is created with (lowercased, surrounding spaces removed). A new address, at signup, in a staff invite, in a profile email change or in an email change made from the admin panel, must look like a real one: a single @, a domain with a dot in it, no spaces or control characters, at most 254 characters. So an address such as admin@localhost can no longer be given to a new account. Existing accounts can still sign in with their password and resend verification with the address they already have.
- [UserCheck] **[FIXED]** **Email Change Spots Taken Addresses Regardless of Case**
  Changing your email to an address another account already uses, written with different capital letters, is now recognized as that account's address instead of failing with a server error.
- [Fingerprint] **[BREAKING]** **Staff SSO Requires the Provider to Confirm the Address**
  Staff single sign-on now trusts an email address only when the identity provider's token says it is verified. Before, a token with no such confirmation was accepted, and so was one that said "false" as text. If your provider leaves the confirmation out, which Microsoft Entra ID does unless you configure it, every staff SSO sign-in is now refused. Add the claim at your provider, or have the super admin turn on STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED in Settings, Advanced. A token that says the address is not verified is refused either way.
- [ShieldAlert] **[SECURITY]** **Refused Staff SSO Sign-ins Alert Admins**
  When staff single sign-on refuses an address the identity provider did not confirm, and that address belongs to a staff account, admins now get the same high-severity security alert as for a staff account that never verified its address. The sign-in answer is the same for every address, so it still does not reveal which addresses belong to staff.
- [Crown] **[SECURITY]** **Only the Super Admin Can Configure Staff SSO**
  The staff single sign-on settings, the identity provider's issuer URL, client ID and client secret, and the new setting that accepts a token without an email confirmation, can be changed only by the super admin, the same rule as the public application URL. Before, any admin could point staff SSO at an identity provider of their own and sign in as any staff account, the super admin included. Another admin who tries now gets a refusal, and every change and every refused attempt is written to the audit log.
- [Webhook] **[FIXED]** **Discord Webhooks With a Versioned URL**
  A Discord webhook URL with an API version in its path, such as /api/v10/webhooks/, is now recognised as Discord and receives the rich embed instead of plain JSON. Lookalike hosts are still treated as generic webhooks.
- [ScanSearch] **[ENGINE]** **Leaked Discord Webhooks on a Versioned Path Are Reported**
  The scanner's check for a Discord webhook URL exposed in a page now also finds one written with an API version in its path, such as /api/v10/webhooks/, which Discord's own docs and libraries use. It used to report only the unversioned form.
- [Palette] **[ADDED]** **Brand Kit Page**
  A new public brand kit at /brand, no sign-in needed. Download the logo as transparent PNGs in 13 sizes, the logo with the name for 14 common banner and social sizes (one version for dark backgrounds, one for light), profile pictures, the SVG files, or everything as one ZIP. The page also covers clear space and minimum sizes, the colours with copy buttons, type, writing style, do and don't examples, and alt text and contrast. It says what the files may be used for, and it is linked from the footer.
- [Image] **[CHANGED]** **Logo Icons Without a Background**
  The browser tab icon, the app icons, the iPhone home screen icon and the logo search engines show are the round VulnRadar logo again, with no navy square behind it.
- [Trash2] **[REMOVED]** **Unused Logo Files**
  Removed two old social card images and the square app icon variants that are no longer used.
- [ScanSearch] **[ENGINE]** **A Download Link to a ZIP Is No Longer Called a Backup**
  The check for a link to a backup, config or version-control file on your own site reported every .zip, .tar.gz and .tgz link, so a download page or a press kit got a medium finding for doing its job. An archive is now reported only when its name or folder says it is a backup or a dump, such as backup.zip, db-dump.tar.gz or anything under /backups/. Links to .env, .sql, .bak, .git and the other file types it covers are reported as before.
- [Code] **[API]** **AI-Verifying a Findings Array Says How Far It Got**
  POST /scan/verify-batch now returns an ai field next to the findings, in the shape POST /scan/verify returns: whether an AI endpoint is configured, how many findings came back with a verdict out of how many there were to judge, and whether the AI provider's rate limit or your AI allowance stopped the pass partway. A pass your allowance stopped before any finding was verified answers 429 with the error alone, as an account out of allowance did in 3.9.1. A request with no finding to judge, an empty array or only null elements, answers at once without reserving any AI allowance or fetching the page. This is an additive v3 change.
- [GitMerge] **[SECURITY]** **A Token of Credit No Longer Buys Free Repo Scans**
  On the free plan a repo review is paid for by today's free review or by GitHub review credits. With the free review used and credits below what one AI batch needs, it now gets the same refusal (HTTP 403) as no credits at all, instead of a pattern scan that never spent them. A repo in which no file is small enough for one AI batch under the server's per-run limit gets that 403 too, whether or not today's free review is used, and neither the free review nor any credit is spent on it. Paid plans still get the pattern scan and a note when their allowance runs out.
- [GitMerge] **[IMPROVED]** **One Large File No Longer Stops a Repo's AI Review**
  A file too large for the server's per-run AI review limit on its own is now skipped and named in the result, and the AI review carries on with the rest of the repo. It used to stop at that file, so nothing after it got an AI review. When a batch fails and a limit stops the review later, the note now says both instead of blaming the limit for the batch that failed.
- [GitMerge] **[FIXED]** **Repo Scans Reopened From History Show Their AI Coverage**
  A repo scan reopened from the repo's timeline now shows the same note about how much of the repo the AI review covered as it did when the scan ran. Scans run before this release have no saved coverage and show no note.
- [Settings] **[SELFHOST]** **Per-Run AI Review Limit Explained**
  The setting's help text and the GitHub docs now say the per-run AI review limit is a conservative count: its default of 300,000 admits about 300 KB of code per run. An admin can raise it in the admin panel's settings, up to 2,000,000, without a redeploy.
- [Webhook] **[FIXED]** **Discord /slack and /github Webhooks Get a Payload They Can Read**
  A Discord webhook URL ending in /slack or /github used to be treated as a regular Discord webhook and sent an embed, which those endpoints do not read. /slack now gets the Slack payload and /github gets the plain JSON body, for scan alerts and for the test message, and webhooks you already saved are handled the same way without being edited. Slack notifications also carry a plain text line, so the alert preview shows the result.
- [ScanSearch] **[ENGINE]** **Leaked Discord Webhooks Found in Any Letter Case**
  The scanner now reports a leaked Discord webhook URL written with capital letters in the host or path, such as Discord.com or /API/WEBHOOKS/. It uses the same host and path rules that webhook type detection uses, so the two can no longer drift apart.
- [ShieldCheck] **[SECURITY]** **Scan Gate Refuses a Count It Cannot Compare**
  The GitHub Action, the GitLab CI template and the CLI now stop with exit code 2 when a scan with no findings list reports a severity count that is not a whole number, such as 2.5, a negative number or a quoted string. Before, a count like that made the Action and the template's comparison error out and pass a scan they had not judged, and the CLI read most of them as 0. In the Action, a count containing a line break could also add an output of its own.
- [Timer] **[CLI]** **CLI No Longer Sends a Doomed Status Check Right Before Its Timeout**
  When the wait before the timeout ended a moment early, the CLI sent a status check with almost no time left, printed a status-check failure that never happened, and then checked a third time. It now waits out those last moments and makes one final check, so a scan that finishes right at the timeout is still reported as complete.
- [UserCheck] **[FIXED]** **Mixed-Case Email Addresses Found Again**
  Accounts whose email address was saved with capital letters before addresses were normalised can sign in with their password again, request a password reset, sign in with GitHub, Discord or staff SSO, and receive, accept and decline team invites. Reset links go to the address on the account. Signing up with that address no longer tries to create a second account, and such an account can accept a staff invite without being asked for a password it has no field to enter.
- [UserCog] **[SECURITY]** **Staff Invites See Every Existing Account**
  Inviting staff now recognises an existing account or a pending invite whatever the letter case of the stored address, so the protection for the super admin account and the duplicate-invite check cannot be bypassed by an older mixed-case address.
- [BookOpen] **[SELFHOST]** **Docs: Repo Review Limits and Staff SSO Upgrade**
  The GitHub scanning docs now say what happens to an oversized repo: every file within the file caps is pattern-scanned, and the AI review covers what the per-run ceiling and the allowance admit. The self-hosting docs gain an upgrade note for staff single sign-on on Microsoft Entra ID, naming the super-admin setting that accepts a token without an email_verified claim.
- [Pencil] **[IMPROVED]** **One Edit Dialog Across the App**
  Changing something that already exists now opens one shared dialog with Save and Cancel. It keeps what you typed when a save fails and shows the reason inside the dialog, asks before throwing away changes, and saves on Enter, or on Ctrl or Cmd+Enter in a longer text box.
- [Mail] **[SECURITY]** **Admin Account Edits Always Tell the User**
  In the admin user panel, unticking the notify box on one save no longer carries into the next. Before, a later email, name, plan or role change could go out without telling the user, while the save where the box was unticked emailed them anyway. Name and plan changes now always send the user one email listing what changed, an email change sends its own notice to both the old and the new address, and the staff role and badge dialogs each have a notify box that applies to that save only.
- [UserCog] **[ADMIN]** **Admin Edits Open in Dialogs**
  Editing a user's name, email or plan, their staff role, their badges or an admin note now opens a dialog with its own Save and Cancel, in place of the floating save bar. A failed save keeps the dialog open with the reason and everything you typed. Email and role changes ask for your password first, and a wrong password writes nothing. Saving several badge changes at once shows one summary message instead of one per badge.
- [Users] **[ADMIN]** **Team Rename Works the Same on Desktop and Phone**
  Renaming a team from the admin Teams tab opens one dialog from both the table and the phone layout. A rename the server refuses keeps the dialog open with the reason instead of closing and losing the new name.
- [UserCheck] **[SECURITY]** **Name and Email Change in a Dialog**
  Your display name and email address are now changed from an Edit button that opens a dialog with Save and Cancel, instead of turning the tiles into inputs saved by the page's save bar. The current password an email change asks for stays inside that dialog and is forgotten as soon as it closes. If the email is refused after the name went through, the dialog says the name was saved.
- [KeyRound] **[SECURITY]** **Your Own AI Provider Is Edited in a Dialog**
  The AI tab now shows your saved provider, model and the last four characters of your key, with Edit provider or Set up provider opening a dialog. A key made only of spaces no longer counts as a new key: it let a provider switch save the new provider with the old provider's key, which the next scan then sent to the new provider. The server now refuses a provider switch that arrives without a key (HTTP 400), so a direct API call or a second open tab cannot do it either.
- [Lock] **[SECURITY]** **Email Codes Take Your Password Exactly as Typed**
  Turning on email sign-in codes trimmed the password before checking it, so a password that starts or ends with a space was always refused. Every password on the Security tab is now sent exactly as typed.
- [Shield] **[CHANGED]** **Security Tab Forms Open in Dialogs**
  Changing or setting your password, generating new backup codes, setting up an authenticator app, turning on email codes and turning two-step verification off now each open in their own dialog with Save and Cancel. A failed attempt shows its message inside the dialog and keeps what you typed. Setting a first password on an account that signed up with GitHub or Discord now shows on the tab straight away, so the next change asks for it.
- [Fingerprint] **[IMPROVED]** **Authenticator Setup Drops Its Secret on Close**
  Closing the authenticator setup dialog in any way discards the half-finished setup key, and the key now has a copy button for apps that cannot scan the QR code.
- [ShieldQuestion] **[IMPROVED]** **Password Change Explains What It Signs Out**
  The password dialog now says that saving signs out your other devices, makes trusted devices pass two-step again and revokes your API keys.
- [Webhook] **[CHANGED]** **Edit a Webhook in a Dialog**
  Editing a webhook's name or URL now opens a dialog with Save and Cancel instead of turning the row into inputs. A failed save shows its reason inside the dialog, and closing it with unsaved changes asks first.
- [Share2] **[CHANGED]** **Sharing With a Team Is Chosen in a Dialog**
  Sharing a webhook, scheduled scan or verified domain with a team now opens a dialog that says what your teammates will be able to do, and only applies when you press Save. Before, it took effect the moment you picked a team.
- [Users] **[CHANGED]** **Team Rename, Invite and Role Changes Open in a Dialog**
  Renaming a team, inviting someone and changing a member's role now open a dialog with Save and Cancel, instead of turning the page into an editor. If something is refused, the reason shows inside the dialog and what you typed stays put.
- [UserCheck] **[FIXED]** **Team Invites Only Offer Roles You Can Grant**
  The invite dialog lists only the roles you are allowed to hand out, so a manager is no longer offered Admin and sent into an error. Managers can now open the invite dialog from the Invite button.
- [UserCog] **[IMPROVED]** **One Step to Change a Team Role**
  Change role is a single menu item that opens a dialog showing what each role can do, so there is no second confirmation after you pick one.
- [Link2] **[FIXED]** **An Invite Link Stays Up After the Next Team Change**
  Changing someone's role or removing a member right after sending an invite no longer throws away the invite's copy-once link before you have copied it. Withdrawing the invite that link belongs to still closes it.
- [FileText] **[IMPROVED]** **Scan Notes Open in a Dialog**
  Notes on a scan are now edited in a dialog with Cancel and Save note. The notes card always shows the saved note, and a failed save keeps your text in the dialog.
- [Tag] **[FIXED]** **Adding a Tag Opens a Dialog**
  Add tag now opens a small dialog that saves on Enter or Add tag only, so clicking elsewhere on a history row no longer adds a half-typed tag. A tag remove that fails now says so beside the tags.
- [List] **[IMPROVED]** **Finding Tracking Details in a Dialog**
  A finding's note, assignee and due date show read-only under its status and change in a dialog. The Edit details button waits until the latest saved values have loaded.
- [CheckCheck] **[IMPROVED]** **Bulk Status Change in a Dialog**
  With findings selected, Set status opens a dialog for the status, assignee and due date. It warns before Open clears each finding's details, and its Apply button names how many findings it will change.
- [LifeBuoy] **[CHANGED]** **A New Support Ticket Opens in a Dialog**
  Starting a support ticket now opens a dialog instead of replacing your ticket list. The Open ticket button stays disabled until the subject and message are filled in and the captcha, when shown, is done. A failure shows inside the dialog with everything you typed still there, and closing a half-written ticket asks before discarding it.
- [MessagesSquare] **[IMPROVED]** **Choosing Who Can See a Ticket**
  Sharing a ticket with teammates now opens a dialog where you stage who to add and who to remove, then press Save sharing. Before, each click applied immediately, including taking someone's access away. If a change fails part way, the dialog says which ones went through and keeps the rest ready to retry.
- [Users] **[FIXED]** **Team Invitations Are Created Again**
  Sending a team invitation ended in a server error, because the database refused the statement that writes it. Invitations are created again.
- [ShieldAlert] **[SECURITY]** **Team Invite Bell Needs a Verified Address**
  The in-app notification for a team invite names the team, the inviter and the role. It now goes only to an account that has verified the invited address, the rule the invitations list already follows. The invite email still goes to the address.
- [ShieldAlert] **[SECURITY]** **Data Export and Erasure Need a Verified Address**
  Changing the address on an account does not prove it holds that address. Until it is verified, the data export leaves out mail sent to that address and contact messages sent from it, and deleting the account leaves that address's mail log, contact messages and staff invites alone, so they stay with whoever really holds it.
- [Trash2] **[SECURITY]** **Erasing an Account Finds All of Its Messages**
  An account whose address was saved with capital letters kept its contact messages and mail log after it was deleted, and its data export left them out, when they were stored under the lowercase spelling. Both now match the address whatever its letter case.
- [Webhook] **[FIXED]** **Webhook List Shows the Real Format**
  A webhook saved as Discord on a Discord /slack or /github URL now shows as Slack or Generic in the webhook list, matching the format it is actually sent.
- [ScanSearch] **[ENGINE]** **Discord Webhook Check Covers Every Webhook URL Form**
  The Discord webhook check now recognises versioned API paths, every Discord subdomain, a port and URLs written without a scheme, using the same rules as the rest of the scanner.
- [KeyRound] **[SECURITY]** **Secrets With Escaped Slashes Are Reported**
  Webhooks, connection strings and other URL-shaped secrets written with JSON-escaped slashes in a settings blob or script are now reported like the plain form, and one secret spelled both ways counts once. The Slack webhook check reads that spelling too.
- [Gauge] **[SECURITY]** **Repeated Connection Text Cannot Hold Up a Scan**
  A scanned page filled with repeated text shaped like the start of a database connection string could hold up the server for minutes. Those patterns now stop at a length no real credential reaches, so the same page is read in a fraction of a second.
- [Shield] **[SECURITY]** **CI Gate Output Is One Line per Server Message**
  The GitHub Action, the GitLab template and the CLI no longer let a newline or a percent escape in an API reply add lines to the job log, or to the Action's outputs. The not-checked areas are limited to plain slugs in all three.
- [Timer] **[CLI]** **Reaching --timeout Is No Longer a Failed Poll**
  A status poll cut off by the --timeout deadline no longer prints a failure or uses up a retry. The CLI goes straight to its final check of the scan.
- [RefreshCw] **[CLI]** **Scan Start Retries Need Time to Finish**
  The CLI no longer retries starting a scan after a rate limit when almost none of --timeout would be left to send the request, which could start and charge a scan the run then reported as never started. If the deadline passes first, the error now says so.
- [GitMerge] **[FIXED]** **Repo Scan History Shows the Right Findings**
  Opening one repo scan right after another could leave the second scan showing the first one's findings if the first answered last. Only the scan you opened last now fills the pane.
- [Bug] **[FIXED]** **AI Verification No Longer Crashes on a Null Body**
  POST /scan/verify and POST /scan/verify-batch answered a JSON body of the literal null with a 500. Anything that is not a JSON object now gets the same 400 as a malformed body.
- [ShieldCheck] **[SECURITY]** **AI Verdicts Stay With the Finding They Were Asked About**
  When a findings array repeated an id, a finding your AI allowance never reached, or one whose own AI call failed, could come back with another finding's verdict. Each finding now gets only its own verdict, and findings after the stop carry none.
- [Activity] **[API]** **Both AI Verify Endpoints Count the Same Way**
  In the ai field, POST /scan/verify and POST /scan/verify-batch now both count verdicts per finding, and neither counts a skipped element in attempted.
- [CreditCard] **[SECURITY]** **Deleting an Account Cancels Its Subscription**
  Deleting an account, by the user or by an admin, now cancels its Stripe subscription first, and the confirmation says the cancellation is immediate. If Stripe cannot confirm it, the account is kept and you are asked to try again, so nobody goes on being charged for an account that no longer exists.
- [Crown] **[SECURITY]** **Super Admin Accounts Cannot Delete Themselves**
  A super admin can no longer delete their own account from the profile page, which the admin panel already refused.
- [CreditCard] **[FIXED]** **Correct Plan After a Missing Subscription**
  When a subscription no longer exists in Stripe, a super admin now returns to Elite Supporter instead of Pro Supporter.
- [CreditCard] **[FIXED]** **Clearer Subscription Cancel Errors**
  Cancelling a subscription with an empty or malformed request now answers 400 instead of 500, and an immediate value that is not true or false is rejected rather than ending the subscription at once.
- [Webhook] **[SECURITY]** **Shared Webhooks Are Safer**
  Only the person who created a webhook can change its URL or type. Teammates who cannot edit a webhook now see its host instead of the full address, because a Discord or Slack webhook URL is the credential for posting to that channel, and its delivery log no longer shows them what the receiver answered.
- [Webhook] **[FIXED]** **Team Webhooks Follow the Team**
  A team webhook now fires for every team a scan is shared with, and stops firing for that team once the person who created it leaves. The delivery failure email goes to the webhook's creator instead of whoever ran the scan.
- [Webhook] **[CHANGED]** **Test Button Matches Real Deliveries**
  Send test webhook is now signed with the stored secret and carries the same headers as a real delivery. It is rate limited per account and per destination, and it answers 502 or 504 with a plain sentence when your endpoint fails.
- [Webhook] **[API]** **Delivery Headers and Replay Protection**
  Every webhook delivery now names its delivery id, event, attempt and timestamp in headers, with an optional timestamped signature beside the unchanged one. Generic payloads gain id, created_at, api_version and scan_public_id. The webhook docs now open with how to receive and verify a delivery.
- [Database] **[SECURITY]** **Database TLS Settings Now Apply Everywhere**
  DATABASE_SSL and DATABASE_SSL_CA are no longer lost when DATABASE_URL carries sslmode, and migrations, repairs, backups and restores now connect under the same verified TLS rule as the app instead of possibly running in plaintext. With DATABASE_SSL=true, a DATABASE_URL that sets sslcert or sslkey is refused at startup.
- [Settings] **[SELFHOST]** **Database Commands Read .env**
  The db commands now load .env.local and then .env key by key, using the same parsing as the app, so a source install finds its settings and an exported DATABASE_URL no longer causes a backup to skip its encryption key.
- [Database] **[FIXED]** **db:create Can Clone a 3.x Database**
  Cloning no longer fails on generated columns, connects to the right database when the role and database share a name, keeps JSON arrays as arrays, and checks JSON value types after the copy. A v1 database with renamed or missing scan columns clones too.
- [Database] **[PERFORMANCE]** **One Database Pool per Process**
  The server now holds a single connection pool, so the connection limit you configure is the real limit and pool errors keep their stack trace in the error log.
- [Settings] **[SECURITY]** **Settings Survive a Database Blip**
  A failed read of the settings table no longer puts every admin override back on its shipped default for half a minute. The server keeps the last values it read and tries again a few seconds later, so a switch like enforcing staff two-factor stays on.
- [ShieldCheck] **[SECURITY]** **Staff SSO Audit Detail**
  When staff single sign-on accepts a token with no email_verified claim because the operator allowed it, the sign-in's audit entry now says so.
- [Timer] **[FIXED]** **Rate Limit Refusals Write Nothing**
  A request refused by a rate limit no longer writes to the database, and concurrent requests can no longer push a bucket past its cap, even briefly. Admin settings also gain limits for reputation lookups and API key identity checks, and both endpoints now enforce them.
- [Container] **[SELFHOST]** **Larger Threadpool in the Docker Image**
  The published image now runs with 16 libuv threads, so DNS lookups and file reads no longer wait behind password hashing. Hashing memory is unchanged.
- [Flag] **[FIXED]** **False-Positive Marks No Longer Expire**
  A finding you marked as a false positive used to come back after 90 days when the retention pass deleted the mark. Your false-positive verdicts now stay until you change them or delete your account, and verdicts set by AI verification are kept as well.
- [Timer] **[FIXED]** **Long Rate-Limit Windows Hold**
  The cleanup pass cleared rate-limit counters after one day, so any window longer than 24 hours, such as a 72-hour demo scan cap, reset early. Counters are now kept for the longest window a limit can be set to.
- [FileText] **[ADMIN]** **Audit Log Rows Are Archived Once**
  Two cleanup runs overlapping could copy the same expired admin audit rows into the archive twice, inflating any count taken from it. Each expired row is now deleted and archived in one step, so it is archived exactly once.
- [Trash2] **[SELFHOST]** **Usage Counters and Stripe Event Markers Are Pruned**
  AI usage and live-browser usage counters had no retention and grew forever. They now follow the usage retention setting, and the current window and the one before it are always kept. Stripe webhook replay markers are removed after 30 days.
- [Code] **[API]** **Error Codes on API Errors**
  Errors sent through the shared API helpers now include a machine-readable code, and a request id where one is known, next to the fields they already had. Existing v3 fields are unchanged.
- [Shield] **[SECURITY]** **Request Bodies Capped While Reading**
  Bodies read through the shared request parser are now counted as they arrive and refused once they pass the 1 MiB limit, even with no declared length, instead of being read into memory first.
- [Timer] **[API]** **New Helpers for 429 Answers**
  The shared refusals for rate limits and running-scan limits now always tell the client when to retry, and name which limit was hit.
- [Fingerprint] **[IMPROVED]** **Scan Reservations Return the Public Id**
  Creating a scan now reserves its opaque public id with the row, and the scan, crawl, bulk and authenticated scan endpoints return it beside the numeric id.
- [Key] **[FIXED]** **API Requests No Longer Stall Under Bursts**
  Metering an API key now uses a single database connection per request, so a burst of concurrent requests can no longer exhaust the connection pool and fail with timeouts. Daily limits are still enforced exactly under concurrency.
- [KeyRound] **[FIXED]** **Rotating an API Key Clears Its IP Binding**
  On deployments with API key IP binding switched on, rotating a key now clears its pinned network, and the new secret binds to wherever it is first used. Before, a key that had moved networks stayed refused even after its secret was replaced.
- [UserCog] **[FIXED]** **Staff Keep a Higher Paid or Gifted Plan**
  A staff member on a paid or gifted Elite plan now keeps Elite limits. The staff role used to cut every account to Pro limits, even while the Elite subscription was still being charged. Staff on Pro or below still get the Pro limits.
- [GitMerge] **[FIXED]** **GitHub Issues Link Only to Reports People Can Open**
  Issues filed from a scan now carry a report link only for public URL scans. Repo scans and private scans no longer link to a page that cannot show them, and a repo scan's issue is titled with the whole repository name.
- [Timer] **[FIXED]** **Timeouts When Filing Issues and Connecting GitHub**
  If GitHub does not answer while an issue is being filed, you now get a 504 warning that the issue may have been created, so check the repository before filing again. Connecting a GitHub account no longer hangs when GitHub stops responding.
- [Lock] **[SECURITY]** **Credentials Removed From Old Audit Rows**
  Audit log rows written before the admin alert webhook URL, the alert signing secret and the staff SSO client secret became secrets are redacted on the next start, so those values can no longer be read from the log.
- [Crown] **[SELFHOST]** **Boot Promotion to Super Admin Is Stricter and Recorded**
  When no super admin exists, a restart now promotes only the lowest-id account that is verified and not disabled, and records the promotion in the audit log.
- [Layers] **[FIXED]** **Assets List Caps Hosts, Not Scans**
  One site rescanned many times no longer pushes your other hosts off the Assets list. The totals are real figures for your retention window, and the page tells you when more hosts exist than it can show.
- [Zap] **[PERFORMANCE]** **Faster Public and Dashboard Reads**
  Public host reports, the host score trend, the dashboard and the health check do less database work per request. Health checks now share one database probe for up to two seconds.
- [Network] **[API]** **API Version Discovery**
  GET /api/version now includes an api block with the current version, the supported versions and any deprecation dates, so a client can tell what a server speaks. The api block is additive; what the older fields now show to anyone who is not staff is under Server Version No Longer Public. The shares list also adds limit and truncated, and the Shares page says when it is showing only part of your links.
- [ShieldQuestion] **[SELFHOST]** **One security.txt**
  A stale static security.txt was answering in place of the live one on the standard path. Self-hosted instances now publish their own security contact and their own address, with an expiry under one year.
- [Users] **[ADMIN]** **Team Changes in the Audit Log**
  Removing a member, leaving a team, changing a member's role, cancelling an invite, and renaming or deleting a team now each write a row to the admin audit log naming the team.
- [Users] **[FIXED]** **Invalid Team Ids Answer 400**
  A team, member or invite id that is not a whole number now gets a clear 400 from the team endpoints instead of a server error.
- [MailOpen] **[FIXED]** **One-Click Unsubscribe on Team Invites**
  Team invite emails sent to confirmed accounts now carry the one-click unsubscribe headers, which turn off team invite emails only.
- [Users] **[CHANGED]** **Team List Member Count**
  The team list now returns member_count as a number instead of a numeric string.
- [Bot] **[FIXED]** **AI Verdicts No Longer Silence Findings**
  A finding only the AI verifier doubted now still triggers the critical and high alert email, stays in the posture digest, stays visible on your scan and still counts in its score. Only a verdict you gave yourself hides a finding from these, so the verdict buttons now show what the AI suggested with none of them pressed.
- [Code] **[CLI]** **CI Gate Counts AI-Doubted Findings Again**
  The GitHub Action, the CLI and the GitLab template dropped findings the AI verifier had called false positives, even though the gate only promises to skip findings you marked. Those findings now count, so a build can start failing on one that was being skipped. To keep one out of the gate, mark it a false positive yourself.
- [Shield] **[ENGINE]** **More Bot Challenges Recognised**
  The scanner now recognises proof-of-work gates with unusual titles, script-only gate pages, and challenges from AWS WAF, DataDome, HUMAN, Vercel and Anubis, so their scripts are no longer reported as the site's code.
- [Eye] **[IMPROVED]** **Clearer Not-Checked Message**
  The not-checked note now says the site refused the scanner or showed it a bot challenge, rather than always blaming a bot challenge.
- [ShieldCheck] **[ENGINE]** **HSTS Preload Is No Longer Demanded**
  The HSTS check no longer reports a missing preload token, since preloading is optional. It now reports a max-age under one year or a preload token the list would refuse, reads directives in any case, and handles a header sent twice.
- [Layout] **[ENGINE]** **X-Frame-Options Read the Way Browsers Read It**
  The same X-Frame-Options value sent twice is no longer called invalid, differing values are reported as conflicting, and ALLOW-FROM is now reported because browsers ignore it, unless CSP frame-ancestors covers the page.
- [Filter] **[ENGINE]** **Cookie Caching Check Rebuilt**
  The Vary: Cookie check now reports an application cookie on a response a shared cache may store, names the cookie and the cache signal, and ignores cookies a CDN or load balancer adds for itself. Its page now leads with Cache-Control, because Vary: Cookie does not stop a stored cookie being replayed.
- [CheckCheck] **[ENGINE]** **Fewer Findings for Correct or Irrelevant Headers**
  A CSP that only sets frame-ancestors no longer gets frame-src and object-src findings, document-only headers are no longer demanded of JSON responses, the standard Pragma and Expires no-cache idioms are left alone, login pages are no longer told to add no-store, and duplicate CSP and clickjacking findings now merge into one.
- [Package] **[ENGINE]** **SRI Findings Know Whose File It Is**
  The page Subresource Integrity checks now compare a resource with the page. A site's own assets, its own subdomains and vendors that change their files on purpose (Tag Manager, Maps, reCAPTCHA, Google Fonts) are no longer reported by them. A third-party stylesheet with no integrity attribute is now one finding instead of two.
- [FileSearch] **[IMPROVED]** **SRI Evidence Names the URLs**
  These SRI findings list the script or stylesheet URLs, up to three and then a count, instead of only saying how many there were.
- [Code] **[FIXED]** **eval of a Constant String Is Not Reported**
  The inline eval check no longer fires when every argument is a constant string, because no outside input can reach it. eval or new Function on anything else is still reported.
- [Copy] **[FIXED]** **Permissions-Policy Fixes You Can Paste**
  The Permissions-Policy check pages no longer show the invalid feature=('self') form. Each page now recommends one value in both the steps and the code, and explains what an embedded frame could actually do when the policy grants a feature to every origin.
- [ShieldCheck] **[IMPROVED]** **Safer HSTS and CSP Guidance**
  The HSTS page now starts with a five minute max-age and raises it to one year, with preload treated as optional. The CSP page shows a per-request nonce for server-rendered apps and keeps 'self' for static sites.
- [Server] **[IMPROVED]** **More Server Snippets for Header Checks**
  Fifteen of the most searched header checks now include copyable fixes for Nginx, Apache, Caddy, IIS web.config, Cloudflare and an app framework.
- [Gauge] **[ENGINE]** **Header Severities Recalibrated**
  Missing HSTS, missing CSP and CSP unsafe-eval are now medium. Missing includeSubDomains, form-action, base-uri and no-store on sensitive pages are now low, and a missing upgrade-insecure-requests is info. The hsts-no-preload check is retitled because a missing preload token is no longer a defect, and three body-pattern checks no longer report header-level confidence.
- [Volume2] **[ACCESSIBILITY]** **Browser Viewer Session Clock No Longer Reads Out Every Second**
  Screen readers used to announce each tick of the live browser session countdown. The clock is now a plain timer, and a separate hidden status message is spoken only when the session starts, at 30 seconds and 10 seconds left, when it ends, and when you add time.
- [Monitor] **[PERFORMANCE]** **Browser Viewer Stops Polling in Hidden Tabs**
  The network log panel in the live browser viewer no longer fetches while its tab is in the background, no longer stacks requests when the server is slow, and no longer redraws the list when nothing new has arrived. It catches up once when you return to the tab.
- [Pencil] **[FIXED]** **Edit Dialogs Save Only Their Own Form**
  Pressing Ctrl+Enter in a dropdown or popover inside an edit dialog no longer saves the dialog, and a save that fails without a reason now says so instead of showing an empty box.
- [Link2] **[IMPROVED]** **Check Pages Link Their Real Neighbours**
  Each check page now links the checks around it, with those sharing a CWE first, so every check page is linked from a sibling. Pages also list checks a scan folds into one finding, and related checks that are reported separately.
- [Crosshair] **[FIXED]** **Active Probe Pages Say When They Run**
  Pages for active probes no longer claim they run on every scan. They now say the probe only runs when active probing is switched on, against a domain you have verified, and link to where you verify one.
- [List] **[FIXED]** **Check Category and Reference Copy Corrected**
  The SSL, TLS and DNS category pages now describe the checks they contain, the duplicate MITRE link is gone from check references, and the checks index gives an accurate reason why some detectors have no page yet.
- [Image] **[FIXED]** **Check Social Cards Fit and Refresh**
  Social cards for checks with long titles or descriptions no longer overflow, and a card's URL now changes when its content does, so an edited check stops unfurling with the old card.
- [Search] **[FIXED]** **llms.txt Tells the Truth About Coverage**
  The files that AI answer engines read now state the same check count as the rest of the site, list every documentation page, and link the OpenAPI document, which robots.txt now lets crawlers fetch.
- [Globe] **[FIXED]** **Dead Links Have Their Own Title**
  A page that does not exist now shows 'Page not found' in the browser tab instead of the home page title, and stays out of search results.
- [Newspaper] **[CHANGED]** **Landing and Comparison Claims Corrected**
  The FAQ now says what the REST API covers, fix snippets are described as what they are, the comparison pages say where AI code review does decide a finding, and the scan time promise is gone because nothing measures it.
- [Smartphone] **[ACCESSIBILITY]** **Larger Tap Targets on Marketing Links**
  Standalone text links on the landing page and the error pages now meet the 24 pixel minimum on phones.
- [BookOpen] **[IMPROVED]** **Know Before You Scan**
  The docs now say up front that a finished scan is published by default, and name the exact switches that change it, on the docs home, the sharing guide and the account guide.
- [ShieldCheck] **[ADDED]** **Site-Owner Controls Documented**
  New guidance on verifying a domain and on unpublishing reports, revoking share links or blocking scans of it, plus how to recognise scanner traffic and tell a staff block from an owner block. Public reports now link to it.
- [BookOpen] **[IMPROVED]** **Guides Match the Product**
  A new page covers scan modes, result panels, signing in and API spec import. Account, teams, reports, billing, scheduled scans and troubleshooting were corrected against what the app really does, including the failure messages people actually see.
- [Zap] **[PERFORMANCE]** **Faster Reports, No Sideways Scrolling on Phones**
  Shared and host reports start fetching their data while the page loads instead of after it. Host reports and API docs no longer render wider than a phone screen.
- [Lock] **[SECURITY]** **Signed-In Scans Stay Private Unless You Say Otherwise**
  An account with public scans by default published a scan run behind a login without anyone choosing that, although the result can hold what only a logged-in user sees. Adding a login to the scan form now turns on Keep this scan private, and it stays on unless you turn it off yourself.
- [Eye] **[FIXED]** **Domain Owners Are Told What Unpublish Leaves Up**
  The Unpublish dialog said a scan comes off the Public Scans directory. A live share link keeps a listed scan there, so the dialog now says to revoke the link as well.
- [BarChart3] **[ADMIN]** **Check Accuracy Compares Like With Like**
  Now that false-positive verdicts are kept for good while confirmations age out, the Engine Feedback rates and the confidence discount read only verdicts inside the feedback retention window, so a check's rate does not climb just because time passed.
- [Key] **[SECURITY]** **Encryption Key Is Checked as Hex at Startup**
  API_KEY_ENCRYPTION_KEY must now be exactly 64 hex characters. A key of the right length that was not hex used to boot, then fail on the first encrypted write and sign two-factor login tokens with a truncated or empty key. Such a key now stops the server at startup with a message naming the setting. Encryption never worked on such an install, so nothing stored is stranded, but it needs a new key before upgrading and should be treated as exposed. Self-hosters with a key from the documented generate command are not affected.
- [Network] **[SECURITY]** **Client IP Can No Longer Be Forged**
  A request that reaches the app directly can no longer pick its own IP address with an X-Forwarded-For header, so rate limits, session binding and audit logs record the real address. Only loopback, Docker bridge peers or the ranges in TRUSTED_PROXY_CIDR may set the header, and a warning is logged at boot when the app looks exposed with no proxy named. When upgrading: a value in TRUSTED_PROXY_CIDR replaces the Docker ranges, and a proxy connecting from anywhere else, such as a Kubernetes ingress on 10.x or a CDN connecting straight to the app, has to be listed, or every visitor is recorded as the proxy's own address.
- [ServerCog] **[SELFHOST]** **Deploys No Longer Cut Running Work**
  On shutdown the server now stops its timers, finishes in-flight requests, waits up to 30 seconds for running scans and only then closes the database. Docker compose allows 40 seconds for this, and the image starts Node directly so the stop signal reaches it. The first cleanup pass also no longer delays the first request or the health check.
- [Database] **[FIXED]** **Scheduled Backups Catch Up After Restarts**
  The backup worker now checks every 15 minutes and shortly after boot whether the newest backup is older than the interval, so an instance that restarts often still gets its backups.
- [Container] **[SELFHOST]** **Docker Quick Start Works on Localhost**
  The default compose stack on localhost now opens over plain HTTP instead of redirecting to an https address nothing is listening on, while any other URL or bind stays HTTPS-only. The development compose file passes the same build settings as production. Boot logs an error when a URL compiled into the image differs from the one the server is configured with.
- [ShieldCheck] **[SECURITY]** **Release Signing Separated From Dependency Code**
  The release workflow now builds with read-only access and no signing token. A separate job with no package installs makes, signs and attaches the source release, and the CLI is published from the tagged source.
- [Container] **[SECURITY]** **Docker Image Can No Longer Rewrite Its Own Code**
  The published image's application code is now owned by root, and the server can write only to its cache, backups and data folders. Base images are pinned by digest, and the unused cosign binary is gone.
- [Container] **[SELFHOST]** **Published Images No Longer Set the Upstream Address**
  Published Docker images are now built with no site address set, and the server reads the address it is given when the container starts for every link it builds. Pages, the sitemap and canonical tags on a pulled image still use the compiled default, so a self-hoster who wants their own domain there still builds the image. CI now also boots the documented Docker Compose quick start.
- [Package] **[IMPROVED]** **Test Tooling Removed From Production Installs**
  Vitest and the bundler under it no longer ship in the production image. An unused UI package was removed, and any new package install script now fails a repository check until it is reviewed.
- [ShieldAlert] **[SECURITY]** **Sign-In Error Messages Can No Longer Be Written by a Link**
  The login page, the signup page and the connected accounts tab of your profile now pick their error sentence from a fixed list. Text placed in a link no longer appears in the error alert, and a stray percent sign no longer crashes the page.
- [Link2] **[SECURITY]** **Sign-In Forms Check Where They Send You**
  After a password or two-factor code is accepted, the forms only navigate to a path on this site, so a crafted link cannot send a freshly signed-in person somewhere else.
- [Link2] **[FIXED]** **Your Destination Survives Sign-Up and Provider Sign-In**
  A link that sent you to sign in now keeps its destination through the GitHub and Discord buttons, the signup page, a two-factor prompt, a restarted two-factor step and the step after email verification, instead of landing on the dashboard.
- [Eye] **[ACCESSIBILITY]** **Password Show and Hide Buttons Announce Correctly**
  Show password buttons keep one name and report their state, so screen readers no longer hear a contradiction, and the two-factor code field now announces the step it belongs to.
- [KeyRound] **[SECURITY]** **Linking a Sign-In Provider Asks for Your Password**
  Connecting GitHub or Discord to an existing account that has a password now requires entering it first, and an admin signed in as you can no longer link or disconnect one, or grant GitHub repo access, at all. An account created with a provider can connect only the identity already on it or one whose verified email is the account's address.
- [Lock] **[SECURITY]** **A Password Reset Removes Linked Sign-Ins**
  Resetting your password now disconnects every linked GitHub and Discord sign-in except the one that created the account, so a sign-in someone else attached cannot be used to get back in. Discord is told to revoke the tokens that were held for it.
- [MessageSquare] **[FIXED]** **Clearer Connect and Sign-In Messages**
  Granting repo access with a GitHub account already used by another VulnRadar account now reports that case instead of a generic retry, and the sign-in code email states the lifetime your instance is configured with.
- [Webhook] **[SECURITY]** **Disconnecting Revokes Access at the Provider**
  Disconnecting GitHub or Discord, replacing a GitHub connection and deleting an account, by you or by an admin, now cancel the stored tokens at GitHub and Discord. Before, a read and write repo token stayed valid after you disconnected.
- [Shield] **[SECURITY]** **Crafted Links Can No Longer Change Your Profile**
  The dialog that offers to sync your name and picture after connecting Discord or GitHub now shows only what is stored for your connection, and opens only right after you connect.
- [Users] **[FIXED]** **Opening Your Profile No Longer Rejoins the Discord Server**
  VulnRadar no longer adds you back to the Discord server just because you opened the Social tab. Use the Join server button if you want in. Discord can no longer be disconnected when it is your only way to sign in.
- [Image] **[CHANGED]** **Stricter Avatars and Staff Account Deletion**
  Avatar uploads must now be complete PNG or JPEG images of at most 1024x1024 pixels and 320 KiB. Staff accounts cannot be deleted from the profile page until a super admin removes the staff role, and a language chosen while impersonating no longer changes the customer's saved language.
- [KeyRound] **[SECURITY]** **Key Rotation No Longer Looks Like Corruption**
  npm run db:repair and db:repair-2fa now also try PREVIOUS_API_KEY_ENCRYPTION_KEY. Values still on the old key are reported separately and left alone, where a rotation in progress used to get API keys revoked, connections deleted and two-factor switched off.
- [Database] **[SELFHOST]** **db:restore --replace**
  npm run db:restore gains --replace, which drops the public schema and loads the backup in one transaction, so a backup that does not apply leaves the database as it was. --force only lets the attempt start and no longer suggests it overwrites anything.
- [Database] **[FIXED]** **Offsite Backups Are One Self-Contained File**
  Encrypted backups now carry their IV and auth tag inside the file, so a copy sent to a presigned upload URL can be decrypted on its own. A failed offsite upload now fails the backup run. A 3.x db:restore cannot open a backup in this format, so keep one from before the update if you may roll back.
- [Database] **[SELFHOST]** **db:migrate Checks an Up-to-Date Database**
  Running npm run db:migrate on a database already at the target schema now compares it with what that version should contain and names anything missing. It warns before a new release's first boot and exits non-zero once the release is recorded. Migration warnings from the database are now shown, and the broken db:migrate-avatars script is gone.
- [Mail] **[SECURITY]** **Security Mail Ignores the Email Switch**
  Turning off email notifications for a deployment no longer stops sign-in, password, two-step, session and account deletion warnings. The Notifications tab stays available on such a deployment and shows only those switches.
- [MailOpen] **[SECURITY]** **Unsubscribe Links Cannot Silence Account Warnings**
  A link from an email can no longer turn off security warnings, and the preferences page it opens no longer shows your full address. Those warnings can only be changed from your profile while signed in.
- [Bell] **[FIXED]** **Critical Findings and Team Invitations Now Work**
  The Critical findings switch now sends a real email after a finished scan with a critical finding, a scheduled run only when the critical is new, and you get only one email when the same scan also sends the new critical or high findings alert. A rescan with nothing new says how many are still open. The Team invitations switch now controls invite mail for confirmed accounts. Both screens use the same wording for every preference.
- [Mail] **[FIXED]** **Mail Waits for a Confirmed Address**
  While a new account email is unconfirmed, scan results, digests and other optional mail are held back so they cannot reach a mistyped or wrong address. Security warnings still go out.
- [RefreshCw] **[FIXED]** **Email Retries When a Mail Server Is Briefly Unavailable**
  Password resets, verification links and security notices are sent again up to twice when the mail server says to try later or the connection breaks. A permanent rejection is not repeated.
- [BellRing] **[ADMIN]** **Operator Alerts Reach Slack and Discord**
  The admin alert webhook now sends a message Slack and Discord can display. Before, both refused it, so alerts such as stopped scheduled scans never appeared in the channel.
- [Languages] **[FIXED]** **Translated Verification Emails Are Fully Translated**
  The verification email's footer, its paste-this-link line and its language setting now follow the reader's language, so mail clients and screen readers treat it correctly.
- [Mail] **[IMPROVED]** **Emails Say What Is True**
  Scan emails say findings, matching the report they link to. The contact confirmation gives security reports one clear response time and no longer promises a reply thread, and replies to it go to support.
- [Timer] **[FIXED]** **Reset and Verification Emails State the Real Lifetime**
  The password reset and email verification links can be given a different lifetime in the admin panel, and the emails kept stating the default. They now state the one the link has.
- [FileText] **[IMPROVED]** **Check Pages Explain Themselves**
  Fifty-one code check pages replaced a generated sentence with a real explanation of the pattern and why it is dangerous, and every critical or high page for code, secrets and content findings now says what matched, how it is abused, how to confirm it and how to fix it.
- [Wrench] **[FIXED]** **Safer Fix Instructions for Leaks**
  Docker registry examples log in with --password-stdin instead of putting the token on the command line, the .git and .env pages add Apache and Caddy deny rules plus advice for static hosts, and the hard-coded secrets check names OpenAI and Anthropic key formats.
- [Gauge] **[ENGINE]** **Severity Recalibration for Noisy Findings**
  Developer comments and missing CDN fallbacks are now informational. Google API keys in a page, inline JavaScript patterns and sensitive HTML comments are low. document.write sinks, possibly outdated libraries and directory listings are medium. Safety ratings for existing scans may change.
- [FileSearch] **[FIXED]** **Finding Text Claims Less Than It Used To**
  The pages for the clipboard, base tag, sandboxed iframe, HTML injection, card autocomplete and sensitive meta tag findings were reworded to say only what a response can show, and the clipboard finding is now titled for reading the clipboard.
- [ScanSearch] **[ENGINE]** **Leaked PGP Private Keys Are Reported**
  The private key checks looked for a header real exported PGP keys do not use, so a leaked key in armored form went unreported. They now match it.
- [FileText] **[IMPROVED]** **Cleaner Finding Evidence**
  Evidence text from the header, content, configuration, client-side, information disclosure and vibe-code checks no longer uses em dashes and now says "1 iframe" or "2 iframes" instead of "iframe(s)", on the results page and in PDF, CSV and Markdown exports.
- [Users] **[FIXED]** **Teams Page Keeps the Invite Link**
  Removing a member, changing a role or withdrawing an invite on a team page no longer reloads the team. The invite link you just created stays on screen, even if your next invite is refused, the member scans panel stays open, and Back no longer steps through duplicate entries. Member counts in the team list update too.
- [Users] **[FIXED]** **Team Invite and Create Dialogs**
  Pressing Enter twice in the invite field now sends one invite, and a team that could not be created now says why inside the Create a team dialog instead of behind it. The withdraw-invite dialog is worded Withdraw invite and Keep invite, so it no longer offers two Cancel buttons.
- [CheckCheck] **[ACCESSIBILITY]** **Invite Link Copy Confirmation**
  Copying a team invite link now announces Invite link copied to screen readers and resets cleanly if you leave the page.
- [Search] **[ADDED]** **Docs Search**
  Search every docs page and section from Ctrl K, Cmd K, the / key or the search button. The command palette also lists the docs.
- [Smartphone] **[IMPROVED]** **Docs on Phones**
  Parameter and field tables stack instead of hiding columns, code blocks reach the screen edge and can wrap long lines, and a sticky bar replaces the floating Contents button, opening a drawer with This page and All docs tabs.
- [Menu] **[IMPROVED]** **Docs Navigation**
  The table of contents now appears with the page instead of after it loads, sidebar groups for other audiences collapse, every subsection can be linked to, and each page has edit and report links.
- [Eye] **[ACCESSIBILITY]** **Docs Readability**
  Body text is one size at every width, links are underlined at rest, and anchored headings no longer land far down the screen.
- [Code] **[FIXED]** **API Docs Code Examples**
  The curl, JavaScript and Python examples in the API quickstart now check every response, poll the scan status every few seconds with a deadline, and wait out a rate limit using Retry-After. The Python tab uses plain requests because the published vulnradar package targets the retired v2 API.
- [Key] **[FIXED]** **API Docs Webhook and Key Guidance**
  The API docs now say that polling scan status costs no daily quota and that webhooks do not fire for failed, cancelled or timed-out scans. It also names the real place to create a key: Profile > Developer > API keys > Create key.
- [RefreshCw] **[SELFHOST]** **Self-Hosting Rollback**
  The rollback steps now restore over an existing database with the replace option, which works in one transaction. Only a managed database is dropped and recreated.
- [Mail] **[SELFHOST]** **Example .env No Longer Locks Out the First Admin**
  The SMTP lines in the self-hosting example are commented out, and the page explains how SMTP changes sign-up and how to recover an unverified account.
- [Server] **[SELFHOST]** **Upgrading, nginx and systemd Guides**
  Self-hosting has one Upgrading section for the prebuilt image and for your own build, an nginx example with what each header does, and a choice between the two up front. Setup has a real systemd unit and PM2 line, and serverless hosts are stated as unsupported.
- [CheckCircle] **[SELFHOST]** **Setup Verification**
  The contributing guide's run-from-source steps check your own instance, show how to create a key and poll a scan to completed, and use one database user throughout.
- [Settings] **[SELFHOST]** **Configuration Docs Say What Needs a Rebuild**
  The configuration page opens with a table of where each kind of value lives, and lists every NEXT_PUBLIC variable with what applies a change, so Turnstile, Stripe checkout and your own domain are marked as needing a source build.
- [Settings] **[SELFHOST]** **Runtime Settings From the Environment**
  The configuration docs now say a runtime setting can be pinned with an environment variable named after its key, such as RATE_LIMIT_LOGIN_ATTEMPTS=10, and that a value saved in the admin panel wins over it. Each runtime setting in the reference tables names its variable.
- [Settings] **[FIXED]** **Configuration Page Corrections**
  Every secrets and environment section can now be linked to directly, TRUSTED_PROXY_CIDR has its own Reverse proxy section, Turnstile is documented as protecting three endpoints, and the first-admin step no longer talks about promoting the first account.
- [Container] **[SELFHOST]** **A Plain Docker Run Boots With APP_URL**
  Startup required NEXT_PUBLIC_APP_URL even though APP_URL is enough to build every link. Either one now works, and the server still refuses to start with neither.
- [Code] **[IMPROVED]** **Contributor Docs You Can Follow From a Clean Clone**
  The developer quick start now starts a local database and sets the required environment values, explains the unit and integration test tiers, and lists the same checks CI runs before you push.
- [Layers] **[FIXED]** **A Complete Map of the Repository**
  The architecture page replaces its hand-drawn tree with a table of every directory and the page that covers it, kept in step with the repository by a test. Its CI section now names the jobs that really run.
- [Code] **[CLI]** **CLI Docs Show a Real Run**
  The command-line docs now include the API token in the first example, a full example run with its exit code, and a jq recipe for JSON output that keeps the exit code.
- [Puzzle] **[EXTENSION]** **Clearer Extension Install Steps**
  The browser extension docs now walk through three steps: install from the store, create a key, and paste it into the extension's Settings. Notes about old behaviour are gone, and permission questions link to the contact form.
- [ShieldCheck] **[SECURITY]** **Bad Requests to Team, Schedule, Webhook, Domain and Notification Endpoints**
  A request body that is not a JSON object, or an id that is not a plain whole number (such as 12abc, 1e3, 0x10 or one too large to store), now gets a clear 400 from the team, schedule, webhook, domain and notification endpoints instead of a server error, and an id like 1e3 can no longer point at a different row. Deleting a schedule or a webhook without an id is now a 400 as well. Valid requests answer exactly as before.
- [Users] **[FIXED]** **Team Invites Check the Address**
  Inviting someone to a team now refuses an address that could never receive mail, instead of writing the invite and trying to send it.
- [ServerCrash] **[IMPROVED]** **Unexpected Errors on Team and Resource Endpoints**
  When something goes wrong inside a team, schedule, webhook, domain or notification endpoint, the response is now a JSON error with a request id that support can trace, instead of an empty server error.
- [ShieldAlert] **[SECURITY]** **Impersonation Can No Longer Touch Keys or Billing**
  While staff are signed in as a customer from the admin panel, they can no longer create, rotate, revoke or unbind the customer's API keys, cancel a subscription immediately, switch its plan, start a subscription or a credit purchase, open the billing portal, start authenticator setup, or sync the profile from a linked Discord or GitHub account. Cancelling at the end of the period still works, because the customer can undo it.
- [Lock] **[SECURITY]** **Data Export No Longer Holds Remembered-Device Tokens**
  The downloadable data export, and copies of earlier exports kept for re-download, no longer include the token that lets a remembered device skip two-factor sign-in. The rest of each device entry is still there. The deviceTrust rows lose the device_fingerprint field, which changes the export format.
- [KeyRound] **[PERFORMANCE]** **Faster Backup-Code Sign-In**
  Signing in with a backup code no longer holds the account locked while each stored code is checked. A code still works only once, even if two sign-ins use it at the same moment.
- [Wrench] **[FIXED]** **Clearer Errors and Ticket List Limits**
  Malformed requests and invalid ids on account, two-factor, billing, admin and support endpoints now get a clear 400 instead of a server error. Rate-limited answers say when to retry. Starting authenticator setup is now a POST. The contact form checks addresses the same way signup does. The support ticket list says when it is showing only your most recent tickets. The share dialog stays open and says who was not shared with after a partial failure. Admin counters come back as numbers.
- [CreditCard] **[SECURITY]** **Cancelled Subscriptions Stay Cancelled**
  A delayed Stripe update about a subscription that was already cancelled could put the paid plan back on the account. The webhook now reads the subscription's current state from Stripe before writing anything, so the order Stripe's updates arrive in no longer matters.
- [CreditCard] **[FIXED]** **Plan Changes Made in Stripe Now Apply**
  The plan now comes from the price the customer is billed for, so a plan change made in Stripe or the billing portal takes effect, and a subscription with no metadata is no longer read as the free plan.
- [ShieldCheck] **[SECURITY]** **Refunds and Disputes on Credit Purchases**
  A refund that arrives before the credit now stops the credit from being granted. A dispute decided in our favour gives back exactly the credit it took. Demoting a staff member no longer restores a paid plan that nothing is paying for.
- [CreditCard] **[CHANGED]** **Two Failed Renewals Cancel the Subscription**
  When a renewal payment fails, the plan stays and the customer is told the card will be retried. If the retry fails too, the subscription is cancelled, the account moves to the free plan, and the customer gets an email explaining how to resubscribe. Staff accounts and gifted plans are not affected.
- [Webhook] **[SELFHOST]** **Stripe Webhooks Need the Dispute Closed Event**
  Self-hosted instances that take payments must add charge.dispute.closed to the existing Stripe webhook endpoint in the Stripe dashboard, or a won dispute never reaches the app. Running the admin webhook setup again does not do it: that route registers events only while STRIPE_WEBHOOK_SECRET is still unset, and answers without calling Stripe once it is set. A restricted Stripe key also needs Disputes write permission to record what a dispute took; without it the reversal still happens and a later win raises an admin alert to restore the credit by hand.
- [List] **[FIXED]** **History List Stays Stable and Bounded**
  The history list no longer fails on a huge offset: values past what the database can hold are clamped. Scans that share a timestamp, as bulk submissions do, now keep a fixed order, so paging through the list never repeats or skips a scan. The total and filtered counts are computed in a single query.
- [Timer] **[API]** **History API Codes, Retry-After and Rate-Limit Headers**
  History errors now carry a machine-readable code and request id beside the error message. Rate-limit answers on the history, report, ports, DNS and screenshot endpoints include Retry-After, and a successful call with an API key reports the key's remaining request budget in X-RateLimit headers. GET /history/{id} also returns publicId beside the numeric id (v3 keeps both), and PATCH answers a malformed body with 400 instead of a server error.
- [FileText] **[FIXED]** **Report Timestamps Are in UTC**
  PDF, Markdown and compliance reports now print the scan time in UTC with the zone named, so a report downloaded in the browser and one fetched through the API show the same date and time.
- [Shield] **[SECURITY]** **Terms Now Apply to AI Verification and Summaries**
  An API key whose owner has not accepted the current Terms of Service can no longer run AI finding verification, single or batch, generate AI scan summaries or poll subdomain discovery progress. This applies to v3 and v4. Every other key-authenticated endpoint already refused such keys.
- [Globe] **[FIXED]** **Page Reputation Finds Scans Stored With a Query String**
  The browser extension's page check now finds a public scan of the exact page even when that scan was stored with a query string or a different trailing slash, and it never returns the stored query string. Reputation lookups have their own higher rate limit, and a malformed host no longer counts against it.
- [Key] **[API]** **Identity Check Reports the Key and Its Quota**
  GET /auth/me with an API key now also says which key was used, with its name and scopes, and, when the figures can be read, where you stand on today's scans and the key's request budget. Figures can lag by up to 30 seconds. It is limited to 60 checks a minute per key and answers 429 with Retry-After past that. Reputation answers add the scan's public id, POST /scan/verify accepts scanId, POST /scan/discover accepts progressToken, and every rate-limited answer on these routes carries Retry-After. All additive on v3.
- [Bot] **[FIXED]** **AI Switch and Live Plan Limits Respected**
  Repository scans no longer send source code to the AI when AI is switched off in your settings, and the result says so. Paid plans still get the secret scan, and the free plan is told why the scan cannot run. The Developer tab's API key limit and the billing tab's scans per day now show the limits your plan actually has, including admin changes, gifts and staff access, and an unlimited plan reads Unlimited scans.
- [Activity] **[API]** **Records Which API Version Each Key Calls**
  Each API key now remembers which API version it last called and which official client made the call (the browser extension, the CLI or the GitHub Action), so owners whose keys still use v3 can be told before the v3 sunset. A request from a client that does not name itself is recorded as unknown. This is stored at most once a minute per key and changes no API response.
- [Fingerprint] **[API]** **Scan Creation Returns a Public Id and Your Quota**
  Starting a scan or a crawl now returns publicId next to scanId, plus a quota block with your daily scan allowance and, for API keys, your request budget. Existing clients keep working because nothing was removed or renamed.
- [Timer] **[API]** **Every Scan 429 Says When to Retry**
  The per-minute scan limit, the daily scan limit and the too-many-running-scans refusal all send a Retry-After header now. The daily limit answers with code DAILY_LIMIT and the concurrency refusal with CONCURRENT_SCAN_LIMIT, including on crawls, so clients can tell them apart and back off correctly.
- [AlertTriangle] **[FIXED]** **A Malformed Scan Request Is a 400, Not a 500**
  Sending a body that is not a JSON object to the scan, crawl, bulk scan or demo scan endpoint now returns 400 with code INVALID_REQUEST. A scan that fails while starting no longer leaves a pending row holding one of your concurrent scan slots.
- [Radar] **[ENGINE]** **Refused Pages Are Not Graded as Your Site**
  The engine tells a page the site served apart from a bot challenge, a refusal (401, 403, 407, 429 or 451), a server error and a redirect that never reaches a page. When a site answers the scanner with a load balancer's 403, a proof-of-work 503, a server error or a redirect the scanner will not follow, that response is no longer graded as your page. The scan says the page was not checked and records the status and server that answered. In a crawl, one refused link among pages that were read is listed with its status and no longer marks the whole crawl as unfinished.
- [Radar] **[ENGINE]** **One User-Agent for the Page Fetch**
  The page fetch of URL, crawl, bulk and demo scans now sends the same Mozilla/5.0 (compatible; VulnRadar/1.0) User-Agent, with the contact URL, as the checks that follow it, so fewer sites refuse the scan. A rule matching VulnRadar/1.0 covers every scan request, the optional AI verification probe included.
- [Target] **[SECURITY]** **Per-Site Scan Limits on Every Path**
  Authenticated scans and scheduled scans now count against the hourly per-site limit that URL, crawl and bulk scans already honour, and verified domain owners are still exempt. A scheduled run over the limit waits for its next occurrence instead of being disabled. Anonymous demo scans have a separate, smaller limit per site.
- [Layers] **[API]** **Clearer Limits on Bulk and Authenticated Scans**
  Every 429 from bulk, authenticated and demo scans now carries Retry-After, and the daily quota answer includes the full quota headers and numbers. The bulk burst limit now applies to API keys too, so a pipeline sending several batches in a row can get a 429 with Retry-After. Bulk accepts a bare host like example.com and reports how many URLs were submitted, and bulk and authenticated responses include each scan's public id. In v3 these responses only gain fields, except that the authenticated route's error codes now use the shared names (DAILY_LIMIT, INVALID_API_KEY, TERMS_ACCEPTANCE_REQUIRED, SCOPE_MISSING).
- [Lock] **[API]** **Authenticated Scans Stay Private by Default**
  A scan sent through POST /scan/authenticated is private unless the request sets isPublic to true, whatever your account's default scan visibility is. A scan made behind a login can carry what only a signed-in user sees, so it never inherits a public default.
- [Code] **[API]** **Scan Status Errors Carry a Code**
  Polling or cancelling a scan now returns a code and request id with every refusal, a failed scan reports its reason as errorMessage as well as error, and every status includes the scan's publicId. Existing fields are unchanged.
- [Fingerprint] **[IMPROVED]** **Public Scan Ids on Feedback, Tags and Badges**
  Feedback on a finding, scan tags and the site badge now accept the 32 character public scan id as well as the old numeric id, still limited to your own scans.
- [Search] **[API]** **Zero-Padded Scan Ids No Longer Resolve**
  A numeric scan id written with leading zeros, such as 007, used to open scan 7 on some routes. History, scan status, tags, feedback, the site badge and AI summaries now read ids one way, so 007 answers 404 like any unknown id. The plain id, 7, and the public id work as before.
- [Tag] **[FIXED]** **Tag Changes Tell You When to Retry**
  A rate-limited tag change now sends a Retry-After header, and a malformed request body is answered with a 400 instead of a server error.
- [List] **[FIXED]** **Remediation Lists No Longer Claim to Be Cut Short**
  A remediation list of exactly 500 findings is no longer reported as truncated; it is flagged only when more rows exist.
- [Shield] **[ENGINE]** **Fewer False Cookie Findings on Laravel and Django Sites**
  The HttpOnly check no longer reports CSRF cookies such as XSRF-TOKEN and csrftoken, which those frameworks make readable by script on purpose. It now recognises CamelCase session names like MoodleSession, and the finding is medium severity instead of high.
- [Bug] **[ENGINE]** **Rails and Laravel Cookie Checks Stopped Guessing**
  The Rails check now needs the real _app_session key shape, so Laravel and CodeIgniter session cookies are no longer called Rails. The Laravel check no longer claims ci_session and reads the Secure flag from the cookie attributes instead of any text on the line.
- [Code] **[ENGINE]** **JavaScript Cookie Write Checks Read the Cookie Name**
  The document.cookie checks now look at the name being written instead of any word in the value, so a variable called token no longer counts. They ignore Set-Cookie headers, which the per-cookie checks already cover, and only flag session-like cookies.
- [Link2] **[ENGINE]** **Reverse Tabnabbing Check Only Reports Real Risk**
  A plain target=_blank link is no longer reported, since every current browser already blocks window.opener for it. The remaining check fires only for rel=opener or named targets pointing at another site, and the older duplicate check no longer reports.
- [KeyRound] **[FIXED]** **Login Autocomplete Accepts Email and WebAuthn**
  The login-field autocomplete check now accepts username, email and webauthn values and only fires when the attribute is missing or set to off.
- [ScanSearch] **[ENGINE]** **Fewer False Alarms From Page Content Checks**
  The inline-script, event-handler, cookie, clipboard, base tag, iframe sandbox and HTML injection checks now look at what the code actually does. A copy button is no longer called a data leak, a base tag pointing at your own site is fine, and a vendor library bundled into an inline script is no longer judged as your code.
- [List] **[IMPROVED]** **Clearer Inline Event Handler Evidence**
  The inline event handler finding now reports how many attributes were found and how many distinct handlers they come from, and shows at most five of them instead of fifty identical lines.
- [ShieldAlert] **[CHANGED]** **Open Redirect Link Check Consolidated**
  The older open redirect content check no longer reports anything. Redirect-shaped links are reported once by the link parameter check, so one link no longer produces two findings.
- [KeyRound] **[FIXED]** **Shopify Storefront Tokens Are No Longer Flagged as Secrets**
  The inline-script secret check now skips names that platforms render into the page on purpose, such as Shopify's storefront access token and publishable or site keys. Real secret-shaped names like apiSecret still report.
- [Layers] **[ENGINE]** **Fewer Repeated Findings**
  A server banner that names Server, X-Powered-By and X-AspNet-Version now shows as one finding instead of up to four, and the same goes for a third-party iframe without sandbox, a TRACE method that is advertised and confirmed, a redirect-shaped link parameter, a session cookie that a script writes and two checks both see, and an inline handler that injects script. Cookie attributes set by a Set-Cookie header and by document.cookie stay separate findings, because they are different cookies. The finding that survives lists the other checks that agreed with it.
- [Globe] **[ENGINE]** **DNS and Email Checks Judge the Right Domain**
  SPF, DKIM, DMARC, MX, MTA-STS, TLS-RPT and wildcard checks now run against your registrable domain instead of the exact host, so scanning www.example.com no longer reports mail records that exist on example.com as missing. Subdomains of hosting platforms such as vercel.app, blogspot.com or github.io skip DNS checks, since the platform owns that zone.
- [Mail] **[FIXED]** **Missing SPF and MX Findings Are Accurate**
  A domain with no TXT records at all is now reported as missing SPF instead of triggering a false finding that SPF is configured but no MX exists, a bare v=spf1 -all is treated as a deliberate no-mail record, and domains that send and receive no mail no longer get DKIM, MTA-STS or TLS-RPT findings. Expect more Missing SPF findings and fewer MX, DKIM, MTA-STS and TLS-RPT findings.
- [FileSearch] **[IMPROVED]** **Fewer False Alarms From robots.txt and web.config**
  The robots.txt check ignores the stock entries WordPress and Shopify ship (admin, cart, checkout) and reads lowercase directives, while still flagging backup, database, dotfile and archive paths. The IIS web.config check now requires a real configuration file rather than any page that mentions the tags. The wildcard DNS finding is now informational.
- [Bot] **[IMPROVED]** **AI Verification Stops Stamping Whole Check Families**
  The AI verifier is no longer told to confirm every DNS and email finding by default. It is asked whether the owner controls the zone, whether the name receives mail at all, and whether a conclusion really follows from the record, so a finding on a platform subdomain such as a vercel.app tenant can be dismissed as a false positive.
- [Bot] **[FIXED]** **AI Verification Answers Uncertain When It Was Shown a Block Page**
  When the verification request gets a 401, 403, 429, server error, bot challenge or a page that differs from what the scan saw, the AI is told to answer uncertain instead of confirming or dismissing the finding, and an unusable probe can never be the reason a finding is dismissed.
- [Bot] **[IMPROVED]** **AI Verification Knows More False-Positive Patterns**
  The verifier now recognises first-party scripts flagged for missing integrity, plain target=_blank links, Laravel cookies mistaken for Rails, XSRF-TOKEN cookies, public-by-design tokens and bundler idioms, and it covers client-side, supply-chain, vibe-code, host-validation, reputation and active-probe findings.
- [Package] **[ENGINE]** **Software Inventory Fingerprint Engine**
  The groundwork for detecting far more software from a scan is in place. Evidence from headers, cookies, meta tags, scripts and page markup is weighted and combined into a confidence score, and products can imply others, such as Laravel implying PHP. Scans now build their software inventory with it, as Software Inventory Recognizes Panels and Frameworks describes.
- [Package] **[ENGINE]** **Version Trust Levels**
  The new fingerprint engine gives each detected version a kind: exact, major only, partial or prerelease. What each kind is used for is under Fewer False CVE Matches From Software Versions.
- [Search] **[API]** **Async Probes in Finding Types**
  The finding types list now includes the checks that run live during a scan (email, DNS, certificate and exposed-file probes), each with the id prefix its findings start with. Entries that only document a finding reported under another id are marked as not emitted and name the ids a scan reports. Existing rows are unchanged, so this only adds rows, and the count now includes the live probes.
- [BookOpen] **[ADDED]** **Fix Guide Links on Findings**
  A finding now links to the fix guide for its own check instead of the general guide index. SARIF exports carry the fix steps and the guide link in each rule's help, and issues filed to GitHub link each finding's guide.
- [CheckCircle] **[FIXED]** **Correct Check Ids on SPF, DMARC and Certificate Pages**
  Fix guides for SPF, DMARC, DKIM and TLS certificate checks no longer claim a check id that scans never report. They name the id prefix the findings really carry, and the assistant's list of common checks uses the same ids.
- [Gauge] **[CHANGED]** **Lower Severity for Missing MX and robots.txt Paths**
  A missing MX record and sensitive paths listed in robots.txt are now reported as low severity instead of medium, since neither exposes anything on its own. Their finding ids do not change.
- [Layout] **[IMPROVED]** **Groundwork for Info Hints**
  A small info button that can sit beside a heading and hold an explanation the reader can skip is now part of the interface kit, with a slot for one in admin panel headers. It opens on hover, tap, click or keyboard focus, closes on Escape, an outside press or a scroll, and gives screen readers the same text as the button's description. The profile tabs, Admin Settings and the shares, tags and assets rows now use it.
- [ShieldCheck] **[SECURITY]** **Every API Write Is Origin-Checked**
  State-changing requests to any API path are now refused unless they come from this site, not only those under the v3 prefix. An API key only waives that check on the public API, and it is stripped from requests to dashboard routes. A signed-out API call now gets a JSON 401 instead of a redirect to the login page; browser navigations still go to the login page. Error responses from this layer now include an error code and the request id.
- [Search] **[API]** **Unknown API Paths Answer in JSON**
  An API path that does not exist now returns a JSON 404 with a code saying whether the path is outside API v4, uses an unsupported version, or does not exist, instead of the HTML not-found page.
- [Link2] **[FIXED]** **Anchor Links Scroll Again**
  Links to a section of a page, such as a docs heading or a changelog entry, now scroll to that section in Chrome and Edge instead of opening at the top.
- [ServerCrash] **[FIXED]** **Maintenance Mode Answers Crawlers With 503**
  With maintenance mode switched on in the admin panel, signed-out visitors and crawlers get a 503 with Retry-After, so search engines no longer index the maintenance notice as the page. Signed-in staff keep full access.
- [Database] **[SELFHOST]** **Restarts No Longer Lock the Database**
  A restart against a database that is already up to date takes no table locks, waits at most five seconds for any lock it does need, and builds new scan history indexes without holding up scans. Schema work and long backfills get ten minutes instead of being cut off at 30 seconds on every boot.
- [Users] **[FIXED]** **Deleting a Staff Account Keeps Their Notes and Gifts**
  Deleting a staff account no longer deletes the admin notes it wrote or the plans it gifted to other people. Those stay in place with the author removed, so gift recipients keep their plan, and the notes still show on the account they describe, attributed to a former staff member.
- [Database] **[FIXED]** **Deploys Can No Longer Rewind an Id Sequence**
  The startup check that repairs id sequences could move one backwards while the previous version was still saving data, which made new records fail with a duplicate id. It now only ever moves a sequence forward.
- [Database] **[CHANGED]** **Database Groundwork for 4.0.0 Features**
  The database gains the columns 4.0.0 features rely on: pending email changes, AI usage by feature, schedule outcomes and stored scan settings, webhook event filters and failure tracking, links from crawl pages to their crawl, AI verifier reasons, API key expiry, and what a mailed code is for. Feedback the AI verifier filled in is now marked as AI, and everything a person set stays theirs. The upgrade command adds the same columns.
- [Tag] **[FIXED]** **Scans No Longer Lose Their Results to a Failed Tag Write**
  If saving a scan's automatic tags failed, the database quietly threw away the scan's completion too, and the scan sat at running until it was closed as stale. Now only the tags are skipped and the results are kept. If the completion itself is rolled back, the scan is marked failed straight away instead of being reported as finished.
- [CircleSlash] **[FIXED]** **Cancelling a Scan Stops It in Every Part of the Server**
  A cancel sent from one part of the server could miss the scan job running in another, so a cancelled scheduled scan kept sending requests to its target until it finished. The cancel is now visible everywhere in the process.
- [Timer] **[FIXED]** **Scans That Never Ran Show Zero Duration**
  A bulk scan URL that was closed before it started, or a queued scan the stale sweep closed, showed its time in the queue as its scan duration. It now shows zero.
- [Lock] **[SECURITY]** **Session Cookies Are Never Stored With Scan Results**
  Cookie, Authorization and CSRF headers from a scanned site are now redacted at the point where the scan result is saved, on top of the redaction each scan type already did, so a missed step elsewhere cannot store a site's session tokens.
- [Shield] **[SECURITY]** **Crawls and the Daily Scan Limit**
  A crawl whose start page points inside a private network is now refused up front with the same error a single scan gives, before anything is charged or saved. A scan the daily limit could not be charged for is now refused with the daily limit error instead of running uncounted.
- [Network] **[API]** **Protocol URLs Can Be Scanned**
  A single scan of an ssh, ftp, smtp, imap, pop3, mongodb or other advertised protocol URL now reaches the protocol scanners instead of being refused as not http. Private and internal addresses are still refused for every scheme.
- [Globe] **[CHANGED]** **One History Per Site**
  example.com, https://example.com/ and https://Example.com/#top are now stored as the same site, so the dashboard, the extension and the CLI share one baseline. Scans stored before this under another spelling still count as the site's previous scan, so the first rescan does not re-alert on findings already known. A URL containing a control character is refused.
- [Pencil] **[FIXED]** **Tags, Remediation and Limit Emails**
  Tagging a scan with an action other than add or remove now returns an error instead of adding the tag. A remediation update that sends only a status keeps the note, assignee and due date already stored, and sending null clears one. A rate-limited API key emails its owner at most once a day, naming the key.
- [Radar] **[SECURITY]** **Port Sweeps Need Proof the Server Is Yours**
  Verifying a domain proves you control its DNS, not the servers its names point at. Before a port sweep, the server being swept must now serve your verification value at /.well-known/vulnradar-verify/ followed by your token, and the sweep connects only to that address. A name that is an alias for a host outside your verified domain is refused.
- [ShieldAlert] **[SECURITY]** **IP Blocklist Rules Cover Hostnames**
  An IP address or range on the blocklist now stops scans of any hostname that resolves into it, not only targets typed as a raw IP address. A malformed IP rule is ignored instead of blocking every scan, and the admin panel now refuses to save one.
- [Crosshair] **[SECURITY]** **Discovery and Port Refresh Respect the Blocklist**
  Finding pages for a crawl and refreshing a scan's port sweep now refuse a blocked domain. Page discovery also counts against the per-target scan limit, like the crawl itself, and a form login during discovery needs the same server proof as a port sweep.
- [Gauge] **[SECURITY]** **Feedback Can No Longer Be Used to Undermine a Check**
  A check's accuracy is now counted in distinct sites, never in rows, and marking a check noisy takes verdicts from at least three people, so one account or the AI verifier's suggestions can no longer lower a check's confidence on other customers' scans. Marking results is rate limited and only accepts a finding the named scan reported. In v3, POST /scan/feedback now requires scanHistoryId.
- [CheckCircle] **[FIXED]** **False Positives Stay Dismissed on Every Rescan**
  A finding you mark false positive stays out of the summary, the count, the risk score and the grade on every later single-page or signed-in scan of the same site, not only on the scan you marked. The grade and badge update as soon as you mark it. Accepted risks still count toward the grade. The public host report still describes every finding.
- [Fingerprint] **[ENGINE]** **Finding Ids Stay Put**
  A finding keeps its id when a second vulnerable library appears on the page or goes away, and when the same site is entered with or without the root slash or in different letter case, so triage marks and remediation status carry over. Existing marks are copied to the new ids when the server starts.
- [Activity] **[ADDED]** **Scans Record What Changed Since Last Time**
  Each scan now stores which findings are new and which were fixed since your previous completed scan of the same URL, ready for the result view to show.
- [KeyRound] **[SECURITY]** **Email Confirmation for Accounts Without a Password**
  Accounts that sign in with GitHub or Discord and have no password now confirm security changes with a code emailed to them: setting a password, changing the email address, changing two-step settings, generating backup codes, linking another sign-in provider, deleting the account and staff actions. Before, a stolen session was enough to make any of these changes.
- [Smartphone] **[SECURITY]** **Remembered Devices Stored as a Hash**
  Remembered devices are now stored as a one-way hash, so a copy of the database can no longer be used to skip two-step sign-in. A device remembered before this update asks for the second step once more.
- [Mail] **[FIXED]** **Email Codes Check the Inbox First**
  Turning on email sign-in codes now sends a code you enter back before anything changes, and the option is not offered on a server that cannot send email. A mistyped address or missing mail setup can no longer lock you out.
- [Fingerprint] **[FIXED]** **Two-Step Sign-In With Two Sign-Ins in Progress**
  Two-step sign-in no longer fails when a password sign-in and a GitHub or Discord sign-in were started in the same browser. The code is now sent for, and checked against, the most recent one. Signing in also no longer cancels a confirmation code already on its way for a security change.
- [MailOpen] **[SECURITY]** **Email Changes Wait for Confirmation**
  Changing your email address now takes effect only when you open the link sent to the new address. Until then you keep signing in and getting mail at your current address, and that address gets a security notice once the change goes through. If another account takes the new address first, the change is cancelled. If an admin changes the account's address in the meantime, the waiting change is cancelled and its link stops working, so opening it later cannot swap the old pending address back in.
- [UserCog] **[FIXED]** **Long Display Names**
  A display name over the allowed length is now refused with a clear message instead of a server error.
- [Image] **[SECURITY]** **Profile Pictures From Discord**
  The profile update no longer accepts arbitrary Discord links as a profile picture. Upload an image, or sync your Discord or GitHub picture from Connected accounts.
- [Timer] **[SECURITY]** **Third-Party Calls Give Up After Ten Seconds**
  The captcha check on sign-up, the contact form and support tickets, live browser sessions, Discord sign-in and the Discord connection now stop waiting after ten seconds if the other service goes quiet. The captcha check then says it could not verify and asks you to try again, instead of hanging or showing a server error.
- [FileText] **[FIXED]** **Contact Form Shows Its Limits**
  The contact form names the field that is missing or too long, says how long it is and what the limit is, caps each field at its limit and counts the message as you type. Security reports now state the same 48 hour acknowledgement as the security policy.
- [Keyboard] **[ACCESSIBILITY]** **Keyboard and Autofill on the Contact Form**
  The contact category picker now works like a radio group from the keyboard: one tab stop, arrow keys, Home and End. The name and email fields support browser autofill.
- [LifeBuoy] **[SELFHOST]** **Contact Alerts Reach the Support Address**
  New contact form submissions now alert the support address (SUPPORT_EMAIL) instead of the no-reply sender nobody reads. Self-hosters should make sure SUPPORT_EMAIL is set to their own address.
- [Lock] **[SECURITY]** **Sign-In Lockout No Longer Reveals Registered Addresses**
  The temporary lock after repeated wrong passwords now applies the same way to every address, whether or not it has an account, and its message no longer mentions an account, so it can't be used to find out who is registered.
- [UserCheck] **[SECURITY]** **Signing Out Ends an Impersonation Completely**
  Signing out, or signing out everywhere, while an admin is impersonating a user now also ends the admin's own saved session in that browser. Signing out everywhere also forgets trusted devices, says so before you confirm, and tells you how many API keys are still active.
- [Key] **[SECURITY]** **Old Password Hashes Are Upgraded at Sign-In**
  Accounts whose passwords were stored with the older, cheaper hash are re-hashed at the current cost the next time they sign in. Two first sign-ups on a fresh install can no longer both become super admin.
- [Mail] **[FIXED]** **Long Email Addresses No Longer Break Sign-Up**
  Password reset and sign-up no longer fail with a server error for very long email addresses.
- [Users] **[SECURITY]** **Leaving a Team Ends What You Shared With It**
  When someone leaves a team or is removed from it, their verified domains, scheduled scans and webhooks stop being shared with that team straight away. Teammates can no longer run active scans or port sweeps against a domain whose owner has left. This changes how v3 behaves now.
- [ShieldQuestion] **[SECURITY]** **Domain Verification Switch Fails Closed**
  Turning domain verification off now turns off active scanning against every domain at once. The periodic re-check of verified domains keeps running, so a domain that changed hands while the feature was off cannot come back as a grant when it is switched on again.
- [Globe] **[FIXED]** **Only the Verifier Can Remove a Domain**
  Only the person who verified a domain can remove it. A team owner or admin can stop sharing a teammate's domain with the team instead, from the domain list, which keeps the proof of ownership. The scan form only offers a port sweep for domains you are allowed to scan under, so viewers are no longer told a scan will work and then refused.
- [Crown] **[ADDED]** **Transfer Team Ownership**
  Team owners can hand a team to another member from the team's menu, or with PATCH /api/v3/teams and a newOwnerId. The new owner's plan must cover the team's members and pending invites. The old owner stays on as an admin, and both people get an email.
- [Bot] **[SECURITY]** **AI Opt-Out Now Holds When the Setting Cannot Be Read**
  If your account has AI switched off and the setting could not be read for a moment, AI verification, scan summaries, repository reviews and automatic tag suggestions used to go ahead anyway. They now refuse or skip, and the AI actions stay hidden until the setting can be read again.
- [Settings] **[SECURITY]** **Removing Your AI Provider Keeps AI Switched Off**
  Resetting to the built-in AI used to quietly turn AI back on for accounts that had switched it off. The reset now removes only the saved provider, model and key, and the settings page shows the switch as it is actually stored.
- [ShieldAlert] **[SECURITY]** **Batch AI Verification Respects Scan Blocks**
  Batch AI verification now refuses a target that the blocklist or the domain's owner has blocked from scanning, with the same blocked answer a scan gets, before any request is sent to it.
- [FileText] **[SECURITY]** **Admin Notes Are Tied to Their Account**
  Editing or deleting an admin note now only works on a note about the account being acted on. Only its author or an admin can change a note, a note about yourself can only be changed by whoever wrote it, and the user panel greys out Edit and Delete on the notes you cannot change.
- [KeyRound] **[ADMIN]** **Password Lockout Counts Wrong Passwords Only**
  The admin re-auth limit now counts only wrong passwords on actions that ask for one, so notes, badges and multi-field saves no longer lock a moderator out partway through.
- [CalendarClock] **[FIXED]** **Disabling an Account Pauses Its Scheduled Scans**
  Disabling an account now pauses its scheduled scans, along with the emails and webhooks they sent, and enabling it again resumes the same ones on their normal schedule. Schedules the owner paused stay paused. A scheduled run is shared with a team only while its owner is still on that team.
- [Bell] **[SECURITY]** **Staff Notices Follow the 2FA Policy**
  Site notices written for staff or for admins are no longer shown to a staff account that the two-factor requirement has locked out of the admin panel, or to a session that still carries a role the account has since lost.
- [FileSpreadsheet] **[SECURITY]** **Audit Log Export Is Safe to Open in a Spreadsheet**
  Exporting the audit log as CSV no longer lets a name or email that starts with = or @ run as a spreadsheet formula, and a value containing a lone carriage return no longer breaks the row.
- [UserCog] **[ADMIN]** **Expired Staff Invites Can Be Cleared**
  Expired staff invites now appear in the Staff invite list and can be revoked. Re-inviting the same address replaces the expired invite, and the Overview only counts the newest invite for each address. Only admins see the invite controls and the invite health row.
- [AlertTriangle] **[ADMIN]** **Admin Panels Report Failures Where You Can See Them**
  A notification that fails to save now shows the reason inside its dialog and keeps what you typed. A settings save or import interrupted by a network error no longer leaves the buttons stuck. AI Chats search covers every stored conversation, its tiles count the conversations their filters open, and Scanner Queue only offers actions your role can perform. Staff accounts without a password confirm invites and updates with a code from their email.
- [Bot] **[FIXED]** **AI Chat No Longer Uses Up Your Verification Allowance**
  AI chat, scan summaries and automatic tag suggestions are free and no longer count against the AI tokens your plan gives you for verifying findings, so they cannot block a verification or make it spend purchased AI credits. The billing page now shows verification usage only, and an admin resetting your allowance resets verification only.
- [CreditCard] **[SECURITY]** **Plan Upgrades Are Charged When You Switch**
  Moving to a higher plan, or to a longer billing period, now charges the prorated difference to your card on file straight away, and the new plan starts once that charge goes through. If the card is declined you stay on your current plan and the switch screen says so. Moving to a lower plan still charges nothing until your next invoice.
- [CreditCard] **[SECURITY]** **Cancel Immediately No Longer Credits the Unused Period**
  Cancelling immediately from the Billing tab now ends the subscription without a proration credit, which matches the no-refund policy the cancel dialog states. There is now one cancel implementation instead of two that gave different results, and the unused duplicate billing endpoint is removed.
- [Heart] **[FIXED]** **A Gifted Plan No Longer Hides Your Paid Subscription**
  If you are paying for a subscription and also have a gifted plan, the Billing tab now shows the subscription, its billing portal link and its cancel control next to the gift, so you can always stop a charge, and checkout recognises you as a subscriber who can switch plans. The Billing tab also loads on self-hosted instances without a Stripe key instead of showing a billing error, and its usage meters now have screen reader labels.
- [Monitor] **[FIXED]** **Live-Browser Minutes Are Billed Only for Time the Session Ran**
  Ending a live-browser session after it had already timed out no longer bills the minutes after the timeout. Typing a bare public IP address into the live-browser launcher now opens it instead of being rejected as an invalid URL.
- [MessagesSquare] **[ADMIN]** **Reply Drafts Stay With Their Ticket**
  In the staff support inbox, the reply you are typing now belongs to the ticket it was written on. Opening another ticket shows an empty box, and the draft is still there when you come back. Closing the tab with an unsent draft asks first.
- [BellRing] **[ADMIN]** **Ticket Alerts Open the Ticket**
  The email that tells staff about a new ticket or a reply now opens that ticket's conversation in the support inbox instead of the plain queue. A ticket that no longer exists, or that you cannot see, opens the queue without comment.
- [Languages] **[FIXED]** **No Translate Button Where Translation Cannot Work**
  Support tickets no longer offer Translate, to staff or to customers, on a deployment with no AI provider configured, and a translation request there no longer uses up the rate limit. Translations already saved can still be toggled against the original.
- [Code] **[FIXED]** **Cookie Fix Examples That Actually Work**
  The SameSite example on the cookie check pages recommended a cookie prefix combination browsers silently reject. It is corrected, and the Secure, HttpOnly and SameSite pages now show the setting for Django, Flask, Rails, Laravel, Spring Boot, PHP and ASP.NET Core.
- [Gauge] **[CHANGED]** **Severity Recalibrated on Nine Heuristic Checks**
  Findings for Vary: Cookie, Vary: Origin, a missing SameSite attribute, eval() on a non-literal value, document.write(), weak password policy and hardcoded http URLs are now low severity, the form CSRF heuristic is medium (low for a password form on a page with no session cookie), and a missing rate-limit header is informational, because none of them proves an exploitable flaw on its own. Scores for scans that hit these checks can rise slightly.
- [BookOpen] **[FIXED]** **Wrong CWE Tags Removed, Compliance Labels Updated**
  Three check pages no longer carry a CWE that described a different weakness, so SARIF and compliance exports route them correctly, and the compliance report now cites PCI DSS 4.0.1 and OWASP ASVS 4.0.3.
- [Server] **[IMPROVED]** **Apache and Caddy Rules for Exposed .env Files**
  The exposed .env finding now shows deny rules for Apache and Caddy next to Nginx, and all three keep /.well-known/ reachable so certificate renewal keeps working.
- [Mail] **[FIXED]** **Broadcasts to One Address Match Any Capitalisation**
  A broadcast sent to a single address now reaches the account whatever capitalisation or spaces the address was typed with. A send that would reach nobody is refused with the reason, instead of being marked sent.
- [Newspaper] **[ADMIN]** **Broadcast Sends and Resends Show Who They Reach**
  The broadcast list shows each broadcast's audience, how many recipients it was delivered to and how many failed, and a Sending state while delivery runs. The Send and Resend confirmations state how many people will be mailed. A resend retries the failed deliveries and reaches anyone who joined the audience since, and says so when there is nothing left to send. If the list fails to load, it shows an error with Retry instead of an empty list.
- [ShieldAlert] **[ADMIN]** **Security Alerts Never Hide an Unresolved Alert**
  The Security Alerts panel loads unresolved alerts first and takes its header and counters from the full count, so an older unresolved alert can no longer sit unseen behind newer resolved ones. Resolved alerts are one click away, the list loads more on request, and a failed action is announced to screen readers.
- [Trash2] **[FIXED]** **Blocked-Data Purge States the Real Number of Scans**
  Deleting the stored scans of a blocked domain now confirms the exact number that will be removed across every account, not the 100 the list shows, and the list says when it is showing only the most recent 100.
- [UserCog] **[ADMIN]** **Admin Panel No Longer Crashes on an Account You Cannot Open**
  Following a stale or refused user link in the admin panel now shows a short message and the user list instead of the whole panel falling over, and the dead link is cleared from the address bar. Roles without access to accounts no longer get links to them in the audit log.
- [Shield] **[ADMIN]** **Admin Actions on Protected Accounts Are Disabled Up Front**
  The user panel now greys out edits, role changes, badges, notes and support actions on accounts your role cannot act on (a peer, a higher role, the owner account, or yourself for destructive actions and clearing your own rate limits), with one note saying why, so you are no longer asked for your password only to be refused. Force Logout All now says whether API keys were revoked or left in place, and no longer claims it revoked them when your role cannot.
- [List] **[FIXED]** **Admin Lists Show Failures and Real Totals**
  The user and team directories badge the total across all pages, say 1 scan and 1 API key correctly, and step back to the last page with rows after a delete empties one. Content, team members and AI conversations show a retry when a request fails instead of looking empty, and saving an account or badges now reloads once instead of after every write. The staff list's date column is labelled Account created, which is what it shows.
- [CalendarClock] **[FIXED]** **Gift Expiry Uses Your Local Time**
  The gift subscription dialog now shows and saves the expiry in your local time zone instead of shifting it by your UTC offset each time you save. A gifted plan can no longer be given an expiry in the past, which used to end the active gift at once. The admin jump list also respects reduced motion.
- [ShieldCheck] **[SECURITY]** **A Trailing Dot No Longer Slips Past the Blocklist**
  A blocked host written with a trailing dot, such as blocked.com. or its percent-encoded form, read as a different host to the blocklist but was still fetched as blocked.com. The dot is now removed before the rules are checked, on every scan, crawl, bulk scan, discovery and AI verification.
- [Package] **[SELFHOST]** **Next.js 16, and Every Dependency Brought Up to Date**
  VulnRadar now runs on Next.js 16, and every package it depends on directly is on its newest release. The packages those pull in are on the newest version they accept. The one exception is TypeScript, which stays on 6 until the lint tooling can read 7. npm audit reports nothing at any severity, in the app and in the browser extension. If you build from source, builds now use Turbopack, Next.js's own compiler, which needs a platform Next.js ships a native build for: Linux on x64 or arm64, macOS, or Windows. Anywhere else the build stops with an error that names the --webpack flag. Running the Docker images works as before, and Node 22 is still the version to use.
- [ShieldCheck] **[SECURITY]** **Releases Are Checked Before They Ship, and the Image Verify Command Works**
  The command in our security policy for verifying a release's Docker image failed on every release that includes the ARM64 build, because it looked for the wrong signer. It now names the signer correctly, and our release process runs the same command right after signing, so a signature that would not verify stops the release. A release is also built only from a commit whose tests passed, and each package's version is checked against what was already published before it can ship. The command-line tool is now tested on Windows, macOS and Linux, on the oldest and newest Node versions it supports, and installed from the packed download the way you install it. The GitHub Action that gates your pipeline on scan findings now stops waiting after a set time on every request, keeps your API key out of its log and out of the command line, and warns if the API address you give it is not encrypted.
- [KeyRound] **[SECURITY]** **Locked Sign-Ins Let the Owner Back In**
  If repeated failed sign-ins lock your address, the right password from a browser you previously chose to trust still signs you in, with only a few tries while the lock lasts, and a password reset clears the lock so the new password works from any device. Every other attempt still waits out the lock and gets the same refusal as before.
- [Mail] **[SECURITY]** **Emailed Codes Stored as a Keyed Digest**
  Emailed sign-in, step-up and billing codes are now stored under a server secret, so a copy of the database no longer gives away a live code. A code requested just before the update stops working; request a new one.
- [ShieldAlert] **[SECURITY]** **Second Factor for Updates and Impersonation**
  Applying an update and starting an impersonation now need two-step sign-in on the staff account, whatever the Require 2FA for staff setting says. Authenticator codes are single-use and backup codes are not accepted. An account that signs in with email codes confirms with a fresh emailed code, and one without a password has to add an authenticator app.
- [UserCog] **[BREAKING]** **Staff Need Two-Step Sign-In to Update or Impersonate**
  A staff account without two-step sign-in can no longer apply an update from the admin panel or sign in as a customer, even with Require 2FA for staff turned off: the server refuses both with a message that points to Profile, Security. Before upgrading, make sure every staff account that does either has two-step sign-in: an authenticator app, or, on an account with a password, email codes. An account without a password needs an authenticator app.
- [Fingerprint] **[ADMIN]** **Update and Impersonate Dialogs Ask for the Code**
  The update and impersonate confirmations now ask for the code from your authenticator app, or an emailed code if you sign in with email codes. If two-step sign-in is off, they say so and link to Profile, Security instead of failing after you submit.
- [UserCog] **[FIXED]** **Clear Rate Limits Also Unlocks Sign-In**
  Clearing a user's rate limits from the admin panel now also lifts the sign-in lock on their address. Before, it cleared every per-account counter but left the failed-password lock in place, so a locked customer stayed locked out.
- [Users] **[ADMIN]** **Staff Without Two-Factor Are Named**
  While Require 2FA for staff is off, the staff directory names each staff account that signs in with a password alone and links to the setting.
- [Webhook] **[SECURITY]** **Webhook Addresses Encrypted at Rest**
  A Discord or Slack webhook address works like a password for posting into your channel, and it used to be stored as plain text beside its encrypted signing secret. Webhook addresses are now encrypted the same way, existing webhooks are moved on the first start after upgrading, and only the service's host is kept readable for display. If an address can no longer be read, its owner is asked to enter it again.
- [Database] **[BREAKING]** **Rolling Back Needs the Pre-Upgrade Backup**
  After upgrading to 4.0.0, the database no longer holds webhook addresses in plain text or API keys in a form 3.9.1 can check, so an older version running on that database sends no webhook deliveries and accepts no API key. The staff single sign-on client secret and the admin alert webhook address and secret are stored encrypted too, so on 3.9.1 staff sign-on and the alert webhook stop working until they are saved again. The stored copy of each data export is encrypted as well, so 3.9.1 offers it for re-download as unreadable text. To roll back, restore the backup taken before the upgrade. Upgrade every instance that shares a database at the same time: a key created by a 3.9.1 instance after the upgrade only starts working on the next 4.0.0 start.
- [KeyRound] **[SECURITY]** **API Keys Stored as a One-Way Digest**
  API keys are now stored only as a SHA-256 digest, never as a copy that can be decrypted, and the first 4.0.0 start converts existing keys automatically. Following the documented encryption key rotation used to make every existing API key stop working; the digest does not depend on that key, so rotating it, or removing the previous key afterwards, leaves every key working. Keys that stopped working in an earlier release stay refused.
- [Network] **[SECURITY]** **IPv6 SIIT and Local NAT64 Targets Refused**
  The scanner's private-address check now refuses the SIIT IPv4-translated form (::ffff:0:a.b.c.d) and the whole local-use NAT64 range 64:ff9b:1::/48. Before, on a network with one of these translators, either could be used to reach loopback, private ranges or the cloud metadata service.
- [ShieldCheck] **[SECURITY]** **Raw-Socket Probes Held to the Private-Address Guard**
  The zone-transfer probe is now tested to never connect to a name server with a private or internal address. A repository check also fails the build if any code opens a raw TCP or TLS connection without first checking that the address is public.
- [Server] **[SECURITY]** **Chunked API Uploads Are Capped**
  An API request sent in chunks with no declared length is now refused with a 413 once it passes 1 MiB, the same limit and error a declared length already got. Before, a route that read its own body kept reading whatever the client sent, including on the unsubscribe link endpoint, which needs no sign-in. This applies to installs started with npm start and to the Docker image.
- [Lock] **[SECURITY]** **Warning When the Database Connection Is Unencrypted**
  A production install that reaches a remote PostgreSQL server without TLS now logs a warning at startup and shows it on the admin System Health overview. Setting DATABASE_SSL_REQUIRED=true makes the app refuse to start in that state instead.
- [Package] **[CHANGED]** **The Extension and the CLI Have Their Own Repositories**
  The browser extension now lives at github.com/VulnRadar/vulnradar-extension and the command-line tool at github.com/VulnRadar/vulnradar-cli. Nothing changes for you: the extension still installs and updates from the Chrome Web Store and Firefox Add-ons, the CLI is still the vulnradar package on npm, and the GitHub Action and GitLab template keep working as they are. A release of the website no longer attaches extension or CLI packages: they are released from their own repositories.
- [Puzzle] **[SECURITY]** **The Extension's Scans Are Private Unless You Ask**
  Scans from the browser extension were public. The extension never says whether a scan should be public, so the server used your account default, which is public unless you changed it, and the findings appeared on the public page at /host/<hostname> for anyone to read without signing in. That included the auto-scans it runs on sites you only visited. The server now recognises a request from the extension by the Origin header the browser adds to it (chrome-extension:// in Chrome, Edge and Brave, moz-extension:// in Firefox), and by an API-key request that carries the Sec-Fetch-Site header only a browser sends (the CLI and Node scripts do not). A web page cannot forge either. Such a scan, quick or deep, manual or automatic, is private unless the request sends isPublic: true. This covers copies of the extension that are already installed. Scans that were already public stay public: open one from History and switch it to private to take it off the host page.
- [Timer] **[SECURITY]** **Scheduled Scans Are Private**
  A scheduled run used your account default too, so a weekly scan published its findings every week without anyone deciding that. Runs are private now unless the schedule is set to public. You can still make a single run public from its menu in History.
- [Lock] **[CHANGED]** **Plain Words Where a Scan Can Become Public**
  The scan form's privacy switch and the account setting now say what public means: anyone can read the findings on the public host page without signing in. The scan form shows it on phones as well, where the hint used to be hidden.
- [Database] **[SELFHOST]** **Two Privacy Controls for Self-Hosters**
  NEW_ACCOUNT_SCANS_PRIVATE, under Scanning in the admin settings, starts every account created after you turn it on with private scans. It is off by default and existing accounts keep their setting. npm run db:privatize-extension-scans is an optional one-time cleanup that makes public scans started with an API key before a cutoff private and clears the host pages they fed. It is a dry run unless you pass --apply. The database does not record which client started a scan, so it also catches public scans from the CLI and your own scripts.
- [Lock] **[SECURITY]** **Secret Settings Encrypted at Rest**
  The admin alert webhook address and signing secret and the staff single sign-on client secret are now stored encrypted, like webhook secrets and two-factor seeds. Values saved before 4.0.0 are encrypted on the first start once an encryption key is set.
- [ShieldCheck] **[SECURITY]** **Staff Two-Factor Is On by Default**
  Require 2FA for staff is now on for new installs, so a staff account without two-factor is refused by the admin panel until it enrols. An upgrade whose staff include an account without two-factor keeps it off, saved as an explicit setting, and the server log says how many accounts still need it. An ENFORCE_STAFF_2FA value set in the environment always wins over that default.
- [Shield] **[SECURITY]** **Sign-In Cookies Under the __Host- Prefix**
  Over HTTPS the session cookie is now __Host-vulnradar_session, the cookie that returns an administrator from an impersonation is __Host-imp_return_session, and the cookies that bind a GitHub, Discord or staff single sign-on flow to your browser carry the same prefix. A browser accepts these only from this exact site, so a hostile or taken-over subdomain can no longer sign you into someone else's account. An install running without HTTPS keeps the plain names.
- [KeyRound] **[BREAKING]** **Everyone Signs In Again Once After Upgrading**
  Upgrading to 4.0.0 signs every user out once, because over HTTPS the old session cookie name is no longer read. Signing back in sets the new cookie. A sign-in that was halfway through when the upgrade happened has to be started again.
- [FileText] **[CHANGED]** **Privacy Policy Names the Real Cookies**
  The privacy policy now lists the sign-in cookies as production sets them, says the database keeps only a hash of each session token, and says API keys you generate are kept only as a one-way digest that cannot be shown again.
- [Users] **[SECURITY]** **Cross-Tenant Isolation Tested on a Real Database**
  Every per-user resource (scans, share links, schedules, webhooks, API keys, domains, support tickets, assistant conversations, tags, screenshots, browser sessions and team invitations) is now checked against a real database. Each is called by a stranger, by a read-only teammate and with no session: the call must be refused, must not return the owner's data, and must leave it unchanged. The owner's own call must still succeed.
- [Image] **[SECURITY]** **Screenshot Endpoints Tested**
  Both screenshot endpoints are now tested: a private scan's screenshot for strangers and missing captures, and a share link's screenshot for malformed, expired, revoked and badge tokens. Both must serve the image under a policy that stops it from running scripts.
- [FileText] **[FIXED]** **Daily Audit Report Reaches Its Issue**
  The scheduled dependency audit issue now shows the report from every daily run. Before, it said the job had ended before writing a report, even though it had written one.
- [Key] **[SECURITY]** **Full-History Secret Scan Exceptions**
  The weekly secret scan over the whole repository history now skips findings that were reviewed one by one, such as placeholder keys in docs examples and fake values in tests. Each one is listed by exact commit and line with its reason, so no rule or folder is switched off.
- [Server] **[SECURITY]** **Malformed Paths Get a Proper 404**
  A URL with a broken percent-escape, or a /_next address that is not one of the app's own files, used to get a bare error or redirect with no security headers. Self-hosted servers started with npm start or the Docker image now answer these with a plain 404 that is never cached and carries the full set of security headers.
- [Code] **[IMPROVED]** **More Body Reads Count Toward the Size Limit Check**
  The repository check that stops API routes from reading a whole request body without the size limit now also covers text, form data, array buffer and blob reads, not only JSON.
- [Lock] **[SECURITY]** **Sign-In Lock Holds Under Parallel Guesses**
  The per-address sign-in lock now spends an attempt before the password is checked. A burst of simultaneous guesses at one account can no longer get past the hourly cap, and only the attempts inside the cap have their password checked. A correct password still clears the count, and the trusted-browser way back in is unchanged.
- [Mail] **[FIXED]** **Sign-In Lock Alert Email Goes Out**
  The email that warns an account owner about repeated failed sign-ins is now sent by the wrong password that uses up the account's last attempt, naming the address it came from, at most once an hour. Before, it went out only when someone tried again after the lock, so an attacker who stopped at the limit was never reported, and the owner's own refused sign-in set it off with the owner's address. It reports the account's real limit rather than the per-address one.
- [KeyRound] **[SECURITY]** **Finish an Encryption Key Rotation**
  A new database command, npm run db:rotate-key, re-encrypts everything still on the previous encryption key: two-factor seeds, OAuth tokens, saved AI keys, webhook secrets and addresses, secret admin settings and stored data exports. It is a dry run by default, asks you to confirm a fresh backup before it writes, works in small batches while the app stays up, and is safe to stop and run again. Its last line says when the previous key can be removed, so a leaked key no longer keeps opening old data. The self-hosting guide walks through the whole rotation, from the backup to dropping the previous key.
- [Wrench] **[FIXED]** **Safer Database Repairs**
  Database repair can now revoke an old API key that no encryption key opens, which ends the warning about it on every start. It no longer offers to clear a webhook signing secret saved before secrets were encrypted. It checks webhook addresses and secret admin settings too: a webhook whose address cannot be opened is paused and its address cleared, and a stored data export that neither key opens is cleared, which costs its owner only a new export.
- [ShieldCheck] **[SECURITY]** **Every API Handler Is Checked for an Authentication Gate**
  A new repository test now fails when any API handler can be reached without signing in, unless it is on a reviewed list of routes that are public by design, each with its reason. Before, a handler that forgot its own check was only covered by its own unit test.
- [Lock] **[SECURITY]** **Stored Data Export Encrypted at Rest**
  The copy of your data export that VulnRadar keeps so you can download it again is now encrypted in the database, like webhook addresses and other secrets. Exports saved before 4.0.0 are encrypted automatically at startup and still download unchanged.
- [Database] **[SELFHOST]** **Database Commands Follow the TLS Requirement**
  The database commands, such as db:migrate, db:backup, db:restore and db:create, now apply the same database TLS rule as the app. In production they warn when they reach a remote PostgreSQL server without TLS, and they refuse to connect when DATABASE_SSL_REQUIRED=true, whatever NODE_ENV is, so an install run from source is covered too. A socket, localhost or a single-label name such as postgres still counts as local. A value other than true or false is refused.
- [FileDown] **[FIXED]** **Re-Downloading Your Last Export Saves the File Again**
  The Re-download button for your data export, now in the Data section of account settings, saved your last export as one long quoted line of text instead of the export itself. It now saves the same file you downloaded the first time.
- [Shield] **[SECURITY]** **Badge Links No Longer Reveal Private Rescans**
  A site badge, and the report, screenshot and preview card behind it, now only follow the newest scan that is public and was not run behind a login. Before, a later private or logged-in rescan of the same site was shown to anyone holding the badge link.
- [Share2] **[SECURITY]** **Only a Scan's Owner Can Publish It**
  Creating a share link, listing a scan in the public directory and making a scan public are now limited to the person who ran it. Teammates can still edit notes and revoke links. Unfinished or failed scans can no longer be shared, and their old links and badges no longer show a clean result or appear in the public directory.
- [Tag] **[SECURITY]** **Community Badge Pages Hide Typed Tags**
  When a site badge shows a scan someone else ran, the page now shows only the tags generated from its findings, not the tags that person typed, which could name a client or a ticket.
- [RefreshCw] **[FIXED]** **Clearer Message When a Shared Report Fails to Load**
  A shared report that cannot load because of a connection problem or a server error now says so and offers Try again, instead of telling the recipient the link was revoked.
- [Link2] **[IMPROVED]** **External URLs Pinned**
  The addresses that other services hold for VulnRadar (sign-in callbacks, the Stripe webhook, stored avatar links) are now built from one list and checked by tests against fixed strings, so a later API version change cannot move them.
- [BarChart3] **[ENGINE]** **Check Accuracy Counts Sites, Not Rows**
  The engine feedback numbers now count how many different sites called a check wrong. One site rescanned many times no longer looks like dozens of reports. A person's verdict on a site overrides the AI's, and the AI alone can never mark a check as noisy.
- [Gauge] **[IMPROVED]** **Confidence Discount Has a Floor**
  When feedback marks a check as noisy, its findings' confidence is lowered but never below 30, so a check that is mostly wrong no longer shows a near-zero confidence on a finding that still carries its full severity.
- [ShieldCheck] **[ENGINE]** **One Finding per CSRF Problem**
  Three overlapping CSRF checks (cookie-no-csrf-token, vibe-missing-csrf and sensitive-form-no-csrf) are retired and their /checks pages redirect to page-form-missing-csrf-token, so a missing token is reported once. The remaining check now fires only when a forged cross-site request would carry a session cookie with SameSite None or no SameSite, or when the form has a password field. Anonymous forms such as carts, newsletters and locale pickers, forms with a token under a common name (sesskey, form_key, _wpnonce and others), and forms that post to another origin no longer fire.
- [Bug] **[FIXED]** **Fewer False Positives in Code and Password Checks**
  The hardcoded http:// check now looks only at inline scripts on HTTPS pages that use the URL as a request target, so XML namespaces, template links and onion addresses no longer trip it. The weak password policy check judges each form separately and never fires on a login form. The broad cookie domain check looks only at session cookies, so edge cookies and CSRF tokens no longer fire.
- [Layers] **[IMPROVED]** **Prototype Pollution Reported Once**
  The two prototype pollution detectors now share a duplicate group, so the same pattern is one finding instead of two.
- [ServerCrash] **[ENGINE]** **JSON Answers No Longer Graded as HTML Pages**
  A JSON or plain-text response is no longer reported as an HTML page with missing doctype, framing, charset and permissions policy findings. A 404 or 410 page is still graded as a page. Server-level facts such as HSTS, Server, CORS, nosniff, cookies and plain HTTP, and every check that looks for something a response exposes, such as a takeover banner or an open Elasticsearch root, still run on any answer.
- [FileSearch] **[ENGINE]** **Scans Record Which Response Was Graded**
  Scan results now record the status, content type and verdict of the response the page checks were graded on.
- [Table2] **[ADMIN]** **Engine Feedback Shows Who Said What**
  The Check Accuracy table in the admin Engine Feedback panel now counts people's verdicts in sites rather than rows, so a check wrong on many sites reads differently from one wrong on a single site that keeps being rescanned. The AI verifier's verdicts sit in their own AI hosts, AI FP hosts and AI rows columns and never count toward a check's rate. Checks only the AI verifier has weighed in on now appear as rows, and retired checks carry a Retired badge and no longer count as needing attention.
- [FileText] **[ADMIN]** **Audit Log Can Record More Than Staff Actions**
  The audit log now records who acted (staff, a user, the system or an integration), how serious the event is, a target that is not an account, the request it came from and structured detail. Existing entries read as staff actions at normal severity, and an older release can still write to the upgraded table.
- [Zap] **[PERFORMANCE]** **Faster Audit Log Filtering**
  New indexes cover filtering the audit log by action, by kind of actor, by entries that need attention and by request, so these lookups stay fast as the log grows.
- [ShieldAlert] **[ADMIN]** **Content Moderation Answers the Right Status**
  The hosts and shares moderation endpoints now return 403 to a signed-in account that lacks the content permission and keep 401 for no session. Unlisting or revoking a share only accepts a real positive scan id, so a boolean or null can no longer hit scan 1 or 0.
- [MessagesSquare] **[ADMIN]** **AI Chats Sort and Filter the Whole Table**
  In the AI Chats admin panel, sorting by messages or last active and splitting signed-in from guest conversations now work across every page instead of only the page loaded, and the tiles show whole-table counts.
- [Lock] **[SECURITY]** **AI Conversation Uploads Are Capped as They Stream**
  The AI chat conversation save endpoint now stops reading an oversized body at the size limit instead of buffering it first, on every install type.
- [BookOpen] **[IMPROVED]** **The Assistant Now Reads Whole Docs Pages**
  The AI assistant's copy of the documentation now keeps every paragraph, API note and error code, every table, and the code samples inside callouts. A sentence that quotes a number from a setting, such as a timeout ceiling, now says the number instead of leaving a gap.
- [Settings] **[ADDED]** **The Assistant Knows Every Setting**
  The assistant can now answer questions about any admin setting: what it does, its default, and the range it accepts, grouped the way the admin panel groups them.
- [Wrench] **[CHANGED]** **Build Fails on a Docs Table It Cannot Read**
  The documentation build now fails when a docs table is neither readable from source nor in the generated snapshot, instead of silently leaving it out of the assistant's knowledge.
- [Search] **[SELFHOST]** **Docs Search Index Is Generated With the Docs**
  A search index with a line of text for each docs page and section is now built alongside the AI knowledge files, and CI fails if it is out of date.
- [CalendarClock] **[IMPROVED]** **Consistent Dates in Admin and History**
  Dates in the admin panel, scan history, compare view and save confirmations now all print in one format, and an unreadable date shows as Unknown date instead of Invalid Date.
- [Image] **[IMPROVED]** **One Discord Icon Everywhere**
  The Discord logo on the sign-in buttons, social tab, connected modal and webhook format badge now comes from one shared icon.
- [Keyboard] **[ACCESSIBILITY]** **Pagination Works With a Keyboard and Screen Reader**
  Page controls are now a labelled navigation region. Each page-size button says what it does, the new range is announced when you change page, and the Next and Last buttons stay focusable on the final page instead of dropping your place.
- [Menu] **[ACCESSIBILITY]** **Tabs and Menus Show Where Keyboard Focus Is**
  Tabs now draw a focus ring, and the highlighted row in menus and dropdowns has a visible inset ring in both themes.
- [Bell] **[ACCESSIBILITY]** **Notification Toasts Wait for You**
  Site toasts pause while you hover or focus them, stay up longer when they carry a link, and no longer count as dismissed for 30 days just because they timed out. Only pressing the close button does that.
- [Palette] **[ACCESSIBILITY]** **Severity Colours, Links and Dialogs Meet Contrast and Focus Rules**
  Severity badges and link text now clear AA contrast in both themes, links in the legal pages are underlined, every progress bar has a name a screen reader can read, a drag that ends outside a dialog no longer closes it and discards what you typed, and the page behind a dialog is properly disabled.
- [Newspaper] **[IMPROVED]** **Every Release Has Its Own Page**
  The whole changelog is now readable without scripts. Each release has a permanent page at /changelog/<version> whose heading names the product and version, and the older releases sit on numbered pages with newer and older links. Load more still works on top. A very large release shows as a summary card in the lists and opens in full on its own page.
- [FileText] **[ADDED]** **Changelog Atom Feed**
  Subscribe to new releases at /changelog/feed.xml. Every changelog page advertises the feed, and the newest 20 shipped releases are in it.
- [Globe] **[IMPROVED]** **Changelog Pages in the Sitemap**
  Every changelog page and every release page is listed in the sitemap. A release page carries the date that release shipped and the changelog list pages the date of the newest one, so search engines can find and date each one.
- [Search] **[FIXED]** **Literal Search in the Assistant's Scan Lookup**
  Asking the assistant to list your scans for an address containing % or _ now matches those characters literally, instead of listing every scan or matching any character.
- [Mail] **[FIXED]** **Accurate Failed-Payment Email**
  The first failed-renewal email only warns that a second failure cancels the plan when that will actually happen. Staff accounts, gifted plans and invoices that are not renewals keep the retry notice without the cancellation warning.
- [MailOpen] **[SECURITY]** **Stricter Email Addresses at Sign-Up**
  New email addresses can no longer contain commas, semicolons, colons, quotes, backslashes, parentheses or brackets, which some mail systems read as several recipients. Existing accounts sign in exactly as before.
- [Database] **[SELFHOST]** **One Backup at a Time Across the Whole Server**
  A scheduled backup and one started from the admin panel now share one job record, so the server never runs two database backups at once.
- [AlertTriangle] **[API]** **API Errors Page**
  A new page lists every error code the API returns, the status it travels with, whether to retry, and what to do about it. It is generated from the same list the server uses, so it cannot drift.
- [Timer] **[IMPROVED]** **Rate Limits Page Rewritten**
  The page now explains the two daily counters, when each resets, what each call spends, the per-target limit, concurrent scans per plan and the exact 429 bodies. Its retry sample now waits at least as long as Retry-After.
- [Code] **[IMPROVED]** **API Playground Fixes**
  Each operation shows whether it takes an API key or nothing, and public operations are sent without a key. There is a filter, groups, deep links, and a confirmation before a delete or a scan.
- [Copy] **[FIXED]** **Playground Code Samples**
  Copied samples now use full URLs, and quotes, newlines and backslashes in a request body no longer break the cURL, Python, Go, PHP or Ruby versions. The prefilled scan body no longer asks for a port scan that needs a verified domain.
- [ShieldCheck] **[SECURITY]** **Updater signatures fail closed**
  The in-app updater now refuses a release that is missing either signature bundle. It verifies the checksum file's signature before trusting any hash and only accepts signatures made by the release workflow from main or a version tag. On a host without cosign the update stops unless the operator sets VULNRADAR_UPDATER_ALLOW_UNSIGNED, and an update installed that way is marked unsigned in the admin panel.
- [Settings] **[SELFHOST]** **Updates keep your config and files**
  Updating from the admin panel now merges your edits to config-values.ts into the new release's copy and saves a backup first. If both changed the same lines, it stops before changing anything. Files you added, such as a custom logo, are no longer deleted, public/local is never touched, and .env.example now arrives with each release. The update from 3.9 to 4.0.0 still runs the 3.9 updater, so before that one update back up config-values.ts and anything you added under public, and run npm ci --include=dev before npm run build.
- [Package] **[FIXED]** **Updater installs build dependencies**
  The in-app updater now installs dev dependencies too, so the npm run build it asks you to run afterwards no longer fails on a production server.
- [CalendarClock] **[FIXED]** **Scheduled scans stay on when a site's DNS fails**
  A scheduled scan whose site name briefly fails to resolve now counts as a failed run and emails you once, instead of switching the schedule off for good. Cancelling a scheduled run no longer counts as a failure or sends a failure email.
- [CalendarClock] **[IMPROVED]** **Schedules say why a run was skipped**
  Each schedule now records what happened on its last run, including when it was skipped for your plan, your daily limit, too many scans already running or the site's rate limit. You get one email on the first skip. A run held back by too many running scans is retried a few minutes later instead of waiting for the next slot.
- [CalendarClock] **[CHANGED]** **Schedules keep the scan's own settings**
  Scheduled runs now use the privacy, mode, scanner, port scan and screenshot settings stored on the schedule, and a deep schedule crawls the site up to your plan's page limit. Scheduled passes no longer overlap, and every scheduled run is charged against the daily scan limit before it starts.
- [ShieldAlert] **[SECURITY]** **Scanned pages can no longer steer AI verification**
  Text on a scanned page or in a scanned repository is now handed to the AI as data, and a page that tries to talk to the verifier gets an uncertain verdict. AI verdicts no longer lower a site's public safety rating, danger score or badge. Only your own verdicts do.
- [KeyRound] **[SECURITY]** **Saved AI key that no longer decrypts**
  If your saved AI key can no longer be read, verification, summaries, tag suggestions and repository reviews are refused, each saying why, with a warning in your AI settings. Your scans are no longer sent to the instance's AI in its place.
- [Globe] **[SECURITY]** **Public host report summaries**
  A host's public report shows an AI summary only when the scan's owner has verified the domain, so another account cannot put words on a site's public page.
- [Bug] **[FIXED]** **File as GitHub issue**
  Issues filed from a scan no longer include the URL's query string, and finding titles can no longer mention people, link elsewhere or reference other issues.
- [GitMerge] **[FIXED]** **Clear errors from GitHub repo scans**
  A repository scan now says what went wrong when GitHub refuses it: an expired connection asks you to reconnect, a missing or inaccessible repository answers 404, an empty repository or an unknown branch answers 422, and a GitHub rate limit answers 429 with Retry-After. All of these used to be a generic server error. Applies to the v3 endpoint and carries into v4.
- [Package] **[FIXED]** **Monorepo packages are reviewed**
  Repository scans no longer skip every packages directory, so the source of a JavaScript monorepo is reviewed. Lockfiles such as package-lock.json and pnpm-lock.yaml are skipped by name. The result gives the number of files the size limits left out and warns when GitHub listed only part of the repository.
- [GitMerge] **[ADDED]** **Scan a branch, tag or commit from /repos**
  A repository's page has an optional Ref field beside Rescan. Leave it empty for the default branch, and the result shows which ref was scanned. A saved repository scan can be filed as a GitHub issue from the same page, the way a URL scan can.
- [Search] **[ACCESSIBILITY]** **Repository picker announces loading**
  The repository picker tells screen readers when the list is loading, when it has arrived and when it failed, and it uses the same search field as the other lists.
- [Bell] **[FIXED]** **Crawl alerts only on what is new**
  A crawl compared itself with its own start page, so the critical and high regression email and the scan.regressed webhook fired on every crawl, CI crawl runs included. A crawl is now compared with the previous crawl of the same site.
- [BarChart3] **[FIXED]** **Host score trend shows one point per crawl**
  A crawl's per-page rows no longer flood the host score-trend chart. Filter History to one host and its risk score over time is charted from all of your scans of it, private ones included.
- [Shield] **[SECURITY]** **Crawl software inventory stays within one crawl**
  Detected software was shared between scans of the same host for five minutes, so one user's signed-in crawl could show components on another user's public crawl and report CVEs the site no longer had. Each crawl now builds its inventory from its own pages only.
- [Layers] **[FIXED]** **Stable crawl finding ids and no duplicate start page**
  Merged crawl findings get the same id on every crawl regardless of page order, and a start URL with a trailing slash or fragment is no longer scanned, charged and listed twice. A crawl also applies your false-positive verdicts to its score. Crawl finding ids change once with this release, so earlier triage marks on crawl findings do not carry over.
- [Gauge] **[FIXED]** **Bulk scans no longer block single scans**
  The URLs waiting in a bulk batch used to each count as a running scan, so a single scan was refused and scheduled scans were skipped until the whole batch drained. Only the URL actually being scanned counts against your concurrent scan limit now.
- [Mail] **[CHANGED]** **One summary email per bulk scan**
  A bulk scan now sends a single summary email when the batch finishes, instead of one scan-complete email per URL. Critical and high severity alerts still arrive per URL.
- [Webhook] **[ADDED]** **Webhook event filters**
  Each webhook now chooses whether it gets every completed scan or only new critical and high findings, and through the API it can also set a minimum severity. New Discord and Slack webhooks start on new critical or high findings only, so an hourly schedule no longer posts all day. Existing webhooks keep getting both.
- [Webhook] **[CHANGED]** **Failing webhooks pause themselves**
  A webhook whose endpoint keeps failing now sends you one email for the streak instead of one per scan, and pauses itself after 5 failed deliveries in a row, or at once if the endpoint answers 410 Gone. Only failures a second try can fix are retried. The webhook list shows the failure streak and marks a webhook paused by the system.
- [ShieldCheck] **[SECURITY]** **Alert when a webhook is changed**
  Changing a webhook's address, type, team or paused state now emails the person who created it, even when a teammate made the change. Renaming it does not.
- [Webhook] **[FIXED]** **Webhook list and delivery log fixes**
  Creating a webhook with a name that is not text now returns a clear error instead of a server error, and long names are shortened to 100 characters. The delivery log no longer shows one webhook's attempts under another when you open two quickly, and screen readers hear it load.
- [Pencil] **[IMPROVED]** **Edit a recurring scan instead of recreating it**
  A recurring scan now has an Edit button. Change its address, how often it runs, the time of day and what it scans without deleting it, so it keeps its team and history. Only the schedule's owner can change the address and what it scans.
- [CalendarClock] **[IMPROVED]** **Recurring scans say why a run was skipped**
  Each recurring scan shows a status line when its last run did not produce a scan, for example that hourly needs a higher plan or that the last runs failed 3 in a row, and links to that site's history.
- [Lock] **[ADDED]** **Recurring scans carry privacy and scan options**
  Choose whether a recurring scan's results are private or public, whether it scans the start page or crawls the site, and whether it takes a screenshot, scans ports or limits the scanners. A schedule with no choice stays private, and one started from a scan's menu starts from that scan's visibility, port scan and screenshot settings. Port scans only run against a domain you have verified.
- [Code] **[API]** **Schedules API returns outcomes and options**
  The v3 schedules endpoint now returns each schedule's last outcome, its reason, its failure streak and its scan options. PATCH accepts frequency, time of day, address and the options, and recomputes the next run when the timing changes.
- [Settings] **[ADMIN]** **Clearer settings help**
  The admin settings now describe what they really do: feedback retention keeps a user's false-positive verdicts, the email switch never holds back security mail, the alert webhook sends Slack and Discord their own message formats, and scheduled backups are due whenever the newest dump is older than the interval.
- [Columns3] **[FIXED]** **Compare only uses finished scans**
  Compare and report export now refuse a scan that is still running or failed, and tell you so. Before, a failed scan looked like a clean one, so every finding showed as fixed and a CI job that polled too early downloaded an empty report. The host list on the Compare page now covers your whole history, and unfinished scans show as unavailable.
- [Columns3] **[IMPROVED]** **Compare matches findings by ID and shows severity changes**
  Two different findings with the same title are no longer merged into one. A finding that stayed but changed severity now has its own Severity changed section and appears in the exported CSV.
- [Columns3] **[ADDED]** **Compare against the previous scan**
  Opening Compare with just a scan ID (?b=) compares that scan with the previous finished scan of the same URL.
- [Columns3] **[FIXED]** **Compare no longer runs the same diff twice**
  Picking a host with exactly two scans used to fetch the same comparison twice, and a slow response could overwrite the pair you had moved on to. Each pair now runs once and only the latest response is shown.
- [Languages] **[IMPROVED]** **Language section and page chrome follow your language**
  The Language setting on your profile, the site navigation, the footer, the dark mode switch, the cookie notice and the offline banner now read in the language you picked, including their screen reader labels. A failed language save is explained in that language, and a successful one shows a short confirmation.
- [Languages] **[CHANGED]** **More of the scanner is translated**
  The verdict and grade explanations and the cancel-scan question now have translations in Spanish, French, German, Brazilian Portuguese and Japanese.
- [CreditCard] **[FIXED]** **Scan limit message matches your plan**
  The daily scan limit prompt no longer tells paying subscribers they used their free scans. It names the next plan up, and on the top plan it says the limit resets at midnight UTC.
- [RefreshCw] **[FIXED]** **Scan again keeps your privacy setting**
  Scanning a site again now repeats the original's private or public setting and its port scan and screenshot options, and the confirmation says which visibility the new scan gets. A scan that signed in opens the form with the address filled in and asks for the login again.
- [BarChart3] **[FIXED]** **Dashboard counts only URL scans**
  The dashboard totals, recent scans, severity breakdown and top findings no longer include GitHub repo scans, matching the History page.
- [Languages] **[IMPROVED]** **Dashboard widgets follow your language**
  Recent scans, severity names, totals, relative times and the retry button now use your language. The 14-day activity chart has a screen-reader table with a row for each day. A result that could not be saved now says so instead of disappearing.
- [Globe] **[FIXED]** **Scan form keeps http:// targets**
  Typing http:// before a host now scans it over plain HTTP instead of silently switching to https. SSL and TLS checks are skipped for those targets, and the deep-scan page picker starts from the same address.
- [Languages] **[IMPROVED]** **Scan form speaks your language**
  The scan button, check family and active probe pickers, target notes, bulk scan panel and their screen reader labels now follow the language you picked. The port sweep hint now states the real number of ports it checks.
- [Lock] **[CHANGED]** **Signed-in scans stay private**
  A scan that signs in first is sent as private unless you turn the privacy switch off yourself, and the form says so beside the switch.
- [Smartphone] **[ACCESSIBILITY]** **Bigger tap targets on the scan form**
  Enable all, Import spec, Clear, Select all and Copy are now at least 24 pixels tall, and Import spec and Clear are 44 pixels tall on a phone. The scan progress card now says check families where it counted them, matching what screen readers hear.
- [Sparkles] **[ADDED]** **New since your last scan**
  A scan of a site you scanned before now says how many findings are new and how many were fixed since the previous scan and when it ran, links to the comparison, marks new findings with a New pill and has a Show only new filter.
- [Filter] **[FIXED]** **Findings search no longer collides with History**
  Opening a scan from a searched History list no longer filters its findings by the History search. The findings list keeps its filters in its own URL parameters (fq, fsev, fcat, fsort, fgroup), so old links that used ?sev= or ?q= for the findings list no longer apply them. Typing in the search box no longer re-renders every row, and very long reports show 300 rows with a Show more button.
- [Languages] **[IMPROVED]** **Scan result view in your language**
  The verdict headline, the grade explanations and the AI summary labels on a scan result follow the language you picked, and numbers such as checks run and duration use that language's formatting.
- [Zap] **[PERFORMANCE]** **Fewer requests from the scan menu**
  The scan actions menu now loads your teams, GitHub connection and AI availability the first time you open it, and shares them across scans, instead of on every result. Share, Verify with AI and Summarize open a loading dialog at once instead of nothing. Scan this site again keeps a private scan private, and Compare with previous scan compares the scan you are looking at.
- [Activity] **[FIXED]** **History follows running scans**
  A scan that is still pending or running now updates in the History list on its own and fills in its findings when it finishes, including after Rescan, without a reload.
- [Search] **[FIXED]** **History search no longer shows stale results**
  A slow answer to an earlier search can no longer replace the results of a newer one, and Load older scans never adds rows from a different search. A link with a search in it loads once with that search applied.
- [List] **[FIXED]** **Load older scans on every History list**
  Load older scans now appears whenever there are older scans, not only while searching, so scans beyond the first 100 can be reached.
- [Network] **[FIXED]** **Assets keep your page and open in History**
  Reloading /assets on page 3 now stays on page 3, and switching between My scans and All public hosts always shows the scope you picked. On My scans a host opens its scans in History, private hosts included, with the public report as a second link.
- [Key] **[SECURITY]** **API keys can expire**
  A new API key can be set to expire after 30 days, 90 days or a year. Each key row shows how long it has left, you get an email a week before a key stops working, and an expired key is refused like a revoked one. Keys made without a lifetime never expire, as before.
- [Code] **[IMPROVED]** **CI snippet for new API keys**
  After you create an API key, the panel shows a ready-to-paste GitHub Action, GitLab job and curl command that read the key from a secret named VULNRADAR_TOKEN, with links to the CI docs.
- [Users] **[FIXED]** **Account deletion protects your teams**
  The delete account dialog lists the teams you own with their member counts and will not delete the account while one of them still has other members. It points you to Transfer ownership or deleting the team first. Failed deletions now say plainly that the account was not deleted.
- [UserCog] **[FIXED]** **Profile settings show what really happened**
  A saved notification setting no longer flips back when you leave the tab and return. If your API keys, webhooks or scheduled scans fail to load, that section says so with a Retry button instead of looking empty. The error banner no longer animates its scroll when you have reduced motion turned on.
- [Share2] **[FIXED]** **Shared reports modal shows the real listing state**
  After you list a shared report in Public Scans, the switch in the share dialog now turns on and its text updates, instead of still reading Off. The page also stays on the last real page when a page number in the address is too high.
- [Tag] **[FIXED]** **Badge page reports failures and the 50 URL limit**
  Changing which scans a badge follows now shows an error when the request fails, and the badge page says when it lists only your 50 most recent URLs.
- [Copy] **[ACCESSIBILITY]** **Copy buttons and expiry choices on shares and badges**
  Copying a share link or a badge snippet is now announced to screen readers, and the link expiry choices work with the arrow keys as one control.
- [Globe] **[FIXED]** **Domain panel no longer reports all-clear on a failed load**
  If the block state or the scan list of a verified domain fails to load, the panel now says it could not check and offers Retry, instead of showing 'Scanning is allowed' or 'Nothing published'. The block button stays locked until the state is known.
- [Crosshair] **[FIXED]** **Attack surface banners clear themselves**
  Error and success messages on the attack surface page no longer pile up. Each new action clears the old messages, and they disappear on their own after a few seconds.
- [BellRing] **[FIXED]** **Notification bell reports a failed invite load**
  When the team invites could not be loaded, the bell now says so instead of showing an empty inbox, even if the other notifications loaded fine.
- [MessagesSquare] **[PERFORMANCE]** **Chat button no longer slows pages where it does not appear**
  The AI chat code is no longer downloaded on the docs, admin and live browser pages, where it never showed. Signed-out visitors get a plain chat button that loads the chat only when they use it.
- [Image] **[PERFORMANCE]** **Brand images are cached for a day**
  The favicon, app icons and extension screenshots are now cached by the browser for a day instead of being rechecked on every page view.
- [Database] **[SECURITY]** **Pages rendered on demand are no longer written to disk**
  Pages for unknown check and alternative names are kept in memory only, so made-up addresses cannot fill the server's disk.
- [MessageSquare] **[ACCESSIBILITY]** **Chat copy button is announced to screen readers**
  Copying a chat reply now tells screen reader users that it was copied, and the chat sign-in prompt uses the standard button.
- [BookOpen] **[ADDED]** **New docs page: How a scan is scored**
  Explains severity, the exploitable versus hardening split, the verdict, the 0 to 10 danger score, the letter grade and engine confidence, with the thresholds taken from the scanner and a worked example.
- [BookOpen] **[ADDED]** **New docs pages: What VulnRadar checks, Glossary and Getting help**
  Lists every check category with a count and a link, defines the terms the docs use, and explains when to use the contact form, when to open a ticket, the ticket statuses and how to report a bug.
- [LifeBuoy] **[CHANGED]** **Support ticket docs moved out of Triage**
  The support ticket sections now live on Getting help. Old Triage links to them forward to the new page. The ticket-sharing line now says the teammate sees the ticket in their ticket list, and the cap note says a resolved or closed ticket keeps its slot for a day.
- [Palette] **[FIXED]** **Light mode no longer flashes dark on page load**
  The script that applies your theme before the page paints was blocked by the site's own Content Security Policy, so on a light-mode system every page drew dark first and then switched. It now runs, and the console no longer logs a blocked script on every page.
- [Smartphone] **[FIXED]** **Scan result rows no longer overlap on a phone**
  On a scan result, the Page screenshot, DNS records and Open ports rows squeezed their title until it ran into the status beside it. The button now moves to its own line instead. In History, a phone shows the whole domain rather than cutting it off next to empty space.
- [Sparkles] **[API]** **API v4 scan results say how the scan ended**
  Every v4 scan result and finished status check now carries an outcome (complete, partial, blocked or unreachable) and, when it is not complete, a reason. A scan the site blocked with a bot challenge, or whose page could not be fetched, is never reported as complete, so a clean result there no longer reads as a clean site. A scan that has not finished has no outcome yet. v4 only.
- [Code] **[API]** **A closed scan resource in API v4**
  A v4 scan has one id, the public one, and carries only the fields clients read. Internal row numbers, the names of checks that failed on the server and raw save errors are not sent. History rows use camelCase, an unlimited quota reads null, creates answer 202 with a Location header, and every error has the same shape with a code. v4 only: v3 answers are unchanged.
- [FileText] **[API]** **v3 OpenAPI document frozen and marked deprecated**
  /api/v3/openapi.json now serves the v3 description as it stood at 4.0.0, with every operation marked deprecated except finding types and health, which keep working at their v3 addresses. It points clients at the server that served it first. A v4 description is served at /api/v4/openapi.json.
- [Lock] **[SECURITY]** **Two admin setup routes and two badge routes refuse signed-out requests earlier**
  The Stripe product and webhook setup actions, and the badge list and badge site routes, now answer a signed-out request with a 401 before any handler runs. They had been let through only by over-broad public prefixes, and each handler already refused the request.
- [List] **[API]** **Bulk scan rows say why they were refused**
  Each refused row of a bulk scan now carries a code beside its message: BLOCKED for a target that may not be scanned, TARGET_RATE_LIMIT for the per-site limit, which clears on its own, and DAILY_LIMIT or API_QUOTA_EXCEEDED for a spent quota. A client no longer has to match the sentence to know whether to retry. Additive; the message is unchanged.
- [ShieldCheck] **[SECURITY]** **A failed scan save no longer reports the database's error**
  When an authenticated scan could not be saved, the answer said so with the database's own error message, which can name internal tables. It now says the scan could not be saved in a fixed sentence, and the details stay in the server log.
- [Bot] **[FIXED]** **AI verification no longer judges findings against a block page**
  When the verification request to your site is answered with a bot challenge, a 403 or another refusal, or an error, the affected findings are now left uncertain and no AI call is made, instead of being cleared by the headers on the block page. Nothing is written to Mark this result for those findings.
- [Bot] **[IMPROVED]** **AI verification sees what the scan saw**
  Verification now sends the same User-Agent as the page fetch, so one rule on the VulnRadar/1.0 token covers both. It also compares against the response headers the scan itself received, checks each crawled page against its own response, and gives DNS and email findings the actual DNS records for the name.
- [Bot] **[IMPROVED]** **AI verdict reasons are kept**
  The AI's reason and the status of its probe are stored with the suggestion it writes to Mark this result, so a later reviewer can see why a finding was marked.
- [Filter] **[ENGINE]** **Fewer false alarms from the code checks**
  The innerHTML and setAttribute checks now report a write only when its value comes from the URL, storage or a message, or when it sits in the site's own script. Vendor libraries and a link rebuilt from its own address are left alone, and both checks are now low severity. The check for a script that writes a session cookie with document.cookie is renamed Session cookie written by JavaScript and drops from medium to low, because the risk it describes needs a cross-site scripting bug on the page first.
- [Crosshair] **[ENGINE]** **Weak randomness check finds the real cases**
  The check for Math.random, MD5 and SHA-1 used on secrets now looks 80 characters around the call. It catches a token built from Math.random and no longer fires on an unrelated word later on the same minified line.
- [Target] **[ENGINE]** **window.open check reads each call**
  A page-wide rel=noopener no longer hides an unsafe window.open. Each call is checked on its own, and blank windows, same-site targets, noopener features and a cleared opener are not reported. Severity is now low.
- [Filter] **[FIXED]** **Secure-flag check ignores non-session cookies**
  The missing Secure flag check now looks only at session-like cookies and judges each document.cookie write on its own, so a locale or consent cookie is no longer reported.
- [ShieldQuestion] **[FIXED]** **security.txt detection ignores single-page-app shells**
  A site that answers every URL with its HTML app shell is no longer treated as having a security.txt file. It is now reported as missing, and no longer gets a bogus 'no Expires field' finding against HTML.
- [Gauge] **[CHANGED]** **Calmer severities for robots.txt, web.config, CAA, TRACE and MX**
  A robots.txt that only lists places is info, and low when it names backups, dumps, databases or secrets. A readable web.config is high only when it holds credentials or keys, and low when it only holds rewrite rules. A missing CAA record and an enabled TRACE method are low, and a missing MX record is info.
- [Lock] **[ENGINE]** **Plain-HTTP upgrade check follows the redirect chain and reads HSTS**
  A site that sends http://example.com to http://www.example.com and then to https is no longer reported as not upgrading to HTTPS. When the HTTPS site sends HSTS for a year or more, the remaining finding drops from medium to low.
- [Layers] **[ENGINE]** **Framing-rule contradiction is no longer rated high**
  The check that compares X-Frame-Options with CSP frame-ancestors now reports a note (info) when frame-ancestors lists named https partner origins, and low severity when it uses a wildcard, bare scheme or http origin. It used to report high for deliberate partner allow-lists.
- [Zap] **[PERFORMANCE]** **Faster markup checks on large pages**
  The checks that look at HTML tags now index a page once instead of re-reading the whole page for each check, which cuts that part of a scan of a 1 MB page by roughly eight times. Findings are unchanged.
- [Search] **[IMPROVED]** **Assistant knowledge search ranks the right page**
  The assistant's search over the docs, features, changelog and legal pages now ranks a page that is about your question above pages that only mention it. A general question like how to self host no longer returns release notes first, and a heading with nothing under it no longer shows up as a result. On a fixed set of 30 questions the right page is in the first three results for 27 of 30 when asked in your own words, and for 30 of 30 when the assistant writes the keywords.
- [Search] **[FIXED]** **Assistant finds one-off facts in long docs sections**
  The search index now keeps twice as many of each section's most frequent words, plus the words in it that few other sections use, so a fact stated once in a long section, such as hosting on a Pterodactyl panel, can be found by searching for it. The index grows to about 780 KB.
- [BookOpen] **[ENGINE]** **Knowledge index refuses ambiguous headings**
  The knowledge index that backs the assistant now fails to build when two sections would share one address, instead of silently renumbering one. Two routes with the same title (the home page and /landing) now get distinct headings in the generated features knowledge.
- [Eye] **[SECURITY]** **Server Version No Longer Public**
  The version check now shows the engine version, the exact app version and whether this server is behind the latest release only to signed-in staff. Everyone else gets the same fields without them: current is only the release line and engine is empty. Both fields stay for 4.0 and are planned for removal in 4.1. The release number itself is not hidden: page footers and the health probe still print it, as they did before.
- [Network] **[API]** **API and Client Versions Endpoint**
  New public GET /api/health tells clients which API versions this server answers, which one is retiring and on what date, and which CLI, extension and Python SDK releases are current. It never reports the server's own versions, and it is rate limited per address.
- [Package] **[ENGINE]** **Software Inventory Recognizes Panels and Frameworks**
  The software inventory now reads each response against the new fingerprint tables, so it lists Laravel, Livewire, Statamic, billing and hosting panels such as Paymenter, Pterodactyl, FOSSBilling, Blesta, DirectAdmin and cPanel, Moodle, Redmine, Rails and Phusion Passenger. Each row carries a confidence, a less certain one is marked likely, and the panel has labels for the new control panel, e-commerce and web app categories.
- [Package] **[FIXED]** **Fewer False CVE Matches From Software Versions**
  Only a confident detection with an exact version is checked for known CVEs, so a major-only version such as Drupal 10 is listed but no longer matched against every advisory for that major version. A banner from a distro package such as Apache on Ubuntu has its CVE finding capped at medium.
- [FileText] **[CHANGED]** **Third-Party Notice for Fingerprint Rules**
  The third-party notices now credit the webappanalyzer data set under GPL-3.0 and list each technology whose detection rules were adapted from it.
- [FileText] **[FIXED]** **Audit Log Writes Never Break the Action They Record**
  If writing an audit row fails after the action has already happened, the action is still reported as done. Before this, accepting a staff invite or signing in with staff SSO could show an error even though it had worked. The failure is now counted and logged instead.
- [Users] **[ADMIN]** **Team Actions Are Filed as the Member's Own**
  Renaming, deleting or transferring a team, managing its invites and members, and running an authenticated scan are now recorded as the account's own actions, not as staff actions. The Subscriptions filter in the audit log is now called Billing.
- [ShieldCheck] **[SECURITY]** **Audit Details Are Cleaned Before They Are Stored**
  Before anything reaches the audit log, the extra detail on each entry is checked: undeclared fields are dropped, and secrets, tokens, email addresses and full URLs are removed or shortened to the host.
- [Server] **[SELFHOST]** **Warning When the Server Is Not Started Through server.mjs**
  A self-hosted install started with next start instead of npm start now logs one warning at startup. In that setup a client can choose the IP address that rate limits and audit entries record. The warning says to start the app with npm start or node server.mjs.
- [CreditCard] **[CHANGED]** **Payment Records Kept After Account Deletion**
  Deleting an account no longer erases its payment history from the revenue figures. A record of each paid invoice and credit pack purchase is kept for accounting with no name, email or link to the account, your data export now lists it, and the privacy policy and account security docs say so.
- [Database] **[ADMIN]** **Billing Ledger of Payments**
  Billing now keeps its own append-only ledger of money events. Each paid invoice and credit pack purchase is recorded as Stripe reports it, and past paid invoices are copied in on startup. A daily revenue snapshot and each subscription's billed amount are stored as well.
- [Layout] **[ADMIN]** **Admin Tabs Open Without Waiting on the User List**
  The Revenue tab, the audit log and every other admin tab other than Users now render as soon as you are signed in, instead of waiting for the user list to load first. The user counters and badge list load only when you need them.
- [AlertTriangle] **[ADMIN]** **Failed Loads No Longer Look Empty in the Admin**
  Error Logs, Email Logs and the Audit Log now say the request failed and offer Try again, instead of showing their empty-list message. A failed refresh of the user list shows a notice and keeps the rows, rather than replacing the whole admin with an error page.
- [Link2] **[IMPROVED]** **Admin Links Switch Tabs Without a Reload**
  Links to a user from the audit log, security alerts and support inbox open in place, and still open in a new tab with ctrl or cmd click.
- [KeyRound] **[FIXED]** **Expired Email Confirmation Asks for a New Code**
  For accounts with no password, when the emailed confirmation for an admin action runs out, the dialog goes back to asking for a new code instead of staying on Confirmed.
- [Settings] **[ADMIN]** **Admin Settings Help Behind Hints**
  Long explanations in Admin Settings now sit behind an info icon next to each setting's name instead of printing under every row. Short help, the incident switches on the Operations tab and every on/off switch still show on the page, and the Database Cleanup description moved into its header hint.
- [Layout] **[IMPROVED]** **Profile Settings Explanations Are Now Info Hints**
  Longer explanations on the profile tabs (language, product tour, public scan defaults, posture digest, repo access, Discord, recurring scans, webhooks, legacy API keys) moved behind a small info button next to each heading, so they are reachable by touch and keyboard. The line that has to be read stays on screen.
- [Tag] **[ACCESSIBILITY]** **Row Explanations Readable on Touch and With a Screen Reader**
  The Public pill on shared scans and the automatic tag chips now explain themselves in a tappable hint instead of a hover-only tooltip. Automatic tags are announced as automatic to screen readers, and private hosts on the assets list say that they open History.
- [Code] **[API]** **API v4 Is Live**
  API v4 now answers at /api/v4: one hex scan id, one error envelope with a code, camelCase keys, 202 on scan creation with a Location header, null for unlimited quotas, and a closed Scan resource. /api/version reports v4 as current and v3 and v4 as supported. v3 keeps answering exactly as before through its aliases.
- [CircleSlash] **[BREAKING]** **v4 Refuses Old Numeric Scan Ids**
  In API v4 a scan id in the path must be the 32 character hex id; the old number gets a 400 INVALID_ID that points at the migration guide. v4 only: v3 still accepts the number.
- [Layers] **[API]** **v4 Bulk Scans Report Every Entry**
  In API v4 a bulk scan returns one row per submitted entry: an entry that is not a scannable URL comes back as a failed row with code INVALID_REQUEST instead of being dropped. A batch with no scannable entry at all is still refused with a 400. v4 only: v3 is unchanged.
- [ShieldCheck] **[BREAKING]** **v4 Verify-Batch Checks Each Finding**
  In API v4, POST /scan/verify-batch refuses a finding that is not an object with a non-empty id of at most 200 characters and text title, category, severity and evidence, with a 400 that names the element. v4 only: v3 still hands such a finding back unverified.
- [Mail] **[ENGINE]** **DKIM Retired Keys No Longer Double-Reported**
  A DKIM selector retired with an empty public key is no longer also reported as being in testing mode. The revoked-key finding appears only when no other selector we probed has a live key, and is now informational, with a note that an empty key is the correct way to retire a selector.
- [MailOpen] **[ENGINE]** **DMARC Report Addresses on the Parent Domain Are Not External**
  A DMARC record on a subdomain that sends reports to an address on its own organizational domain no longer triggers the unauthorized external destination finding. The comparison now uses the organizational domain rather than the exact host name.
- [FileSpreadsheet] **[SECURITY]** **Audit Export Takes Filters and Asks Before Exporting Everything**
  The audit log export takes the same filters as the log and exports the whole log only when asked for it by name, and the Export menu sends the filters on screen, asking for the whole log only when none are set. The new details column is escaped like every other cell so it cannot run as a spreadsheet formula, and an export that hits the row limit ends with a note saying it was cut.
- [Filter] **[ADMIN]** **Audit Log Reads by Actor, Area, Severity and Person**
  The audit log can now be read filtered by who acted (staff, users, the system or an integration), area, severity, a single event, a person on either side of an entry, a request id and an IP address, and a single entry can be read on its own. A search looks back 30 days unless a wider range is given, and a page past the first 10,000 rows asks you to narrow the filters or export instead.
- [BarChart3] **[FIXED]** **Audit Tiles Count Only Their Own Kind**
  The audit log's summary tiles and the staff directory count staff actions separately from system and integration events, so automated activity is never shown as something a staff member did.
- [FileDown] **[FIXED]** **Data Export Leaves Platform Events Out of Staff Actions**
  The list of actions taken on your account in your data export no longer includes automated platform events such as billing and system jobs.
- [Activity] **[ADMIN]** **Audit Log Shows System and Integration Events**
  Audit rows no longer assume a staff member did everything. System, integration and user events get their own glyph, an area tag and a severity rail, and a row whose staff account was deleted shows as Former staff member, with no address, instead of breaking the page.
- [Eye] **[ADMIN]** **Audit Entry Drawer**
  Clicking an audit row opens a side panel (a bottom sheet on a phone) with the time in local and UTC, who acted, what it acted on, the IP and the request id with a link to that request's error logs, a before and after for settings changes, and the raw metadata. Previous and Next step through the page, and Copy link gives an address that reopens the entry while it is on the log's first page.
- [RefreshCw] **[ADMIN]** **Audit Log Failure and Account History**
  A failed audit load shows an error with a retry instead of an empty log. Account history on a user now lists system, billing and account events as well as staff actions, and links to the audit log filtered to everything involving that account.
- [ServerCrash] **[FIXED]** **Audit Page No Longer Crashes on Rows With No Staff Member**
  An audit entry written by the system, or whose staff account was later deleted, no longer takes the whole admin panel to its error page.
- [Database] **[ADMIN]** **Revenue Ledger Records Every Money Event**
  Each Stripe event now leaves an anonymised record: a subscription starting, changing price or ending, with the change it made to monthly revenue, every failed renewal attempt with its retry date, refunds including partial ones, and disputes opening and closing. A cancellation Stripe reports twice is counted once.
- [AlertTriangle] **[ADMIN]** **Disputes Alert an Admin**
  When a customer disputes a payment, admins get an alert with the amount, the reason and the date a response is due, instead of only a server log line.
- [CreditCard] **[FIXED]** **Subscriptions Store What Stripe Bills**
  Subscription events now save the billed amount, the renewal date and any pending cancellation on the account, so revenue figures use the real price rather than the current catalog price.
- [BarChart3] **[ADMIN]** **Revenue Figures Follow Stripe**
  The admin Revenue data now counts monthly recurring revenue at the amount Stripe actually bills, leaves trials out, and lists who is in dunning against the cancel-after-two-failures rule, open disputes, payments that matched no account, upcoming renewals, recent payments and a 30-day movement breakdown.
- [Gauge] **[ADMIN]** **Payments on the Admin Overview**
  The admin Overview has a Payments row for anyone who can open Revenue. It turns red when a cancellation for non-payment did not happen, a dispute needs a response within three days, or a payment matched no account, and the Revenue tab shows the same status dot.
- [Layout] **[ADMIN]** **Revenue Page Rebuilt**
  The admin Revenue page now shows MRR, subscribers, revenue at risk, revenue leaving and net revenue for 30 days. It adds a needs-attention list with failed-payment retry status, an MRR and cash chart, recent payments, upcoming renewals and a plan mix split into Stripe, comped, gifted and free. Payments from deleted accounts stay in the totals and are shown as Deleted account.
- [BookOpen] **[IMPROVED]** **Revenue Help Moved Into Hints**
  The long explanations on the Revenue page are now info hints next to the number they describe. A failed load shows an error with a Retry button instead of saying no account is past due.
- [Key] **[ADDED]** **The Assistant Can Look Up Your API Keys and Domains**
  Vera can now list your API keys (name, prefix, scopes, last use, never the secret) and your domains, including which ones unlock active probes and port scans. When asked about your account she reports your plan's limits, price and how many keys you have left.
- [ShieldAlert] **[SECURITY]** **Scanned Content Is Marked as Data Before the Assistant Reads It**
  Text a scanned site or a teammate wrote, such as evidence, finding titles built from banners or DNS records, and shared scan URLs, now reaches the assistant with hidden and direction-changing characters removed, length-capped and clearly labelled as data, so a page cannot pass itself off as instructions.
- [UserCog] **[SECURITY]** **No Account Lookups During Staff Impersonation**
  While a staff member is signed in as a user, the assistant answers from the docs and does not look up that account's scans, plan, keys or domains, so none of it is sent to the AI provider.
- [Timer] **[FIXED]** **Chat Replies Have a Lookup Budget**
  One assistant reply now makes at most eight lookups, three at a time, and always ends with a written answer instead of stopping after its last lookup with nothing to show.
- [Bot] **[IMPROVED]** **Assistant Recovers From Providers That Reject Tool Steps**
  If an AI provider rejects a later step of a reply, or the model writes a tool call out as text, the assistant now answers that message without tools instead of showing an error. Tools are switched off for that model only after two different people hit the same failure.
- [List] **[ADMIN]** **Tool Call Outcomes in Admin AI Chats**
  Each reply in Admin, AI Chats now lists every lookup the assistant made with how it ended: found, not found, over budget, bad input or failed.
- [Crown] **[IMPROVED]** **Assistant Answers Plan Questions From Live Settings**
  The support assistant now looks up plan prices and limits from the settings this deployment actually enforces, instead of a copy baked into its instructions. After an admin changes a limit it quotes the new number, and it says so plainly when billing is off.
- [Search] **[FIXED]** **Assistant Looks Up Scanner and Scan-Result Facts on Demand**
  Scanner categories and check counts, what the safety rating, danger score, site grade and SSL grade mean, active probes, self-hosting guardrails and who makes VulnRadar are now fetched when a question needs them. The numbers come from the scanner itself, which fixes an old answer that named one exploitable high as the unsafe bar when two are needed and called CSV export browser-only.
- [Settings] **[ADMIN]** **Admin Panel Explanations Behind Info Hints**
  The engine feedback, blocked data, backups, email log, promoted rules, access rules, support inbox, contact form and notifications panels keep one live line visible and put the background text behind an info icon beside the heading or label.
- [Smartphone] **[ACCESSIBILITY]** **Scan Form Explanations on Phones**
  The one-line notes under the scan mode, keep-private, screenshot and port-scan options were hidden on narrow screens. Each now has an info button that opens the same text.
- [Gauge] **[IMPROVED]** **Grade Explainers and Inventory Notes in Hints**
  The site grade and SSL grade explainers now use the shared info button, which meets contrast requirements in the light theme. The software inventory caveat and the sign-in handling details moved behind info buttons, and the 'Used once, never saved' promise stays visible.
- [Tag] **[ACCESSIBILITY]** **Readable Report Chips on Phones**
  Severity labels, category and tag chips, stat captions and the subdomain and port panels on scan reports now use 11px type instead of 10px.
- [Link2] **[IMPROVED]** **Long URLs and Subdomains Wrap on Phones**
  Crawled page paths, subdomain names and the scanned URL in a report heading wrap on a phone instead of being cut off, and still truncate on larger screens.
- [Target] **[ACCESSIBILITY]** **Larger Tap Targets in the Footer and Sign-In Screens**
  Footer links, the sign-in and sign-up links, the terms dialog links and the maintenance page links now have a tap area of at least 24 pixels, so they are easier to hit on a phone.
- [Smartphone] **[FIXED]** **Sign-Up Fits 320px Phones**
  The sign-up verification widget switches to its compact size on very narrow screens, so the form no longer loses its right edge.
- [Menu] **[FIXED]** **Long Dropdown Menus Scroll**
  Dropdown menus now stop at the available screen height and scroll, so a long menu is no longer cut off on a short landscape phone.
- [Keyboard] **[ACCESSIBILITY]** **Phone Focus No Longer Zooms the Page**
  On iPhone and iPad, tapping the check search, the demo URL field, the API playground key and body fields, and the team assignment and invite role selects no longer zooms the page.
- [FileText] **[IMPROVED]** **Docs Show the Right API Paths**
  Every path in the guides, samples and setup commands now follows the API version the server advertises, so a copied command calls the route that is current. Routes that only the web app uses are labelled internal and unsupported.
- [BookOpen] **[CHANGED]** **Guides Point to the App, Not to Internal Routes**
  The webhooks, teams, scheduled scans, triage, GitHub and AI guides no longer tabulate session-only endpoints. They say to manage these in the app and that there is no public API for them yet.
- [Network] **[ADDED]** **Architecture and Contributor Docs Cover the New API Layout**
  The architecture page now explains the four URL spaces, the order the middleware decides in, the version marker header and the URLs that never change. The contributing guide has a checklist for adding a route.
- [ServerCog] **[SELFHOST]** **Retiring API v3 on a Self-Hosted Instance**
  The configuration and self-hosting pages document the API_V3_SUNSET_ENFORCE switch. It is opt-in: without it v3 keeps answering after the sunset date. The troubleshooting table of scanner User-Agents also lists the AI verification probe.
- [FileText] **[IMPROVED]** **Docs Follow the 4.0 API Layout**
  The README, contributor guide, scripts guide, self-hardening checklist and .env.example now describe the v4 API, the internal routes and the permanent v3 addresses. The checklist says to write firewall and rate-limit rules against /api/* rather than a version prefix, and lists the security controls added in 4.0.0.
- [Container] **[SELFHOST]** **PORT Comment Matches How the Server Starts**
  The environment template now says npm start runs server.mjs, which reads PORT from the process environment before .env is loaded, so a PORT set only in .env is read too late.
- [Gauge] **[ADMIN]** **API Version Report for Admins**
  A new Admin > API Versions page lists every live API key with the API version and client it last called with, its owner and when it was last used. Keys still calling v3 come first, and the page can filter to keys whose last call was v3 or that sent no client name.
- [Mail] **[API]** **API v3 Sunset Notice**
  Admins can email API key owners about the retirement of API v3: a notice on release day to owners of keys used in the last 90 days, then three reminders to owners whose keys still call v3. Each stage goes out only when an admin confirms it, and the same stage cannot go out twice in a week, even when two admins send it at once. It respects the API key activity email preference and is recorded in the audit log. This supports the v3 deprecation.
- [AlertTriangle] **[FIXED]** **Demo Limit Message States the Real Free-Plan Cap**
  When the anonymous demo runs out of scans, the message now names how many scans a day a free account gets instead of promising unlimited scans. It reads the billing settings the deployment is running with, so it quotes the free limit an admin set and leaves that line out when billing is turned off.
- [CircleSlash] **[IMPROVED]** **Demo Errors Say What Actually Happened**
  The demo page now tells a spent limit, a mistyped address and an unreachable scanner apart. Each gets its own heading and button, and the old Run scan again button is now Back to the form, Edit the address or Try again as fits.
- [Zap] **[PERFORMANCE]** **Lighter Check Pages**
  Check pages no longer load the whole documentation toolkit just to show a code sample, and the checks index, check, category and comparison pages no longer read request headers to render.
- [Layout] **[IMPROVED]** **Cards, Headings and Notices Share One Set of Rules**
  Cards are now the same panel shape and tone everywhere, pricing, landing and host report headings use the three documented sizes, and the offline and terms notices use the shared alert box.
- [ShieldCheck] **[FIXED]** **Security Page Uses One Response Time**
  The security page now reads its acknowledgement window from the same value as the contact form and the confirmation email, and its links are underlined with a proper tap target.
- [Wrench] **[ACCESSIBILITY]** **Maintenance Page and 500 Page Polish**
  The maintenance page no longer separates its links with a middle dot, and the Copy button on the error page announces to screen readers that the error ID was copied.
- [BookOpen] **[ADDED]** **Run Your First Scan**
  A new quickstart takes you from a URL to your top finding in the browser or with the API, shows the real create and poll responses, and links the three likeliest ways a first scan goes wrong.
- [Bell] **[ADDED]** **Alerts Guide**
  A new guide covers sending scan alerts to Discord and Slack in four steps, to your own endpoint, and by email. It says which events each destination starts with, and the Discord and Slack steps no longer sit inside the webhooks reference.
- [BookOpen] **[IMPROVED]** **Scanning Guide: Bulk, robots.txt and What the Scanner Sends**
  The scanning guide now owns bulk scanning and the robots.txt rule, and says what the scanner sends and refuses, including private addresses, redirects, domain blocks and active probes on unverified domains. It also says that a signed-in scan is private unless you make that one scan public.
- [BookOpen] **[IMPROVED]** **Guides Rewritten: Triage, Teams, Scheduled Scans, Sharing**
  These four guides now start with the steps and the real button names, with a limits table each. They correct the old claims about how compare matches scans, about scheduled runs following your account default (they are private unless the schedule is set to public) and about which skipped runs send an email, and add a transfer ownership section to Teams. Compare moved from Sharing to Triage.
- [BookOpen] **[FIXED]** **Docs Steps Name Every Screen in the Assistant's Answers**
  The support assistant's copy of the guides left a blank where a step named the Scanner, Teams, Repos, Compare, Shared, Badge or History page, so an answer could read "Signed in, it is ." Those steps now name the page.
- [Flag] **[ADMIN]** **Hide or Downgrade a Noisy Check From the Admin Panel**
  Admins can now hide a scanner check, or show its findings as info, for everyone on the instance until a date they choose. Only admin and super admin accounts can set or clear one; other staff see it read-only. Each override needs a reason and ends within 90 days, and nothing sets one automatically. Every change asks for confirmation and is written to the audit log.
- [ScanSearch] **[ENGINE]** **Check Overrides Apply on the Next Scan**
  A hidden check's findings are left out of new scans of every kind (single page, each page of a crawl, signed-in scans, the demo and GitHub repository scans), and an info override lowers them to info severity. Scans already stored keep what they found. Each scan records the overrides it ran under, so when one starts or ends, the comparison with the previous scan, the regression email and the scan.regressed webhook treat that check as unchanged instead of reporting its findings as new, escalated or fixed.
- [BookOpen] **[ADDED]** **New Developer Guides: API Quickstart, Fail a Build on Findings, Building an SDK**
  Three new documentation pages take you from an API key to a working script, a failing CI build on critical or high findings over your limit, and a client library. The CI guide covers GitHub Actions, GitLab and any other CI, with SARIF upload, exit codes and the incomplete-scan options. These pages describe the v4 API.
- [Webhook] **[CHANGED]** **Discord and Slack Setup Moved to the Alerts Guide**
  Discord and Slack setup moved from the webhooks page to the Alerts guide, and the old Discord and Slack section link forwards there. The page's management section is now one sentence, team visibility rules sit under Security, and what fires sits under Events.
- [Code] **[CHANGED]** **CLI Page Points to the New CI Guide**
  The CLI page's CI section is now a short pointer to the Fail a build on findings guide, which holds the workflow examples.
- [BookOpen] **[CHANGED]** **Self-Hosting Split Into Install, Production and Upgrades**
  The self-hosting guide was one very long page. It is now three: a short install guide for the prebuilt image or your own build, a Going to production page for TLS, email, Stripe, AI providers, a Node host and a hardening checklist, and a Backups, upgrades and rollback page. The setup guide now redirects to the install guide.
- [BookOpen] **[ADDED]** **Contributing Guide**
  The setup guide's local path and the developer page's contributor half are now one page, Contributing: a numbered run-from-source sequence with a throwaway database, every npm script, the two test tiers, the checks to run before you push and the CI jobs. The old developer documentation address redirects to it.
- [RefreshCw] **[SELFHOST]** **Upgrade Notes For 4.0.0 In The Docs**
  The upgrade steps now say to take a backup first and why: API keys, webhook addresses and secret settings change in a way 3.9.1 cannot read, so rolling back means restoring the backup taken just before the upgrade, and everyone is signed out once. A backup made by 4.0.0 needs only its file and the key, and only older backups still need their .json sidecar.
- [Filter] **[IMPROVED]** **Configuration Settings Filter**
  The settings tables on the configuration page have a filter box that searches by key, label and help text, and each settings group is collapsible with its own link in the contents. The self-hosting checklist that lived on that page is gone: the hardening checklist is on Going to production.
- [BookOpen] **[IMPROVED]** **Guides Rewritten: Reports, GitHub, AI, Extension, Account and Billing**
  These six guides now open with the steps in the app and show plan limits and credit names straight from the product so they cannot go stale. The account page is now called Account and sign-in and starts with verifying your email, changing your password and resetting a forgotten one, and its account deletion section warns that a team you own with other members must be transferred or deleted first.
- [ScanSearch] **[CHANGED]** **Dashboard Scans Run on API v4**
  The dashboard now starts, follows, cancels and verifies scans, and makes its status, crawl, discover, demo scan, history and finding-type calls, through API v4, so they keep working after the v3 Sunset. It reads errors by code: a scan that fails to start, a daily limit, a blocked target and a failed login each get their own screen. Internal per-id paths for keys, webhooks, domains, teams, notifications, ticket translation and shared reports are built in one place that encodes the id. This is a v4-only change to the dashboard's own requests.
- [Lock] **[IMPROVED]** **Session Expiry Message**
  When your session ends, a failed request from the scan actions menu, the GitHub issue dialog, the notification center or the admin heartbeat now says 'Your session expired. Sign in again.' instead of the bare word Unauthorized, and the GitHub issue dialogs and the scan actions menu's GitHub form add a Sign in link that brings you back to the page. Other screens still show the server's own error text.
- [Link2] **[CHANGED]** **History Opens Scans Through the v4 API**
  The History page, compare, repo timelines and share lists now read the v4 scan format and address scans by their public id. Old bookmarks such as /history?scan=456 and /compare?a=456&b=789 still open: the numeric id is looked up for the signed-in owner or team member, and the address bar changes to the public id. Someone else's scan shows the same not-found message as a deleted one. This is a v4-only change to how the web app calls the API; v3 is unchanged.
- [Share2] **[SECURITY]** **Share Links No Longer Expose the Numeric Scan Id**
  The data behind a shared report used to include the scan's sequential database id. It now carries only the opaque public id, so a share link cannot be used to guess neighbouring scan numbers.
- [Tag] **[ADMIN]** **Admin Tag Candidate Links Open the Scan Inspector**
  The example scans listed under AI tag candidates in the admin engine feedback panel now open the staff scan inspector instead of a raw API response.
- [FileText] **[API]** **API v4 OpenAPI Document**
  /api/v4/openapi.json now describes the v4 contract itself: string scan ids, camelCase bodies, 202 on scan creation, the error envelope with its codes, rate-limit and Retry-After headers, and every operation's key scope. It is versioned by the contract revision, 4.0.0, and lists the two health URLs that stay outside /api/v4. v4 only; the v3 document is frozen and unchanged.
- [Key] **[FIXED]** **Identity Check Survives a Slow Quota Read**
  GET /auth/me with an API key now answers with the account and the key, leaving out the quota, when the quota figures cannot be read, instead of failing with a server error. The browser extension and the CLI run this check first, so a working key no longer looks broken. Applies to v3 and v4.
- [KeyRound] **[API]** **A Failed Login Is Reported as AUTH_FAILED**
  An authenticated scan or an authenticated crawl whose login fails now names the AUTH_FAILED code, as crawl discovery already did, instead of the generic INVALID_REQUEST in v4. v3 answers gain the same statusCode field and are otherwise unchanged.
- [GitMerge] **[API]** **Scan Gate Action Reads API v4**
  The GitHub Action now defaults to the v4 API and understands both v4 and v3 replies, so a self-hosted server on either version works. It tells the server which release is calling and warns in the log when the API version it calls is deprecated.
- [GitMerge] **[API]** **GitLab Template Tolerates v4**
  The GitLab CI template reads both v4 and v3 scan replies, identifies itself to the server and logs a line when the API version is deprecated. Its default base stays on v3 for now, since each instance serves the template that matches its own version.
- [FileSearch] **[FIXED]** **SARIF Report Matches the Gate**
  When the Action counts findings you marked as false positives, the SARIF report it downloads now includes them too, so the Security tab no longer shows fewer findings than the gate judged.
- [BookOpen] **[CLI]** **CLI Page Matches CLI 0.3.0**
  The CLI documentation shows a v4 scan id in its example, names the right scan endpoint and explains how to point the CLI at a self-hosted server older than 4.0.
- [Trash2] **[REMOVED]** **Duplicate Checks Retired Into the Ones That Cover Them**
  Ten older checks that restated findings other checks already report no longer run, and each one's page now redirects to the check that covers it: code-clickjack-x-frame-options to clickjack-missing, mixed-content to page-mixed-content-active, image-protocol-relative to page-mixed-content-passive, cors-reflected-origin-no-vary to vary-origin-missing-cors, target-blank-no-noopener to page-anchor-target-blank-no-noopener, open-redirect to page-open-redirect-param-shape, sri-missing, third-party-script-no-sri and supply-chain-sri-external-script to page-script-missing-sri, and sri-stylesheet-missing to page-stylesheet-missing-sri. Old scans that carry these ids still show their stored text.
- [Package] **[CHANGED]** **One Subresource Integrity Finding for Scripts**
  A script loaded from a library CDN at an exact version without an integrity hash is now reported at medium, any other third-party script at low (a host with cdn in its name no longer counts as a library CDN), and the finding names the script URLs (three, then a count of the rest). Stylesheets have their own finding, so one gap is one finding.
- [ShieldAlert] **[FIXED]** **Passive Mixed Content No Longer Reported as High**
  Images and media loaded over HTTP on an HTTPS page are no longer rated high by the old regex check. The page checks read real tags, so a URL that only appears inside a script string or a protocol-relative image on an HTTPS page does not count.
- [Gauge] **[ENGINE]** **Login Rate Limit Hint Demoted**
  The check that looks for a login handler in a page's own script with no rate limiting mentioned is now low severity, reads only the site's own script (not vendor bundles or prose), and defers to the response-based rate limiting finding when both appear.
- [ShieldCheck] **[ENGINE]** **Safety Rating No Longer Depends on Finding Titles**
  The safe, caution and unsafe rating and the danger score now classify each finding by its check, not by matching words in its title. Three high-severity findings about JavaScript libraries with known vulnerabilities used to rate Safe with a danger score of 0 because the title happened to contain the words Outdated JavaScript. They now rate Unsafe, and a critical document.write injection no longer hides behind its title either. A check that is not classified counts by its severity in the danger score as it already did in the rating, so some existing ratings and danger scores will change. A stored finding from a check this release retired counts as the check that now covers it, so an old scan of a page and a new one rate the same.
- [Package] **[ENGINE]** **More Client-Side Libraries Checked for Known Vulnerabilities**
  The scanner now recognises AngularJS, CKEditor 4, Select2, DataTables, Swiper, Chart.js, Highcharts, the Socket.IO client, Video.js and Quill from their script URLs, so an outdated copy of any of them is looked up against published advisories. Add-on packages, wrappers and other major versions with similar names are not mistaken for them.
- [Package] **[FIXED]** **Wrapper Packages No Longer Read as React, Vue or GSAP**
  A script such as swiper-react or a Vue-named add-on is no longer reported as React or Vue at the add-on's version number.
- [Filter] **[ADMIN]** **Audit Log Filters and Shareable Views**
  The audit log can be filtered by who acted, area, severity, event, person, request id, IP and date range, with removable filter chips. The filters live in the address bar, so a filtered view can be shared as a link. On a phone there is one search field and a Filters button that opens a sheet with an Apply button.
- [FileDown] **[IMPROVED]** **Audit Log Export Follows the Filters**
  The Export menu offers CSV and JSON of the rows matching the current filters, with the row count, and a separate choice for the whole log.
- [CreditCard] **[ADMIN]** **Plan Edits on Paying Accounts Are Refused**
  Staff can no longer change the plan of an account that Stripe is billing. The admin panel disables the plan picker for these accounts and explains why. The internal admin API answers with a conflict that points to changing the plan in Stripe, cancelling first, or gifting a plan instead. Accounts with no live subscription can still be edited as before.
- [Users] **[ADMIN]** **Billing Filter and Status Chips in Users**
  The Users list can be filtered by billing state: paying through Stripe, past due, leaving at the end of the period, or on a paid plan that nothing is billing. Past-due and leaving accounts get a small chip next to their plan.
- [CreditCard] **[ADMIN]** **Billing Card on Each Account**
  Staff who can see the Revenue page now get a Billing card on each account. It shows the subscription status, the amount billed per interval, the renewal or end date, a link to the customer in Stripe, any failed renewal under the two-strike rule, and the last five payments.
- [Bot] **[IMPROVED]** **Check Knowledge Removed From the Chat Index**
  The assistant now looks checks up through its check search and lookup tools instead of a roughly 1 MB generated markdown copy, so the knowledge index is smaller. Asking for a check by its full id now finds it even when the id is very long, where the search used to fall back to a list sorted by severity.
- [Container] **[SELFHOST]** **Smaller Docker Image**
  The Docker image no longer carries the glibc builds of its native packages, which Alpine cannot load. That takes about 160 MB off every image, and CI now fails if one comes back.
- [ShieldCheck] **[API]** **API v3 Addresses Checked Against the Real Image**
  Every build now boots the real image and checks the API v3 addresses, the permanent URLs and API v4 through it. Before a release, a replay against 3.9.1 checks that clients written for 3.9.1 keep working through the v3 addresses. The v3 addresses are deprecated and keep answering for six months after 4.0.0.
- [Shield] **[SECURITY]** **Made-Up Check Pages Are Never Cached**
  A check, category or comparison page that does not exist answers a 404 that no cache may keep, in every language, and CI now proves that hundreds of them write nothing to the server's disk.
- [Globe] **[ENGINE]** **Registrable Domain From the Public Suffix List**
  The domain a site belongs to is now worked out from the ICANN Public Suffix List instead of a short built-in table. Per-target scan limits, subdomain discovery and the mail-domain fallback no longer treat every site under a suffix such as nat.tn, org.in or com.tr as one shared domain.
- [FileText] **[FIXED]** **Staff Audit Entries Survive Account Deletion**
  Deleting a staff account no longer deletes the audit entries it wrote. They stay in the log and show the author as Former staff member, with no name, address or id.
- [Timer] **[ADMIN]** **Retention for System Events**
  Routine system, user and integration events in the audit log are now removed after a configurable number of days, 90 by default. Warning and critical events are kept for a year. Neither is archived; only staff actions on accounts go to the permanent archive. A cleanup pass that removes rows on a retention window now leaves one audit entry, at most hourly, with the count for each table and the rows archived, and reclaiming abandoned browser sessions leaves one too.
- [Users] **[ADMIN]** **Ops Can Read System Events**
  The ops role can now open the audit log and see system events, such as worker failures, boot and billing events. It cannot see what staff did to accounts, sees the accounts an event names only as a masked address with no name, and cannot search the log by address or name.
- [FileDown] **[ADDED]** **Security Events in Your Data Export**
  Your data export now lists the security and billing events recorded about your account, such as lockouts, payment failures, plan changes and API key changes. It gives the name and time of each event, without details.
- [Activity] **[ADMIN]** **Worker and Alert History in the Audit Log**
  Background worker failures and recoveries, raised admin alerts, schedules switched off because their target became unsafe, and verified domains that lapsed on re-verification are now recorded as system events in the audit log, with the length of each failure streak.
- [CreditCard] **[ADMIN]** **Stripe Billing Changes Appear in the Audit Log**
  Subscriptions starting, changing plan or ending, renewals that fail and put an account past due, refunds that take back credit, and chargebacks now each leave one audit entry on the account, with the plan, amount and Stripe event. A redelivered event does not add a second entry. Webhook calls with a bad signature, and webhook events that fail to process, are recorded too.
- [Lock] **[SECURITY]** **Lockouts and Failed Password Checks Are Audited**
  The audit log now records a sign-in lock, a two-factor lock, a wrong password on a confirm-it-is-you step, a session or API key used from another network, and a burst of rate-limit refusals from one address. A lock is recorded once an hour per account, and never for an address that has no account.
- [KeyRound] **[ADMIN]** **API Key Changes Are Audited**
  Creating, revoking, rotating or resetting the network binding of an API key now leaves an audit entry naming the key's prefix. So does the sweep that revokes every key after a password reset or change, and deleting your own account.
- [Activity] **[ADMIN]** **Domain, Browser Session and Incident Switch Changes Are in the Audit Log**
  Blocking or unblocking a domain you own, withdrawing public scans of it, verifying a domain, starting and ending a browser session, and turning maintenance mode or a pause switch on or off now each leave an audit entry. Withdrawing seven scans is one entry that says seven. Setting changes also keep the key and both values as structured data, with credentials left out.
- [Bot] **[ADMIN]** **AI Provider Failures and Mail Outages Are Recorded Once**
  When the AI provider refuses the instance's key, rate limits it, fails or cannot be reached, the audit log gets one entry per feature every 15 minutes. When outgoing mail starts failing it gets one entry, and one more when mail recovers, with the number of sends that failed in between.
- [Bot] **[FIXED]** **OpenAI GPT-5 and o-Series Models Work as an AI Provider**
  These models reject the max_tokens field. VulnRadar now retries with max_completion_tokens and remembers it for that model, so verification, summaries and tag suggestions no longer fail on the first call to them.
- [Layout] **[ADMIN]** **Admin Panels Share One Card Tone**
  Top-level admin panels use the same solid card tone as the rest of the app, with the quieter tone kept for panels nested inside another panel.
- [Pencil] **[ADMIN]** **Admin Copy Cleanup**
  Admin lists separate their details with a comma or a gap instead of a middle dot, access rules say allow list and block list, and long explanations in the email log sit behind an info hint.
- [MessagesSquare] **[CHANGED]** **Assistant No Longer Has Slash Commands**
  You ask Vera in plain words now. Show my recent scans, what changed in the latest release or how do I self-host all work as typed, and she looks the answer up herself. The command row and the / menu in the chat are gone, and a message that starts with a slash is read as ordinary text.
- [Bot] **[PERFORMANCE]** **Assistant Prompt Is Smaller and Cheaper**
  Vera no longer carries a typed copy of the plan table, the API reference, the self-hosting guide and the scan verdict fields in every step of a reply. The core instructions are about a third of their previous size, and plans, limits, categories and exports are read from live settings and the code when you ask about them.
- [BookOpen] **[CHANGED]** **Docs Say What the Assistant Looks Up**
  The AI docs page now lists what Vera reads for you, which is your scans, plan and quota, API key names and verified domains, and says she always runs on the operator's provider and key. The slash commands section is removed.
- [Layout] **[IMPROVED]** **Page Intros Moved Behind Info Hints**
  Attack surface, domain, badge, compare, repos, public scans, teams and credits pages now show one short line under the title, with the longer explanation behind an info icon next to the heading. Anything that tells you the current state, such as what the badge switch is doing, stays on screen.
- [Smartphone] **[IMPROVED]** **Shares and History Lists Fit Tablets and Landscape Phones**
  Between 640px and 1024px wide, the Shares list leaves out the Status and Shared columns and the History list leaves out Source, so the Target column keeps at least 12rem instead of collapsing to nothing or being clipped. All columns return at 1024px and above.
- [Smartphone] **[ACCESSIBILITY]** **Scrolling Tab Strips Show the Active Tab**
  On a phone, the History, Assets, Attack Surface and Public Scans strip and the profile tab strip now scroll the current tab into view when the page opens, and fade the right edge while more tabs are off screen.
- [BookOpen] **[ADDED]** **API Versioning and Migration Guides**
  Two new documentation pages cover the API: what a version promises, how long v3 is supported, how to pin one, the switch that retires v3 on your own instance, and which URLs never move. A migration guide lists every difference between v3 and v4 with the path of each operation in both, a section for each client, and what the 410 answer says.
- [BookOpen] **[ADMIN]** **Audit Log Documentation Covers System Events**
  The administration docs now explain every kind of audit row, its severity, how long each class is kept (staff actions 365 days and archived, routine system events 90 days, warnings and critical events 365 days, neither archived), the Former staff member label, and that the ops role reads system events but not staff actions on accounts.
- [FileText] **[CHANGED]** **Privacy Policy Describes the Audit Log, the Extension and the AI Chat More Precisely**
  The privacy policy now states the retention of system events, that your own security events are in your data export, that the extension sends the page address without its query string or fragment for Site Alerts, and what the AI chat looks up, that it always uses the operator's key, and that its tool-call record is deleted with the conversation and exported.
- [Activity] **[ADMIN]** **Boots, Backups and Updates in the Audit Log**
  The audit log now records every app start with its version and a version change since the previous recorded start (the first start after upgrading from 3.x has no earlier row, so it is recorded as a change from 3.x (unrecorded) when the database already has users or scans), guarded schema migrations, schema steps that failed, repaired id sequences and boot backfills that changed rows. It also records each backup's outcome, whether a staff member or the schedule started it, each update's outcome, an update installed without a signature check, and a newly available release. These outcomes used to exist only in memory until the next restart.
- [Database] **[SELFHOST]** **Restores and Migrations Are Recorded**
  npm run db:restore and npm run db:migrate now write an audit row to the database they changed: which backup file was restored, or which schema versions a migration went between and how long it took.
- [Crown] **[SECURITY]** **Super Admin Bootstrap Shown as a System Action**
  When the first account is made super admin at startup, the audit log now shows the app doing it, as a critical system event. It used to show the account promoting itself. Like every system event it is kept for the critical window (365 days by default) and is not archived.
- [Database] **[FIXED]** **db:create Copies Every Table**
  npm run db:create no longer leaves behind the rows of tables it had just created, such as team members, team invites, support replies and shared tickets. It now stops with the table names if the source has rows in a table the new schema really lacks, and --target names the new database when it runs without prompts.
- [BookOpen] **[API]** **API Reference Rebuilt for v4**
  The API reference now documents the supported v4 operations, built from the same OpenAPI document the API serves. It adds the finding object with every field, a status code table, and a note under each operation on how it differs from v3. Routes only the web app calls are listed as internal and unsupported.
- [Code] **[FIXED]** **Playground Sends Permanent URLs to the Right Address**
  The API playground now defaults to the v4 document and sends the health and API version checks to their own permanent addresses instead of under the versioned prefix.
- [Link2] **[IMPROVED]** **Old API Reference Links Still Land**
  Links to the removed code examples, CI/CD, rate limiting, error handling and best practices sections of the API reference now forward to the pages that own them.
- [FileSearch] **[IMPROVED]** **Content Check Pages Explain Themselves**
  45 check pages in the content category now say what triggers the finding, what a false positive looks like and the exact setting or code change that fixes it, instead of one line each. Each also has a search description written for the result snippet.
- [Link2] **[FIXED]** **Dead Magecart Reference Replaced**
  The Magecart reference on the script loaded from a raw IP address check pointed at a page that no longer exists. It now points at the OWASP third-party JavaScript cheat sheet.
- [BookOpen] **[CHANGED]** **Docs Home Rebuilt as a Router**
  The documentation home now sends you down one of three paths: use VulnRadar, build on it, or run your own. It has a search button, the first-scan path with a button to start, and a shelf of reference pages everyone shares. The long first-scan walkthrough and the list of every page moved to the sidebar and the quickstart pages, and links to the old home sections forward to the pages that own them.
- [Menu] **[IMPROVED]** **Docs Sidebar Grouped by Who Is Reading**
  The docs sidebar is now grouped by audience, with numbered reading paths. The previous and next buttons stay inside a section, and the last page of a path says you finished it and offers the guides that follow. Breadcrumbs show three levels, and the label above each title comes from the section instead of a per-page tag. Six pages were renamed: Fixing and tracking findings, Sharing and public pages, Reports and exports, Scanning a GitHub repo, Account and sign-in, and Command-line interface (CLI).
- [Code] **[IMPROVED]** **Docs Code Blocks Are Highlighted**
  Code samples in the docs are now coloured by language, in light and dark mode, with nothing extra sent to the browser. Wrap and Copy work as before, and a language without a grammar still shows as plain text.
- [CalendarClock] **[ADDED]** **Docs Pages Show When They Were Last Updated**
  Each docs page footer shows the date of the commit that last changed it, and the structured data search engines read carries the same date. A page with no recorded history shows no date rather than the build date.
- [Smartphone] **[ACCESSIBILITY]** **Docs Endpoint Index Reads on a Phone**
  The endpoint index tables on the API reference stack on a phone, with the description under the method and path instead of off-screen. A screenshot inside a docs step no longer shifts out of its column.
- [ShieldCheck] **[CHANGED]** **Docs Template Check Now Fails the Test Run**
  The check that each docs page fits its guide, reference or quickstart layout now fails the test run instead of printing a warning, and links that stand on their own on a docs page are held to a 24 pixel target, with a per-page allowance that can only shrink.
- [Smartphone] **[IMPROVED]** **Mobile Audit Harness**
  A new developer tool measures pages in a headless phone-sized Chrome. It fails when a page lays out wider than the device or leaves an element past the right edge, and it holds the counts of small tap targets, small text and small inputs to per-page budgets that can only come down. It runs by hand from a new Mobile audit workflow against a host you run, and writes a table to the job summary with screenshots attached.
- [FileText] **[IMPROVED]** **Headers Check Pages Explain Themselves**
  The 41 thinnest pages in the headers category now say what makes the scanner report each finding, what a false positive looks like and the exact header value that fixes it. Several descriptions that did not match what the scanner checks, and some fix advice that did not work, are corrected. Each page also has its own search-result description.
- [Link2] **[FIXED]** **Dead Reference Links Replaced**
  Forty-seven reference links on check pages that led to missing pages, among them moved MDN and OWASP articles and reorganised vendor docs, now point at the current page or are removed where nothing replaced them, and a test keeps them from coming back.
- [Settings] **[CHANGED]** **Settings: Content Language and Social Card Alt Text**
  The setting formerly labelled HTML language is now Content language, because it sets the language published in the structured data and not the lang attribute of the page. A new Social card alt text setting holds the sentence that describes the default share image.
- [Globe] **[FIXED]** **Structured Data Stops Asserting Two Unconfirmed Profiles**
  The shipped TikTok and Instagram links still appear in the footer and on the landing page, but they are no longer published as the organisation's own profiles in the structured data unless a deployment sets its own account. The founding year published there is now 2026.
- [Search] **[FIXED]** **X-Runtime Finding No Longer Guesses the Unit**
  The X-Runtime finding quoted the header's value followed by ms, but Rails and other Rack applications report seconds. It now quotes the value as sent.
- [FileText] **[IMPROVED]** **More Check Pages Explain Themselves**
  Thirty-five more check pages, mostly in the code category, now say what triggers the finding, which cases are skipped, how to confirm it and what to change, and each has its own search result description. Several pages that described a neighbouring check now match what the scanner actually detects.
- [CalendarClock] **[IMPROVED]** **Honest Dates in the Sitemap**
  A check page's last-modified date now changes only when that check's own text changes, instead of whenever anything in its category was edited. Pages with no data behind them publish no date rather than a guessed one.
- [Globe] **[IMPROVED]** **Sitemap With Language Links and a Readable View**
  The sitemap now lists the English and default language version of every page and drops the change-frequency and priority hints that search engines ignore. Opening it in a browser shows a plain, styled list.
- [Image] **[ACCESSIBILITY]** **Social Card Descriptions**
  The default social card now describes what it actually shows (the wordmark and a sample scan report) for both Open Graph and Twitter, and Twitter cards now carry an image description too.
- [Zap] **[PERFORMANCE]** **Cookie Notice No Longer Delays the First Paint**
  The cookie notice now arrives with the page instead of appearing after it loads, which stops it from being the slowest-painting element on short pages. Visitors who already dismissed it never see it flash, phones get a one-line version of the text, and with JavaScript turned off it stays hidden, as before, because it could not be dismissed.
- [Container] **[SELFHOST]** **Search Engine Verification Works on the Docker Image**
  Self-hosters can now set GOOGLE_SITE_VERIFICATION and BING_SITE_VERIFICATION on the running container to publish the Search Console and Bing Webmaster verification tags, with no rebuild. The old NEXT_PUBLIC names still work as a fallback when baked in at build time.
- [Search] **[ADDED]** **Comparisons With Free Scanners**
  The comparison pages now cover three free tools, OWASP ZAP, Nikto and the MDN HTTP Observatory. Each says where that tool is the better pick and links the documentation the comparison was checked against.
- [Shield] **[IMPROVED]** **Structured Data Only Claims What Is True**
  The organisation's linked profiles are now limited to the GitHub organisation, the repository and the social accounts confirmed to be ours, and store listings no longer appear there. The browser extension is described as its own free app on its docs page, and paid plans are marked as monthly prices.
- [BookOpen] **[IMPROVED]** **Key Pages Describe Themselves to Search Engines**
  The demo, pricing, contact, donate, sign up, sign in, docs and changelog pages now publish a page description that names their own address, built from the same title and description as the page head.
- [Languages] **[IMPROVED]** **llms.txt Says Which Languages Exist**
  The llms.txt and llms-full.txt files now list the six interface languages, say which parts of the interface are translated, and say that the documentation, check guides and legal text are English only.
- [Package] **[CHANGED]** **Package Metadata Points at the Real Repository**
  package.json now names the project repository, homepage and issue tracker, and a repository test fails if any file links to another project's repository.
- [ScanSearch] **[IMPROVED]** **Site Checks Read What a Crawler Reads**
  CI now checks the sitemap against the sitemaps.org grammar with its stylesheet and hreflang, one hreflang set across the head and the sitemap, the head in every shipped language, every social card and its image size, valid structured data with an allowlist of verified profiles, and that private pages stay out of search.
- [Monitor] **[IMPROVED]** **The Sitemap Stylesheet Is Checked in Real Browsers**
  Every pull request that touches the site now opens the sitemap in headless Chrome and Firefox and fails unless both apply its stylesheet, which also proves the content security policy allows it.
- [ShieldCheck] **[SECURITY]** **Threat Model in the Security Policy**
  The security policy now lists what VulnRadar protects, from whom, and for each of 22 threats the code that stops it and the tests that fail if it breaks, with the remaining open items and accepted risks stated plainly. A repository test fails when a named file disappears.
- [ShieldAlert] **[SECURITY]** **Tests for SQL, Redirect and Mail Header Injection**
  New tests fail when SQL text is built from a value outside a reviewed fixed set, when a sign-in destination skips the redirect check or a lookalike host gets through it, and when a line break in a mail subject or reply-to could add a recipient.
- [FileDown] **[SECURITY]** **Report Downloads Keep a Safe File Name**
  A downloaded report's file name is built from the scanned host with anything other than letters, digits, dots and hyphens removed, so an unusual host name cannot break out of the download header.
- [Bell] **[ADDED]** **Reminder and Certificate Expiry Email Switches**
  Notifications and the unsubscribe page have two new switches, Reminders and Certificate expiry. Both start on, and the one-click unsubscribe in either kind of email turns off only its own switch.
- [Users] **[IMPROVED]** **Tours and the Getting-Started List Can Follow Your Account**
  Your account can now store which tours you finished or dismissed and whether you closed the getting-started list, so another device can remember them instead of only the browser you used.
- [Database] **[SELFHOST]** **Storage for Off-Site Backup Targets**
  Self-hosted instances gain a table for off-site backup destinations (S3, Azure Blob, SFTP, WebDAV), with credentials encrypted at rest and covered by key rotation and the database diagnose tool. The admin screens that use it arrive in the same release.
- [CalendarClock] **[ADDED]** **Watch a Site in One Step, Never Twice**
  Watching a site now takes one request, which sets up a private weekly quick scan. Scheduling a site you already have an active schedule for, under http or https, gives back that schedule instead of creating a second one, so one site is not scanned and mailed twice. A watched site sends no report after each run: you are emailed only for a new critical or high finding, and when its certificate is close to expiring.
- [CheckCheck] **[ADDED]** **Getting-Started Progress**
  The account can now report which first steps are done: a first scan, a verified domain, a watched site, an alert channel, two-factor sign-in, and the API or CI. Steps for features switched off on the deployment are left out.
- [BarChart3] **[ADDED]** **How a Result Compares**
  A complete scan result can be compared with the latest results of other sites scanned on the same instance. It is built from scores only, is never shown below 100 sites, counts www and the bare name as one site, leaves out scans of chosen categories, crawls and signed-in scans, and never names another site.
- [FileText] **[CHANGED]** **Privacy Policy on Benchmarks and Reminders**
  The privacy policy now explains how the result comparison is calculated and the limits on reminder emails, and how to switch the reminders off.
- [RefreshCw] **[ADDED]** **Re-Check One Finding**
  A single finding can now be re-checked without a whole new scan: only the checks of its kind run again, it does not use your daily scan allowance or add a scan to history, and a finding that is gone is marked Fixed with the date it was confirmed. Each account gets 20 re-checks a day.
- [Gauge] **[ENGINE]** **Grade Change Since the Last Scan**
  Every full scan now stores the grade the previous complete scan of the same site gets on the current grade curve, so a result can show how the grade moved without loading anything else. It is left out on a first scan and when either scan was partial.
- [Webhook] **[ADDED]** **Microsoft Teams Alerts**
  Scan results can now go to a Microsoft Teams channel through a Teams Workflows webhook. Teams is detected from the URL and gets a card with the site, its grade, the counts, new findings and a link to the result. The alerts docs walk through the setup.
- [Zap] **[IMPROVED]** **One-Click Alert Setup**
  The Alerts and webhooks page now has Slack, Discord and Microsoft Teams buttons. Each one explains where to get the URL, only accepts that service's address, and sends a test message before it finishes. Other pages can link straight to a service's setup dialog.
- [Mail] **[ADDED]** **Watch Reminder**
  A week after your first scan, if you are not watching any site yet, you get one email naming the site you scanned most, its last grade and open critical and high findings, with a button that opens the weekly schedule form already filled in. It is sent once per account and follows the Reminders email preference.
- [BellRing] **[ADDED]** **Certificate Expiry Warnings**
  Sites you watch on a schedule now get a warning by email and in the notification bell 14, 7 and 1 day before their TLS certificate expires. A renewed certificate stops the warnings on its own. Scans now record the certificate end date for this.
- [Code] **[API]** **v3 Scan Results Carry the Certificate End Date**
  v3 scan results gain a tlsNotAfter field, the end date of the site's TLS certificate as an ISO timestamp. v4 results do not carry it.
- [MailOpen] **[ADDED]** **Note After a Quiet Spell**
  An account with no scan and no sign-in for two months gets one short note naming its last site and the grade it had then, with a button that opens the dashboard with that site filled in. It is sent once per absence and follows the Reminders email preference.
- [Eye] **[ADDED]** **Watch a Site After a Scan**
  A finished scan now offers to watch the site: one click sets up a weekly private rescan and tells you when the next one runs. The dashboard also lists every site you watch, with the grade of your latest completed scan of it and its next run.
- [CheckCheck] **[ADDED]** **Getting-Started List**
  New accounts get a short getting-started list on the dashboard: first scan, watch a site, alerts to Slack, Discord or Teams, two-factor, a verified domain, and the API or CI. It tracks progress, and dismissing it hides it on every device until you switch it back on in Profile.
- [Gauge] **[IMPROVED]** **Progress Under the Grade**
  Results show how your site compares with others scanned here in the last 90 days on the same grade curve, once enough of them have been, and how its grade moved since the previous scan, on the dashboard and in scan history. A grade of A or B also links to the badge and the share dialog.
- [Fingerprint] **[IMPROVED]** **Two-Factor Reminder**
  Accounts without two-factor see one short explanation and the set-up buttons at the top of the Security tab in Profile.
- [RefreshCw] **[ADDED]** **Re-Check a Finding From Its Detail**
  The finding detail has a Re-check this finding button next to the triage controls. It runs just that check again on your site and says right there whether the issue is gone. If it is, the finding is marked as fixed and the list updates without a reload. Run a full scan afterwards to update the grade.
- [Link2] **[ADDED]** **Keep Your Demo Site Through Signup**
  The demo's result band now sends you to sign up with the site you just scanned carried along. After you create and verify your account, the dashboard opens with that address already filled in and the Scan button focused. Nothing is scanned until you press it, and the anonymous demo result is not stored.
- [BookOpen] **[CHANGED]** **Page Tours**
  The long first-sign-in walkthrough is replaced by a short tour of the dashboard on first sign-in and an optional tour of at most six steps on every other main page. No card appears by itself: the account menu and the phone's More sheet have a Tour this page row, the dashboard's getting-started list offers the dashboard tour as one row, and Profile lists every tour with Replay. Steps that point at something not on your screen are skipped. The first sign-in still opens the dashboard tour by itself. Which tours you finished or skipped follows your account to other devices.
- [Keyboard] **[ACCESSIBILITY]** **Tours You Can Drive With the Keyboard**
  A tour moves focus into its callout, keeps Tab inside it, ends on Escape, reads each step aloud to screen readers and gives focus back to where you were. On phones the controls are 44px and the callout fits a 320px screen.
- [Database] **[SELFHOST]** **Off-Site Backup Targets**
  Admin > Backup can now copy every backup to up to three off-site targets: S3-compatible storage (Amazon S3, Cloudflare R2, Backblaze B2, Wasabi, MinIO and more), Azure Blob Storage, SFTP, or WebDAV such as Nextcloud and ownCloud. Only encrypted backups are sent, each copy is kept under its own timestamped name, and each target can keep the newest backups or delete old ones without touching anything else in the bucket.
- [Lock] **[SECURITY]** **Off-Site Credentials Stay Sealed**
  Target credentials are stored encrypted and only their last four characters are ever shown. A target on a private network needs a super admin's approval, and cloud metadata addresses are always refused.
- [Download] **[ADMIN]** **Fetch a Backup Back to the Server**
  A backup stored on a target can be copied back to the server, where it is checked against the backup encryption key before it is kept, and the panel shows the exact restore command to run. Super admins can also download it, still encrypted.
- [Server] **[ADDED]** **SFTP Backup Target**
  Off-site backups can go to any SFTP server, using a password or a private key. The server's host key fingerprint is pinned: a server that offers a different key is refused before the login is sent. A new target shows the server's fingerprint to check and save, and nothing is uploaded until it is saved.
- [ServerCog] **[SELFHOST]** **Safe SFTP Uploads**
  An SFTP backup is written under a temporary name and renamed only once every byte has arrived, then its size is checked, so an interrupted transfer never looks like a finished backup.
- [Settings] **[ADMIN]** **Off-Site Backup Targets in the Admin Panel**
  Admin > Backup now has an Off-site copies section. Add a target, test it before saving, switch it on, and sync the newest backup on demand. Each target lists the backups it holds; download one through the browser, or fetch it to the server and copy the restore command. Credentials are never shown again after saving.
- [BookOpen] **[SELFHOST]** **Self-Hosting Docs: Off-Site Backups**
  The production guide now covers off-site targets, the encrypted-only rule, retention, storage on a private network, SFTP host key pinning, the standalone script's upload URL, and restoring when the database is gone.
- [BarChart3] **[ADMIN]** **Admin: Are New Accounts Coming Back**
  The Users tab now shows, for accounts created in the last 30 days, how many ran a scan, set up a schedule or webhook, turned on two-factor and came back a week or more later. It also shows how many people who got a watch reminder or a dormant note acted on it. Every number is counted from data the product already stores, with no tracking added.
- [Palette] **[ACCESSIBILITY]** **Critical and High Are Easier to Tell Apart in Dark Mode**
  In the dark theme, critical findings now use a lighter red so they no longer look the same brightness as high findings. Both still meet the 4.5:1 contrast minimum.
- [Palette] **[ACCESSIBILITY]** **Warning Text Meets Contrast on Its Own Tint**
  Warning text and icons on a tinted warning background are now dark enough to reach 4.5:1 contrast in the light theme.
- [Shield] **[SECURITY]** **Email Change No Longer Reveals Other Accounts**
  Changing your email to an address another account already uses gets the same answer as any other address, so the profile form can no longer be used to find out who has an account. The owner of that address gets a short notice instead of a confirmation link, and nothing about their account changes. Email change requests are limited to five an hour, and each address gets at most one mail per UTC day from them.
- [Users] **[SECURITY]** **Team Invites Answer the Same Either Way**
  Inviting someone to a team now responds just as quickly whether or not the address already has an account; the in-app notification for an existing account is sent in the background with the invite email.
- [Mail] **[CHANGED]** **Clearer Email Change Confirmation**
  After you ask to change your email, the profile page now says a confirmation link was sent to the new address and that the change happens once you open it.
- [Bell] **[IMPROVED]** **Notifications That Look Like Part of the Product**
  Toasts now come in success, info, warning and error styles, each with an icon and a coloured edge, a title, an optional description and an optional action such as Undo. Every toast has a close button, timed ones show how long they have left, and errors stay until you close them.
- [Timer] **[IMPROVED]** **Toasts Pause When You Read Them**
  A toast stops its countdown while your pointer or keyboard focus is on it. Up to three show at once, and older ones fold into a +N more line you can expand.
- [Layers] **[ACCESSIBILITY]** **Notifications Stay Clear of the Chat Button and the Tab Bar**
  On desktop the toast stack sits above the Ask AI button instead of beside it. On phones it sits centred above the tab bar and the safe area. Errors are announced to screen readers right away, other toasts politely, and Escape closes the focused toast.
- [Smartphone] **[IMPROVED]** **Dialog Buttons Fit on Phones**
  In every dialog on a phone, the actions stack at full width with the main action on top, each 44 pixels tall, so none sits half off screen.
- [BarChart3] **[IMPROVED]** **One Look for Stat Numbers**
  History, shares and assets show their counts as one summary bar instead of rows of big coloured numbers, and repos shows them as cards, at most four to a row. On History, the clean and had-findings counts read as one total with a thin proportional bar and a dot, count and label legend.
- [Menu] **[ACCESSIBILITY]** **Overflow Menus That Fit a Phone**
  The new overflow menu opens eight pixels below its button from tablet width up and as a bottom sheet with large rows and a Cancel row on phones. The webhook cards are the first to use it.
- [Smartphone] **[CHANGED]** **Phone Tab Bar**
  On phones, signed-in pages now have a bottom bar with Scan, History, Teams and More, and a More sheet that reaches everything else: Repos, Compare, Badge, Shared, Schedules, Alerts, Profile, Docs, the assistant, the page tour, language, theme and log out. Admin appears there for staff.
- [Layout] **[CHANGED]** **Slimmer Top Bar and Account Menu**
  The signed-in top bar now shows Scan, History, Compare, Repos, Teams and Badge, with Admin at the right end for staff. Shared, Schedules, Alerts, Profile, language, theme, Tour this page and log out moved into the avatar menu, so the tour is reachable at every screen width.
- [Layout] **[IMPROVED]** **One-Line Footer in the App**
  Signed-in pages now end in a single line with legal links, contact, the version and the credit, and the full footer stays on public pages. Scrolling tab strips on History, Profile and the docs also fade at the start edge once you have scrolled.
- [Sparkles] **[IMPROVED]** **The Assistant on a Phone**
  On a phone the AI chat opens full screen, sized to the space the keyboard leaves, and closes with the back gesture, Escape or its 44 pixel close button, keeping keyboard focus inside while it is open. There is no floating button on phones any more: open the chat from the More sheet or the public site's menu. On desktop the button is a smaller round icon with an Ask AI tooltip that stops above the page footer instead of covering its links.
- [Radar] **[CHANGED]** **A Result That Leads With the Verdict**
  A scan result now opens on one verdict card: the grade, a sentence on what was found, a Fix first line naming the worst open findings, a severity strip you can press to filter the list, and one line of readings such as risk score, SSL grade, checks run and duration. The findings follow straight after, with the host details, headers, DNS, ports, tags and notes in a side column on wide screens and behind Findings, Host and Notes tabs on phones.
- [Gauge] **[IMPROVED]** **Every Score Explains Itself**
  The site grade, risk score, SSL grade, engine confidence, the severity strip, each finding's confidence and the host's risk score chart now have an (i) that gives the scale, how it is worked out, what moves it and a link to the docs, which a keyboard can reach too.
- [Target] **[IMPROVED]** **Triage Beside the Evidence**
  A finding now shows its evidence on the left with Mark this result, Re-check and Remediation tracking beside it, and the explanation, the fix and the references below both. Each choice is 44 pixels tall on a phone.
- [Settings] **[CHANGED]** **Scan Form: One Options Button**
  The scan form is now the address field, Scan, and Quick, Deep and Bulk with a plain line about the one you picked. Screenshot, ports, privacy, check families and active probes sit behind one Options button that says how many you changed, with a chip under the field for each so you can undo it, and a bottom sheet on phones.
- [BarChart3] **[IMPROVED]** **Dashboard Totals and Recent Scans**
  The four dashboard stats are one panel of links, and the critical and high count says it is the latest scan per host. Recent scans are short rows with the grade, the host, when it ran and the worst severity, and the 14-day activity has its own panel with the trend.
- [Timer] **[IMPROVED]** **Scan in Progress**
  A running scan now shows the host as the page title, an elapsed clock, the findings found so far with how long ago each arrived, and every check family as queued, running or done. Cancel moved next to the title.
- [Search] **[CHANGED]** **Scan Field on the Home Page**
  The home page now opens on a headline, one sentence and a scan field with its button, next to a real result card. The demo runs the scan if demo mode is on; otherwise your URL carries through account signup. Signed-in visitors get Go to dashboard.
- [Smartphone] **[IMPROVED]** **A Much Shorter Home Page on Phones**
  The check list is a two-column list of names and counts, the questions are collapsed, and longer explanations fold behind one tap on a phone. All the text is still there.
- [CreditCard] **[IMPROVED]** **Pricing on Phones**
  A plan switcher shows one plan at a time in the plan cards and the line-by-line limits, so every value is readable without sideways scrolling. Desktop keeps the full table.
- [Smartphone] **[IMPROVED]** **Smaller Cookie Notice on Phones**
  The cookie notice is one short row of text and buttons, about 60 pixels tall instead of over 100. It still means essential cookies only.
- [Settings] **[ADMIN]** **Admin Sidebar Scrolls on Its Own**
  On the admin panel the section list now stays in view and scrolls separately from the page, so every section is reachable on a short window and a long table no longer drags the list with it. Each tab remembers where you were, and the active section is scrolled into view in the list.
- [Table2] **[ADMIN]** **Users Table Fits Mid-Size Screens**
  Between tablet and laptop widths the Users table drops its Activity column so the Actions column stays visible; the counts are still on the user's detail panel.
- [Lock] **[CHANGED]** **Sign-In Problems Open a Dialog**
  If your email is not verified, your account is disabled, or the address hit its failed-attempt limit, sign-in now opens a dialog that explains it and offers the next step: send the link again, contact support, reset your password, or use a different account. On phones it is a bottom sheet with full-width buttons. A wrong password or a badly formed email still shows next to the field it belongs to, and the per-connection attempt limit shows its wait in the form.
- [Layout] **[CHANGED]** **Sign-In Pages Have Their Own Footer**
  Sign in, sign up, forgot and reset password, and verify email now end in a quiet centred footer with Terms, Privacy, Status, Contact and the version.
- [ServerCrash] **[IMPROVED]** **404 and 500 Pages**
  The two buttons on the 404 and 500 pages are now the same size and stack on phones. The 500 page calls its reference an Error ID and tells you support can look it up.
- [CheckCheck] **[ADDED]** **Select Several Scans in History**
  History has a Select button. Tick scans, then rescan, tag, export to CSV or delete them in one go. The bar over the list is a plain panel, and the severity filter has its own level-bars icon instead of a shield.
- [Webhook] **[CHANGED]** **Alerts and Scheduled Scans Have Their Own Pages**
  Webhooks live at Alerts and webhooks, and recurring scans at Scheduled scans, instead of two sub-tabs in Profile. Profile > Developer keeps API keys and a link to each page, the menus, emails, tours and docs point at the new pages, and old links still arrive at the right place.
- [Smartphone] **[IMPROVED]** **Webhooks on a Phone**
  Each webhook is a card with its destination shortened to the host, an On or Off switch that applies at once, and one More menu. The delivery log opens in a bottom sheet with fixed-width status chips, and a webhook paused after failures shows Resume on its card.
- [CalendarClock] **[FIXED]** **Scanner Categories in the Schedule Editor**
  The category list shows the first few boxes and a Show N more control on the same row. The count now matches the categories it hides.
- [BookOpen] **[IMPROVED]** **Docs Side Rails Scroll on Their Own**
  The documentation navigation and the on-page contents list now scroll independently, fade out at the bottom and stop above the footer instead of being cut off mid-list.
- [FileSearch] **[IMPROVED]** **Cleaner Check Page Header**
  Check pages show a shorter breadcrumb that stops at the category, with a back link on phones. Header chips share one style, severity is a dot and a word, and the OWASP and CWE chips link to their official pages.
- [Users] **[FIXED]** **Account Deletion Keeps Shared Teams**
  Deleting an account that owns a team with other members is refused until the team is transferred or deleted, so members no longer lose the team and its shared scans. The Data tab lists those teams, with links to transfer or delete each one, before you type your password.
- [Crown] **[ADMIN]** **Staff Team Ownership Transfer**
  Staff can hand a team to one of its members from the admin Teams tab, after a confirmation, and the account record shows which teams are holding a deletion back.
- [Gauge] **[ENGINE]** **Confidence With Reasons**
  Every finding now carries one confidence score from 1 to 99, with plain reasons for it: what kind of evidence the check found, how people have judged that check across sites, and, once they run, a re-check and the AI verifier's verdict.
- [Gauge] **[FIXED]** **One Confidence Table**
  The same kind of detection now gets the same confidence whichever check found it. A pattern match in a page used to score 70 in older checks and 55 in newer ones, and now scores 55 in both.
- [ShieldCheck] **[IMPROVED]** **Proof Counts Most**
  Findings the scanner proved itself, such as a redirect to its own test address, a reachable Git ref file or a token in a provider's own format, now score higher than pattern guesses. The AI verdict and re-checks never change the confidence the grade uses.
- [Filter] **[API]** **Minimum Confidence on Reports**
  API v4 report export takes minConfidence from 0 to 99 and leaves out findings the scanner is less sure of, judged on the confidence the grade uses, which the AI verdict never moves. The answer says how many it left out. API v4 documents each finding's confidence, its reasons and the AI's checks.
- [GitMerge] **[CLI]** **Scan Gate Min-Confidence**
  The GitHub Action and the GitLab template take a minimum confidence (default 0, every finding), so a build can fail only on findings the scanner is sure of. The SARIF download follows the same minimum.
- [FileDown] **[IMPROVED]** **Confidence in Exports**
  SARIF exports rank each result by its confidence and give each rule whose check the evidence table lists a precision from how that check finds its evidence, which GitHub code scanning reads. The Markdown report shows each finding's confidence and its band.
- [BarChart3] **[ENGINE]** **A Grade Curve That Uses Every Letter**
  Site grades now use the whole A+ to F range. A+ means nothing above informational was found, C and D are reachable, and F only appears for a critical vulnerability the scanner is sure of. Before, every caution site graded D and every unsafe site F, and a low finding could still grade A+.
- [Gauge] **[ENGINE]** **Confidence Counts Toward the Grade**
  How sure the scanner is of a finding now decides how much it counts toward the grade. A pattern match the scanner is unsure of can no longer make a site unsafe on its own.
- [RefreshCw] **[CHANGED]** **Grades From Different Curves Are Never Compared**
  Each scan records which grade curve scored it. The benchmark percentile only compares scans scored the same way, and "Grade C to B since" grades the earlier scan again with the current curve, so the line describes the site rather than the change of curve. Older scans keep their stored grade until their next scan.
- [Bug] **[ENGINE]** **False-Positive Corpus for Every Check**
  Every scanner check now runs over a stored set of pages that only look like a problem, such as documentation placeholders, a blog post quoting an attack, challenge and block pages, default framework pages and public browser keys, and over real examples it must catch. A new check has to come with both kinds of example, and the known false positives are recorded so the list can only shrink.
- [Sparkles] **[IMPROVED]** **AI Verification Says What It Checked**
  AI verification now lists up to four things it checked on each finding, each naming, where it can, the response header, body line or scan evidence it read. A reference that is not in the data it was given is removed, so no reason is shown with a source the AI made up.
- [Sparkles] **[CHANGED]** **AI Confidence Follows a Fixed Rubric**
  The AI verdict's confidence now follows a fixed scale: 90 or more only when the live response shows the problem directly, and anything under 70 is recorded as uncertain. An answer that names nothing it checked is capped at 75.
- [ShieldCheck] **[IMPROVED]** **AI Verdicts Never Change the Grade**
  An AI verdict now adjusts the confidence shown on a finding and explains why, but it never changes the risk score or the site grade. When the site answered the re-check with a challenge or a block, the finding says it could not be re-checked.
- [Search] **[ADMIN]** **Look Up an Error ID in Error Logs**
  The Error ID shown on the 500 page is now stored with the error. Admins can find the row by pasting the ID into the Error Logs search box or by opening an Error Logs link that carries it, and it shows as a filter chip that can be removed. The search box also takes a pasted request ID.
- [MessagesSquare] **[IMPROVED]** **The Assistant Explains How Sure the Scanner Is**
  Ask the assistant about a finding and it now tells you how sure the scanner is (high, medium or low) and why: what the check saw, how people judged that check on other sites, a re-check, or the AI verifier. It also explains that an AI verdict changes the confidence shown on the finding but never the grade.
- [MessagesSquare] **[IMPROVED]** **Scan Summaries Lead With the Surest Findings**
  The AI scan summary now starts with the findings the scanner is most sure of, adds one sentence on the ones it is less sure about and why, and never describes a finding as more certain than its confidence.
- [Gauge] **[ADDED]** **Confidence Label and Reasons on Each Finding**
  Every finding now says how sure the scanner is as a label and a score, like High confidence, 96. An (i) beside it lists the reasons in plain words, what each added or took off, and how much the finding counts toward the grade. Scans from before 4.0 show the score and no breakdown.
- [Filter] **[ADDED]** **Filter and Sort the Findings by Confidence**
  The findings list can be narrowed to high confidence only, or to medium and up, and sorted by the surest first. The choice is kept in the address, so a filtered view can be linked and survives Back. A row carries a label only when the finding is not high confidence, and the severity counts still count the whole scan.
- [Bot] **[CHANGED]** **AI Second Opinion Panel**
  The AI verdict on a finding is now a separate panel marked Not the scanner. It shows the verdict on a 0 to 100 scale from Likely false positive to Likely real, the numbered checks with what each one looked at, the model and the time. Re-run checks that one finding again, and Disagree records your call in triage and asks first before marking a false positive.
- [Bot] **[FIXED]** **Undo a Disagree on the AI Second Opinion**
  Disagreeing with the AI second opinion used to be final: the button stayed pressed and the verdict it recorded stayed in triage. Undo now sits next to it and removes that verdict, so the finding's score and shown confidence go back to what they were. It only removes the verdict Disagree wrote, never one you set with Mark this result.
- [BookOpen] **[CHANGED]** **Docs Explain Confidence and the New Grade**
  How a scan is scored now explains the per-finding confidence score: the four kinds of evidence, where each starts, the five things that move it, and how a finding the scanner is less sure of weighs less in the grade. The AI verdict, a re-check and other people's false-positive marks change the score shown on a finding and never the grade, so a few accounts cannot lift a site's rating. Scans from before 4.0 keep the score they were given on the old curve.
- [BookOpen] **[ADDED]** **CI Docs Cover Min-Confidence**
  The CI guide documents the min-confidence input, the VR_MIN_CONFIDENCE variable and the minConfidence report parameter. The default is 0, every finding counts, and it filters on the confidence the grade uses.
- [Database] **[SELFHOST]** **Off-Site Backups Work With the Fallback Key**
  Off-site copies to S3, SFTP and the other targets are now uploaded when backups are encrypted with API_KEY_ENCRYPTION_KEY because no separate BACKUP_ENCRYPTION_KEY is set. An unencrypted backup is still never uploaded. The admin panel recommends a separate key while the fallback is in use, since that key also protects the saved target passwords. Restores still open older backups made with the fallback after a separate key is set.
- [Radar] **[ENGINE]** **Scans Recognise What They Are Pointed At**
  A scan now works out from its first response whether the target is a website, a single-page app, a static site, a REST, GraphQL, OpenAPI or gRPC-web API, a mail-only or DNS-only domain, or a redirect to another site. The result shows the type, how sure the scanner was when it was unsure, and the evidence behind it, on your own results and on shared and host reports. A single-page scan behind a login, a raw IP and a non-HTTP target are not classified.
- [ShieldCheck] **[FIXED]** **APIs Are No Longer Graded on Browser-Only Headers**
  When a scan is confident the target is a JSON API, it skips the checks that read pages and scripts. It sets findings like a missing Content-Security-Policy or framing header aside as not applicable, listed under the findings with the reason, instead of counting them against the grade, the totals or the alerts. This changes the findings, counts and grade v3 returns for such a target.
- [ScanSearch] **[ADDED]** **Choose the Target Type When You Scan**
  The scan form has a Target type choice, Auto-detect by default, and a scan or crawl through API v4 can send targetType (leave it out, or send auto, to let the scanner decide). The chosen type decides which checks apply, and the scanner's own answer is kept beside it. In a crawl it covers the start page; the other pages keep their own. It is not offered for bulk scans, which classify each URL on their own, or for a single-page scan with a login, which does not take one. v4 only: the v3 endpoints are unchanged.
- [RefreshCw] **[ADDED]** **Change a Scan's Target Type Without Scanning Again**
  If the scanner got the type wrong, Change type on the result regrades the scan from the findings it already has: findings that do not apply to the new type are set aside, findings that apply again come back, and the grade is worked out again. Categories the first type skipped never ran, so the result names them and offers to scan again as the new type.
- [Columns3] **[CHANGED]** **Target Type in History**
  The history list shows each scan's type in place of the Web or API source label, with a dash for scans the scanner did not classify. The source is still in the tooltip on the row icon. A type filter joins the others, keeps its place in the address bar, and searches every scan in your history rather than only the ones already loaded. In API v4 each history row carries its targetType, and ?type= filters to one type or to the unclassified scans.
- [BarChart3] **[IMPROVED]** **Benchmarks Compare Like With Like**
  The "lower risk than N% of sites" comparison now ranks a scan only against scans graded the same way: an API the scanner was sure of against other APIs, and websites, single-page apps, static sites and anything it was unsure of together as sites.
- [Lock] **[SECURITY]** **A Narrowed Scan No Longer Sets a Site's Public Verdict**
  A scan of chosen categories, or one whose target type a person chose, no longer updates the public host report, its score history, the browser extension's verdict or a badge that follows anyone's scans. Anyone could scan any site that way and make it look cleaner than it is; those now keep the last scan that graded the whole site. A deep scan of chosen categories also says so in its scope now, as a single scan does.
- [KeyRound] **[BREAKING]** **Google Sign-In Removed**
  Google is no longer offered as a way to sign in or to link an account; GitHub and Discord remain. Accounts that only ever signed in with Google keep their scans and settings. When email is configured, each one with a verified address gets one email with a link to set a password, and Forgot password on the sign-in page sends the same link. The stored Google profile fields were deleted.
- [Users] **[ADMIN]** **Google-Only Accounts in Admin**
  The Users tab shows how many former Google-only accounts still have no password, with a filter that lists them, and the user detail says when an account has not set a password since Google sign-in was removed.
- [Settings] **[SELFHOST]** **Google Sign-In Variables No Longer Read**
  GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are no longer read. A deployment that still sets them starts normally and logs one warning; they and the Google Cloud OAuth client can be deleted.
- [ShieldQuestion] **[FIXED]** **A Refused Scan Says Which Rule Refused It**
  A scan refused by an access rule used to blame private address space every time, so on a server with an allowlist nothing could be scanned and nothing said why. It now says whether the site's owner blocked it, an admin blocked it, the server only scans an approved list, or the rules could not be checked, with a reasonCode in the API answer and on each refused row of a v4 bulk scan. Admins also see the rule and its reason, with a link to the access rules. The admin's reason no longer reaches anyone else: site discovery and the watched-site email used to show it. A watched site is no longer switched off when the rules could not be checked: that run fails and the next one goes ahead.
- [CheckCircle] **[IMPROVED]** **Dialogs you can always leave**
  Confirmation dialogs now keep Cancel working while the action runs, so a request that never answers can no longer trap you. If the action fails, the dialog stays open, says what went wrong above the buttons, and the confirm button becomes Try again. On phones the buttons stack full width with the main action on top.
- [Wifi] **[IMPROVED]** **Clearer loading, offline and site notices**
  Lists say so after eight seconds of loading instead of looking frozen, the offline banner has a Retry now button, and site announcements show as the same card as other toasts, placed clear of the tab bar and the assistant button.
- [Smartphone] **[ACCESSIBILITY]** **Form fields and pagination on phones**
  Text fields and selects are 44px tall with 16px text on phones, so iOS no longer zooms in when you tap one, and invalid fields get a red edge. Pagination shrinks to the current page and the page count on a phone instead of wrapping onto two rows.
- [Settings] **[IMPROVED]** **Account settings on phones**
  Account settings now has one section picker on phones and a grouped side menu on larger screens, instead of two rows of tabs. Old links to a settings tab still open the right place, and links to webhooks, schedules or domains go to their own pages.
- [Pencil] **[CHANGED]** **Floating save bar in settings**
  Unsaved notification and privacy changes now show in a save bar that follows you down the page, counts each change once, and asks before discarding.
- [Download] **[CHANGED]** **New Data section**
  Exporting your data and deleting your account moved from Privacy to their own Data section. If a team you own still has other members, the page says so before you start, and the delete dialog shows how to transfer or delete each team first.
- [Key] **[IMPROVED]** **API keys page**
  Developer settings are now just API keys, shown as compact cards with expiry and daily budget warnings. A new key is shown once in a dialog that fits any screen, and the page links to Alerts and Schedules with how many of each you have.
- [Users] **[IMPROVED]** **Teams refresh**
  The team page puts the people on the left and a rail on the right listing what each role allows, your plan's team and seat numbers, and who can see what. The team menu opens as a bottom sheet on phones, and non-owners see a note saying what their role can do and who can change it.
- [ShieldCheck] **[CHANGED]** **Safer team actions**
  Deleting a team now waits for you to type its name, handing a team to someone else asks for your own email, and declining a team invitation asks before it goes.
- [Users] **[FIXED]** **Team plan count**
  The teams page counted every team you were in against your plan's limit, even though only the teams you own count. It now counts owned teams and warns when you reach the limit.
- [Link2] **[FIXED]** **Missing team link**
  Opening a link to a team you were removed from, or one that was deleted, now says so with a way back, instead of quietly showing your team list.
- [Share2] **[IMPROVED]** **Shared reports page, redesigned**
  The shared reports page now opens with one summary of how many links are live and how they split between clean, warnings and exploitable, instead of four big coloured numbers. Each row shows the site grade, the verdict and when it expires, and Revoke link asks before it removes anything. The same summary now appears on the assets page.
- [Menu] **[CHANGED]** **Scan actions menu and share dialog**
  The scan actions menu is a bottom sheet on phones and opens with a gap under its button on desktop, with the report formats, next steps, helpers and delete in separate groups. The share dialog opens on the link and Copy button, then expiry and public listing, and has a Done button.
- [FileText] **[IMPROVED]** **Public report pages**
  Shared reports and public host reports have a new header with the site, who shared it, Visit site, a sign-up button and the export menu on one line, and the owner's note, tags and the domain takedown link sit together. Loading states match the finished layout.
- [Palette] **[ADDED]** **Badges keep their look on the server**
  What a badge shows is now saved with the badge on the server, so the embed code never changes and nobody can restyle a badge by editing its link. A new badge shows the grade and scan date in the classic style; the label, the parts it shows, four styles, two sizes and a light, dark or automatic theme are stored per badge. Badges already embedded look exactly as before.
- [Palette] **[ADDED]** **Badge builder**
  The badge page is now a builder. Start from Grade and date or Status, then choose the label, what the badge shows (status, grade, scan date, risk score, checks run), the date format, one of four styles, a large size, and a light, dark or automatic theme. The preview is drawn the way the embed is, a save bar holds your changes until you save, and Use the original badge goes back to the look it had before 4.0.0. The embed code stays the same whatever you choose.
- [Eye] **[ACCESSIBILITY]** **Readable badge colours**
  A badge made from 4.0.0 on uses darker status colours, so all of its text meets WCAG AA contrast, the light sheen on the classic style included. Badges embedded before keep their original colours.
- [ShieldAlert] **[FIXED]** **Badge grade for someone else's scan**
  A badge set to update from anyone's scan now grades another person's scan from its findings, as it already did for the colour, so their false-positive marks no longer change the grade on your badge. The shared report it links to and that report's link preview grade it the same way, and the report's engine confidence is counted from the findings too.
- [Zap] **[PERFORMANCE]** **Faster badge updates**
  Badge images are cached for at most five minutes instead of an hour, so a new scan shows in embeds quickly. A cache can now check a badge for changes without downloading the image again.
- [Columns3] **[CHANGED]** **Compare shows what moved and what it means**
  The compare page now opens with how the finding count changed and what moved underneath it, draws new, fixed, severity-changed and unchanged findings as one bar and legend, and adds a severity table, a rail with the two scans and their export actions, and unchanged findings behind a Show control.
- [Code] **[IMPROVED]** **Scan a repo from the top of Repos**
  The Repos page has a Scan a repo panel (repository, branch or ref, Run scan), a rail showing your GitHub account, your selection and what a scan looks at, a repo page with a back link and a primary Rescan, and the repo picker and scan result open as bottom sheets on phones.
- [Layout] **[CHANGED]** **Badge page is laid out around the badge**
  The Badge page keeps the preview, embed code and settings together in one column with the scan list beside it (first on phones). Scans are rated with a dot and a word instead of a shield, and the preview shows the badge larger.
- [LifeBuoy] **[ADDED]** **Support page**
  Your tickets now have a page of their own at /support, with Open, Resolved and closed and Shared with me tabs, a status word on every ticket, the limits and other ways to reach the team on the side, and each thread at its own address. Closing a ticket asks first, ticket emails and the bell link straight to the thread, and links in old ticket emails still land on the right one.
- [Bell] **[ADDED]** **Notifications page**
  Everything the bell holds is now a page at /notifications: your unread notifications with Accept and Decline on team invites, Mark all read, and a link to your notification preferences. A notification you read there stays listed under Earlier until you leave the page, beside the staff notices you already dismissed. The bell panel links to it and opens as a bottom sheet on a phone. Following a notification's link marks it read.
- [Mail] **[CHANGED]** **Two-column contact page**
  The contact page puts the question on the left and the form that answers it on the right, keeps every category it had, and opens the new-ticket dialog from Support Ticket when you are signed in.
- [Newspaper] **[IMPROVED]** **Changelog reads like a release page**
  Release cards now open with the version, a Latest or Highlights tag and the date, show their change types as chips, and preview the first group of a very large release with a button that opens every change. Releases have a side list on wide screens, a numbered pager, and a list of change types on each release's own page.
- [FileText] **[CHANGED]** **Legal pages get tabs and a contents list**
  The six legal documents are one row of tabs, and each page has an On this page list beside it on wide screens that marks the clause you are reading, and a picker on phones. The privacy policy now says that deleted data stays in encrypted backups until they are pruned: the server keeps scheduled backups 14 days and pre-upgrade backups 90 days by default, and a copy in off-site storage follows the retention set for that storage, with the newest copy always kept.
- [Bell] **[FIXED]** **Support tickets and Notifications in the command palette**
  The palette's ticket entry opens Support, where tickets are listed under Open, Resolved and closed, and Shared with me, and Contact is its own entry. Notifications is in it too. The docs page for support describes the same places.
- [ScanSearch] **[IMPROVED]** **Check catalogue is easier to browse and tap**
  The checks index has a category list beside it (or a scrolling row on phones), every check is a full-width row with its severity, and a search that matches nothing now says so and offers a way out.
- [BookOpen] **[IMPROVED]** **Demo and docs menu match the new design**
  The demo keeps one page for the first view, the running scan and any error, and its report ends with a Keep this report panel. On phones the docs bar is a single picker that shows where you are, with search beside it, and it opens a sheet listing every docs page.
- [CheckCheck] **[IMPROVED]** **Getting started as a checklist**
  The getting-started list on the dashboard now shows every step as a row with a tick, a short line on what it gets you and one button, keeps finished steps visible, and counts them in the progress bar. It also has a row for the dashboard tour.
- [RefreshCw] **[IMPROVED]** **Clearer re-check and watch cards**
  Re-checking a finding now shows whether it is running, fixed, still there or could not be checked as a clear inline message, and the Watch this site card puts its question above its two buttons. Every button is a full 44px tall on phones.
- [Mail] **[IMPROVED]** **Redesigned emails**
  Emails now use the new layout: a label next to the logo, a footer that says which notification setting governs the message and who it was sent to, and one brand-blue button. Severity counts are a proportional bar with a number and a word for each severity, and findings are stacked rows. Scan, scheduled scan, bulk scan, critical findings and weekly digest reports all use it.
- [MailOpen] **[FIXED]** **Critical findings email**
  The critical findings alert no longer uses a salmon button with white text or a red warning box, and it no longer repeats the same warning three times.
- [Trash2] **[CHANGED]** **Account deletion email**
  The account deleted email no longer asks you to contact support about a deletion that cannot be undone. It now says that someone had your password and to change it anywhere else you used it.
- [CalendarClock] **[FIXED]** **API v3 sunset date in email**
  The retirement date in the API v3 notices is now the calendar day set for the sunset, with no time or timezone conversion.
- [Image] **[CHANGED]** **New share cards**
  Link previews for check pages, host reports and shared reports have a new look: the VulnRadar logo, the host or check name in large type, the site grade, and the same severity strip as the result page. Reports with no grade show no grade tile.
- [Link2] **[IMPROVED]** **Clearer unavailable link card**
  A shared report link that is private, expired or revoked now unfurls a plain card that says so and shows nothing about the report.
- [Server] **[ADMIN]** **Admin loading states match the loaded panels**
  Every admin tab, the scan inspector and the AI conversation page now show a loading placeholder laid out as the same panels, in the same order, as the finished page, so far less moves when the data arrives. That includes Backups, Updater, Revenue, Site Notifications, Staff, support tickets, contact messages, email logs, engine feedback, account history and the user detail panel.
- [Table2] **[ADMIN]** **Teams table Members column is right-aligned**
  The Members count in the admin Teams table now lines up on the right like the other numeric columns.
- [Smartphone] **[ADMIN]** **Phone admin section picker shows the group**
  On a phone, the admin section picker now reads the group before the open tab, for example People / Users, matching how the desktop sidebar files each tab.
- [Languages] **[ADDED]** **Findings in your language**
  Signed-in readers whose language is not English get a control beside a finding's title that shows its title, description, risk, explanation and fix steps in their language, with the original one click away. Each check is translated once and then cached for every reader. Evidence and code are never translated, and the finding stays in English when no translation is available, for example on an instance with no AI provider.
- [Languages] **[IMPROVED]** **Dialogs, error pages and page tours in your language**
  Confirm and edit dialogs, alerts, the command palette, the 404, 500 and maintenance screens and every page tour now read in the language you picked, in English, Spanish, French, German, Brazilian Portuguese and Japanese.
- [Languages] **[IMPROVED]** **API errors say what went wrong in your language**
  An error that comes back from the API with a known code (a daily limit, a missing scope, a rate limit, an unverified domain) now shows as a sentence in your language on the scan result and in the shared dialogs, with the server's own message kept for anything without a sentence of its own.
- [Languages] **[IMPROVED]** **Scan results in your language**
  The scan result, the findings list, finding details, the host panels, the scan actions menu, the share dialog and the live scanning screen now read in English, Spanish, French, German, Brazilian Portuguese and Japanese. Dates, times and counts follow your language, and so do severity words and error messages.
- [Languages] **[IMPROVED]** **Scan form and dashboard in your language**
  The scan options, the sign-in section, the crawl page picker, the bulk scan summary, the watched sites panel and the dashboard's failure screens now read in your language, including the check family names, the active probe descriptions and the explanation for each kind of failure.
- [Volume2] **[ACCESSIBILITY]** **Screen reader names follow your language**
  Buttons, progress bars and regions on the result and the scanning screen now announce their names in your language instead of in English, and so does the confirmation read out after you copy something.
- [Languages] **[IMPROVED]** **History, compare and shared reports in your language**
  The scan history list and detail, the compare page, the shared reports list and the public shared report page are now translated into German, Spanish, French, Japanese and Brazilian Portuguese. Counts, dates and relative times follow your language too.
- [Languages] **[FIXED]** **History and sharing errors in your language**
  A refused rescan, a failed tag or a failed share action no longer shows an English sentence from the server. It says what happened in your language, and names the daily scan limit when that is the cause.
- [Languages] **[IMPROVED]** **Account settings in your language**
  The account settings page now reads in your chosen language. General, Security, Social, Billing, Notifications, Privacy, Data and AI settings, and their dialogs, are translated into Spanish, French, German, Brazilian Portuguese and Japanese, with dates, times, amounts and plural counts formatted for the language.
- [Languages] **[FIXED]** **Failed account saves explained in your language**
  When a password, two-step verification, profile details, AI provider, billing or account deletion change fails or the connection drops, the message is now in your language. A reason the server wrote itself still shows as the server sent it.
- [Languages] **[IMPROVED]** **Developer tab, Alerts and Schedules in your language**
  API keys, webhooks and the Slack, Discord and Teams presets, the delivery log, scheduled scans, verified domains and the key confirmations now read in English, Spanish, French, German, Brazilian Portuguese and Japanese. Weekday names, times and dates follow your language too.
- [Languages] **[FIXED]** **Developer failures say what happened in your language**
  When creating, changing or removing a webhook, schedule, key or domain fails, the message is now written in your language and says what did not change. It no longer shows the server's English sentence.
- [Users] **[IMPROVED]** **Teams, repos, badge and domain pages in your language**
  The Teams page and invite flow, the Repos page and repo scan results, the Badge builder and the domain control page now show in English, Spanish, French, German, Brazilian Portuguese and Japanese, including role names, confirmations and error messages.
- [FileText] **[CHANGED]** **Repo scan AI review notice rewritten as full sentences**
  When the AI review of a repo scan did not cover every file, the notice now states each cause as its own sentence, so it reads correctly in every language.
- [KeyRound] **[ADDED]** **Sign-in, sign-up and password screens in six languages**
  Sign in, create account, two-factor, forgot and reset password, and email verification now appear in English, Spanish, French, German, Brazilian Portuguese and Japanese, including every error message, the account-locked and unverified dialogs, and the footer.
- [Languages] **[ADDED]** **Terms, connect and upgrade dialogs translated**
  The terms of service dialog, the Discord and GitHub profile sync prompts, the avatar cropper and the upgrade modal read in your language, with the legal links and plan benefits phrased per language.
- [KeyRound] **[CHANGED]** **Sign-in errors no longer show raw server text**
  Failed sign-in, sign-up, reset and verification requests now show a message chosen by what went wrong, translated, instead of the server's English sentence. An expired two-factor session now says it expired rather than reading as a wrong code.
- [Smartphone] **[ACCESSIBILITY]** **Longer labels wrap on sign-in screens**
  Full-width buttons on the sign-in screens and the terms dialog grow by a line instead of overflowing when a German or French label is longer than the English one.
- [LifeBuoy] **[IMPROVED]** **Contact form and support tickets in six languages**
  The contact page, the support ticket list, ticket threads, the reply box and the new-ticket and share dialogs now show in your language (English, Spanish, French, German, Brazilian Portuguese and Japanese). Counts, dates and times follow your language too. Ticket messages keep their own translate button.
- [Bot] **[IMPROVED]** **AI chat panel in your language**
  The AI chat panel is now translated into Spanish, French, German, Brazilian Portuguese and Japanese: the launcher, header, composer, starter questions, feedback buttons, activity lines and error messages. The assistant's answers already followed your language.
- [Bot] **[FIXED]** **Chat errors in your language**
  When a chat request fails, the panel now says what went wrong in your language (signed out, too many questions, account restricted, assistant switched off or unavailable) instead of showing a fixed English sentence from the server.
- [Globe] **[IMPROVED]** **The home page in your language**
  The home page now reads in English, Spanish, French, German, Brazilian Portuguese and Japanese. Every section is translated, including the questions and answers, the category table and the sample finding. The example code, check IDs and header names stay as the product prints them.
- [Globe] **[FIXED]** **Home page layout in longer languages**
  The home page headline and the check-count column no longer assume English word lengths, so long German and Portuguese words wrap instead of overflowing. The API intro on the home page also had a missing space after the endpoint name, which is fixed.
- [CreditCard] **[IMPROVED]** **Pricing, security, donate, demo and free tools in your language**
  The pricing page, the security disclosure page, the donate page, the live demo and the free tools now read in English, Spanish, French, German, Brazilian Portuguese and Japanese. Prices and quotas follow your number format, and page titles and search results still show the English text.
- [Languages] **[CHANGED]** **Demo errors no longer show the server's English sentence**
  When a demo scan fails, the screen words the reason itself in your language: a blocked address, a limit reached on your connection or on that site, an address that cannot be read, or no connection.
- [CreditCard] **[IMPROVED]** **Credits and checkout in your language**
  The credits page, the AI, GitHub review and live-browser top-ups, plan checkout and the payment confirmation screens now appear in English, Spanish, French, German, Brazilian Portuguese and Japanese, including prices, counts and the allowance reset time. Stripe's card form follows the same language. Plan feature lists and product descriptions on the checkout page are still English.
- [CreditCard] **[FIXED]** **Checkout failures say what went wrong**
  When starting a checkout or switching plans fails, the page now shows a specific message in your language and says nothing was charged, instead of an English error from the server.
- [Globe] **[IMPROVED]** **Host reports, public scans and the live browser viewer in your language**
  The public host report, the public scans directory, the attack surface page and the live browser viewer are now translated into Spanish, French, German, Brazilian Portuguese and Japanese. Dates, relative times and counts follow your language, and the session countdown announces its warnings to screen readers in it too.
- [Mail] **[IMPROVED]** **Unsubscribe page translated**
  The email preferences page opened from the link in our emails now reads in your language, including every preference and its description. A failed save or unsubscribe now shows a translated message instead of an English error.
- [Smartphone] **[FIXED]** **Host report buttons wrap on a phone**
  The Visit site and scan buttons at the top of a host report now wrap onto a second line on a narrow screen instead of pushing the menu out of view when the labels are long.
- [Bell] **[IMPROVED]** **Notifications in your language**
  The notification bell, the Notifications page and the toasts they show now appear in your account language. Team invites, support replies and domain re-verification notices are written in your language when you open them, whoever triggered them.
- [Mail] **[IMPROVED]** **Every email in your language**
  Account, security, scan, billing, team and support emails are now written in the language your account is set to, in English, Spanish, French, German, Brazilian Portuguese or Japanese. The subject, inbox preview, body, severity words and plain-text version all follow it, with dates, amounts and counts formatted for that language. The one-time code email for two-step verification is still in English.
- [Mail] **[FIXED]** **Notices about a changed or deleted account**
  When your email address changes, your account is deleted or an administrator edits your account, the notice now uses the language your account had saved before the change.
- [ShieldCheck] **[SECURITY]** **Duplicate signup notice**
  The notice sent when someone tries to sign up with an address that already has an account is written in that account's language, not in the language of whoever filled in the form.
- [Mail] **[IMPROVED]** **Bulk scan summary and API v3 notice in your language**
  The email sent when a bulk scan finishes and the notices about API v3 retiring now arrive in the language set on your account (English, Spanish, French, German, Brazilian Portuguese or Japanese), with counts, numbers, dates and severity words written the way that language writes them.
- [Database] **[ADDED]** **Referral program groundwork**
  Added the storage and rules behind the upcoming referral program: codes, referrals and a full history of every change to a reward, with a replayed payment event never able to move a reward twice. The program ships switched off, and admins get a new Referrals settings tab for every number it uses.
- [Mail] **[ADDED]** **Referral sign-ups email preference**
  Added a Referral sign-ups email category, at most one email a day, which you can switch off from your notification settings or from the unsubscribe page. It only appears in your profile while the referral program is running, and its emails say in the footer which setting sent them.
- [Trash2] **[SECURITY]** **Referral data on account deletion and export**
  Deleting your account now cancels any referral reward that has not been paid yet and removes your referral code and its click counts. Your data export now includes your referral code, its clicks by day, the referrals you made (as counts and amounts, never who signed up), and the code you signed up with.
- [Share2] **[ADDED]** **Referral links**
  A referral link sends a new visitor to sign up with the code filled in, and keeps the first code they were given for the attribution window, even if they sign up days later. Link opens are counted per day with nothing stored about the visitor.
- [UserCheck] **[ADDED]** **Referral code on the sign-up form**
  The sign-up form shows the referral code the new account will use and its discount, with a Remove button that also applies when you continue with GitHub or Discord. Accounts created with GitHub or Discord are attributed too, and an existing account can never add a code later.
- [ShieldCheck] **[SECURITY]** **Referral abuse rules**
  A referral is not counted when the new account is the referrer under another spelling of the same address, uses a throwaway email domain, or is a staff account. One from the referrer's own network or past the daily limit on one code waits for staff review. Each one records its reason.
- [FileText] **[CHANGED]** **Privacy policy covers referrals**
  The privacy policy names the referral cookie and how long it lasts, and says what the referral program stores and for how long.
- [CreditCard] **[ADDED]** **Referral discount at checkout**
  Someone who signs up through a referral link gets part of the plan's monthly price off their first paid subscription (half, with the default settings), monthly or yearly, applied on the server from their own account. If the discount cannot be applied, the purchase still goes through at full price.
- [CreditCard] **[ADDED]** **Discount shown before you pay**
  The checkout order summary shows the referral discount as its own line, and the total due today is lowered to match before the card form appears. Renewals stay at the full price.
- [Mail] **[ADDED]** **Referral emails**
  Referral program mail is sent in your language, once each: a welcome with your first-payment discount, a daily note when people sign up with your link, and a notice when referral credit is earned or taken back.
- [Bell] **[ADDED]** **Referral notices in the bell**
  Earned and removed referral credit also show up as a notice in the notification bell, in your language.
- [CreditCard] **[ADDED]** **Referral credit is paid out**
  When someone you referred subscribes inside the discount window and makes their first payment, the referral converts. A first payment after the window still counts when it follows a free trial, or a checkout started inside the window, up to a week after the trial ended or the subscription started; a subscription left unpaid longer than that earns no reward. The referral terms list this under what does not qualify. After the hold period your reward lands as credit on your Stripe balance and comes off your next subscription invoice. Free and gifted accounts get a billing profile created so the credit is waiting for their first subscription.
- [ShieldAlert] **[SECURITY]** **Referral abuse rules at conversion**
  A first payment made with the referrer's own card, by a teammate or by a staff account earns nothing. A referral where both accounts own the same verified domain is held for staff review. Rewards stop at a yearly count and a lifetime total (12 a year and $240 with the default settings), and the referred person keeps their discount either way.
- [RefreshCw] **[CHANGED]** **Refunds and disputes reverse referral credit**
  A refund (partial ones included) or a dispute of the referred payment cancels a reward that has not been paid yet. After payout it takes back whatever of the credit is still unspent, never more than the balance holds, so nobody ends up owing money. Credit left unused a year after payout with no subscription invoice expires.
- [Eye] **[ADMIN]** **Referral events in the audit log**
  Staff can see each referral conversion, rejection with its reason, payout, reversal with the amount taken back, and credit expiry in the audit log. Entries show amounts and ids only, never who was referred.
- [Users] **[ADMIN]** **Admin Referrals tab**
  A Referrals tab under Billing in the admin panel shows the referral program's totals for all time and the last 30 days, each with a note on how it is counted, and every referral with its referrer, the person who signed up, the reasons, the amounts and its full history.
- [UserCog] **[ADMIN]** **Hold, release, reject, reverse or disable a referral code**
  Staff who can grant credits can hold, release, reject or reverse a referral, or disable a referral code. Each action asks first and says whose money or link it changes. Reversing a paid referral takes back only the credit the referrer has not spent yet, and pressing it twice at once takes it back once. Every action is written to the audit log.
- [Users] **[ADDED]** **Referrals in account settings**
  A new Referrals section lets you join the referral program with its terms, copy or share your link and code, and see link opens, sign-ups, payments and credit with its expiry date. You can leave the program after a confirmation. If staff turn off your link, the section says so and stops offering it. It appears only while the program is on.
- [Link2] **[ADDED]** **Referral links from pricing and billing**
  Signed-in members see a one-line pointer to Referrals under their plan and on the pricing page, with the discount read from the live program settings.
- [Trash2] **[CHANGED]** **Deleting an account warns about referral credit**
  The delete-account dialog now says when unpaid referral credit will be forfeited, with the amount.
- [FileText] **[ADDED]** **Referral program terms**
  The referral program has its own terms page, listed with the other legal documents. It explains who can join, how a referral is counted, what the new member and the referrer get and when, when credit is taken back, and what is stored. It has its own version and date, so it never asks you to accept the main Terms again.
- [BookOpen] **[ADDED]** **Referrals in the billing docs**
  The billing docs have a Referrals section. It explains how referral credit works, and it tells operators about the Referrals settings group and the REFERRALS_ENABLED switch. The program stays off unless billing is on.
- [CreditCard] **[ADDED]** **Free trial ledger**
  Free trials are built in but switched off: one trial per person, ever, whichever plan or interval. An account, email address or card that has had a trial before is refused, including after the account is deleted. Staff can allow one extra trial per person.
- [Settings] **[ADMIN]** **Trial settings**
  New billing settings for free trials: an on and off switch that also needs billing on, the trial length in days, and how many hours before the end the reminder goes out.
- [Download] **[CHANGED]** **Trials in your data export**
  Your data export now lists any free trials you started: plan, state and dates. The privacy policy explains that only keyed hashes of your email address and card fingerprint are kept, so each person gets one trial.
- [CreditCard] **[ADDED]** **Free trial checkout**
  A paid plan can start with a free trial. The card is verified first, the trial is checked against your account, address and card, and the plan charges by itself when the trial ends unless you cancel. Trials stay off until billing and the trial switch are both on.
- [RefreshCw] **[ADDED]** **Plan switch during a trial**
  Switching plans during a free trial charges nothing early: the trial keeps its original end date and the new plan's price applies from then.
- [Tag] **[ADDED]** **Referral discount with a trial**
  With a free trial, a referral discount comes off the first paid invoice after the trial instead of the trial's $0 invoice. The discount window counts from when the subscription started.
- [Mail] **[ADDED]** **Trial reminder before the first charge**
  People on a free trial get an email and a notice before it ends (two days before by default, an admin setting). It says the date, which card will be charged and how much, including any referral discount. One button opens the billing section with the cancel option ready, and asks only once.
- [Webhook] **[ADDED]** **Trials followed from Stripe**
  A free trial is now recorded as started, converted, canceled or ended as it moves in Stripe. A repeated or out-of-order Stripe delivery changes nothing twice, and each step leaves one entry in the audit log, as does a refused trial with its reason.
- [Webhook] **[SELFHOST]** **One more Stripe webhook event**
  Self-hosters who create the Stripe webhook by hand should add customer.subscription.trial_will_end to its events. It is only recorded.
- [Eye] **[ADMIN]** **Free trial on a user's billing card**
  The admin billing card for an account now shows its free trial: none, trialing until a date, converted, cancelled or ended. Refused attempts and their reasons are in the audit log.
- [UserCog] **[ADMIN]** **Allow one more trial**
  Staff who can gift plans can allow a person who already had their free trial one more, once per person, with a required reason. The grant is recorded in the audit log.
- [Layout] **[ADDED]** **Free trial screens**
  When free trials are switched on, the pricing page offers a free trial on every paid plan, its FAQ answers yes, and it says plainly that a card is needed and that nothing is charged if you cancel before it ends. Checkout collects the card without charging it and shows what will be charged and when.
- [Bell] **[ADDED]** **Trial ending notice and cancel**
  Near the end of a trial (the last 48 hours by default) the dashboard says when it ends and what will be charged, with a button to the billing page. The billing page shows the end date, the card and the amount, and a Cancel trial button that asks first. You keep your plan until the trial ends and are not charged.
- [BookOpen] **[CHANGED]** **Free trial documented**
  The billing docs now explain the free trial: any paid plan, a card up front, charged at the end unless you cancel, one trial per person, and how it combines with a referral discount. The referral terms say the discount comes off the first paid invoice after a trial.
- [Users] **[FIXED]** **Referrals no longer shows its heading twice while loading**
  The Referrals tab drew its title and subtitle once from the page and once from its placeholder while waiting for data. It now draws them once.
- [Languages] **[IMPROVED]** **Loading labels in six languages**
  The loading labels on the hosts, scan and public scans pages were English only. They are now also translated in German, Spanish, French, Japanese and Brazilian Portuguese.
- [Smartphone] **[ACCESSIBILITY]** **Layout gate on every page**
  Public, app and admin pages are now checked on narrow phones, a regular phone, a tablet and a desktop, in both themes, on each pull request that touches the interface. The check fails on sideways scrolling, blocked scripts, overlapping text, accessibility violations at WCAG 2.1 AA, icons off their heading's centre line, controls too small to tap, and dialogs whose buttons are not stacked on a phone. Screens that need a live payment, GitHub or a real scan are not covered yet.
- [Gauge] **[IMPROVED]** **Skeleton and layout shift checks**
  Loading placeholders are now checked against the pages they stand in for: a section that moves or changes height when the data arrives, any layout shift, a missing screen-reader label, or a placeholder that keeps animating when reduced motion is on fails the check.
- [Mail] **[CHANGED]** **Unsubscribe confirmation heading**
  The 'Unsubscribed.' heading uses the normal text colour like every other page title instead of green. The message itself is unchanged.
- [Languages] **[ACCESSIBILITY]** **Skip link in your language**
  The skip to main content link that keyboard and screen reader users reach first on every page was English for everyone. It now reads in your language.
- [Languages] **[IMPROVED]** **Developer tab notice in your language**
  On the Developer tab of your profile, the notice shown when API keys, webhooks and scheduled scans are all turned off, the Also in Developer heading, its webhook and schedule rows with their counts, the Never label on a key that has not been used, and the message for a failed copy now read in your language.
- [Languages] **[IMPROVED]** **Dialogs, toasts and page controls in your language**
  The Close button on dialogs and side panels, the Dismiss button on notifications, the Show fewer and more line on a stack of notifications, and the pagination on History, Shared links, Public scans and Assets, including the range and the per-page buttons, were English on every translated page. They now read in your language.
- [Languages] **[IMPROVED]** **Assets page in your language**
  The Assets page, with its filters, counts, empty states, table and error screen, is now translated, and its times and dates follow your language. The brand kit stays in English, like the docs, because it is a reference for press and partners.
- [Package] **[ENGINE]** **Check packs**
  New scanner checks can now be added in one file per group of checks, with their write-up, evidence class and rating tier next to the detection. Each one gets its own /checks page and counts in the check total. TLS checks run on the handshake the scan already makes, with no extra connection.
- [Filter] **[ENGINE]** **Path checks ignore pages that answer every address**
  A site that answers any address with its app or its own error page could make the scanner report files like .env that were never there. Each scan now asks the site for a random address first and ignores any probe answer that looks the same.
- [Timer] **[ENGINE]** **Politer file probes**
  File and path checks added through check packs send at most 25 requests on a quick scan and 150 on a deep scan, three at a time and most severe first, so a scan that reaches the limit leaves out the info and low checks. They stop as soon as the site rate-limits the scan or shows a bot challenge, or the scan is cancelled, and they only ever read, never send data or a write request. On a site too slow to answer them all in time they stop early and keep what they found, and the report says the area was not fully checked, where before the whole area's results were lost.
- [Bug] **[ENGINE]** **Fewer false alarms on look-alike pages**
  Nineteen checks stopped firing on pages that only resemble a problem: a stack trace quoted in an article, a Firebase or Maps browser key, a documentation placeholder key, a router help page, a login form or not-found page under an admin path, a font served with a wildcard origin, and a CSP that relies on a nonce with strict-dynamic.
- [Gauge] **[ENGINE]** **Checks that cannot be proven from one response now report as info**
  Missing rate-limit headers, a single allowed CORS origin with credentials, a root service worker and the public Firebase web config are now informational notes and weigh less in the grade.
- [BookOpen] **[CHANGED]** **Contributor guide for adding a check**
  The contributing guide now walks through adding a detection check: choose a pack, declare the evidence class, add a true-positive and a look-alike case, run the corpus, and what happens when a case is missing. It also explains how opt-in active probes differ.
- [KeyRound] **[ENGINE]** **25 new client-side secret checks**
  Scans now recognise credentials from 21 more services when they are shipped in a page, among them Slack app-level tokens, OpenAI service account and admin keys, Shopify Admin tokens, Telegram bot tokens, Doppler, Vault, Pulumi and Terraform Cloud tokens, Sentry auth tokens and age secret keys. The finding shows only the service, where the value was and its first and last four characters.
- [ShieldCheck] **[ENGINE]** **Secret findings that verify the token**
  GitHub tokens are now confirmed by their built-in checksum, Discord bot tokens by the bot id they encode, Supabase keys by the role written inside them rather than a nearby label, and Google service account keys by a full private key beside the account's email. Made-up or documentation values no longer read as confirmed leaks.
- [Globe] **[ENGINE]** **Proven subdomain takeover checks**
  16 new DNS checks that flag a hostname whose CNAME points at a service (GitHub Pages, Heroku, Amazon S3, Shopify, Fastly, Pantheon, Surge, Bitbucket, Read the Docs, Help Scout, Zendesk, Tumblr, WordPress.com, Azure and Elastic Beanstalk) when that service says the name is unclaimed or the target no longer exists. They need the CNAME and the service's own sign together, so a page that only quotes an error message no longer looks like a takeover.
- [FileSearch] **[ENGINE]** **21 new exposed-file checks**
  The scanner now looks for Subversion, Mercurial, Bazaar and CVS metadata, the Git index, CI pipeline files, and credential files such as .aws/credentials, SSH private keys, kubeconfig, .pypirc and Docker config.json. It also checks config and settings backups: wp-config, PHP, Django, Spring and ASP.NET Core. Editor SFTP and JetBrains project files, Terraform state backups and composer.lock are covered too. Each finding is confirmed from the file's own contents, never from the status code, so a site that answers every path with a page does not trigger them.
- [Lock] **[SECURITY]** **Secrets are masked in these findings**
  A credential found in an exposed file is shown only by its name and its first and last four characters, or by its length when it is short. Private key contents are never shown.
- [Database] **[ENGINE]** **Backups, dumps and logs in the web root**
  15 new checks look for files that should never be downloadable: site archives, SQL and PostgreSQL dumps, SQLite databases, Vim swap files, core dumps, shell history, and PHP, Laravel, WordPress, npm, Yarn, nohup and web server logs. Each one fires only on the file's own signature or log format, so a page that answers 200 for every path stays quiet.
- [Wrench] **[ENGINE]** **30 new checks for exposed admin panels and developer tools**
  Scans now look for Spring Boot actuator endpoints (environment, heap dump, mappings, configuration, loggers), Jolokia, Laravel Telescope, Horizon and Ignition, Rails and Werkzeug debug pages, an open Jenkins script console and API, Kibana, Prometheus, Traefik, Consul, etcd, Elasticsearch, Solr, RabbitMQ, Airflow, Docker and Node debugger endpoints, nginx, HAProxy and Apache status pages, and Vite, webpack and Storybook servers left on a live site. A check fires only when the answer has the product's own structure, so login pages, 401 and 403 answers, app shells and articles about these tools are not reported.
- [Lock] **[SECURITY]** **Heap dump check reads 64 bytes**
  The Spring Boot heap dump check asks for the first 64 bytes of the file with a Range request and looks for the JVM heap dump header, so it never downloads process memory.
- [ServerCrash] **[ENGINE]** **Error pages that name the framework or its version**
  The scanner now recognises Spring Boot's Whitelabel page, Tomcat and Jetty error-page footers with their exact versions, ASP.NET's version line, Xdebug's error table, CodeIgniter's error block, ColdFusion, classic ASP, IIS detailed errors, the Starlette debug page and Struts development-mode reports. Each one is read from text the framework printed, and a tutorial that quotes the page is ignored.
- [ServerCrash] **[ENGINE]** **Stack traces that reveal paths, symbols and where the app runs**
  New checks read PHP backtraces with call arguments, .NET frames that carry source files and line numbers (including inside JSON error bodies), and stack frames that show the deployment root such as /app, /var/task or the Azure web root.
- [FileSearch] **[ENGINE]** **ELMAH and ASP.NET trace viewer probes**
  Two GET-only path checks look for /elmah.axd and /trace.axd on a deep scan. Answers that match the site's own not-found page are ignored.
- [Container] **[ENGINE]** **Open and abandoned cloud storage checks**
  Scans now check the storage a page references: buckets on Google Cloud (bucket.storage.googleapis.com addresses), DigitalOcean Spaces, Wasabi, Backblaze B2, Linode, Vultr and Scaleway that list their files to anyone, Firebase Realtime Databases that answer a read without a login, and Firebase Storage buckets that list their files. Six new checks, each reported with the answer the provider actually gave.
- [ShieldAlert] **[SECURITY]** **Pages loading code from a deleted bucket**
  Three new checks, one each for Amazon S3, Google Cloud and S3-compatible storage, report a script, stylesheet or frame that a page loads from a bucket the provider says no longer exists, because anyone could register that name and run their code on the page. The safety rating counts one as exploitable, the same as a subdomain anyone can take over. Buckets named in text, images and domain-verified Google buckets are left alone.
- [Layout] **[ENGINE]** **CMS and framework exposure checks**
  A new set of 15 checks looks for WordPress, Drupal, Joomla, Magento, Ghost, Strapi and TYPO3 problems on the paths where they live, such as an installer left open, a Strapi with no administrator, an exposed Magento 1 configuration file, listable WordPress folders and version leaks. Each fires only on content the site actually returned, and 4.0 adds these on top of the existing checks.
- [AlertTriangle] **[ADDED]** **Installers and first-run screens flagged as critical**
  A WordPress or Drupal install screen that is still being served, and a Strapi that reports no administrator, are now critical findings, because the first visitor to finish the form takes over the site. The scanner reads the page and submits nothing.
- [Network] **[ENGINE]** **14 more API exposure checks**
  The scanner now reports an API description or a GraphQL tool served at the paths frameworks use by default. That covers OpenAPI and Swagger documents, GraphiQL, Playground, Altair and Voyager, Swagger UI and ReDoc, the Spring Data REST profile and HAL Browser, WSDL, WADL, OData metadata and GraphQL schema files. These run on a deep scan. A page that only names a tool, a docs demo pointed at another site, and a single-page app that answers every path do not trigger them.
- [KeyRound] **[ENGINE]** **Postman collections with typed credentials**
  A Postman collection served on a site is now checked for bearer tokens, API keys and Authorization headers that were typed in instead of kept as variables. The finding names the request and the value's length and never shows the value.
- [FileText] **[ENGINE]** **OpenAPI documents that list internal operations**
  An OpenAPI or Swagger document that marks operations as internal, private or admin, by an x-internal flag, a tag or an /internal/ or /admin/ path, is now reported with the operations it lists.
- [List] **[ENGINE]** **Route tables and the DRF browsable API**
  A JSON response that lists the API's routes with their HTTP methods, and the Django REST framework browsable API left on in production, are now reported.
- [Layers] **[ENGINE]** **One finding per problem across old and new checks**
  When a new check and an older one see the same problem, the report now keeps one finding: a Supabase service_role key, a subdomain takeover and the dangling CNAME behind it, an exposed .git directory found through HEAD and through the index, a Vite dev server, and a WSDL, WADL, OData, GraphQL schema, GraphQL IDE or Swagger UI found both on the page and at its default path.
- [Link2] **[BREAKING]** **Webhook, Sign-In and Health Addresses Moved Out of /api/v3**
  The Stripe webhook, the GitHub, Discord and staff sign-in callbacks, the health check, unsubscribe links, avatars, badges and the IPv4 echo moved from /api/v3 to addresses with no API version in them, such as /api/webhooks/stripe and /api/auth/oauth/github/callback, so retiring a version never has to keep part of it alive. Everything the app writes uses the new address from now on. The old addresses are served by the same code until API v3 retires, then stop like the rest of v3. If you self-host, change the Stripe endpoint and add the new redirect addresses in each sign-in console before you upgrade: the upgrade guide has the steps.
- [Activity] **[SELFHOST]** **Readiness Check at /api/health/ready**
  The health check for load balancers and containers is now GET /api/health/ready. It answers exactly as /api/v3/health did, 200 when the database and its schema are ready and 503 when not, and the image, the compose file and CI use it. GET /api/health stays the version check for installed clients.
- [Bell] **[ADMIN]** **Told When Something Still Calls an Old Address**
  When Stripe, a sign-in provider or the IPv4 echo still reaches one of the moved /api/v3 addresses, the server log says which one and what to change it to, once an hour per address, and the admin Overview shows an Old v3 addresses row for 30 days after the last such call. Running the Stripe webhook setup moves an endpoint at the old address instead of creating a second one.
- [Database] **[CHANGED]** **Stored Avatar Addresses Moved With the Route**
  Avatar addresses saved in profiles are rewritten from /api/v3/avatar to /api/avatar when the new release first boots, keeping the part that makes browsers fetch a fresh copy. Pictures from GitHub or Discord are not touched.
- [BookOpen] **[CHANGED]** **Docs Say Which Addresses Are Being Removed**
  The API versioning and migration pages and the self-hosting upgrade guide open with a notice that the old /api/v3 webhook, sign-in and health addresses are being removed, list each old address beside its new one with the retirement date, and walk through what to change in Stripe and each sign-in console. The finding types catalogue is now shown at its v4 address.
- [Fingerprint] **[ENGINE]** **Cookie Value Checks**
  The scanner now reads what cookie values say, not only their flags. It recomputes the signature on Flask, Django, Express cookie-session, express-session and HS256 JWT cookies locally and reports a session signed with a published default secret, with no request sent to your site. It also flags session tokens valid over 30 days, plain JSON role claims, serialized objects in cookies, and a few related patterns.
- [Eye] **[ADDED]** **ViewState and URL Session IDs**
  New checks report an ASP.NET ViewState that decodes without a key and links that carry a ;jsessionid= session id in the path.
- [KeyRound] **[ENGINE]** **Sign-In Server Checks**
  Scans now read a site's JWK Set and its OpenID Connect or OAuth discovery document at their standard addresses. They report a key set that publishes private or secret keys, RSA keys under 2048 bits, the none signing algorithm, the implicit and password grants, PKCE offered only as plain, and endpoints named over plain http.
- [Link2] **[ENGINE]** **Sign-In Link Checks**
  Every OAuth sign-in link on a page is now checked for the implicit flow, an http redirect address, PKCE plain and a client secret in the address. The secret is never shown in the finding.
- [ShieldCheck] **[ENGINE]** **17 New Content-Security-Policy Checks**
  The scanner now reads every policy a response carries, including a second policy in the same header, a meta tag policy and a report-only policy, and reports 17 problems the existing CSP checks could not see: script-src open to hosting platforms and to hosts known to serve JSONP or AngularJS, a nonce policy with no base-uri while a nonced script loads by relative address, a password form with no form-action, and 'strict-dynamic' with no nonce or hash.
- [ShieldAlert] **[ENGINE]** **CSP Mistakes That Make a Policy Do Nothing**
  New checks flag directives that are silently ignored: a repeated directive, keywords written without quotes, misspelled directive names, upgrade-insecure-requests or sandbox in a report-only policy, a report-only policy in a meta tag, a meta policy placed after a script, and script-src-elem or script-src-attr looser than the script-src beside them. Each finding names what was seen, and a policy that is done right stays quiet.
- [Shield] **[ENGINE]** **New Header Checks**
  The scanner now reads headers a browser silently drops or that cannot do their job: HSTS set to zero, sent twice with different settings or split by commas, a Referrer-Policy that holds no valid token or ends on a leaky one, invalid COOP, COEP and CORP values, and a COOP and COEP pair that cannot isolate the page.
- [Server] **[ENGINE]** **Retired and Leaky Headers**
  New checks flag leftover Expect-CT and Public-Key-Pins headers, Origin-Agent-Cluster opt-outs, Clear-Site-Data entries without quotes, Server-Timing values that name private addresses, and Network Error Logging that sends successful requests to another site.
- [Package] **[ENGINE]** **Seven Supply-Chain Script Checks**
  The scanner now flags scripts loaded from polyfill.io, the domains behind that 2024 attack and the CDNs named in its follow-up report. It also flags integrity attributes with no readable hash, third-party module preloads with no hash, import maps pointing at moving GitHub files, and CDN scripts that ask for a version range instead of an exact version.
- [Network] **[ENGINE]** **Cross-Origin Checks**
  Five new checks for cross-origin trust. They flag a postMessage listener whose origin test a look-alike host passes, and a handler that writes message data into the page without checking who sent it. They also flag CORS that allows credentials for a plain HTTP or localhost origin, and a third-party script requested with cookies.
- [Code] **[ENGINE]** **Twelve JavaScript Runtime Checks**
  New checks read a library's own banner or markers instead of its file name, so React, Vue and Angular development builds, AngularJS 1.x, jQuery 1.x and 2.x, Bootstrap 3 and Moment.js are found even when the script is bundled or renamed.
- [Search] **[ENGINE]** **Local Paths, Nuxt State and Debug Flags**
  The scanner now flags a developer's local path in a sourceURL or public path, a secret-named value in a Nuxt page state, a global debug flag set to true and a webpack development bundle.
- [Lock] **[ENGINE]** **New TLS Certificate Checks**
  Scans now flag a server certificate that is itself a CA, a certificate not valid for TLS servers, a weak key on an intermediate CA, internal host names or private addresses in the certificate, a chain from a development or staging CA, and an intermediate that expires before the server certificate. Each reads the handshake the scan already made and reports what the certificate says.
- [Lock] **[ENGINE]** **Broken Cipher Primitives Named**
  When a server negotiates 3DES, RC4, DES, a NULL cipher, an export-grade key or an anonymous key exchange, the finding now says which one, rated medium for 3DES and high for the rest, and the older CBC finding for the same suite folds into it instead of showing beside it.
- [Mail] **[ENGINE]** **DNS and Email Record Depth**
  Eleven new checks read the values in your zone's records instead of only their presence: nameservers that do not exist or are aliases, SOA timers that let a zone expire too early, SPF records with void lookups, very wide or private address ranges, DMARC tags with unreadable values, BIMI on a DMARC policy it does not accept, and invalid or doubled TLS-RPT records. A scan of a subdomain such as www now checks the zone's own nameservers too.
- [Layers] **[ENGINE]** **New Checks Fold Into Their Older Twins**
  Where a new check reports the same problem as an older one in more detail, one problem now gives one finding with the other check listed under it: a missing base-uri or form-action, a CSP host on a bypass list or a hosting platform, a postMessage handler with no origin test, HSTS max-age=0, a Server-Timing leak and a CBC suite built on a broken cipher. On a JSON API, the new Referrer-Policy, cross-origin isolation, Content-Security-Policy and Subresource Integrity checks are marked not applicable, like their older twins.
- [Newspaper] **[ADDED]** **What's New Summary for 4.0.0**
  The 4.0.0 release page now opens with a short summary of the changes you will notice, the breaking changes, and six steps for moving from API v3 to v4, with links to the pages where each change shows up and to the full migration guide. The changelog index points to it while 4.0.0 is the latest release.
- [FileSearch] **[ENGINE]** **Version Checks for Published Advisories**
  A published advisory can now be a check: it names a product, its CVEs and the affected version ranges, and fires only when the software inventory proved that product at an exact version inside a range. A distro build, a partial or prerelease version, or a low-confidence match never fires, and a CVE another finding already reports is not reported twice.
- [ShieldCheck] **[ENGINE]** **A Gate for Every Version Check**
  Every version check is tested against cases generated from its own ranges: the first affected release, the release just before the fix, the fixed release, and look-alikes such as an Ubuntu build or another product at the same version. A check that repeats one already shipped, uses a version the comparator cannot read, or can never fire is refused.
- [Database] **[ENGINE]** **Server-Added Version Checks Survive Updates**
  Version checks a server adds for itself are stored in its database rather than shipped with the code, so an update, a rollback or a restore keeps them. Each one carries a definition version with upgraders, and a check written by a newer release never runs.
- [RefreshCw] **[SELFHOST]** **Duplicate Version Checks Turned Off on Start**
  On every start the server compares its own version checks with the ones the running release ships. A copy the release now covers is turned off with a notice naming the built-in check, a copy that cannot be upgraded is set aside for review, and each change is recorded in the audit log.
- [ScanSearch] **[ENGINE]** **Version Checks Run in Every Scan**
  Single-page scans and crawls now run every built-in and server-added version check over the exact software versions they detect. These findings get the same known-exploited and exploit-likelihood labels as any other finding, and a CVE already reported is not reported twice.
- [Globe] **[ADDED]** **Advisory Readers for Check Research**
  Check research can read advisories from CISA KEV, NVD (faster with the optional NVD_API_KEY) and OSV, which includes the GitHub advisory database. It asks only about products, never about a scanned site or a user, follows no redirects, and keeps going when one source is down or unreachable. A run starts when an admin asks for one, or on a schedule that stays off until an admin sets it.
- [Search] **[ENGINE]** **Advisory Matching for Version Checks**
  Each advisory is sorted by code into draft-ready, covered by a built-in check, below the threshold, unprovable or skipped. Severity comes from the CVSS score or the database rating, and a listing in CISA KEV raises it to at least high and puts it first. Ranges that cannot be compared exactly are never guessed.
- [Sparkles] **[ADDED]** **Check Research Drafts Version Checks**
  Check research now turns matching advisories into draft version checks for an admin to review. The server's own AI provider writes only the wording. The affected versions, CVEs, severity, KEV listing and references always come from the advisory data, and every draft goes through the false-positive gate before it is saved.
- [RefreshCw] **[ADMIN]** **Existing Checks Follow Their Advisories**
  Each research run compares this server's checks with their advisories and proposes an update when the affected range, the CVSS score or the KEV listing changes, or proposes retiring a check whose advisory was withdrawn. The same changes for built-in checks become proposals to send upstream.
- [Copy] **[ADMIN]** **Propose Upstream**
  An approved check, or an upstream proposal, can be exported as text to copy: the advisories pack entry, its test cases and a pull request description. The app does not open the pull request itself.
- [Gauge] **[SELFHOST]** **Daily Cap on Research AI Tokens**
  Check research counts every AI call against a daily token cap shared by all runs in the last 24 hours. The tokens are charged to the server, never to an account. Without an AI provider, matching advisories are still listed and nothing is drafted.
- [Wrench] **[ADMIN]** **Check Research in the Admin API**
  Admins can list advisories, research runs, drafts and proposals, start a run, draft one advisory on demand, and approve, enable, disable, reject, edit, delete or export an instance check. Enabling is refused until the false-positive gate has passed for the check as it is now. Internal API, new in 4.0.
- [ShieldCheck] **[SECURITY]** **Check Research Permission and Audit Trail**
  A new Manage check research permission that only admins and the super admin hold. Every approve, edit, enable, disable, reject, delete, export, run start and draft request is one audit log row naming the check, its CVEs and its product, and each finished run is recorded too.
- [Timer] **[SELFHOST]** **Scheduled Check Research**
  Four settings in the AI group: how often research runs on its own (off by default, at least every 6 hours when on), a daily AI token cap, and how many advisories and drafts one run may handle. The schedule worker shows on the admin Overview.
- [Layout] **[ADMIN]** **Check Research Admin Tab**
  A new Check Research tab in the admin panel lists the version checks drafted from public advisories. Each draft shows the advisories it came from and the result of its false-positive gate, and can be approved, edited, enabled, rejected or deleted by an admin. The tab also lists proposals to send upstream, the advisories behind them and a log of each run.
- [Tag] **[ADDED]** **Findings From Instance Checks Are Labelled**
  A finding that comes from a check added by this server's admins now says "Added by this server" in the findings list and on the finding page, so it is not mistaken for one of VulnRadar's built-in checks. The label is available in all six languages.
- [ScanSearch] **[CHANGED]** **The Check Count Says How Many Are Deterministic**
  The site, the README and llms.txt used to call every check deterministic. About half read a fact straight from the response, such as a header, a cookie flag, a certificate or a file that came back. The rest match a pattern that usually means the problem, and their findings already carry a lower confidence. The count now says so: the total, how many are deterministic and how many are heuristic, worked out from the check definitions on every build, with the rule on the Checks docs page. A test fails if a check count is typed into public copy by hand.
- [Gauge] **[CHANGED]** **Scan Times Name the Scan They Describe**
  Pages that said a scan runs in seconds now say what that applies to: a quick scan of one page typically finishes in seconds, and a deep crawl takes longer, depending on how many pages it covers. No figure is given for crawls or active probes, because we have not measured one we would stand behind.
- [FileText] **[CHANGED]** **Every Compliance Framework Carries the Same Note**
  Each framework section of the compliance report, and each framework in the reports docs, now repeats one sentence: a mapping of findings to controls, not an assessment, audit or certification.
- [CircleSlash] **[ADDED]** **What VulnRadar Does Not Test, and a Fairer Comparison Page**
  The scanning docs now list what a scan does not cover: business logic, multi-step signed-in flows, stored XSS, request smuggling beyond an indicator, deserialization, SSRF and XXE beyond an indicator, blind and out-of-band classes, and deep manual testing. The comparison page carries the same list, says where Burp Suite, ZAP, Nuclei, Nessus and the other tools are stronger, and says where VulnRadar is.
- [ScanSearch] **[ADDED]** **API Quality Report and Grade**
  A scan of a REST, GraphQL, OpenAPI-described or gRPC-web API, one that answers the scanner with 401 or 403 included, now comes with an API quality report of 14 items: authentication, rate limit headers, CORS, whether the OpenAPI document matches what is served, versioning, error format, status codes, content type, pagination, HTTPS and HSTS, verbose errors, allowed methods, GraphQL introspection and query depth. The result shows its own A to F API quality grade beside the security grade, on your report and on a shared link, and an API quality tab lists each item as pass, warning, fail, not checked or not applicable, with the evidence, how to fix it and why an item was left out. With fewer than 5 checked items it says Not enough to grade. It never changes the security grade, the badge, alerts or a CI gate, and the scoring docs explain how it is worked out.
- [Zap] **[ENGINE]** **Two Opt-In API Probes**
  On a verified domain whose server serves the token file, like every other active probe, a scan can name active-probes:api-methods (one OPTIONS and one TRACE request) and active-probes:graphql-depth (one deeply nested query) to complete the API quality report. They are not in the scan form's probe list yet: a not-checked item on the result opens the form with its probe named, or name them through the API. The bare active-probes selector still runs only the original nine probes.
- [Layers] **[API]** **apiQuality on Scan Results**
  v4 scan results document an apiQuality object (grade, score, version and items, each with its evidence and fix steps) next to the findings. It does not affect siteGrade or dangerScore. v3 results carry the same key, added without changing anything else.
- [ShieldAlert] **[ENGINE]** **New API Security Checks**
  When the scanned address is an OpenAPI or Swagger document, a scan now reports credentials sent in the URL, write operations left open next to secured ones, and the OAuth2 password flow. On an API answer it reports pagination links that carry a credential or drop from https to http, and a deep scan asks whether the API serves JSONP. Where an older check reports the same document or endpoint, the two are merged into one finding.

---

## v3.9.6 - December 15, 2026
**Next.js Security Release**

Next.js published fixes for eight high, one medium and one low severity vulnerability on December 15, on the 16.5 line only. VulnRadar moves from Next.js 15.5.29 to 16.5.2 to take them. Nothing you use changes: the same pages, API and settings. If you self-host, pull v3.9.6, or rebuild from source after npm ci, since the installed packages change. No database migration is needed.

### Changes
- [ShieldCheck] **[SECURITY]** **Next.js 16.5.2**
  Next.js 15.5 did not receive the December patches, so the app moves to 16.5.2, the release that carries them. Pages are now built with Turbopack, the bundler Next.js 16 uses by default. The security headers, the Content Security Policy and the rule that keeps runtime-rendered pages off the disk are unchanged.

---

## v3.9.5 - December 12, 2026
**Dependency Advisories Cleared**

Every dependency is now on its latest version within its current major, and npm audit reports no advisories, including the development tools. Before this, it reported sixteen: one critical, three high and twelve moderate. The app's behavior is unchanged. The legal pages also change: the Terms and the Acceptable Use Policy say plainly that permission to scan a target, and the liability for scanning one without it, are yours, and the privacy policy covers ModMail support tickets and the browser extension 0.3.0. The Terms page shows the new date and signed-in users see a one-time notice about it, but nobody is asked to accept again. If you self-host, pull v3.9.5 or rebuild from source. No database migration is needed.

### Changes
- [Package] **[SECURITY]** **Advisories in the Build and Test Tools Are Gone**
  cross-spawn (critical), vite, brace-expansion and minimatch (high) and the ESLint, typescript-eslint and Vitest packages (moderate) all moved to versions that carry the fixes. The brace-expansion pins in package.json were the reason that one stayed vulnerable, so they now point at the patched releases. None of these run in production, but they run on every contributor's machine and in CI. The browser extension's packaging step had three more, all minimatch reached through archiver, and now resolves a patched minimatch.
- [Package] **[CHANGED]** **jsPDF Removed**
  jspdf and jspdf-autotable were declared but never imported anywhere, and they were the only thing pulling in dompurify and about 25 other packages. They are gone, along with the dompurify advisory. PDF reports are unaffected, since they never used them.
- [Package] **[CHANGED]** **Everything Else Moved Up Within Its Major**
  Radix UI, React 19.3, Stripe, the AI SDK, Tailwind, lucide-react, recharts and the rest took their latest minor and patch releases. No major versions changed.
- [Puzzle] **[CHANGED]** **Extension Privacy Section Matches the Extension**
  The privacy policy's browser extension section now says exactly what version 0.3.0 of the extension sends and keeps: Site Alerts drops the query string and the part after #, cuts a path that holds a secret (such as a password-reset link) down to the site's root, and never looks up local names like .local or .internal; a scan you start leaves out the part after # and any user name and password; and the list of what is stored on your device is now complete. It also says what older versions did differently.
- [FileText] **[CHANGED]** **The Terms Say Plainly Who Answers for an Unauthorized Scan**
  The Terms of Service and the Acceptable Use Policy now state that you alone are responsible for having permission from the owner or operator of every target you scan, whether you submit it on the website or through the API, the browser extension or the CLI, and that a scan being allowed to run is not that permission. If you scan something you were not allowed to, the liability is yours, and the indemnification clause now names claims from target owners and law enforcement. The Acceptable Use Policy opens with this as its first section, which the extension and the CLI can link to directly. You are not asked to accept the terms again for this change.
- [FileText] **[CHANGED]** **A One-Time Notice About the New Terms**
  The Terms of Service and the Acceptable Use Policy now show December 6, 2026 as their last-updated date. If you are signed in and accepted the terms before then, you see a short notice saying what changed, with links to the two sections. Dismiss it and it stays dismissed. You do not have to accept anything, and the browser extension and your API keys keep working. Self-hosters get two settings for this, Terms last revised and Terms revision summary, separate from Terms last updated, which is still the one that asks everyone to accept again.
- [FileText] **[CHANGED]** **Privacy Policy Covers ModMail Support Tickets**
  The privacy policy has a section on the Discord support bot: what a closed ticket's transcript keeps, what is not saved, who can read it, and how to ask for it to be deleted. Transcripts are kept until you ask for them to be deleted. The privacy page now shows its own last-updated date.

---

## v3.9.4 - November 29, 2026
**Sign-In Lock Counts First**

Sign-in attempts are now counted before the password is checked, so many attempts at once can't get past the lock. Each account allows a fixed number of attempts per hour across all addresses, but an attempt used to be counted only after its password had been checked, so a burst of attempts sent at the same moment all got checked before any of them counted. If you self-host, pull v3.9.4 or rebuild from source. No database migration is needed.

### Changes
- [Lock] **[SECURITY]** **Attempts Are Counted Before the Password Is Checked**
  Every sign-in now uses up one of the account's attempts before its password is checked, so no more than the hourly limit are checked however many arrive at once. A correct password still clears the count. When someone uses up the limit with wrong passwords, you now get an email saying so, with the number of failed attempts and the address the last one came from. Before, it was only sent when many attempts arrived at the same moment, so a steady run of wrong passwords never set it off.

---

## v3.9.3 - November 28, 2026
**Extension Scans Stay Private**

Scans from the browser extension were public. The extension never says whether a scan should be public, so the server used your account default, and that default is public unless you changed it. Its findings then appeared on the public page at /host/<hostname>, readable without signing in, and that included the auto-scans it runs on sites you only visited. From this release the server keeps every scan from the extension private unless the request explicitly asks for a public one, and scheduled scans are private too. This protects copies of the extension that are already installed, so there is nothing to update in your browser. Scans you start from the web app, the CLI or your own scripts work as before. If you self-host, pull v3.9.3 or rebuild from source. No database migration is needed.

### Changes
- [Puzzle] **[SECURITY]** **The Extension's Scans Are Private Unless You Ask**
  The server now recognises a scan that comes from the extension by the Origin header the browser adds to it (chrome-extension:// in Chrome, Edge and Brave, moz-extension:// in Firefox), and by an API-key request that carries the Sec-Fetch-Site header only a browser sends (the CLI and Node scripts do not). A web page cannot forge either. Such a scan, quick or deep, manual or automatic, is private unless the request sends isPublic: true. Scans that were already public stay public: open one from History and switch it to private to take it off the public host page.
- [Timer] **[SECURITY]** **Scheduled Scans Are Private**
  A scheduled run used your account default too, so a weekly scan published its findings every week without anyone deciding that. Runs are private now. You can still make a single run public from its menu in History.
- [Lock] **[CHANGED]** **Plain Words Where a Scan Can Become Public**
  The scan form's privacy switch and the account setting now say what public means: anyone can read the findings at /host/<hostname> without signing in. The scan form shows it on phones as well, where the hint used to be hidden.
- [Database] **[ADDED]** **Two Privacy Controls for Self-Hosters**
  NEW_ACCOUNT_SCANS_PRIVATE, under Scanning in the admin settings, starts every account created after you turn it on with private scans. It is off by default and existing accounts keep their setting. npm run db:privatize-extension-scans is an optional one-time cleanup that makes public scans started with an API key before a cutoff private and clears the host pages they fed. It is a dry run unless you pass --apply. The database does not record which client started a scan, so it also catches public scans from the CLI and your own scripts.

---

## v3.9.2 - November 21, 2026
**Nothing You Use Changed**

This release changes nothing you use. Every page, scan, check, setting and API response works exactly as it did in 3.9.1. What changed is underneath: the Node.js runtime and the libraries VulnRadar is built on, updated to close security issues published after 3.9.1 shipped. Two of them were critical: one in Node.js itself that is being exploited in the wild, and an unauthenticated remote code execution in the image handling of Next.js, the framework the app runs on. One setting changed as well: pages rendered on request are now kept in memory instead of written to disk, which closes a way to fill a server's disk with requests for pages that do not exist. If you self-host with Docker, pull v3.9.2. If you run from source, run npm ci, rebuild and restart. Nothing else is needed: nothing to configure, and no database migration.

### Changes
- [Package] **[SECURITY]** **Next.js and Six Libraries Moved to Fixed Releases**
  Next.js 15.5.29 fixes an unauthenticated remote code execution through image optimization, a denial of service through Server Actions, cache poisoning on self-hosted servers, and HttpOnly cookies leaking through a response header on the Edge runtime. nodemailer 10.6.0 fixes how it reads email addresses, where a crafted address could tie up the mailer or deliver to a domain other than the one written. zod 4.6.7 stops an oversized input from exhausting memory while it is being validated. undici, sharp, source-map-js and DOMPurify each move to the first release that fixes their advisories, two of which were TLS certificate checks that could be skipped. None of these updates changes how VulnRadar behaves.
- [Server] **[SECURITY]** **Made-Up Addresses Can No Longer Fill the Server's Disk**
  The pages for a single check, a check category and a comparison with another scanner accept any name in the address and render a page for it on request, a not-found page included. Next.js, the framework underneath, keeps what it renders that way, and by default it writes each one to the server's disk and keeps it there through restarts. A pen test of another site built on Next.js filled its disk exactly like that, about 126 KB per made-up address and no account needed, and a hosting panel stops a server that runs out of space. VulnRadar now keeps those pages in memory only, up to a fixed size with the least recently used dropped first, so requests like that cannot grow the disk at all. Pages built ahead of time are served exactly as before.
- [Container] **[SECURITY]** **The Docker Image Runs on a Patched Node.js and Alpine**
  The published image moves from Node.js 22.23.2 to 22.23.5, which fixes CVE-2026-111497, a critical Node.js vulnerability that is being actively exploited, and three others. The image also takes Alpine's current OpenSSL, zlib, musl and PostgreSQL client libraries when it is built, rather than whichever versions the base image happened to include, which closes the OpenSSL and libpq advisories the weekly scan of the published image found. The base image is now pinned by digest as well as by version, so a rebuild cannot silently land on a different base image.
- [ShieldCheck] **[SECURITY]** **The Release Verifier Itself Was Out of Date**
  The image carries cosign, the tool the self-updater uses to check that a release really came from us. The copy it shipped was built with a Go release that has since had over a dozen security fixes. It is now the cosign 3.1.4 release build, compiled with Go 1.27.3, which has those fixes, and checked against the checksum Sigstore publishes before it goes into the image. Release verification works exactly as before.
- [Wrench] **[SECURITY]** **The Test Runner No Longer Ships in the Image**
  vitest and its coverage plugin were listed as things the app needs to run, so every published image carried the test runner and vite, the build tool under it, which had advisories of its own. They are listed as development tools now, so the image leaves them out. An install from source still downloads them to build and test with, and their advisories concern a development server that VulnRadar never starts.

---

## v3.9.1 - September 8, 2026
**Handed the Whole Book, Remembering None of It**

The assistant kept forgetting the changelog seconds after being handed it, and the reason was that we were handing it too much. Loading /changelog sent the complete release history, every description of every change since the first version, in a single message: half a megabyte, about 107,000 tokens, for one slash command. Nothing rejected it, which is why it went unnoticed for two releases. It simply crowded out everything else, and the request went out twice because a stale copy of the previous load was still in the array beside the fresh one. That command now sends a compact index instead, with the recent releases in full and every older one still listed, and the full history stays behind the retrieval that pulls in whatever an actual question matches. A test now measures the real files against the real budget, so the next one to outgrow it fails a build rather than quietly costing somebody the context they just loaded. The chat sheet on a phone also stopped being a desktop panel stretched to fit.

### Changes
- [Bot] **[FIXED]** **The Chat Assistant Forgot The Changelog Instantly**
  Typing /changelog in the AI chat used to load the entire release history into the conversation at once, which was so much text that the assistant could not actually use it and answered as if it had never seen the changelog. It now loads a short index instead: full detail for recent releases, titles only for older ones, so every release is still listed and asking about an older one still pulls in its full details.
- [Layers] **[FIXED]** **Every Loaded Command Was Sent Twice**
  Content you loaded into the AI chat, like a command's reference material, was being sent to the assistant twice, because of a bug that let a broken check silently pass. With the changelog grown very large, sending it twice could push a single request over the size limit, so the assistant would silently lose part of what it had been given. Both places that build these messages now share one corrected check.
- [Gauge] **[ADDED]** **An Out Of Date Limit On What The AI Chat Could Load**
  The AI chat splits its capacity between your conversation and any reference material you load, like the changelog or documentation, and silently drops anything past that limit. The limit was based on rough, outdated estimates, so loading the changelog alongside other material could push earlier content out with no warning. This is now checked automatically, and anything too large is marked as cut off instead of silently disappearing.
- [Smartphone] **[FIXED]** **The Mobile Chat Sheet Was Sized For Desktop**
  On a phone, the AI chat opens as a full-screen sheet, but everything inside it, replies, code snippets, and the quick-start buttons under the greeting, was sized for the much smaller desktop panel, making text hard to read and buttons hard to tap. Text and buttons are now sized up on phones, the send and menu buttons are easier to tap, and a disclaimer strip tucks away while the on-screen keyboard is open so the reply has room to show.
- [CalendarClock] **[FIXED]** **A Generated File Recorded The Day It Was Made**
  Some files the product generates automatically, used for search and documentation, included the exact date they were built, so rebuilding them on a different day made them look different even though nothing had actually changed, which could wrongly fail automated build checks around midnight. These files no longer include the build date, so generating them twice now produces identical results.

---

## v3.9.0 - September 8, 2026 **(highlights)**
**Things That Fail Without Saying So**

Ninety-eight changes, and the thread running through nearly all of them is the same: something that failed without saying so. An alert that marked itself as sent before trying, and so went quiet for the rest of the outage. A weekly email that could arrive every six hours. A scan that answered with a full report it had never saved. Workers that recorded a healthy pass when every item in it had failed. A daily limit that stopped applying the moment the database struggled, and a scan that reported four sections as clear without running them. Seventeen of the entries are security: a share link that republished the address somebody else had typed, complete with the token in it; impersonation that could change an account's email and password and leave no trace; subscription events keyed on the customer rather than the subscription, so an abandoned plan could cancel a live one; and a data export that promised everything it held on you and named a third of it. The admin panel had a header that let rows paint through it, placeholders that drew a different shape from the thing arriving, and roles that could not use the permissions they were given. Every contact link on the site went to an error page, and the fix was to stop putting addresses in the page at all. Along the way the scanner learned fourteen new checks, our own accounts got short links on our own domain, and verified domains got a page of their own.

### Changes
- [Bot] **[FIXED]** **The Chat Answer Arrived All At Once**
  The AI assistant normally types its answer out gradually as it writes, but for anyone self-hosting VulnRadar behind their own reverse proxy, a common way to run a website, the proxy was holding the whole reply back and releasing it in one lump once the assistant had finished. It looked like the assistant had frozen for twenty seconds and then pasted a finished answer. The reply now tells the proxy not to hold it back, so self-hosted setups stream properly with no extra configuration needed.
- [Crosshair] **[FIXED]** **A Heading That Changed Size While You Watched**
  The email verification page shows a loading message and then swaps to a result: verified, expired, already verified, or failed. The loading heading was a different size to the result headings, so on a phone the text visibly grew or shrank the moment the answer arrived, on an otherwise still screen. The heading now stays the same size throughout. The staff invitation page had copied the same mistake and was fixed too.
- [Layers] **[FIXED]** **Four Pages Had Each Built The Same Error Box**
  Several pages, Assets, History, Repos and Shares, had each built their own slightly different error message for when a list fails to load, instead of sharing one, and announced it to screen readers inconsistently. They now share a single, consistent, properly announced error message. Also fixed: a too-small show or hide password button on several forms, a few badges and buttons using colours that clashed with the app's light or dark theme, and an admin error screen that had drifted from the shared design.
- [Shield] **[SECURITY]** **A Production Backup Was Being Copied Into Every Build**
  A configuration file meant to exclude sensitive files from the build process was excluding a folder that does not exist instead of the one that actually holds backups. As a result, an encrypted production database backup, the file holding its decryption details, and a large source archive were being pulled into every release build. None of this reached the software actually published to users, since only specifically listed files make it into the final release, but it should never have been included at all. The setup is now fixed in both places it needed to be.
- [Eye] **[ADDED]** **Automatic Checks Against Two Kinds Of Data Leaks**
  Our own documentation and source code have twice accidentally included information that should not have been public: a real server address left in an example configuration for several releases, a minor risk since the address itself held nothing sensitive, and separately, backup database files that ended up somewhere they should not have. Automatic checks now scan our documentation for real-looking addresses and passwords, and scan the codebase for anything shaped like a database backup, catching both kinds of mistake before they can happen again.
- [Settings] **[FIXED]** **A Few Small Inconsistencies Fixed Across The App**
  Several small inconsistencies were cleaned up. Scan tags had three different maximum lengths enforced in different places, so a suggested tag could pass one check and then fail to save. The same severity level showed as Info in one place and Informational in another for the same finding. A list of publicly accessible pages was written out by hand rather than generated automatically, which risked accidentally locking visitors out of pages that should stay public the next time the product's version number changes. All of these are now fixed.
- [UserCog] **[ADDED]** **Who Blocked This Domain**
  Domain owners can now switch scanning off for their own domain, using the same list staff use to block domains during an incident. Previously the admin list did not show who created a block, so there was no way to tell whether a domain had been blocked by our staff or opted out by its own owner, or who to ask before removing the block. The list now shows who blocked each domain, and still shows that information even if the staff member who did it has since left.
- [Container] **[CHANGED]** **Reverse Proxy Setup Mistakes That Give No Error**
  For anyone self-hosting VulnRadar behind a reverse proxy, the layer in front of the server that routes web traffic, the setup guide now documents four silent mistakes: a duplicated header, an unnecessary setting removed since the product does not need it, a default one-minute time limit that can cut off a long AI check the app cannot control, and a proxy setup that can leave the server reachable directly from the internet. Two errors in the guide itself were also corrected.
- [CreditCard] **[FIXED]** **Every Payment Record Was Storing A Blank Reference**
  Our payment processor changed how it structures some of its data, and a coding flaw let this slip through unnoticed, so every payment recorded since then was missing the reference number that links it back to the processor. Nothing looked broken to customers, but it meant a refund or a lookup in our admin tools had no way to trace back to the original transaction. This is now fixed, with a safeguard against the same kind of silent failure happening again. A related bug could also have shown a successful subscription cancellation as failed; that is fixed too.
- [Puzzle] **[FIXED]** **Report Export Was Broken In The Chrome Extension**
  In the Chrome version of the browser extension, exporting a scan report as a PDF, SARIF, Markdown or JSON file failed immediately, due to a Chrome-specific coding mistake; Firefox was unaffected. Four related bugs were fixed alongside it: clicking a scan in Recent Scans opened the wrong page, opening the extension's popup could use up a daily scan allowance for no reason, turning every check category off actually ran every category instead of none, and an unfinished scan was shown as clean rather than incomplete.
- [Keyboard] **[FIXED]** **The Command Line Tool's Data Output Was Broken**
  VulnRadar's command-line tool can print results in a structured format meant for other programs to read automatically, but ordinary status messages were being mixed in with that data, so anything reading it would fail. Status messages are now kept separate from the structured output. Several confusing error messages when using the wrong combination of options were also cleaned up, and the tool no longer accepts a wait time of zero, which used to report a timeout without checking anything.
- [Database] **[FIXED]** **Database Updates Could Run Without A Backup**
  Before applying a database update, VulnRadar first tries to take a backup. On certain hosting setups, that backup step could fail quietly and the update would proceed anyway, including changes that permanently alter or remove data, with no backup to fall back on. There is now always a working backup method available, so an update can no longer proceed without one. Two related repair scripts that could wrongly report success even though they had failed, or had not run at all, were also fixed.
- [CheckCheck] **[FIXED]** **A Safeguard For Our Own Testing Process**
  This is an internal fix with no direct effect on how VulnRadar works for you. Our automated testing system has a safeguard that catches cases where test files are accidentally skipped during a run, but that safeguard itself could theoretically be silently disabled by a future update to the testing tools we rely on. It is now anchored more reliably, so it cannot quietly stop working without being noticed.
- [Mail] **[CHANGED]** **The Emails Were White**
  Every email VulnRadar sends, like scan alerts and account notices, used to render as a plain white card, even though the product itself uses a dark theme everywhere else, so emails looked like they came from a different company. Emails are now dark to match the rest of the product, with extra care taken so email apps like Gmail, Apple Mail and Outlook.com display the dark colours correctly instead of auto-inverting or overriding them.
- [Radar] **[FIXED]** **One DNS Security Fact, Reported Once**
  A domain that had simply never turned on DNSSEC, an extra layer of protection against forged DNS answers, used to get three separate findings repeating the same underlying fact, burying the one plain-language note under two more alarming-looking ones. Checks are now precise: no DNSSEC gets one clear note, and a half-finished DNSSEC setup, which can make a domain unreachable for some visitors while looking fine to its owner, now gets its own specific warning instead of being lumped in.
- [ShieldCheck] **[FIXED]** **Four Security Headers That Were Not Real Findings**
  Four checks used to flag things that were not real problems. A missing Referrer-Policy header was flagged as leaking page addresses, but browsers have prevented that by default since 2020 regardless of the header. Another flagged header re-enables an old browser protection that has since been removed for having its own security bugs. Two more protected things that no longer matter: a discontinued browser plug-in, and a setting that only works somewhere else. All four are gone from reports now, so scans produce fewer irrelevant warnings.
- [Bug] **[FIXED]** **A Security Check Was Looking For The Wrong Thing**
  A check for cross-site scripting, a common attack where malicious code runs in a visitor's browser, was flagging a harmless, twenty-year-old coding pattern that appears on a huge share of websites and does nothing dangerous, wrongly scoring those sites as high risk. A correctly written version of the same check existed but was never actually the one running, due to a mix-up. The correct version now runs, and only flags this pattern when it is genuinely being used to read cookies or page data.
- [FileSearch] **[FIXED]** **Several Checks Were Flagging Ordinary Text**
  Several checks were flagging things that were not real problems, because they searched for certain words anywhere on the page instead of checking how they were used: an article mentioning a weak encryption method scored worse than a page using it, and a harmless phrase like password reset form triggered a warning meant for exposed secrets. A separate check meant to catch missing input validation had never once correctly fired, because its search terms also matched common, unrelated code, so it always wrongly assumed validation was present. All of these now look for the real thing.
- [AlertTriangle] **[FIXED]** **An Outdated Vulnerability Flagged On Every Grafana Scan**
  A check that detects the Grafana dashboard tool used to cite a serious, publicly known vulnerability from 2021 on every site running Grafana, regardless of version, even though that vulnerability was fixed years ago in current versions. A fully up-to-date, current Grafana installation was being told it had a critical flaw it was never exposed to, the kind of wrong result that makes a report harder to trust. The check now compares the actual version found against the versions that were genuinely affected before citing the vulnerability.
- [MessageSquare] **[SECURITY]** **Anyone Could Rewrite Someone Else's Chat History**
  The support chat widget saves each conversation under an identifier chosen by your browser, but saving had no check confirming you actually owned that conversation. Anyone who learned another person's conversation identifier could overwrite their chat history with their own messages, which would still appear to be from that person, including to support staff reviewing it. Saving is now restricted to the account that owns the conversation, while still letting someone who starts chatting before signing in keep that conversation once they log in.
- [Users] **[FIXED]** **Plan Limits That Two Clicks Could Get Around**
  Creating an API key, a webhook, a team, or a team invitation checked your plan's limit and then saved the new item as a separate step. Two such requests sent at nearly the same moment could both pass the check before either was saved, letting an account end up over its plan's limit with nothing catching it afterwards. The limit is now enforced at the moment of saving, not just checked beforehand. A related issue, where clicking the same team invitation link twice showed a generic error instead of you already accepted this, was fixed too.
- [MailOpen] **[ADDED]** **Announcement Emails Used To Start From A Blank Box**
  Emails VulnRadar sends automatically, like scan alerts, are built from carefully reviewed templates. Emails written by a person, like announcements to every registered user, were not: the tool for writing them was just an empty box, so what reached your inbox depended entirely on whoever wrote it that day. There are now seven ready-made templates for common announcements, and each one automatically limits who receives it based on their notification preferences, so an announcement only reaches people who actually opted in to that type of email.
- [ShieldAlert] **[SECURITY]** **A Security Gap In New Announcement Email Templates**
  While building the new announcement email templates described above, a security gap was found: two of the templates let the person writing the email choose the text on a button, and that text was not being safely handled before being placed into the email's underlying code, meaning specially crafted text could have injected unwanted content into an email sent to every registered user. This was caught by a newly written test before it caused any actual problem. The text is now safely handled, and any link a writer chooses is restricted to a valid web address.
- [ScanSearch] **[ADDED]** **Fourteen New Security Checks Added**
  Fourteen new checks were added, focused on real problems rather than box-ticking. Several check whether a site's script-blocking policy actually works rather than just existing on paper, including a security setting left as an unfilled placeholder. Others catch credentials accidentally exposed on a page, such as temporary cloud storage access links and passwords typed into a web address, a caching mistake that could hand one visitor's login session to another, and exposed configuration or status files that reveal more than they should.
- [FileSearch] **[ADDED]** **A Security Contact File Check Now Actually Checks It**
  Many sites publish a security.txt file that tells researchers who to contact if they find a vulnerability, and it is meant to include an expiry date so the contact details do not go stale. The check for this file only confirmed it existed, without checking whether it had actually expired, so a years-old, outdated contact file passed silently. It now checks for both a missing file and an expired one, and a few outdated-library detection rules were also improved, including one that could mistake an unrelated library for a well-known one because of a similar name.
- [Radar] **[FIXED]** **VulnRadar Scanned By VulnRadar**
  Our own documentation pages, which explain each check with example vulnerable code, were failing our own scan, because of a bug affecting any site with a documentation page: simply writing about a vulnerability, for example naming a risky function, could make the scanner think the page was actually using it. Separately, a rule meant to quiet warnings on API documentation pages was too broad, silently switching off checks for leaked secrets, including a critical one, on almost any page with a few common words, so a genuinely leaked key there would never have been reported. Both are fixed.
- [Globe] **[ADDED]** **Links To Other Security Tools Added To Reports**
  Scan results now include links to fourteen other security and reputation services for the same site: whether anyone has flagged it as malicious, what else is hosted alongside it, and independent tools that run their own grading tests. These are plain links, not automatic lookups, which would mean paying to check other people's sites and sending them to a third party without their knowledge. Links to services that visit the site themselves are marked, since clicking one leaves a trace in that service's logs, and none appear at all for a private or internal address.
- [ShieldAlert] **[SECURITY]** **An Admin Safety Check That Could Be Bypassed**
  Deleting an account permanently in the admin panel is meant to always require re-entering the administrator's password, as a safeguard against a stolen admin session. The check only recognised one of three ways the delete could be triggered, so a stolen session could delete an account another way without ever being asked for the password. This is fixed. Two related gaps were closed too: enabling two-factor authentication used to leave existing sessions active instead of ending them, and an access key created from a stolen session kept working even after a password reset.
- [Eye] **[SECURITY]** **Support Staff Could Read Every Customer's Webhook Secrets**
  Webhooks let VulnRadar notify another service automatically, like a Slack or Discord channel, and the address it posts to is itself a secret: anyone holding it can post into that channel. Opening a customer's account in the admin panel showed those addresses in full to any staff member with basic account access, even our lowest support tier with no ability to change anything, so a broad group of staff could collect every customer's webhook secrets just by browsing the user list. The panel now shows only which service each webhook points to, not the full address.
- [Lock] **[SECURITY]** **The Lockout Message Told You Whether An Account Existed**
  Everything about signing in is deliberately designed to never confirm whether a given email address has an account with us, since that information is useful to an attacker building a target list. One place broke that rule: the message shown after too many failed login attempts only appeared for an email that really did have an account, so repeatedly guessing wrong passwords was a reliable way to find out if an address was registered. This is fixed: the same message and behaviour now appears regardless, giving nothing away either way.
- [CreditCard] **[FIXED]** **Two Ways To Pay Us And Get Nothing**
  Buying add-on credits, for extra code review or browser scanning minutes, was confirmed in your browser, with a backup meant to catch a dropped connection before that confirmation completed. That backup did not actually work for two of the three credit types, so a dropped connection at the wrong moment could charge you with no credits added and no record of it. This is fixed. Separately, two features meant to be free were mistakenly charging your paid balance by default, including one that runs automatically with nothing on screen showing it happened. Both now default to not charging.
- [Database] **[FIXED]** **A Database Backup Could Restore With Duplicate Rows**
  The tool that produces a full database backup had a subtle bug in how it paged through large tables, which could cause it to skip some rows entirely and duplicate others, without any error appearing during the backup itself. The problem only became visible later, when someone tried to restore that backup and it failed because of the duplicated rows, which looks like a restore problem rather than what it actually was: a broken backup. This is now fixed, and backups produced going forward are reliable again.
- [Timer] **[FIXED]** **A New Security Check Could Freeze On A Bad Page**
  One of the credential-detection checks added earlier the same day had a coding pattern that could take an extremely long time to process on a page constructed in a particular way, nine seconds on a small test page. Since VulnRadar scans pages chosen by whoever submits a scan, a page crafted specifically to trigger this could have tied up server resources on demand. This was caught and fixed the same day: the check now runs quickly on any input, and an automated safeguard tests every new check against a batch of deliberately awkward pages before it ships.
- [Puzzle] **[FIXED]** **Turning On Every Check In The Extension Disabled One**
  In the browser extension, ticking every single check category in Options actually switched off Active Probing, one specific check type, due to a mismatch in how everything selected was read by the scanning engine. The settings screen showed everything on, Active Probing included, but it silently never ran. This is fixed. Two related bugs were fixed too: the extension's popup could get stuck on a loading spinner forever after a scan technically succeeded, and pasting an invalid or revoked API key could still show as Connected with no indication it had been rejected.
- [Timer] **[FIXED]** **Fixing The Command Line Tool's Timeout Handling**
  VulnRadar's command-line tool, often used in automated build pipelines, had a timeout setting that did not actually work: a request that was accepted but never answered could hang indefinitely, forcing the whole automated job to be killed externally. At the same time it gave up too quickly in the other direction, failing an entire run after a single temporary network hiccup, even though the scan itself was completing successfully. Temporary failures are now retried automatically, while genuine errors like a wrong access key still fail immediately.
- [GitMerge] **[FIXED]** **A Build Check That Could Have Shipped A Broken Extension**
  This is a fix to how we build and test the browser extension internally, with no direct impact on what shipped to users. The command used to package the extension for release was broken, but our automated checks were not actually testing that command, so this could have gone unnoticed until an attempted release failed or shipped stale content. The checks now test the real packaging step, and the extension's own test suite, previously not running anywhere at all due to a separate setup mistake, is now included too.
- [List] **[FIXED]** **Scan History Was Capped At One Hundred Scans**
  Your scan history only ever loaded the hundred most recent scans, so anyone with more than that could not reach their older scans at all, no matter how they searched or filtered. There is now a button to load more, so history keeps growing as you use it. Two smaller bugs were fixed alongside: changing your email address always failed because the form never actually asked for the password it has always required, and two scan options, screenshot and port checks, appeared selected on a sign-in scan but were silently ignored, since that scan type does not support them.
- [ShieldAlert] **[SECURITY]** **A Tiny Page Could Freeze The Whole Server**
  Three of the patterns our scanner uses to search page content had a flaw that could make them take an extremely long time on a specifically crafted page, in the worst case thirty-eight seconds for a page of only a few dozen meaningful bytes, and this needed no account to trigger. Because the check ran as one uninterruptible step, this could stall the server for every other user at the same time, not just the person who triggered it. All three are now fast regardless of the page's content, and a safeguard now checks for the same weakness elsewhere in the scanner.
- [ShieldAlert] **[SECURITY]** **A Block Button That Blocked Nobody**
  In the security alerts panel, a button offered to block the account an alert was raised against, but clicking it only recorded a label saying the account had been blocked, without actually blocking it or ending its sessions. The audit log then showed the account as blocked, so anyone reviewing the incident later would wrongly believe it had been handled. The button now genuinely blocks the account, and the log only records that once it has happened. A related mix-up, where one moderator action also revoked a customer's API keys under a permission only meant to end sessions, was fixed too.
- [UserCog] **[FIXED]** **The Admin Panel Asked For A Password And Then Said No**
  Several action buttons on the admin user page did not check whether a staff member's role actually allowed that action, so a lower-permission staff member could type in their password to confirm something, only to be told afterwards they were not allowed to do it, undermining the whole point of asking for a password. Permission checks now live in one shared place, so a button and what the server allows can no longer disagree. A couple of related display bugs, where one failed section could take down an entire admin tab or wrongly claim a feature was unavailable, were fixed too.
- [ShieldAlert] **[FIXED]** **A Timed-Out Scan Said Three Checks Came Back Clean**
  When part of a scan runs out of time before finishing, the report is supposed to mark whichever sections did not complete so they do not look like a clean result they never actually earned. That marking only covered three of the six sections that could be cut short, so the other three, including Active Probing, one of the more thorough and slower checks, would be reported as having run and found nothing, when really they never ran at all. All sections that were cut short are now correctly marked as incomplete rather than clean.
- [Eye] **[SECURITY]** **A Public Page Could Publish The Link You Actually Scanned**
  Public scan report pages, which need no account to view, were including your scan's full internal data rather than just the specific fields meant to be shown. One of those extra fields records the original address you typed in before any redirect happened, so if you scanned a link that redirects, like an invitation or password reset link, the original link, including any private token in it, could end up published on a page anyone can view. This is fixed: the public page now only ever includes a specific, intended list of fields, closing this gap.
- [Gauge] **[FIXED]** **The Daily Scan Limit Failed Open During Database Trouble**
  Checking how many scans you had already used today was meant to compare that count against your plan's daily limit, but if the database had trouble answering, the system treated the error as zero scans used, meaning the daily limit stopped being enforced during any database slowdown, for every kind of scan. This now fails the other way: if the count cannot be confirmed, the scan is blocked with an honest error instead of silently being let through. On the billing page, an unreadable count now shows as nothing rather than a misleading zero.
- [BellRing] **[FIXED]** **The Alarm Switched Itself Off At The Moment It Went Off**
  This is an internal reliability fix. Our background systems are monitored so that a repeated failure triggers an alert to our team, but the alert was being marked as sent before actually confirming it went through, and a failed delivery, for example a broken notification link, was never noticed or retried. So if the very first alert attempt failed, our team could go the rest of an outage with no further warning. Alerts now only count as sent once delivery is confirmed, so a failed one keeps trying, which helps us catch and fix problems faster.
- [MailOpen] **[FIXED]** **The Weekly Summary Could Arrive Every Six Hours**
  The weekly security summary records that it was sent in a separate step after actually sending it, so anything going wrong between those two steps left your account still marked as due. Since the job that sends these runs several times a day, the same weekly summary could go out again on the next run, and again, instead of only once a week. The record is now made before the email is sent, as one combined step that also double-checks you are genuinely due, so a failure now costs one skipped week at worst rather than repeated duplicates.
- [Database] **[FIXED]** **A Scan That Was Never Saved Still Showed You A Report**
  If a signed-in scan failed to save to your history, it still completed and showed you the full report as normal, but with no record behind it, and that silently skipped everything depending on a saved scan: auto-tagging, the scan-complete email, critical-findings alerts, and any webhook notifications you had configured. If you had an integration listening for scan results, it would have received nothing, with no indication anything had gone wrong. The response now clearly states whether the scan was actually saved, and explains why when it was not.
- [FileDown] **[FIXED]** **Download My Data Left Out Two Thirds Of Your Data**
  The download my data export is meant to gather everything we hold about your account, but it had fallen behind: it only pulled from 25 of the 65 places in our database that can hold your information, missing categories added over the following two years, including your support conversations, credit purchases, verified domains, and usage records. All of that is now included, and the export now explains what is deliberately left out and why, such as active password-reset links, since returning a working credential in a downloadable file would be a security risk, not a privacy benefit.
- [Trash2] **[SECURITY]** **Deleted Accounts' Messages Could Live On A Shared Ticket**
  Deleting your account is meant to remove or anonymise everything you wrote, which had already been fixed once for notes on individual scan findings. The same gap was still open for support tickets: a ticket you opened yourself is deleted with your account, but a reply you wrote on someone else's shared ticket was not, so your message and name could remain visible on their ticket after your account no longer existed. This is now fixed, along with an automated check that catches this kind of gap for any new database field added in future.
- [Share2] **[ADDED]** **A Way To Follow Along, Once, Without Being Asked Twice**
  The landing page now has a gentle invitation to follow the project on social media, deliberately built to be as unobtrusive as possible: it is not a pop-up that blocks the page, it only appears once you have scrolled partway down, it can be dismissed with the Escape key, and it does not animate if your device is set to reduce motion. Once you dismiss it, it will not appear again on that browser. A self-hosted copy with no social accounts configured shows nothing at all.
- [Share2] **[SECURITY]** **A Shared Report Published More Than The Report**
  A shared scan report link was returning the scan's entire internal data record instead of just the fields an actual report needs. Most of that was harmless, but not all: when a scanned page redirects, we keep the originally typed address so the report can note it. Combined with a site badge that tracks whoever scanned a URL most recently, that could have republished a link somebody else had typed, including a private token in an invitation or password-reset link. The response is now built from a specific, named list of fields, closing this gap.
- [BarChart3] **[SECURITY]** **A Site Score Chart Had No Limit On Repeated Loads**
  The chart on a site's page that shows its risk score over time had to search through every public scan we hold, rather than looking it up directly, which made it slow to run and easy to overuse. A similar page nearby already limited how often one visitor could load it, but this chart never had that limit, so anyone could hit it repeatedly and strain our busiest database. It now has its own separate limit, so viewing a site's page once only uses up one allowance, not two.
- [ShieldCheck] **[FIXED]** **Badges Did Not Load Outside GitHub**
  Every page and image we send includes a setting that stops browsers loading it on another website, which is right for normal pages but wrong for a badge, which exists to be embedded elsewhere. Badges kept working on GitHub because GitHub loads images through its own servers rather than showing them directly, so the one place everyone tested was the one place unaffected. Pasted onto your own site, a badge simply would not appear. Badge images can now be loaded anywhere. The two badge features that need you to be signed in still cannot be, to protect your account.
- [Link2] **[FIXED]** **Revoked Share Links Kept Showing Old Previews In Chat**
  When you paste a report link into Slack or Discord, those apps show a preview card with the site name and number of findings. We told them to store that preview for a year without checking again, so revoking the link stopped the report itself immediately, but the preview card kept showing the old information anywhere it had already appeared. A card for a site's report had the same issue after the scan behind it was made private. Both now expire after five minutes, which is still long enough to cover the burst of previews right after a link is pasted.
- [Eye] **[SECURITY]** **The Demo Scanner Returned A Site's Own Login Data**
  When a scan result is saved, we remove any login information and cookies from the response before storing it, since a saved record can be looked at long after the scan finishes. The free demo scanner, the only one you can run without an account, skipped that step and showed the target site's session cookies and login headers exactly as it received them. It now removes the same information as every other scan. The security checks themselves still read the real data while scanning, so what the scanner detects has not changed.
- [Webhook] **[ADDED]** **Webhook Secret Rotation And History Are Now On The Website**
  Webhooks let VulnRadar notify another system, like Slack or your own server, when something happens on your account. Two features already existed in our API but needed code to use: replacing a webhook's secret code, and viewing what was actually sent and received. Both are now buttons on the Webhooks page. History shows recent delivery attempts, including ones that got no response. Replacing the secret code asks you to confirm first, since it takes effect immediately, and shows the new code once; afterwards it is stored encrypted and cannot be shown again.
- [Timer] **[FIXED]** **Stuck Scans Now Clear Automatically, Not Only At Restart**
  A background task clears out scans that got stuck partway through, but it only ran when our server restarted, so a scan that got stuck at any other time stayed stuck until the next update. While it sat there, it still counted against the number of scans you are allowed to run at once, so a single stuck scan could quietly cost you a slot for days. This task now also runs every five minutes, not just at startup, and it still waits well past any scan's normal time limit before touching anything, so a scan that is genuinely still working is never cut short.
- [CalendarClock] **[FIXED]** **A Failed Scheduled Scan Could Block A Slot Forever**
  If a scheduled scan was created but something went wrong just before it actually started, nothing ever closed it out properly. It sat on your dashboard as a scan that never finishes, and it held one of your allowed concurrent scan slots until the server was restarted. Every other type of scan already handled this correctly; scheduled scans were the exception. Such a scan is now marked as failed with the real reason, so your slot is freed immediately and you can see what went wrong.
- [RefreshCw] **[FIXED]** **Scheduled Scans Could Run And Charge You Twice**
  When a lot of scheduled scans came due at once, we processed them in small batches, but the lock that stops a schedule being picked up twice was only held long enough for one scan, not the whole batch. Schedules near the back of a large batch had that lock expire while still waiting, so they ran again, scanned the site twice, and used two scans from your daily allowance instead of one. The lock is now extended as the batch works through, and its length is based on your actual scan time limit rather than a fixed fifteen minutes, so raising that limit cannot bring the problem back.
- [BellRing] **[FIXED]** **Two Background Checks Reported Healthy When They Weren't**
  Two automatic background jobs, domain re-verification and the weekly security summary, are meant to raise an alert after a run of failures. Both counted a run as successful as long as it did not crash outright, even when every item inside it failed, because each one quietly catches its own errors and moves on. A completely broken run therefore looked identical to a healthy one, the failure counter never increased, and the alert built for exactly this situation could never fire. A run that had work to do and finished none of it now correctly counts as a failure.
- [Database] **[FIXED]** **Automatic Backups Could Silently Stop Working**
  Only one backup can run at a time, but the lock holding that slot was not released if the backup process failed to start at all, as opposed to failing partway through. Every backup after that, whether scheduled or started by hand, was then turned away because one was supposedly already running, and each of those refusals was recorded as a successful night rather than a failure. Backups stopped happening and nothing told us. A failed start now releases the lock and is recorded as a failed backup, so the next attempt can run and an alert is raised.
- [CreditCard] **[FIXED]** **A Cancelled Subscription Could Cancel The Wrong One**
  If your billing record had ever ended up with two subscriptions attached, an old abandoned one alongside the one you were paying for, anything that happened to the old one was wrongly applied to your account. The clearest case was the abandoned subscription ending and taking your paid plan and supporter badge down with it. Every subscription update now checks which subscription it is about before making a change, and one you are not on is left alone. A genuinely lapsed account can still be picked up by a new subscription, so resubscribing is unaffected.
- [Gauge] **[FIXED]** **Late-Arriving Payment Notices Could Undo A Payment**
  Our payment provider, Stripe, does not guarantee that its notifications arrive in the order things actually happened, and it sometimes resends one if a delivery was uncertain. A notice saying your subscription had just been created could arrive after you had already paid, carrying an outdated snapshot from before the payment, and it would wrongly reset your account back to the free plan and remove your supporter badge. That notice is now treated as the oldest thing we can know about a subscription, so it can no longer overwrite anything newer.
- [CreditCard] **[FIXED]** **Changing Plans Could Bill You Twice**
  When you switched plans, we first asked Stripe about your existing subscription so we could move it to the new price instead of creating a second one. If that question failed, including from a timeout, we wrongly treated it as meaning you had no subscription and created a second one alongside the first, so you were billed for both every month with nothing in the app showing it. A failure now stops the plan change so you can try again, and a subscription is only treated as gone if Stripe genuinely confirms it. A few related billing checks had the same flaw and are fixed the same way.
- [ShieldAlert] **[FIXED]** **A Slow Response From Stripe Could Downgrade You**
  Looking up which plan a subscription belongs to would quietly swallow any error and answer as if there were no plan, which our system reads as the free plan. A single slow response from Stripe was therefore enough to drop a paying subscriber to the free plan and remove their supporter badge, on an event that was then marked as successfully handled. Errors are now passed through properly, so a failed lookup is retried instead of being treated as an answer, and we now distinguish between Stripe genuinely having nothing to report and Stripe simply being unreachable.
- [Wrench] **[FIXED]** **Failed Payments Could Wrongly Mark Your Account Past Due**
  A failed payment marked your whole account as past due even when it had nothing to do with your subscription: a one-off charge, an abandoned checkout's first invoice, or a retry on an account already cancelled. None of those has a later subscription payment to clear the warning, so it stayed on your billing page, and you could be emailed about a subscription you did not have. Past due is now only set when a renewal of your actual subscription fails, and clears once that renewal succeeds. A related bug that could erase a pending cancellation from your billing page was fixed the same way.
- [CreditCard] **[FIXED]** **An Unfinished Checkout Could Cancel Your Active Plan**
  Opening a second checkout to change plans, then not finishing it, still sends us a notice marked unpaid. We recorded that notice without checking which subscription you were actually on, so it wrongly reset your plan to free, marked your account incomplete, and pointed it at the checkout you had abandoned, even though the plan you were paying for was still active at Stripe the whole time. An unpaid checkout can no longer change an account that is on a different, still-active subscription. Your first purchase is unaffected, since there is nothing to protect at that point.
- [LifeBuoy] **[FIXED]** **A Contact Form Message Could Be Sent And Then Lost**
  Both contact forms sent two emails and told you we would get back to you, with the email being the only record your message existed. If our mail server was unreachable, a password had expired on our end, or the message bounced or hit a spam filter, it was lost: you were told it had arrived, and nobody here knew it existed. This matters most for the Security Issue category and the front-page form, used mainly by people with no account. Your message is now saved before sending, and you are told if it failed to send, so you can try again or email us directly.
- [ShieldCheck] **[ADDED]** **You Can Now Turn A Badge Off Yourself**
  A site badge could be created and its scope changed, and the ability to switch one off has technically existed since badges launched, but nothing in the product offered it to you. If you had embedded a badge on a site you no longer run, contacting us was the only option. There is now a Turn this badge off control on the Badge page. It asks you to confirm first, and it warns you that generating a new badge for that site afterwards gives it a new address, so any badge already placed elsewhere stays off rather than quietly coming back.
- [ScanSearch] **[FIXED]** **The Demo Scan Showed Untested Sections As Clean**
  A scan result is supposed to mark any part that did not finish, so it never looks like a clean result it did not earn. The free demo on our front page, the only scan you can run without an account, did not do this. When its checks ran out of time they came back as an empty pass rather than unfinished, so things like DNS records, certificates, reputation and exposed-file checks could be shown as run and clear when they had not completed. This was the same mistake already fixed elsewhere in this release; the demo was a leftover copy of it, and the report now names which checks ran short.
- [CreditCard] **[FIXED]** **Pricing Page Wrongly Promised More History On Paid Plans**
  Three places on the pricing page said paid plans keep your scan history for longer: the main heading, the explainer text, and the frequently asked questions section, which also feeds search engines and put the claim into search results too. None of it was true: scan history is unlimited on every plan, including the free one. The same wrong claim was already removed from the plan comparison cards in an earlier release, but these three copies survived that fix. All of them now show the real setting instead of a fixed number, the same way the cards and comparison table already did.
- [Layers] **[FIXED]** **Landing Page Overstated The Free Bulk Scan Limit**
  Two spots on the landing page advertised being able to scan up to 100 URLs in one go. That number is actually the top paid plan's limit, while a free account can only submit five at once, so following the advice on a free account got you a refusal instead of a scan. Both spots now state the free plan's real number alongside the top limit, pulled from the same source our system actually enforces.
- [FileSearch] **[FIXED]** **Around 770 Pages Had FAQ Content Nobody Could See**
  Around 770 pages, including the checks index, individual fix guides, category pages and two tool pages, published questions and answers meant for search engine results, but that content never appeared on the page itself. Search engines require this kind of content to be visible to visitors, and one part of the site already did it correctly. On the fix guides it was worse: the questions held answers that were never shown, so nobody could ever read them. That content now displays on every page, so the reasoning behind each check is actually readable, not just readable by search engines.
- [Wrench] **[FIXED]** **Prices And Limits Were Typed By Hand, Not Kept In Sync**
  The pricing page title, four pages comparing us to competitors, and our rate-limit documentation each had plan prices and daily limits typed in by hand, in some cases right next to a sentence explaining that those numbers actually come from our central pricing settings. All of them now pull from that source, so a price or limit change can no longer leave a page showing an outdated figure.
- [Share2] **[FIXED]** **Link Previews Named No Account On Social Media**
  When a VulnRadar link was shared on X (formerly Twitter), the preview card had no account attached, with a note in the code saying to fill it in once we had an account there, even though we already did: it is in the footer, on the landing page and in the site's own metadata. The preview card now reads the same account from that same source, so it, the footer and the site metadata cannot ever name different accounts, and anyone running their own copy of VulnRadar with a different account gets their own answer, not ours.
- [Globe] **[FIXED]** **Two Pages Wrongly Said Scans Run In Your Browser**
  The category pages and the API scanner page said that scans run inside your browser and that there is no extension to install. Neither is true: scans run on our servers, which is the whole reason the result matches what any stranger on the internet would see, and there is an optional browser extension available. Both pages now describe what actually happens.
- [UserCog] **[FIXED]** **Some Staff Roles Could Not Use Their Own Permissions**
  The staff account screen decided whether to show its Support and Danger Zone sections using one permission that had nothing to do with what those sections actually need. A billing role saw view-only access on the very screen holding the actions their role exists for, and the same flaw hid session revocation from security staff and hid chat bans from content staff. The underlying actions still worked if triggered directly; only the buttons to reach them were hidden. Each section now appears whenever staff can do at least one thing inside it, and every control still checks its own permission.
- [Key] **[ADDED]** **Two-Factor Lockout Had No Way Back**
  If you lost both your authenticator app and your backup codes, your account was locked out permanently: every way to turn off two-factor authentication needs you already signed in, and staff could not reset it by design. The only fix was editing our database by hand. Staff can now issue a one-time recovery code instead. It does not disable two-factor authentication: the code is emailed only to your verified address, is never shown to the staff who issued it, and getting back in still needs your password, email and a staff decision. It only works if your email was verified, and is logged.
- [Fingerprint] **[SECURITY]** **Staff Actions During Impersonation Were Logged As Yours**
  When a staff member signs in as you to help fix a problem, anything they did during that session used to be recorded in our activity log as you acting on your own account. The staff member's name appeared nowhere, and the only way to guess it happened was comparing timestamps against when the impersonation started, which failed if they closed the tab instead of clicking Stop. That information was always available to us internally; the log simply was not using it. The activity log now correctly records the staff member's name and which account they were acting on behalf of.
- [FileText] **[SECURITY]** **Two Admin Actions Affected Everyone With No Record Kept**
  Turning an AI-suggested label into a permanent scanning rule changes how every future scan for every user gets labelled, and doing so left no entry in our internal activity log. Redoing it over an existing rule silently rewrote it while still showing the original author's name, so a second edit left no trace at all. Forcing a database cleanup had the same gap, despite deleting rows across roughly fifteen tables, including the activity log itself. Both actions now record who ran them and what changed.
- [Lock] **[SECURITY]** **Staff Invitations Had No Limit On Attempts**
  The feature that emails someone an invitation to a staff role, including admin, had no limit on how often it could be used. The password an admin has to re-enter to send one could be guessed at endlessly, and every successful guess would email a role-granting link to whatever address was given. It now uses the same per-admin limit already used elsewhere in the admin panel for password prompts, and that limit is checked before the password, so a wrong guess still counts against it.
- [UserCheck] **[FIXED]** **Social Login Admins Wrongly Told Their Password Was Wrong**
  Two admin actions, sending a staff invitation and installing an update, each had their own separate password re-entry check, compared against a stored password directly. An account created by signing in with Google, GitHub or Discord has no stored password, so the check always came back wrong: those admins could never send an invite or install an update, and were told their password was incorrect every time. Both actions now use the same shared check the rest of the app relies on, which accepts an already signed-in session as confirmation when there is no password to check.
- [Puzzle] **[FIXED]** **The Extension Applied One Page's Result To The Whole Site**
  When you open a website, our browser extension asks us whether it has been scanned before. That question can be answered about the exact page, or fall back to the whole site, and our server always preferred the exact page, assuming the extension sent it, since it knows which tab is open. It never actually did. So scanning one page of a large site, like a single repository on GitHub, got reported as the standing of the entire site. The extension now sends the exact address, and a result is remembered against that specific page rather than the whole site.
- [MessageSquare] **[FIXED]** **Five Admin Actions Gave No Real Confirmation Message**
  Every action on a user's admin page is meant to confirm what it did with a specific message. Five actions had no message written for them and fell back to a generic Action completed, including the two that delete every webhook or every scheduled scan on an account, where that message was the only confirmation of what had just been destroyed. All five now say exactly what happened, and our own internal test now fails if a new action is added without one.
- [Fingerprint] **[SECURITY]** **Impersonation Could Change A User's Password And Email**
  When staff sign in as you to help with a problem, the rest of the app treats them as an ordinary signed-in customer, which is the point of the feature. That also meant six things were reachable that never should have been: changing your email or password, turning two-factor authentication off or on, regenerating backup codes, and deleting the account, none of it logged. Changing email is the most serious, since it redirects future password resets. All six are now blocked during impersonation, pointing staff to the correct admin action, which needs a password and is logged.
- [CalendarClock] **[FIXED]** **Resuming A Paused Scan Ran It Immediately**
  A scheduled scan remembers when it is next due, and pausing it did not stop that clock running. So a weekly scan paused for a month came back due four weeks ago, and resuming it triggered an immediate scan, using up one from that day's allowance, instead of waiting for the next time it was actually meant to run. Resuming now recalculates the next run from your chosen frequency and preferred time. Turning on a schedule that was never paused is unaffected, so this cannot be used to push a due scan further away.
- [Mail] **[FIXED]** **Resending An Announcement Could Email Everyone Twice**
  Sending an announcement is protected against being sent twice: it only works on a draft, and sending uses up the draft. Resending an already-sent announcement used the same check against a status that resending itself does not change, so it always passed and had no limit of its own. Every call re-delivered the announcement to every subscriber, so a double-click sent it to everyone twice, with nothing but someone noticing stopping a third. Resending now locks itself in as it records the attempt, with a minimum wait built in, so resending too soon is refused and tells you when it was last sent.
- [Globe] **[ADDED]** **Every Social Link Now Goes Through Our Own Website**
  Links to our accounts on other platforms used to be pasted in directly wherever they appeared, so when an account moved or was renamed, every copy of the old link broke, with no list of where they all were. Each one now has a short link on our own site, such as /discord for our Discord server and /github for our repository, which redirects to the real destination. Updating a link is now one setting, not a search across the site. The one place still naming the real profile is the metadata telling search engines which accounts are genuinely ours, a statement of identity, not a clickable link.
- [Mail] **[FIXED]** **The Footer Email Button Went To An Error Page**
  Clicking the mail icon in the footer led to a Cloudflare error page instead of opening your email app. Cloudflare hides email addresses from spam bots by replacing them and using a small script to restore them in your browser, but our pages only allow scripts we have explicitly approved for security reasons, so that script never ran and the link stayed broken. The mail icon now goes to our contact page instead, which cannot break this way and records what you send rather than depending on an email reaching us. Addresses on our legal pages are still shown as real ones.
- [Globe] **[CHANGED]** **Managing A Domain Now Opens Its Own Page**
  Verifying a domain unlocks controls over what other people's scans of it can show: every published scan, the option to unpublish one or cancel its share link, and a switch that stops it being scanned at all. Those controls used to open inline inside the row, pushing everything below down by a full page's height. Each verified domain now has its own page, reached by a Manage button. An unverified domain still opens in place, since that is one DNS record to add. A domain that is not yours gets the same response as an address that is not a domain, so the page never reveals which case it is.
- [Table2] **[FIXED]** **Admin Tables Could Shrink Down To Almost Nothing**
  Every table in the admin panel limits its own height to a portion of the browser window, so a long list scrolls inside the table instead of running down the whole page. That portion was measured against the whole window without accounting for the browser's own toolbars or how far down the page the table starts. On a short window, this worked out to barely more than the header row, leaving a thin strip of one row visible with the rest hidden below. The height can no longer shrink below a size that fits several rows, though it remains only a cap, so a table with two rows stays two rows tall.
- [Users] **[FIXED]** **Shared Items Showed Buttons Teammates Could Not Use**
  The webhooks list mixes ones you made with any a teammate shared into your team, and it showed every control on all of them regardless of who could use it. Someone with view-only access saw pause, edit, test, rotate and delete buttons on a webhook they could not touch, and each simply failed when clicked. Rotating the secret code was even shown to teammates who could otherwise edit the webhook, though that stays with whoever created it. Each row now shows only what you are actually allowed to do, and the same fix applies to scheduled scans and verified domains shared with your team.
- [Layout] **[FIXED]** **Admin Panel Links Briefly Loaded The Wrong Section**
  Opening a link straight to a specific admin section showed the overview section's loading placeholder first, then swapped it for the section you actually asked for, because the placeholder was fixed to always show the overview regardless of where you were headed. Every admin section now shows its own placeholder shape, so what you see in that first moment matches what is arriving. The one placeholder that genuinely cannot know which section is coming, shown before the page has finished loading, now shows only the shared header instead of guessing.
- [Table2] **[FIXED]** **Admin Screens Jumped Around As Their Data Loaded**
  Eleven admin screens showed their loading placeholder inside a padded, bordered box, while the real table sits flush against the screen with no border, so the layout jumped the moment data loaded. Four more screens, including broadcasts, security alerts, site notices and blocked rules, showed a placeholder with a header bar and round avatar icons for a list that has neither. Every placeholder now matches the shape of what it stands in for, and the screen header now stacks correctly on a phone screen from the start, instead of shifting down once data arrives.
- [Activity] **[FIXED]** **A Health Summary Card Grew Every Time It Loaded**
  The system health card reserved space for six rows while it actually shows eight, so the card visibly grew each time the real data arrived, and the placeholder shown before the page even loaded did not match the card's own count either. The row count is now calculated from the same logic that builds the actual list, so adding a new health check updates both the placeholder and the real card together instead of letting them drift apart.
- [Bell] **[FIXED]** **Screen Readers Heard Nothing While Admin Pages Loaded**
  Between clicking an admin section and its content arriving, screen readers announced nothing at all, leaving a blind or low-vision user with no idea anything was happening. Each loading placeholder now sits in a region that announces the destination's name, taken directly from the navigation menu rather than typed out separately. The email preview also stopped pulsing for anyone whose device is set to reduce motion.
- [Table2] **[FIXED]** **A Leftover Line Appeared Over Pinned Table Headers**
  Scrolling any table in the admin panel left a thin sliver of the row that had just scrolled past showing above the pinned column headers, in an area the table should not have been able to draw into at all. This turned out to be a browser bug in how a scrolling box clips content when a table pins its header, and switching to a different table border style fixed it without changing the layout. It was tracked down by testing directly against the running page: hiding the rows made the sliver disappear, proving it was real content rather than a screenshot glitch.
- [Wrench] **[FIXED]** **A Warning Icon Was Misaligned With Its Own Text**
  The security warning icon on the Updater page floated visibly above the line of text it belonged next to. Every block of text in the app is given a fixed line height regardless of its font size, and this particular notice used smaller text than usual without its own matching line height, so the text ran on a taller line than the icon beside it expected. Icons can now be told to match the line height of the text next to them automatically, which is the correct fix whenever an icon sits inside a line of text rather than beside a fixed-size block.
- [Mail] **[FIXED]** **Every Email Link On The Site Works Again**
  Sixteen contact links, on the legal pages, security page, contact page and several error screens, led to a Cloudflare error page instead of opening your email app. Cloudflare hides addresses from spam bots with a script restoring them in your browser, but that script is blocked here for security reasons, so every link stayed broken. Our fix: the address is no longer put on the page. Each link points to our contact form and becomes a real email link once the page loads, so scanning the page for addresses finds a form and nothing else. The link works with scripts off too, not dead.

---

## v3.8.5 - September 6, 2026
**Whose Domain Is It**

Verifying a domain unlocked the intrusive scans and nothing else. It said nothing about the scans other people run against your domain, which is the half an owner actually cares about: anyone could point VulnRadar at your site, publish the result, and it appeared on the public feed and on your host page with your findings in it. You now get the list, the controls to take it out of public view, and a switch that stops the domain being scanned at all. Alongside that: the assistant stopped answering to the underlying model's name, repo scans stopped silently returning nothing on an Anthropic endpoint, the icons across the app line up with the text beside them, and a pass for hardcoded values found four settings that were being overridden by the literal sitting next to them.

### Changes
- [Shield] **[ADDED]** **Control Scans Other People Run Against Your Domain**
  Verifying you own a domain now lets you manage scans other people run against your site, not just your own. Before this, anyone could scan your site, make the report public, and it would sit on VulnRadar's public listings and your domain page, with nothing you could do about it. Verified owners can now see every such scan of their domain and remove it from public view or cancel its share link; this hides the report rather than deleting the other person's copy. A switch can also block all future scans of the domain, including your own, though you can only lift a block you set yourself.
- [Bot] **[FIXED]** **Chat Assistant Now Identifies Itself Correctly**
  Asked who it was, VulnRadar's chat assistant would sometimes answer with the name of the underlying AI model rather than saying it was the VulnRadar assistant. Its instructions have been rewritten so it correctly introduces itself as the VulnRadar assistant, while still being able to say honestly which AI model powers it if you ask that directly.
- [Code] **[FIXED]** **Fixed AI Code Reviews Silently Failing on Some Setups**
  VulnRadar's AI features can connect to different AI providers, but the GitHub repository code review feature only worked with one particular style of connection. If your setup used a different, equally valid style, every repository scan quietly failed and reported no findings at all, with no visible error to explain why. This is now fixed, so repository code review works properly regardless of which supported AI provider setup you use.
- [ScanSearch] **[FIXED]** **AI Code Review Now Skips Guesses Instead of Reporting Them**
  The instructions given to VulnRadar's AI code reviewer said what kinds of security problems to look for, but never said when not to report something. It now must check a problem is genuinely real before reporting it: trace how risky data reaches a dangerous place, and confirm someone could actually exploit it, rather than flag anything that merely looks suspicious. Findings also carry a confidence level chosen by the AI itself, instead of the same fixed number every finding used to get, and anything below its own confidence threshold is left out of the report rather than shown to you.
- [Crosshair] **[FIXED]** **Icons Next to Text Now Line Up Properly**
  Small icons placed next to text throughout the site were nudged into position by hand using a single fixed adjustment, which only actually looked right for one specific icon and text size. In most of the many places icons appear, they sat slightly too high or too low, in a way that was easy to notice once you saw it. Icons across the product, 31 files plus a shared component used even more widely, now line up automatically against the text beside them at any size, and a check now stops a future hand-adjusted icon being added by mistake.
- [Smartphone] **[FIXED]** **Fixed Chat Box Hidden Behind Phone Browser Bars**
  On an iPhone, the chat assistant panel could end up drawn partly underneath Safari's own address bar and toolbar. The panel looked open, but you could not actually type into it, and rotating the phone did not fix the problem. The panel is now sized to the space the phone can actually show, and adjusts properly as the browser's own bars appear, disappear, or the phone is rotated. Separately, opening a user's details in the admin panel on a phone used to leave you scrolled to the bottom of the page instead of the top; that is fixed too.
- [Table2] **[FIXED]** **Repository List Redesigned to Match the Scan History List**
  The page listing your connected code repositories looked and behaved differently from the page listing your past scans, even though they show the same kind of information. Both now share a consistent design: each row uses the same style of icon, a lock icon still shows clearly when a repository is private, since a leaked secret in a public repository is a bigger problem, and the columns on the right no longer shift width and position from row to row depending on what each row contains.
- [Network] **[FIXED]** **Requesting an Extra Scan Option Could Cancel Your Whole Scan**
  A deeper scan option that checks which network ports are open on your server requires a verified domain. Asking for it from a finished scan result without verification simply skipped that part and still gave you the rest of the report. But asking for it when starting a new scan from the dashboard refused the entire scan, even after you had filled in the form, leaving you with no report at all. The form now checks this in advance: the option is unavailable if your domain is not verified, explains why, and links to the verification page, so you can no longer lose a whole scan this way.
- [Settings] **[FIXED]** **Several Admin Settings Were Quietly Ignored**
  A review of hardcoded numbers in the code found several settings admins could change on screen that were secretly ignored elsewhere. Raising the maximum page size VulnRadar reads did not fully take effect, since a smaller fixed limit further down still discarded anything above it. A timeout meant to apply while a scan reads each page only covered an earlier, cheaper step, leaving the most expensive part of a scan with no adjustable limit at all. The AI assistant was also quoting two incorrect numbers to users. All of these now match what is actually configured.
- [Target] **[ADDED]** **We Can Now Test Whether AI Verdicts Are Improving**
  When VulnRadar's AI decides whether a finding is real or a false alarm, changes to its instructions could previously only be judged by someone noticing a wrong answer after the fact, which is how a couple of past mistakes were caught. There is now a standing set of real example findings, each with the answer a security expert would give, used to check that changes to the AI's instructions make its judgement better rather than worse before they are released. This is a behind-the-scenes quality check that should mean fewer wrong verdicts reach your reports over time.
- [Shield] **[SECURITY]** **Extra Safeguard Against a Database Backup Being Published**
  A backup of VulnRadar's own production database was accidentally saved into the project's source code and briefly included in a published release download before it was noticed and removed. The backup was encrypted, but it should never have been there. Beyond widening the rules that stop backup files being saved into the source code, there is now an automatic check that specifically looks for anything shaped like a database backup and blocks it being published, even if it arrives by an unusual path the existing rules did not cover.
- [Shield] **[CHANGED]** **Removed an Outdated Security Header We No Longer Needed**
  VulnRadar's own website was sending a security header called Expect-CT on every page, even though the very same check VulnRadar runs on other people's sites already says this header stopped doing anything useful once Chrome browsers dropped support for it, and that there is nothing meaningful anyone can do about it anyway. We were sending users a header our own product tells them to ignore, so we removed it.
- [Container] **[FIXED]** **Cleaned Up an Unnecessary Step in Our Release Process**
  Part of how we build and publish new releases used to set up a way of emulating a different processor type that was no longer actually needed, left over from an older way of building the software. Removing it makes releases build faster and stops automated tools repeatedly suggesting updates for a tool we were not using. This is an internal process change with no effect on how VulnRadar works for you.

---

## v3.8.4 - September 6, 2026
**The AI Was Answering Without Thinking**

Extended reasoning was only ever requested from Claude, because that is where this app first needed it. Every other provider answered cold, including the models built specifically to think, and including the one our own managed AI runs. Nothing failed, which is why it went unnoticed: the answers simply arrived without any reasoning behind them. Reasoning is now requested wherever the model supports it, the model list has grown from 24 to 36 across 11 providers, every AI timeout now knows whether the model it is waiting on is thinking, and the verification agent has stopped calling true findings false positives.

### Changes
- [Sparkles] **[FIXED]** **AI Now Reasons Carefully With Any AI Provider You Use**
  VulnRadar can use several AI providers to double-check findings and summarise scans, but only one was ever asked to think carefully before answering; every other provider gave an instant, less careful answer even though it was capable of reasoning too. A verdict on whether a finding is real is a statement about your own site's security, so a snap judgement mattered. Every supported provider is now asked to reason properly: thoroughly when deciding if a finding is real, where being wrong is costly, and lightly when summarising a scan, which just restates decisions already made.
- [Bot] **[FIXED]** **Fixed Wrong AI Request Format for Some AI Connections**
  Some AI services offer two different ways of talking to them from the same web address, and VulnRadar was deciding which one to use just by looking at the address, not by which one the connection was actually set up to use. For at least one provider this meant VulnRadar sent requests in the wrong format, silently dropping the instruction to reason carefully, with no visible error. VulnRadar now checks the full connection details rather than guessing from the address alone, so this no longer happens.
- [Layers] **[ADDED]** **More AI Models Available, and the List Is Up to Date**
  The list of AI models you can choose from in settings was outdated and covered fewer providers. It now offers eleven AI providers instead of nine, with current models including newer versions of GPT, Claude and Gemini, plus a provider that was supported in the code but had no model actually offered for it before. One provider's newest model can be reached two different ways, and only one of those can genuinely reason carefully; VulnRadar now only claims that ability where it is truly available, and a check stops a future model wrongly claiming reasoning it doesn't have.
- [ShieldCheck] **[FIXED]** **AI Was Wrongly Dismissing Some Real Security Findings**
  VulnRadar's AI verification, which decides whether a finding is real, had been told a couple of situations were reasonable trade-offs and probably not real, like a site's nameservers all being with one provider. That guidance was wrong: those situations are genuinely true, even if you might reasonably accept the risk rather than fix them. The instructions now separate two questions: whether a finding is true, and whether you should act on it. A true finding stays confirmed even when nothing can be done about it; separate Accepted Risk and Not Applicable options already exist for that.
- [Timer] **[FIXED]** **AI Features Were Timing Out With Slower, More Careful Models**
  Every AI feature waits a set number of seconds for a reply, and those limits were chosen for a fast model that answers instantly. A model that thinks before answering takes longer, so it often ran out of time: a finding came back with no verdict, a scan summary disappeared, or a suggested tag never appeared, with no error shown. Automatic tagging was worst, waiting only twelve seconds. VulnRadar now gives extra time automatically whenever the selected AI model reasons before answering, controlled by one setting an administrator can adjust or turn off.
- [Container] **[CHANGED]** **Self-Hosting: Raise Your Timeout for AI Scans**
  AI verification can legitimately take several minutes on a large scan, and it sends its answer back only once, at the end, rather than gradually. If you self-host VulnRadar behind a web server like nginx using default settings, that server cuts the connection after sixty seconds and shows your browser an error, even though VulnRadar is still working correctly behind the scenes. If you run VulnRadar behind nginx and use deep scan, increase the proxy_read_timeout and proxy_send_timeout settings so they are longer than your configured AI timeout.
- [Key] **[FIXED]** **Broken Two-Factor Backup Codes Were Reported as Working**
  VulnRadar checks whether your two-factor backup codes, used to get back into your account if you lose your usual login method, are stored in a way it can still read, and prompts you to regenerate them if not. If the stored codes could not be read at all, the check quietly treated them as fine, meaning the account genuinely had no working recovery method, and the person would only find out when they actually needed it and got locked out. Unreadable backup codes are now correctly treated as invalid, so you get prompted to regenerate them before you need them.
- [Database] **[FIXED]** **Fixed Errors When a Scan Was Deleted During AI Verification**
  When AI verification finishes checking a scan's findings, it saves its verdicts back to that scan. If you deleted the scan, or cleared your history, while verification of a large scan was still running in the background, every one of those saves failed and the verdicts were lost, filling our internal error logs with dozens of near-identical errors. This is now handled properly: the verdicts are saved in one efficient step, and if the scan they belonged to has since been deleted, they are kept on record without a broken link to it instead of being thrown away.

---

## v3.8.3 - September 5, 2026
**The Scanner Reported a Zone It Could Not Actually Walk**

Five findings that fired on correctly configured sites, and the reason none of them were caught. A DNSSEC check called a zone enumerable on evidence that a large share of the signed internet produces without being enumerable at all. We asked for OCSP stapling on certificates that name no responder to staple from, and for DANE on web hosts that no browser will ever check it on. The AI verification pass could not have flagged any of them, because the prompt told it that DNS and TLS findings are real by definition. We also reported the browsers own default Cross-Origin-Embedder-Policy value as though it were a missing header, and recommended a replacement that breaks fonts and payment iframes. Each check now proves its claim before making it, or looks where the answer means something, and the verification agent is finally allowed to disagree with a finding whose measurement is correct but whose conclusion is not.

### Changes
- [Network] **[FIXED]** **Fixed a False Alarm About Guessing a Site's Subdomains**
  One of VulnRadar's DNS checks warned that an attacker could systematically work through a site's DNS records to discover every subdomain it has. That warning relied on an assumption that turned out to be wrong for many big providers, including Cloudflare and our own domain: they generate DNS responses on the fly, which makes this kind of discovery impossible even though the site looks vulnerable from the outside. The check now actually tests for the real behaviour instead of guessing from how the site is configured, so it only fires on sites genuinely open to this.
- [Sparkles] **[CHANGED]** **AI Could Not Flag DNS or Certificate Findings as Wrong**
  VulnRadar's AI verification is meant to catch false alarms, but for DNS and certificate findings it had been told to basically always treat them as real, an overcorrection from an earlier fix, so it could no longer do its job for the findings most likely to be wrong. The instructions now separate what was measured, which is reliable, from what that measurement is claimed to mean, which can still be challenged and marked a false positive like any other finding. The AI is also told about known false-alarm patterns to watch for, and a check now stops this exact mistake from returning.
- [Lock] **[CHANGED]** **A Security Tip Told You to Fix Something You Couldn't**
  VulnRadar used to flag a certificate feature called OCSP stapling as missing even on modern certificates from providers such as Let's Encrypt and Google, which stopped supporting the mechanism it depends on. This showed up on the report for nearly every modern website, including our own, as something to fix when there was nothing you could do, since it depends entirely on your certificate provider, not your server. This finding now only appears when it is genuinely fixable on your own server. Your overall SSL grade is unaffected, since this was only ever a small bonus, never a penalty.
- [Mail] **[CHANGED]** **Moved a Security Check From Your Website to Your Mail Server**
  VulnRadar used to check whether your website's certificate had a DANE record, a way of pinning which certificate should be trusted for a domain. No web browser has ever actually checked this record, so the recommendation could not protect visitors, and following it wrongly could even break your site if the record was not kept in step with certificate renewals. Mail servers do check DANE before delivering mail, so the check now looks at your domain's mail servers instead, and only appears where it can actually be acted on, meaning mail servers exist and DNSSEC is already enabled.
- [ShieldCheck] **[CHANGED]** **Fixed a False Alarm About a Header Almost No Site Needs**
  A security check was warning that a header called Cross-Origin-Embedder-Policy was missing, but the value browsers use automatically when it is absent is already the safe default, not a gap. This check fired on almost every website scanned, including our own, and the fix it suggested would have broken things like embedded payment forms and web fonts, which we confirmed by testing it and having to undo it. This header is only needed by pages using a specific advanced browser capability, so the check now only fires when a page actually tries to use that capability without the header.

---

## v3.8.2 - September 5, 2026
**The Updater Stopped Refusing Installs It Had Always Updated**

3.8.0 taught the in-app updater to refuse container deployments, and it recognised them by a marker file that every container has. Panel installs that run VulnRadar from source, which had updated in place for eight releases, were told to pull a Docker image they do not have. With it: an update now stops installing the command-line tool, the browser extension, the build tooling and the contributor docs into a running copy, our compose file stopped pinning the previous release, and an encrypted database backup that had been committed to the repository is gone from it.

### Changes
- [RefreshCw] **[FIXED]** **Fixed the Update Button Wrongly Disabled on Some Self-Hosts**
  Self-hosted installs running inside certain hosting panels, such as Pterodactyl, Pelican, or unRAID, lost their in-app Update button, even though these setups had always been able to update themselves that way. This happened because a fix meant for VulnRadar's own official Docker image, which cannot update itself in-app, was applied too broadly to anything that looked like it ran in a container. VulnRadar now actually tests whether it can write an update to the install, rather than guessing from how it runs, so only installs that truly cannot self-update are told to fetch a new image instead.
- [Package] **[CHANGED]** **Self-Host Updates No Longer Install Files You Don't Need**
  When a self-hosted install updates itself, it copies over the new release and is meant to skip files that only matter to developers. That skip list had gone stale, so every update also installed a separate command-line tool package, code-formatting configuration, Docker build instructions, and internal notes about how our own hosted version is deployed, none of which a running install needs. These are now correctly left out of every future update, including for installs that already picked them up. Files people are actually told to use, like the README, are kept.
- [Database] **[SECURITY]** **An Encrypted Backup Was Accidentally Published**
  A database backup created by the admin panel was accidentally saved into VulnRadar's source code and briefly shipped inside the download for version 3.8.1. The backup was strongly encrypted and its decryption key was never stored near it, so the file could not be read by anyone who obtained it, though it should not have been published regardless. The rule stopping backups being saved into the source code only covered one backup process and missed the admin panel's own; both are covered now, the file is removed, and an automatic check stops this happening again.
- [Container] **[FIXED]** **Fixed Our Setup File Pointing to an Older Version**
  The Docker setup file we publish for self-hosting names a specific version of VulnRadar to install, and that name has to be updated by hand with every release. After version 3.8.1 shipped, the file was still naming the previous version, 3.8.0, so anyone following our own setup instructions would install an older release with no sign that anything was wrong. This is now checked automatically, so a release cannot go out with the setup file pointing at the wrong version.

---

## v3.8.1 - September 5, 2026
**A Scanned Page Can No Longer Stall the Server**

Ten ways a page being scanned could take the whole service down with it, found by auditing the scan engine against deliberately hostile input rather than real pages. Every one ran on every scan, every one was reachable without an account, and every one blocked the event loop inside a single synchronous call, which meant the scan watchdog could not fire and every other scan and request stalled with them. Alongside them: turning a scan private did not revoke its share link, an authenticated scan that stopped early was reported as clean, subdomain discovery was sold as paid and refused only in the browser, findings now carry the evidence the check actually fired on, every email was redrawn, and four switches can take the service, signups, logins or scanning offline when something is going wrong.

### Changes
- [Share2] **[SECURITY]** **Making a Scan Private Did Not Actually Cancel Its Share Link**
  VulnRadar has always documented that making a scan private cancels any share link you created for it, but that was not actually happening. If you shared a scan's link and later made the scan private, VulnRadar told you the link was revoked, but anyone who still had that link could keep viewing the full findings, response details and your private notes. Making a scan private now actually clears the share link, so old links stop working as they always should have.
- [Lock] **[SECURITY]** **Fixed a Paid Feature That Could Be Used for Free**
  Subdomain discovery, a paid feature that searches extensively for other addresses belonging to your domain, only checked your plan in the website's interface. A request made directly, bypassing the website, could run it in full on a free account with no payment check at all, and this is the single most expensive operation VulnRadar performs. It is now properly checked on the server too, using the same check already used for other paid re-runs. Viewing an already-completed result stays free for everyone, since that sends no new traffic; only running it fresh is a paid action.
- [Search] **[FIXED]** **Fixed a Search Engine Confusion About Our Homepage Address**
  Our website is reachable at two slightly different addresses that both lead to the same homepage, but the page itself told search engines a different preferred address than the one listed elsewhere on the site. This confused Google, which reported the page as a duplicate with no preferred version. Both now point at the same address. The preview image shown when the site is shared on social media also used to get stuck showing an old version for weeks after an update, since it lived at a fixed address that got cached; its address now changes whenever the image does.
- [Database] **[FIXED]** **Fixed a Meaningless Version Number Shown at Startup**
  When VulnRadar starts up, it used to report a database structure version that never actually existed, because the wrong kind of version number, the app's own release number rather than the database's, had been written into that record. VulnRadar now always reports a real, valid database version, and can only report an older one than is actually stored, never claim a newer update happened than really did. A related bug, where the running version number shown by the app, and stamped onto every scan report you export, had fallen a release behind reality, is also fixed.
- [ShieldCheck] **[SECURITY]** **Fixed Two Weaknesses in Our Automated Release Process**
  Our own automated security scanning found two weaknesses in the process that builds and publishes new VulnRadar releases. One step could have let a maliciously crafted release tag run unintended commands during packaging; the other left an access credential available to later build steps for longer than necessary. Neither was ever actually exploited, but both are now fixed. A separate, large auto-generated file that had been accidentally saved into the source code, and was not used anywhere, was also deleted, along with four more minor findings that came with it.
- [Gauge] **[SECURITY]** **A Page With Deeply Nested Code Could Crash Our Scanner**
  Scanning a web page with unusually deeply nested code, for example lots of boxes inside boxes inside boxes, could make VulnRadar's page-reading process use far more memory and time than the page's size should require. A page of around 96 kilobytes of nested code was enough to exhaust available memory and crash the process, taking down every other scan running on the server at that moment. No unusual or malicious page was needed; an ordinary site with deeply nested code could trigger this. It is now fixed: the same 96 kilobyte page that used to crash the process finishes in well under a second.
- [Timer] **[SECURITY]** **Certain Page Content Could Make Two Checks Run for Minutes**
  Two of VulnRadar's checks, one looking for outdated JavaScript libraries and one looking for a GraphQL scanning weakness, searched page text in a way that could become extremely slow on certain content, tying up a processor for over a minute on a page of just 16 kilobytes, and potentially never finishing on a full-size page. This did not require a malicious page; ordinary repeated text could trigger it, including on sites with nothing to do with GraphQL. Both checks now search far more efficiently: the same 16 kilobyte page that used to take over a minute now takes a fraction of a millisecond.
- [Activity] **[FIXED]** **Added Tests to Catch This Kind of Slowdown Automatically**
  The problems described in the previous couple of entries, page content that could make a check run extremely slowly, existed even though there was already an automated test specifically meant to catch that kind of issue. Its example pages simply did not include the exact patterns that caused the trouble. Those patterns are now part of the standard tests, so a similar mistake in future would be caught automatically before it could reach a real scan.
- [Lock] **[FIXED]** **Following Our Own Setup Guide Could Lock You Out**
  The example settings file our own setup instructions tell you to copy included placeholder mail server details switched on by default. VulnRadar treats any non-empty setting as configured, so it believed it could send verification emails that could never arrive, then refused to let anyone sign in until their email was verified, including the first account, the administrator, locking the whole install with no way back short of editing the database. Sixteen more placeholders caused milder problems elsewhere in the app. All are now switched off by default with an explanation.
- [ShieldCheck] **[SECURITY]** **You Could Join a Team by Claiming an Email You Did Not Own**
  Changing your account's email took effect immediately without proving you owned the new address. Accepting a team invitation only checked whether the address matched, skipping the usual requirement to verify an email first, so someone could claim any address, including one they did not own, and accept an invitation sent to it. Accepting an invitation now requires a verified email. Two related bugs are fixed too: a list of pending invitations could be seen by anyone who typed in an email address, and an unverified account could delete someone else's invitation.
- [Eye] **[SECURITY]** **A Scan That Timed Out Behind a Login Could Show as Clean**
  Scans that log into your website first, VulnRadar's deepest kind of scan, could time out on every single check without VulnRadar recording that anything had gone wrong. Instead of showing as incomplete, the scan showed zero findings, which looks identical to a scan that genuinely ran and found nothing. A very similar problem was already fixed for ordinary and site-crawl scans in an earlier release; this closes the same gap for scans behind a login. An incomplete scan is now always reported as incomplete, whether you view it live, in your history, or through a shared link.
- [Gauge] **[FIXED]** **Login Scans Were Not Counted Against Your Usage Limits**
  Scanning a site that requires logging in first uses a real, costed cloud browser behind the scenes, the same kind of resource that is normally limited per plan. This particular scan path skipped all of that bookkeeping: it did not check whether you had capacity left, did not reserve a usage slot, and did not record that a session had been used. It now does all three properly, only charges you when a session actually starts so a failed attempt or a retry is never billed twice, and the code has been restructured so this kind of oversight cannot be introduced again by accident.
- [Search] **[FIXED]** **A Batch of False-Alarm Fixes Based on Your Feedback**
  Based on verdicts people submitted, several frequently-wrong checks are fixed. A permissions check misread an older, valid syntax as granting camera or microphone access to everyone when it actually restricted it correctly. A comment check matched the word HACK inside Hacker News, and a session check matched a URL parameter's name alone, so an ordinary numeric ID or documentation example triggered a high-severity alert. Two unreliable checks were removed outright, and a third since VulnRadar cannot verify it from outside a page. Checks confirmed as correct were narrowed, not weakened.
- [Table2] **[ADDED]** **Better Internal Tools for Improving Scan Accuracy**
  VulnRadar's team reviews checks that users have flagged as wrong, to decide which need fixing. That review page used to show 'Unknown' for the type and severity of eighty-seven checks due to a data mismatch, and its sorting hid two critical checks nobody had confirmed as correct, behind checks with far less evidence against them. The page now shows accurate information, sorts by how often and how severely a check has been flagged, and keeps notes people wrote when dismissing a finding, previously discarded. This internal tool should lead to more findings being reviewed and corrected over time.
- [FileText] **[ADDED]** **Findings Now Show Their Proof, Reports Are More Consistent**
  Many of VulnRadar's newer checks work out exactly what triggered them, the exact cookie, the exact policy line, the exact matched text, but that evidence was never shown to you even though it was used behind the scenes. It is now displayed with each finding. Marking a finding as an accepted risk or false positive used to only affect the results page, so an export's summary numbers could disagree with the dashboard for the same scan; exports now count consistently and gained missing columns. An accepted risk also no longer triggers repeat alerts on future scans.
- [Monitor] **[FIXED]** **Fixed the Live Browser Viewer Showing the Wrong Size**
  When you watch a live scan running in VulnRadar's cloud browser, the picture used to be shown at the wrong shape, with black bars down the sides, because the viewer did not know the real size of the browser window being recorded. Both now use the same shared setting, so the picture fills the frame correctly. A decorative fake browser window drawn around the live view, with its own address bar duplicating the real one, has been removed, giving you more usable space. The network panel now remembers whether you had it open and shows full web addresses instead of cutting them off.
- [Sparkles] **[CHANGED]** **The AI Chat Assistant Panel Redesigned**
  The chat assistant's panel is redesigned for a cleaner, more usable layout. The empty state, which used to be five large buttons taking up most of the panel, is now three suggested prompts plus a row of quick commands. Clearing a conversation now asks you to confirm first, instead of deleting it on a single accidental click. The panel now properly fits the size of your window instead of overflowing on shorter screens, and replies are no longer squeezed into boxes that wasted space on every line of code shown.
- [Wrench] **[FIXED]** **Fixed Text Showing Through Admin Table Headers**
  In the admin panel, table headers that stay pinned at the top while you scroll were semi-transparent, so rows scrolling underneath showed through and overlapped the header text, which should always sit cleanly on top. Headers are now fully solid. The email log list in the admin panel also used to grow the whole page instead of scrolling within its own box, pushing everything below it out of view, and previews of long email messages were clipped awkwardly; both are fixed.
- [Mail] **[CHANGED]** **All of VulnRadar's Emails Redesigned**
  Every email VulnRadar sends, sixty-six different messages in total, has been redesigned with a single, cleaner, more modern look, replacing a dated style with heavy coloured bars, spreadsheet-like grey tables and mismatched colours. The new design displays properly in Outlook, supports dark mode, and every message stays comfortably under the size limit at which some email apps cut messages short.
- [Database] **[FIXED]** **Backup Count in the Admin Panel Was Showing Double**
  Each encrypted database backup VulnRadar makes is actually saved as two files: the backup itself, and a small separate file needed to decrypt it. The admin panel's backup list was showing both as separate backups, so two real backups appeared as four, making it look like backups had run twice as often as they had. Backups are now counted correctly, with the small decryption file shown as a note on the row rather than counted separately, since anyone copying backups off the server needs both files, not just the large one, to restore from them.
- [FileSearch] **[FIXED]** **Fixed Misleading Errors When Restoring a Backup Failed**
  When restoring a database backup failed because the file simply could not be opened or read, for example a wrong file path, a permissions problem, or a disk issue, VulnRadar reported this as if the backup file itself were in the wrong format, and told people to try restoring it a different way that would not have helped. The error message you now see reflects what actually went wrong, and VulnRadar can now tell the difference between a genuinely unreadable file and one that simply has no content, since those point to different problems with opposite fixes.
- [ServerCog] **[ADDED]** **New Admin Controls to Pause the Service During an Incident**
  There was previously no way to deliberately take VulnRadar offline, or pause just signups, sign-ins, or scanning, during an incident. The admin panel now has four switches for this, each with an optional message shown to affected users; maintenance mode turns on the other three too. Sign-ins are refused only after the password is checked, so the pause cannot reveal which email addresses have accounts, and staff can still sign in during maintenance mode to turn it back off. A self-host whose database is down can set MAINTENANCE_MODE=true for the same effect.
- [BellRing] **[FIXED]** **Some Kinds of Scans Never Sent Any Notifications**
  VulnRadar can notify you by webhook, email or alert when a scan finishes or finds something new, but this only worked reliably for the most common scan type. A site-crawl scan, used by our command-line tool, only sent the new-findings alert. A scan behind a login, VulnRadar's deepest kind, and a scan of a connected repository sent no notifications at all, so you could have alerts set up and never be told a scan had finished. All five scan types now notify consistently, a repository scan names the repository correctly, and an incomplete scan says so instead of reporting no findings.
- [Share2] **[ADDED]** **Webhook Alerts Now Include What Actually Changed**
  Previously, the only webhook alert VulnRadar sent was a general one when a scan finished, with counts by severity but no details, so alerting on it meant a separate request to find out what changed. There is now a second alert, sent whenever a scan finds a new critical or high severity issue not present in the previous scan of the same target. It includes the actual findings, with the same stable identifiers used elsewhere, so an alert can name the specific problem. It uses the same comparison as email alerts, so a finding already marked false positive or accepted risk does not count as new.
- [Timer] **[SECURITY]** **More Pages Found That Could Freeze Scanning for Everyone**
  Following earlier fixes in this area, seven more places in VulnRadar's scanning code could be made to run extremely slowly by a single ordinary web page; no account was needed, since one affected route is the free demo scan. Because scans run one check at a time, a slow check could freeze the whole process, delaying every other scan running at the same time. The worst case was a helper that strips example code from pages, run separately for every check instead of once per page, multiplying its cost around 150 times. All seven are now fixed, each finishing in under 25 milliseconds.
- [Activity] **[FIXED]** **Improved Automated Tests to Catch Future Slowdowns Earlier**
  The automated tests meant to catch checks becoming dangerously slow tested each check individually against a small sample page, which let two kinds of problems slip through: a check only slow because it runs many times per page rather than once, and a slow pattern that only shows up on a larger page. The tests now also measure every check running together on one page, as happens in a real scan, and test against a larger page too. This caught five further checks with the same kind of problem, now fixed, each with a test proving it still detects what it is meant to.

---

## v3.8.0 - September 3, 2026 **(highlights)**
**Self-Hosting Works, Scans Tell the Truth, and Nothing Runs Free**

The release that acts on a full audit of the codebase, top to bottom. Four things in here matter most. Self-hosting was broken end to end: the Docker image tag in our own compose file was never published, the app refused to start against an empty database, and the command it told you to run to fix that was not in the container. All three are fixed, so `docker compose up -d` against a blank Postgres now works the way the docs always said it did. A scan that did not finish could show as a clean result, which on a security scanner is the worst thing that can happen; an unfinished scan now says so. Three patterns in the scan engine could be made catastrophically slow by the site being scanned, the worst of them letting a single anonymous scan stall the server for minutes. And crawl scans run through an API key were charging nothing at all against your daily limit, so the number you saw was not the number you were using. Plus a new CI job that builds the real image and boots it against an empty database, which is the check that would have caught the self-hosting failures before they ever shipped.

### Changes
- [Container] **[FIXED]** **Self-Hosted Setup No Longer Fails on First Run**
  If you ran your own copy of VulnRadar instead of using our hosted service, first-time setup used to fail in several ways: it pointed to a software version that did not exist, could not tell a brand-new database from a broken one, was missing files needed to create the database, take backups or update, and wiped your backups and profile pictures on every update. A missing security key also gave a confusing error instead of a clear one. All of this is fixed, so a fresh setup now works from the first command.
- [Settings] **[FIXED]** **Self-Hosted Settings Now Actually Take Effect**
  If you self-host VulnRadar, many settings you configured, such as sign-in options, AI provider keys and other integrations, were quietly ignored because only some of your settings were actually passed through to the running software, so those features looked broken with no explanation. Your support email address is now used everywhere it should be, not only in outgoing mail. Several other mismatched settings were fixed too, and AI requests from a self-hosted copy now identify themselves as that copy rather than appearing to come from our own service.
- [UserCheck] **[FIXED]** **No Lockout When Self-Hosting Without Email Set Up**
  If you set up your own copy of VulnRadar without configuring an email server, you could get locked out immediately: your account needed a verification email to sign in, but none could ever be sent. Accounts created on a system with no email configured are now automatically verified, so this no longer happens. If you do have email configured, nothing changes and verification still works as before. The troubleshooting guide has also been corrected with the right recovery steps for someone locked out this way.
- [CheckCheck] **[SECURITY]** **Release Checks Now Test the Real Self-Hosted Setup**
  Our own release checks never actually built and started the self-hosted version the way a real user would, which is how several setup problems reached the last release together. We now build the real software package, start it against an empty database, and require it to come up fully working first. We also closed gaps that let a broken test look like a pass, added a time limit so a slow security check fails a release rather than stalling it, and keep underlying software up to date with security fixes. Unneeded development tools were also removed from the software running on your server.
- [Container] **[ADDED]** **Self-Hosting Now Works on More Types of Hardware**
  Self-hosted VulnRadar previously only ran on standard Intel and AMD computers, so anyone trying it on newer, energy-efficient hardware like a Raspberry Pi or Apple's own chips got an error and could not start it. It now also runs on that hardware. Two related release bugs are fixed as well: the version labelled 'latest' could sometimes point at an unfinished test release rather than the newest proper one, and older software versions were occasionally deleted from our servers shortly after a new release, which could break an update that was already under way.
- [Database] **[FIXED]** **Database Setup No Longer Leaves Pieces Missing**
  VulnRadar stores your data in a database, and the three ways of creating one, a fresh install, copying an existing one, or upgrading, each used to build a different and sometimes incomplete result: pieces such as support tickets, custom domains and credit records could be silently missing depending on the method used. All three now build the same complete database, the system checks this automatically, and an upgrade no longer reports success if something is still missing. A rare related bug that could hand out an already-used identifier during an upgrade is also fixed.
- [Key] **[SECURITY]** **Backups and Security Keys No Longer Fail Silently**
  Backups could fail without telling you: a broken nightly backup could still be reported as healthy, and a restore could claim success even when every step had failed, so testing recovery proved nothing. A damaged backup could also be partly applied before the fault was spotted. Worst of all, changing your encryption key, or restoring a backup made under a different key, could permanently destroy every stored two-factor code and connected Discord login. This is fixed: backups and restores now report failures honestly and stop safely, and you can change your encryption key without losing data.
- [ShieldAlert] **[FIXED]** **An Incomplete Scan Is Never Shown as All Clear**
  If part of a scan ran out of time or crashed partway through, the report still said 'nothing found' and 'every check ran', which is about the most misleading thing a security scanner can tell you. Reports, the live scan page, multi-page crawl results, certain email checks and the browser extension now say plainly which parts did not finish and ask you to run the scan again. A check that crashes is also recorded rather than silently vanishing. A scan that genuinely finds nothing now says so in its own words, showing how many checks actually ran, so a clean result can be trusted.
- [Search] **[SECURITY]** **Security Checks No Longer Stop at the First Result**
  Ten different checks only looked at the first thing they found on a page: if that first example turned out to be harmless, such as a placeholder shown in sample code, the check stopped there and marked the whole page safe, even if a genuine leaked password, key or broken setting appeared further down. This affected checks for leaked API keys and access tokens, insecure cookies, mixed content, exposed database details and several others. Every occurrence is now checked individually, wherever it actually sits on the page.
- [Bug] **[FIXED]** **Eight Scan Results Corrected to Say the Right Thing**
  Eight scan results were fixed for saying something inaccurate. A finding about Stripe keys read as though any Stripe key was a leak, when only one type actually is; it's now worded correctly with the right advice. A check for untrusted embedded frames could wrongly flag a site's own content as an external embed on some technical addresses. The same issue on a page could be reported twice, inflating the risk. A check for forms submitting elsewhere no longer flags well-known services like Mailchimp or HubSpot, but still catches a form sending your details over an unprotected connection.
- [ShieldAlert] **[SECURITY]** **A Malicious Page Can No Longer Freeze the Scanner**
  Because a scan visits a page that could belong to someone hostile, that page could be deliberately built to make our scanner hang, tying up the service for other users, including through the free demo scan anyone can run. Several such weaknesses were found and fixed: one pattern could hold a scan open for over 30 seconds, a crafted file could hang a crawl for over half an hour, and around forty checks could take minutes on an oddly formed page. Most now finish in a fraction of a second, and a slow, dripped-out server response can no longer hold a scan open indefinitely either.
- [Lock] **[SECURITY]** **More Protection Against the Scanner Being Misdirected**
  The scanner refuses to visit private, internal network addresses, so it cannot be tricked into probing systems it should never reach, such as cloud infrastructure control panels. Some of those address ranges were missing from the block list, so a small number of internal or cloud-provider addresses could slip through. It also only checked the web address you originally gave it, not each address a page might redirect to afterwards; every redirect step is now checked the same way. Related safety checks used when discovering subdomains and taking screenshots were tightened too.
- [Zap] **[PERFORMANCE]** **Scans Are Faster and Lighter on the Site Scanned**
  Scans were quietly doing extra work: working out how many parts of a scan to run ended up running all of them anyway and throwing away the results, so every scan contacted the target site twice for the same information, and a multi-page scan repeated site-wide checks on every single page instead of once. A 25-page scan could involve well over a thousand unnecessary lookups. This has been streamlined: shared information is worked out once per scan, results are recorded more efficiently, and a finished scan now shows as finished almost immediately instead of taking up to two seconds.
- [Timer] **[FIXED]** **Scans No Longer Get Stuck or Wrongly Marked Failed**
  A set of problems around the start and end of a scan, not the checks themselves. A scan that ran too long could keep working in the background after being marked failed. Restarting our server during a routine deploy wrongly marked every scan in progress as interrupted and discarded its results. A stuck status check could freeze the progress bar with no way out but reloading. Bulk scans could wrongly report you'd hit your daily limit when you'd just hit a brief traffic limit, and kept running and using your allowance after your connection was cut; they now start in the background immediately.
- [ScanSearch] **[FIXED]** **Deep Scan Options Are Actually Applied Now**
  On a Deep scan, unticking certain checks or turning on more thorough testing had no effect: your choices were silently dropped and the scan ran everything anyway, with no warning. Choosing Deep and adding sign-in details also gave you a single page instead of a full scan, with nothing to say the crawl had been skipped; it now properly scans the whole site as a signed-in user. A couple of related bugs where scan settings could vanish from the screen are also fixed. You can now fill in a bulk scan's address list by uploading a file exported from common API documentation tools.
- [Gauge] **[FIXED]** **Five Ways Scans Could Dodge Your Usage Limit**
  Your usage figure did not always reflect what you had actually used. A multi-page scan started with an API key skipped your daily limit entirely, so an account could run far more scanning than its plan allowed. Scheduled scans were not counted or checked against your limit at all. Refreshing subdomain results could trigger tens of thousands of extra lookups a day that counted against nothing. Bulk and signed-in scans also ignored the limit on how many could run at once. All of this now counts properly, and a broken, unused staff-only scan limit has been removed.
- [CreditCard] **[FIXED]** **Billing Bugs That Could Downgrade a Paying Account**
  Gifting a plan to someone already paying for a better one replaced their plan outright, dropping their limits while their card kept being charged the higher price; a gift can now only be an upgrade. When a subscription lapsed, some staff accounts wrongly dropped to Free instead of the tier their role should guarantee. A missing payment setup step caused every incoming payment confirmation to be silently rejected, and now shows a clear alert instead. A billing error screen also showed raw technical detail, and some prices briefly showed Free-plan numbers before your real plan loaded.
- [List] **[ADDED]** **One Page Shows All Your Credit Balances**
  VulnRadar has three separate things you can top up with credits: AI verification, GitHub review and live-browser minutes. There used to be no single place showing all three, so checking your balances meant hunting down three different purchase pages. There is now one Credits page listing every balance, how much of your plan's free monthly allowance is left and when it resets, how many extra credits you've bought, and a link to top up each one. The purchase pages also now show your current balance and what it will become after payment, and a confusing pricing display has been tidied up.
- [FileText] **[CHANGED]** **The Pricing Page Now Explains What You Get**
  The pricing page used to describe plans with vague phrases like 'for power users' rather than saying what actually changes when you pay, and wrongly implied paid plans kept your scan history for longer, when every plan, including the free one, keeps your history forever. The four plans are now shown as one aligned comparison table so you can read straight across, with anything identical across all plans stated once rather than repeated in every column. Two real limits never shown before, how many pages a crawl can scan and the free daily AI GitHub review, are now listed.
- [Lock] **[SECURITY]** **Sign-In and Two-Factor Security Strengthened**
  A number of account security weaknesses were fixed. Sign-in session data was stored in the database in a form reusable directly if the database were ever exposed; it's now stored in a protected, one-way form. Signing in with Discord did not check the same browser started and finished the process, which could let someone hijack another person's login. The limit on failed sign-ins could let an attacker lock any account whose email they knew, and signing up no longer reveals whether an email already has an account. Two-factor settings and email changes now apply more safely across sessions.
- [Shield] **[SECURITY]** **Closed Several Gaps With No Usage Limit at All**
  Several features had no usage limit at all, risking abuse to slow the service or extract data quickly: large report exports, public report and screenshot pages, and creating API keys, among others. A file-size limit meant to apply everywhere was enforced on only a handful of places, and now applies everywhere. Limits that did exist counted a whole shared network as one address, letting some sidestep them; counting is fairer now. And because nothing limited how much one site could be scanned in total, many accounts together could send heavy traffic at one target; that is now capped overall too.
- [Lock] **[SECURITY]** **Gaps in Staff Access Controls Closed**
  Several gaps between what our staff permission rules said and what was actually enforced were closed. Some staff roles could see a customer's scan history, API keys and active sessions when they should not have had access. Support staff locked out of the admin panel for security reasons could still read customer support tickets. Suspending a user's account stopped them signing in but left their API keys working, so a suspended account could keep scanning. Turning off the API keys feature only stopped new keys being created, not existing ones working. All of these now match the intended rules.
- [Share2] **[SECURITY]** **Private Scans Can No Longer Start Out Public**
  If your account is set to keep scans private, a timing issue meant a scan could still start out genuinely public while your settings were loading; a scan now waits for that setting first. Revoking a share link, or removing a report from the public directory, used to fail silently, looking successful even when it hadn't worked, the worst outcome for a control whose job is taking away access. They now clearly show whether a scan is public or private, and share links can expire automatically. A few places also showed more detail than they should, including full addresses and raw error text.
- [Link2] **[FIXED]** **Shared Report Links Now Show a Proper Preview**
  Pasting a shared report link into apps like Slack, X, LinkedIn, Discord or iMessage used to show a bare, plain link with no title, description or image, because one of our own site settings accidentally blocked the tools that generate those previews. Shared reports, host reports and check pages now show a proper preview card with the real result summary. On a self-hosted or rebranded copy, that preview image and other linked branding details now use your own site's name and settings instead of showing VulnRadar's, so your install doesn't accidentally advertise as ours.
- [Network] **[SECURITY]** **Webhook Signing Secrets Are Now Encrypted**
  If you use webhooks, automatic notifications VulnRadar sends to another system when something happens, the secret code proving those messages genuinely come from us was stored in the database as plain, readable text, unlike every other credential we store; it's now encrypted the same way as your API keys. You can generate a fresh secret without deleting and recreating the whole webhook, and see a log of every delivery attempt and whether it succeeded. A related issue, where an API key locked to one network address could get stuck with no way to see or reset it, is also fixed.
- [ShieldCheck] **[CHANGED]** **The Overall Verdict Now Leads Every Report**
  A finished scan report used to present a wall of same-looking boxes, with the one sentence that answers 'is my site okay' buried among them, and the fix list shown last, after technical details like DNS records and open ports. The verdict is now the one highlighted panel at the top of every report, with a clear headline and icon, followed by site details and then the findings. Inside each finding, the explanation and fix now come before you're asked to mark its status, and a failed scan's error message reads as a clear verdict rather than a small note.
- [Filter] **[FIXED]** **Filtering and Sorting a Report Is Now Instant**
  Changing the sort order, severity filter, category filter or search box on a saved report used to reload the whole thing from our servers, even though every result was already on screen; it now filters instantly using what's loaded. Filters, search and sort choices are kept in the page's web address too, so the Back button no longer wipes them out, and you can share a link to a filtered view. Findings within a severity level are ranked by how seriously they should be treated rather than alphabetically, so an actively exploited issue is no longer buried under an earlier letter.
- [List] **[FIXED]** **Scan History Now Shows Accurate Numbers**
  Several numbers on the scan history page were wrong. 'Clear all history' asked you to confirm deleting only the scans shown on screen, a maximum of 100, but then deleted everything, so an account with 400 scans could lose far more than confirmed; it now asks you to type a confirmation word instead. Searching only looked through scans already loaded, so a recent scan could appear not to exist. A dashboard count of critical and high findings kept adding up every scan ever run instead of your current sites, so fixing a problem never brought it down. These and other miscounted figures are fixed.
- [Database] **[FIXED]** **A Failed Load No Longer Reads as an Empty Account**
  When a page failed to load, it used to show up blank, which on a security tool reads as “nothing to worry about” rather than “something went wrong”. Around sixteen screens got this wrong, including your scan history, shared scans, assets and notifications, which could look empty or even safe when they had simply failed to load. Two privacy settings even showed as public when they were not. Every one of these screens now tells you what failed and lets you try again, and the whole site no longer crashes because of a single broken panel.
- [Bell] **[FIXED]** **Actions That Failed in Silence Now Say So**
  Seventeen actions in the app used to fail silently, so failure could look identical to success. Rescanning a site from your history could be refused but still look successful, risking a wasted scan. Saving notes, a draft email, or a tag change could quietly fail and lose your changes, and downloading a large report could freeze the page with no explanation. Bulk actions sometimes reported everything as done even when parts had failed, and a failed page load could sign you out for no reason. All of these now clearly show whether they worked.
- [ScanSearch] **[ADDED]** **You Can Scan Your Own Site Without an Account**
  The free demo scanner on our site used to only ever be able to scan our own site, even though nothing on the page told you that. There is now a box where you can type in your own website address and scan it, right next to the button that scans us. The same free limits apply as before: a few scans without an account, then you will need to sign up.
- [Users] **[FIXED]** **Team Scan Sharing Actually Works**
  Sharing scans with a team did not actually work: you could assign a scan to a team, but nothing that started a scan recorded which team it belonged to, so a team's shared view was always empty no matter how many scans its members ran. Every way of starting a scan can now be shared with a team, and a scan can go to more than one team at once (previously, picking a second team silently dropped the first). You can also hand a verified domain to a team and change a teammate's role without removing and re-inviting them.
- [MessageSquare] **[FIXED]** **Support Tickets Read Like a Conversation on Both Sides**
  Support tickets are easier to follow now. Your side of a ticket shows its current status and what you can do next, including a new Reopen button (before, once a ticket was marked resolved, the only way to reopen it was to write another message), and a conversation now opens on the most recent reply instead of the oldest one. Staff replying to tickets get a proper inbox showing how many tickets need attention and a preview of the latest message in each. A ticket that fails to load now shows a clear error with a Try again button instead of a confusing blank screen.
- [Activity] **[CHANGED]** **The Admin Panel Opens on a Health Check**
  The admin panel used to open on a list of user counts that cannot show anything is wrong, so checking system health meant clicking through six tabs. It now opens on an overview listing real problems, such as a scan backlog, failed scans, an overdue backup, error counts, failed emails, unresolved alerts and expired staff invites, with anything urgent sorted to the top and linked to the tab that fixes it. The menu is grouped by task instead of data type, and risky actions like deleting an account are now marked in red with a clear warning instead of looking like harmless ones.
- [Settings] **[FIXED]** **Sixteen Admin Panel Bugs**
  Sixteen smaller admin panel bugs are fixed. Sorting the user table, or choosing rows per page, used to look like it worked but did not change what was fetched. Staff invite emails linked to a page that did not exist, so no invite could ever be accepted, and a flawed check could tell staff an account had backup recovery codes when it had none. “Run Cleanup Now” used to permanently delete old scan history and logs for every account in one click with no confirmation, while resetting a harmless setting asked for confirmation first; that is now the other way round.
- [Settings] **[FIXED]** **Admin Settings That Saved and Then Did Nothing**
  A number of admin settings used to save successfully while changing nothing. Branding and SEO fields promised to apply after the next deploy, but nothing ever read the saved values, so a rebuild brought back the old branding; those settings now say plainly when they cannot be changed from the panel. Feature switches also only did part of their job: turning off PDF reports still let them be downloaded directly, and turning off scheduled scans stopped new ones but not existing ones. Several rate limits were also hardcoded, ignoring the panel entirely; all now take effect when changed.
- [Eye] **[FIXED]** **Light Mode Is Readable**
  Light mode and dark mode used to share the same accent colours, chosen for the dark background, so text on light mode was often hard to read: severity labels, warning text and links badly failed the accessibility standard this product claims to meet. Light mode now has its own colours, checked against that standard, covering severity badges, the delete button, input outlines, toggles and sliders, several of which were previously almost invisible. Several smaller colour bugs are fixed too, and the many homemade success and error messages across the site are now one consistent design.
- [Fingerprint] **[FIXED]** **Keyboard Focus Is Now Visible, and Skip Links Work**
  A batch of accessibility fixes for keyboard and screen-reader users. The focus outline, the ring showing where you are when tabbing through a page, was the same colour as several buttons, including Sign in and Start scan, so keyboard users could not see where they were on the most important controls; it now stands out against each one. The “skip to content” link, meant to let a keyboard user jump past navigation, pointed at nothing on many pages and did not move focus even when it worked; it now works everywhere, and several admin tables and form fields unreachable by keyboard are fixed too.
- [Layout] **[FIXED]** **Every Dialog Behaves Like a Dialog**
  Pop-up dialogs were built in four different, inconsistent styles, so two opening one after another could look like different products. Every dialog now shares one consistent design. Several dialogs also did not properly block the page behind them for screen readers, did not keep keyboard focus inside themselves, or ignored the Escape key, and one site-wide popup could not be closed with a keyboard. On small screens, some dialogs used to cut off their own Save and Cancel buttons; that is fixed, and switches and checkboxes now animate briefly when changed rather than snapping instantly.
- [Smartphone] **[FIXED]** **Nothing Scrolls Sideways on a Phone Any More**
  A big batch of mobile fixes. The cookie notice used to cover the Save, Discard and menu buttons on a phone screen, blocking them if you had unsaved changes. Several parts of the app, including the admin billing table, were wider than a phone screen and pushed the whole page sideways. On touch screens, several menus and delete buttons meant to only appear on hover were invisible but still tappable, so a stray tap could trigger an action unseen. Around twenty controls too small for a comfortable tap have been enlarged, and installing the app while signed out used to dump you on a login screen.
- [Layout] **[FIXED]** **Loading Screens Match the Page That Arrives**
  Placeholder loading screens, the grey boxes shown while a page loads, had drifted out of sync with the real pages, so content visibly jumped around the moment it finished loading. The scanner, dashboard, pricing and checkout pages all had placeholders the wrong size or shape. The sign-in, sign-up and password-reset pages used to show a completely blank page until the form appeared, which looks like a broken site on a slow connection; they now show a placeholder form immediately. Placeholders are now generated from the same source as the real page, so they cannot drift out of sync again.
- [Layout] **[FIXED]** **One Consistent Navbar, and Links That Actually Work**
  The navigation bar used to switch between two designs depending on the page and whether you were signed in, so reading the changelog or docs and going back changed the header twice. Every public page now keeps one consistent header. More seriously, the shareable host report page was broken for anyone not signed in, including search engines, even though it worked fine when signed in. Scheduled scans, webhooks and API keys, previously buried three menus deep, now have their own entry, and Ctrl-K (Cmd-K on a Mac) opens a search box that jumps you anywhere in the app.
- [ShieldCheck] **[FIXED]** **Badges Now Show an A+ to F Grade**
  The embeddable badge you can put on your own site used to just say Safe, Caution or Unsafe, wording nobody else uses. It now shows a letter grade from A+ down to F instead, based on the same score your scan already produces, and keeps the same green, amber and red colouring so it is still easy to read at a glance. The Compare and Badge pages only work from your own scan history, so if you were signed out they used to show a confusing empty page; they now ask you to sign in and take you straight back. Badges already added to your own site keep working exactly as before.
- [Gauge] **[PERFORMANCE]** **Several Pages Got Much Faster to Load**
  Several pages, including the public scans list, your Shares page and the weekly email summary, were loading the complete detail of every finding on every scan just to show a simple summary. On an account with a lot of scans, that could mean tens of megabytes of data for a list of one-line rows, making those pages slow. The dashboard did far more work than needed on every visit, and its “Most common findings” list counted the same site's repeated rescans separately, pushing its issues to the top for the wrong reason. All of this is fixed, so these pages and exports are noticeably faster.
- [Zap] **[PERFORMANCE]** **The App Sends Far Less Code on First Load**
  The app sent far more code and data to your browser than needed, part of why some pages felt slow, especially the admin panel, which downloaded all of its roughly twenty screens (about 1.3 MB) just to show you one; each screen now loads only when opened. Documentation pages sent their full text to the browser twice over. The AI chat widget, a meaningful chunk of code loaded on every page including the public marketing pages, now only loads once your browser is idle. A few other background checks kept sending requests after you had left a page; all of this is trimmed, making the site faster.
- [List] **[FIXED]** **The Changelog Page Stopped Downloading Every Release**
  Opening the changelog used to download the entire release history, around 90 KB and growing with every release, just to show the first four entries, taking several seconds on a slow connection. It now only loads the entries you can see, fetching more as you scroll or click Load more. Each release also opens with a one-line summary of how many security fixes, additions and bug fixes it contains, linking straight to that section, so a large release no longer means scrolling past hundreds of similar lines. Every version also has its own shareable link.
- [Mail] **[FIXED]** **Email Fixes: Unsubscribe, Expiry Times, No Duplicates**
  Emails now include a standard one-click unsubscribe link, so opting out no longer risks being flagged as spam, and the footer link to your notification settings finally works (security emails like password changes and sign-in codes stay exempt). Sign-in, billing and invite codes used to quote a longer expiry than they actually had. More seriously, messages sent from the contact page by anyone not signed in, including bug reports and security disclosures, never arrived at all; that is fixed, along with a bug that could send the same broadcast email twice.
- [FileDown] **[FIXED]** **PDF and CSV Reports Render What You Actually Wrote**
  PDF reports used to mangle any character outside plain English, so accented names, curly quotes and arrows came out as garbled text, and long URLs or evidence text were silently cut off at the page edge with no sign anything was missing. The severity chart also became inaccurate once the numbers got large, and the report still used an old colour scheme instead of current brand colours. All of this is fixed: text renders correctly, long text wraps, and the chart is accurate. CSV exports had a similar accented-character problem in Excel on Windows, also fixed.
- [Code] **[FIXED]** **The API Reference Documents the API That Exists**
  Twelve corrections to the API documentation, most of which could otherwise waste a developer's time. A scanning option had been renamed without the docs catching up, so following them sent a field the API now ignores. Rate limits, key rotation, error codes, webhook allowances and crawl limits by plan were all documented wrong and are now corrected. The docs also wrongly said scan history is deleted after 30 or 90 days; every plan keeps it forever. GET /api/v3/schedules and GET /api/v3/webhooks now return a named object rather than a bare list; update your code if you rely on the old shape.
- [FileText] **[FIXED]** **Documentation Rewritten Where It Was Wrong**
  A pass through the documentation to fix instructions that were flat-out wrong. Most seriously, several pages told a new self-hoster to run a command setting their account to admin, which actually downgraded it, since the first account on a new install is already created at a higher level with no way to restore it once lost; that instruction is removed. The upgrade guide was two commands with no backup or migration step, and no way back if the new version failed; it now explains all three. Other pages, including the security policy, pointed to things that did not exist, and now state the truth.
- [BookOpen] **[CHANGED]** **Documentation You Can Skim**
  Several readability fixes to the documentation and legal pages. Body text on some pages ran far wider than comfortable to read, headings at different levels looked too similar, and code snippets blended into the page background while inline code looked exactly like a clickable link. Reference tables were set smaller than the surrounding text with little structure, making rows hard to scan. On the legal pages, clause numbers are now clearly separated from the text and each is a direct, shareable link, previously reachable only by hovering a mouse.
- [Sparkles] **[FIXED]** **The Landing Page Says Who It Is For**
  Several inaccuracies on the marketing site are fixed. The FAQ wrongly said there was no browser extension, an error also fed to search engines, even though the extension has shipped for a while. The homepage description used to be generic marketing copy and now explains what the scanner checks: the certificate, mail records, cookies and exposed secrets, not just headers as before. Two already-shipped but unmentioned features are now listed: exporting results for GitHub's Security tab, and a compliance crosswalk covering PCI DSS, SOC 2, ISO 27001, HIPAA and GDPR.
- [Search] **[FIXED]** **Check Pages Get Search, Filters, and Unique Titles**
  Fixes to the roughly 750 check reference pages and their index. Many page titles were cut short with “...”, making unrelated pages look identical in search results, and some pairs of pages accidentally shared the exact same title. Several pages were missing from the sitemap search engines use to find content, and conflicting technical metadata that could confuse search engines is resolved. Finding a specific check on the index used to mean manually expanding eighteen sections and using your browser's find tool; there is now a search box and severity filters to jump straight to what you want.
- [Puzzle] **[SECURITY]** **The Browser Extension Can Now Point at Your Own Server**
  The browser extension could previously only talk to our own VulnRadar service, with no way to point it at a self-hosted installation; that is now configurable. More importantly, its internal pages, including settings, were reachable from any website you visited, which could let a malicious site detect the extension or trick you into wiping your stored API key; those pages are no longer exposed to the web. A “Service Probes” setting to pick ports and services had stopped working long ago and silently did nothing; it is replaced with the check the scanner actually runs.
- [Bot] **[FIXED]** **The AI Assistant Answers From the Whole Document**
  The AI assistant answers using a copy of our documentation, but twenty of the most important warning notes were being cut off mid-sentence before reaching it, so it could give an incomplete or misleading answer; the full text is used now. A loophole that let someone fake that message for a large free allowance is closed too. If AI verification failed after a scan, the dialog used to just close, looking identical to skipping it; it now stays open and explains why. Switching back to the built-in AI used to delete your provider's API key immediately with no warning; it now warns you first.

---

## v3.7.2 - August 26, 2026
**The AI Assistant Stops Forgetting Loaded Context**

A fix for the in-app AI assistant. Loading a large context block with a slash command, most visibly /changelog, then asking a question left the assistant answering as if nothing had loaded. The request-size guard added in the previous release trimmed the whole conversation to a character budget that a big context block, the changelog is around 250k characters, blew past on its own, so the block was dropped before it ever reached the model. Context blocks now get their own separate, generous budget and are no longer discarded to make room for recent chat turns, so /changelog, /docs, /checks, and /legal actually stay loaded for the questions that follow.

### Changes
- [Bot] **[FIXED]** **The Assistant Keeps the Context You Load**
  Running a slash command like /changelog loads a block of reference text for the assistant to answer from, but a size guard meant to bound request cost was trimming that block back out whenever it was larger than the recent-conversation budget. The changelog on its own is far larger than that budget, so it was always dropped and the assistant answered as though it had never been loaded. Loaded context now has its own budget separate from the back-and-forth of the chat, so it stays available for your follow-up questions instead of being discarded. The cost guard on ordinary chat turns is unchanged.

---

## v3.7.1 - August 26, 2026
**History Overflow, Dashboard Layout, Discord Sign-In, Staff 2FA**

A maintenance release cleaning up four things reported right after 3.7.0. On the history page, a scan whose URL carried a long query string no longer runs across the columns beside it; the path trims with an ellipsis instead. The dashboard's Recent Scans panel fills its card rather than leaving a gap under the last row when the column next to it runs taller. In the admin user panel, an account created with Sign in with Discord now shows as linked the same way Google and GitHub sign-ins already did (the account was always linked, only the admin display read the wrong source). And three admin endpoints that checked a caller's role without also applying the staff two-factor lockout now route through the same permission gate as the rest of the admin area.

### Changes
- [List] **[FIXED]** **Long URLs No Longer Overflow the History List**
  A scan whose URL carried a long query string (a login redirect, a signed share link) pushed its path past the edge of its row on the history page and ran across the source and severity columns next to it. The path now stays inside its own space and trims with an ellipsis, so every row lines up no matter how long the URL is.
- [Layout] **[FIXED]** **Recent Scans Fills the Dashboard Card**
  The Recent Scans panel on the dashboard left a block of empty space under the last row whenever the column beside it ran taller. Its rows now stretch to fill the card, so the two columns line up instead of leaving a gap.
- [Link2] **[FIXED]** **Admin Panel Shows Discord Sign-In Links**
  An account created with Sign in with Discord was correctly linked (it can sign back in with Discord), but the admin user panel read only the separate server-connection record and showed it as No Discord linked. The panel now reads the sign-in link the same way it already does for Google and GitHub, so a Discord signup shows as connected.
- [Fingerprint] **[FIXED]** **Staff 2FA Enforcement Covers Every Admin Route**
  When staff two-factor is required, three admin endpoints (site notifications and the staff activity heartbeat) checked the caller's role without also applying the two-factor lockout, unlike the rest of the admin surface. They now route through the same permission gate as every other staff action, so the requirement holds everywhere.

---

## v3.7.0 - August 26, 2026 **(highlights)**
**Support Tickets, Report Exports, Attack Surface, GitHub Scanner**

A capability and openness release. Support moves in-app: anyone, including free accounts, can open a billing or scanning ticket and talk to staff directly, share a ticket with specific teammates, and get replies by both notification and email. Any finished scan can now be pulled straight from the API as a formatted report in SARIF, PDF, Markdown, a compliance summary, or raw JSON, and the compliance crosswalk adds HIPAA and GDPR alongside PCI, SOC 2, ISO 27001, and ASVS. A new Attack Surface page collects your verified domains into one portfolio, the public assets page can now browse every public host rather than only your own, and software inventory recognizes far more of a site's real stack (client frameworks, hosting, and cookies) and labels each with its actual brand icon. You can file a scan's findings straight to GitHub as an issue from the VulnRadar GitHub Scanner. Underneath, the extension and the AI knowledge base are now built and verified in CI on every change, and the project gains a Code of Conduct, Discussions, and a Wiki.

### Changes
- [MessageSquare] **[ADDED]** **In-App Support Tickets for Every Plan**
  Support now lives inside the app. Any account, free tiers included, can open a ticket for a billing or scanning question and hold a threaded conversation with staff, who work them from a dedicated inbox. A ticket owner can share a single ticket with specific teammates (not the whole team) so they can read and reply, and every staff reply arrives as both an in-app notification and an email. The AI assistant stays the first line; tickets are the human escalation behind it.
- [FileDown] **[ADDED]** **Pull Any Scan's Report Straight from the API**
  Every finished scan can now be fetched as a formatted report from the API at /api/v3/history/[id]/report, in SARIF for code-scanning tools, PDF for sharing, Markdown for a pull request, a compliance summary, or raw JSON. The endpoint enforces the same owner and team-read access as the scan itself, so nothing private leaks through the report route.
- [FileSpreadsheet] **[ADDED]** **Compliance Reports Add HIPAA and GDPR**
  The compliance crosswalk that maps findings to controls now covers HIPAA and GDPR in addition to PCI DSS, SOC 2, ISO 27001, and OWASP ASVS, so a single scan can speak to whichever framework an auditor is asking about.
- [Radar] **[ADDED]** **Attack Surface Portfolio**
  A new Attack Surface page gathers the domains you have verified into one portfolio view, so a team can see its whole footprint in a single place instead of one scan at a time. It sits alongside history and reuses the verified-domain records you already have, so there is nothing new to set up.
- [Globe] **[ADDED]** **Browse Every Public Host, Not Just Your Own**
  The assets page gains a scope filter. It still defaults to the hosts you have scanned, but you can now switch it to every public host on file, synced to a scope value in the URL so the view is shareable. The all-hosts view reads only from public host records, so a private scan never appears there.
- [Layers] **[CHANGED]** **Deeper Tech-Stack Detection with Real Brand Icons**
  Software inventory used to read mostly server headers and a few HTML markers. It now recognizes far more of a site's real stack, including client frameworks (React, Vue, Svelte, Nuxt, Angular, and more), the base library behind a meta-framework (React under Next.js, Vue under Nuxt), hosting and edge providers, framework-specific cookies, and page-embedded analytics, monitoring, and anti-bot widgets (Cloudflare Web Analytics, Plausible, PostHog, Segment, Hotjar, Mixpanel, Sentry, Vercel Analytics, Intercom, reCAPTCHA, hCaptcha, Turnstile), and it labels each detected technology with its actual brand icon instead of a generic box.
- [GitMerge] **[ADDED]** **File Findings to GitHub as an Issue**
  From a scan's actions menu you can open a GitHub issue with the findings for that host, filed by the VulnRadar GitHub Scanner with clear labels and a readable summary, using the GitHub token already connected to your account. Only the scan's owner can file it.
- [Shield] **[ADDED]** **Cookie Notice**
  A dismissible notice explains that the site uses only the cookies it needs to work, with a link to the privacy policy. It sits at the bottom of the screen instead of blocking the page, and once dismissed it stays dismissed.
- [Bell] **[FIXED]** **The Notification Bell Shows on Every Signed-In Page**
  The bell was hidden on public pages like Contact, the changelog, docs, and pricing, so a signed-in user reading them lost access to their notifications and pending team invites until they navigated back into the app. The bell now appears wherever the signed-in header does, on every page you can reach while logged in.
- [LifeBuoy] **[CHANGED]** **Support Tickets Are a Contact Option, Not a Separate Panel**
  Opening a tracked support ticket is now one of the choices on the Contact page's category picker, alongside bug reports and billing, instead of a panel bolted to the bottom of the page. Contact itself also left the crowded top navigation; it stays in the footer under Resources. A ?ticket= link from a reply email or the notification bell still jumps straight to the right conversation.
- [Shield] **[SECURITY]** **New Support Tickets Pass a Captcha**
  Opening a ticket now clears a Cloudflare Turnstile check, verified on the server the same way the contact form is, so the ticket queue is protected from automated abuse. It is a no-op for deployments that have not configured Turnstile.
- [Lock] **[SECURITY]** **Dropped a Retired Live-Chat Vendor From the Security Policy**
  The content security policy still allowlisted the third-party live-chat widget the app used before its own AI assistant replaced it. Those vendor hosts, and the dead embed snippet, are gone, so the browser no longer trusts scripts, frames, styles, or connections from a service the app does not use.
- [Users] **[ADDED]** **Code of Conduct, Discussions, and a Wiki**
  The project gains a Code of Conduct, a Discussions space for questions and ideas, and a Wiki that points back to the app's own docs rather than duplicating them. The GitHub issue templates were also cleaned up so filing a bug, a detector request, or a docs fix uses the right fields.
- [Wrench] **[PERFORMANCE]** **More of the Project Is Verified in CI**
  Continuous integration now type-checks and builds the browser extension on every change, checks its formatting, and guards the AI assistant's knowledge base against drift by regenerating it and failing if the committed copy is stale. A broken extension build or an out-of-date knowledge file is now caught before it ships.
- [Network] **[FIXED]** **Session and Device Rows Always Show a Real IP**
  The client-IP lookup could store whatever a proxy put in the forwarded-for header, including an address with a port, IPv6 in brackets, an IPv4-mapped IPv6 prefix, or plain junk, so a session or device row occasionally showed a value that did not read as an IP. Every candidate is now validated and normalized (ports and brackets stripped, IPv4-mapped IPv6 unwrapped) before it is stored, and a header carrying no valid IP falls back cleanly instead of saving the raw text.
- [Fingerprint] **[ADDED]** **See a Usable IPv4 for IPv6 Sign-Ins**
  Signing in over IPv6 left the sessions list showing only an IPv6 address, which is hard to act on. When an operator configures an IPv4-only echo host, the app now captures the matching IPv4 for a dual-stack sign-in and shows it alongside the IPv6 on the security page. It is opt-in and privacy-preserving: the value is proven by a short-lived signed token the server minted after actually observing the address (not trusted from the browser), it never affects the session's own IP-binding, and an IPv6-only network simply records nothing.
- [Layout] **[CHANGED]** **Redesigned the Sign-In and Account Screens**
  The account screens shared a split layout that left a wide empty band between the left-hand pitch and the form. They now sit on one canvas: the pitch and the form are pulled into a single centered, balanced band so the empty room becomes even margin instead of a gap down the middle. Sign-in, sign-up, forgot-password, and reset-password all pick this up; the forms themselves are unchanged.
- [Lock] **[FIXED]** **Admin Panel Denies Non-Staff Instantly**
  Opening the admin panel without access briefly showed the panel's loading skeleton before flipping to Access Denied once the server's rejection came back. It now decides from your own signed-in role first, so a non-staff visitor gets Access Denied immediately with no flash of admin chrome; the server's check still has the final say.
- [Users] **[ADDED]** **Create a Team With Invites, and Act on Invitations In-App**
  Creating a team is now a dialog where you name it and invite teammates up front, capped at what your plan's seats allow, instead of a bare name field. And an invitation sent to you now shows up right on the Teams page with Accept and Decline buttons, so joining a team or turning one down no longer means digging up the email or the notification.
- [Menu] **[FIXED]** **Open Popovers Close When You Scroll, Everywhere**
  The scan form's check-family panels already closed themselves when the page scrolled (a fixed panel re-anchoring to its button on every scroll frame hitches on iOS). That behavior now lives in the shared popover component, so every popover across the app closes on scroll the same way instead of only that one screen. Scrolling a popover's own inner list still works; only a page scroll closes it.
- [CalendarClock] **[ADDED]** **Remediation Gets Due Dates and a Teammate Assignee**
  Per-finding remediation tracking now takes a due date, with an Overdue badge on anything past its date that isn't already fixed, accepted, or won't-fix. The assignee field became a picker of the people you share a team with (still free-typeable), so you can hand a finding to a real teammate instead of typing a name. Both are remembered across rescans, the same way the status already was.
- [CheckCircle2] **[ADDED]** **Set Remediation on Many Findings at Once**
  The findings list on your own scans now has checkboxes: select several findings and a bulk bar sets their status, and optionally an assignee or due date, in one action instead of opening each one. Applying a status leaves per-finding notes and any fields you didn't set alone, and the row badges update right away.
- [Wrench] **[ADDED]** **GitLab CI Scan Gate**
  The merge-request scan gate that shipped for GitHub Actions now has a GitLab CI equivalent: include one remote template, set the URL and a masked token, and the pipeline fails when a scan turns up findings over your critical, high, or medium thresholds. It polls the background scan job the same way, so it reads real severity counts rather than an empty create response. Documented under CI/CD Gating in the API docs.
- [FileText] **[ADDED]** **Machine-Readable OpenAPI Spec**
  The public API (scan lifecycle, history, and report export) now has an OpenAPI 3.1 description served at /api/v3/openapi.json. Import it into Postman, Insomnia, or Bruno, or point an interactive explorer at it. It documents the Bearer API-key auth and scopes, the request and response shapes, and the report formats, and it's linked from the API docs.
- [Code] **[ADDED]** **Scan From the Command Line**
  A dependency-free command-line tool joins the GitHub Action and GitLab template for gating on scans. It runs a scan, waits for it, prints the severity counts, and exits non-zero when findings cross your critical, high, or medium thresholds, so it drops into any CI or a local shell. Point it at a self-hosted instance with --api-base.
- [Share2] **[ADDED]** **Social Preview Link on Scan Results**
  A scan's More about this host section now links out to a third-party inspector for the page's Open Graph and social-share tags. It is a link-out on purpose: the engine stays focused on security, and the social preview is left to a tool built for it. The target service is a single swappable setting.
- [FileSearch] **[ADDED]** **Import an API Spec to Find Scan Targets**
  Send an OpenAPI 3, Swagger 2, or Postman collection to /api/v3/scan/import-spec and VulnRadar pulls out the concrete URLs to scan (server and base URLs plus non-templated paths), so you can push a whole API surface through a bulk scan. The document is parsed exactly as sent and never fetched from a URL, which keeps it off the SSRF surface.
- [Keyboard] **[ADDED]** **API Playground: Try Calls and Copy Them as Code**
  A new API playground at /docs/api/playground lets you send real requests to the API right from the browser: pick an endpoint, fill in the parameters and a body, paste an API key, and read the JSON response. Every call also renders as ready-to-run code in the language you pick (cURL, JavaScript, Python, Go, PHP, Java, Ruby, or C#), updating as you edit the request. It is driven by the OpenAPI spec so it never drifts from the API, your key is used only in your browser and never stored, and it is linked from the API docs and the landing page.
- [BookOpen] **[ADDED]** **Documentation Now Covers the Whole Product**
  The docs gained pages for Teams, Scheduled Scans, Triage and Remediation, Sharing and Public Pages, Account Security, GitHub Scanning, AI Features, Reports and Compliance, and the command-line tool (installable from the repo until it lands on npm), plus the previously undocumented self-hosting environment variables (Google and GitHub sign-in, IPv4 session capture, database pool tuning). Every new page uses the same layout as the rest of the docs, and because the in-app AI assistant reads the docs, it now knows about all of these too. Page titles and descriptions across the whole site were also tuned to the lengths search engines display.
- [Gauge] **[FIXED]** **Unlimited Scan Tiers No Longer Lock Themselves Out**
  Setting a plan's daily scan cap to -1 (the documented 'unlimited' value) used to do the opposite: it denied every scan on that tier. The unlimited sentinel is now resolved the same way whether or not billing is enabled, so an unlimited tier is genuinely unlimited.
- [Keyboard] **[ADDED]** **Skip-to-Main-Content Link**
  A keyboard-accessible 'Skip to main content' link now sits at the top of every page and is revealed on focus, letting keyboard and screen-reader users jump past the navigation straight to the page content. Each page's main region carries the matching landmark.
- [Lock] **[CHANGED]** **Privacy Policy Accuracy Pass**
  The privacy policy now lists Google sign-in alongside Discord and GitHub, describes the actual set of functional cookies (OAuth CSRF and pending-login cookies, the last-seen-version cookie) instead of a cookie that was never set, and discloses the 30-day retention of redacted system error logs. No behavior changed; the policy now matches what the app does.
- [ShieldCheck] **[SECURITY]** **Two-Factor Codes Can No Longer Be Replayed Within Their Window**
  A time-based one-time code is valid for a short window around the current 30-second step. The single-use guard now records the exact step a code matched rather than the wall-clock step, so a captured code can be used once and only once, closing a window where the same code could be accepted more than once.
- [ShieldAlert] **[SECURITY]** **Per-Account Login Lockout Against Distributed Brute-Force**
  Repeated failed logins against a single account now temporarily lock that account across every source IP, not just per IP. The counter that already tracked failures now actually gates sign-in (with an auto-expiring backoff) before the expensive password check runs, throttling a password-spray spread across many addresses.
- [Radar] **[FIXED]** **Concurrent-Scan and Crawl-Quota Races Closed**
  Firing many scans at once could slip past the concurrent-scan cap, and two crawls started together could each spend the same remaining daily quota and overshoot it. Slot reservation now happens atomically inside a per-user locked transaction, and each crawl page is charged against the daily quota with a capped, atomic increment, so neither limit can be exceeded by racing requests.
- [Shield] **[SECURITY]** **Active Probes Pinned Against DNS Rebinding**
  The CORS, HTTP-methods, X-Forwarded-Host, and open-redirect active probes now connect to the exact IP that passed the safety check, with the real hostname carried in a Host header, so a domain that re-points to an internal address between validation and the request can no longer redirect a probe at a private or metadata endpoint. These probes only ever run against domains you have verified you own.
- [Mail] **[FIXED]** **Changing Your Email Sends a Verification Link Right Away**
  Changing your account email resets its verified state (so the new address must be confirmed before it can be used to recover the account). It now sends the verification link to the new address immediately, instead of leaving you to discover you had to request one manually.
- [CreditCard] **[SECURITY]** **Credit Grants Verify the Amount Paid**
  One-time AI, GitHub, and Browserbase credit purchases now confirm the amount actually settled matches the tier's catalog price before granting credits, an extra guard on top of Stripe's signed webhook so a mismatched or tampered charge is refused and logged rather than credited.
- [FileText] **[FIXED]** **PDF Reports Stay Valid With Non-ASCII Content**
  PDF report cross-reference offsets are now computed from real UTF-8 byte lengths, so a report containing non-ASCII characters (internationalized domains, response banners, accented text) no longer produces a slightly corrupt cross-reference table that strict PDF validators reject.
- [Bell] **[SECURITY]** **Staff-Only Notices Stay Staff-Only**
  The endpoint that decides which admin-authored banners and bell notices you see now derives whether you are a staff member from your server session, not from a value the browser sends. Previously a request could ask to be treated as staff and receive staff- and admin-audience notices; that audience gate is now enforced server-side.
- [ShieldCheck] **[SECURITY]** **Stronger Password and Session Hygiene on Profile Changes**
  Changing your password from your profile now runs the same weak/common-password check as signup and reset, and clears your trusted devices (so a planted device can no longer keep skipping two-factor after a password rotation). Wiping the admin error-log trail and running the on-demand database cleanup are now restricted to full admins rather than lower staff tiers.
- [Globe] **[SECURITY]** **Safer Links Throughout the App**
  Every place the app turns a stored URL into a clickable link (admin-authored notification buttons, scanned target and subdomain links) now passes it through a scheme check, so only real web links open and a javascript: or data: URL can never execute on click. Exported Markdown and compliance reports also neutralize HTML in scanned evidence, so opening one in another viewer can't run embedded markup.
- [Bot] **[FIXED]** **AI Chat Conversation Saves Are Rate-Limited**
  Saving an AI support-chat transcript is now rate-limited per user (or per address for guests) and rejects oversized payloads before parsing them, so the endpoint can't be used to write unbounded rows.
- [Activity] **[FIXED]** **Readiness Check No Longer Leaks a Database Connection on a Slow Probe**
  When the readiness endpoint's database probe timed out under load, the pending connection could be left checked out, and repeated probes could exhaust the pool at exactly the wrong moment. The probe now always returns its connection to the pool.
- [Mail] **[FIXED]** **Landing-Page Contact Form Works Without a Captcha Configured**
  The landing-page contact form now only enforces the Turnstile captcha when Turnstile is actually configured, matching the other contact forms, so a self-hosted deployment without a captcha key can still receive messages.
- [GitMerge] **[FIXED]** **GitHub-Review Credits Are Now Spendable on the Free Plan**
  Buying GitHub AI-review credits on a plan with no built-in review allowance used to leave the balance permanently unspendable once the daily free review was used. Purchased credits now pay for reviews the same way they already did on higher plans, and each covered review debits the balance it should.
- [Bot] **[FIXED]** **AI Chat No Longer Spends Your Purchased AI Credits**
  The AI support chat is free and was never meant to draw down the AI credits you buy for finding verification, but heavy chat usage could quietly spend them. Chat now records its usage for visibility without ever charging the credit balance.
- [CreditCard] **[FIXED]** **Credit Purchases Can No Longer Be Lost to a Mid-Write Crash**
  Applying or reversing a one-time AI or GitHub credit purchase now happens as a single atomic database statement, so a server restart at exactly the wrong moment can no longer record the purchase while failing to add the credits (which previously stranded the balance with no way to recover it).
- [GitMerge] **[FIXED]** **A Free GitHub Review That Produces Nothing Is Refunded**
  If a free trial GitHub AI review can't run (no AI provider configured, or the repository is too large for one pass), the trial slot is now returned instead of being consumed for an empty result.
- [Gauge] **[FIXED]** **Rejected Scans No Longer Count Against Your Daily Limit**
  A scan that was turned away, for hitting the concurrent-scan limit, an invalid or blocked URL, an unverified domain, or a failed authenticated login, used to still spend one of your daily scans with no way to get it back. The daily count is now charged only once a scan has passed every check and actually starts.
- [Users] **[SECURITY]** **Cross-Tenant Team Admin Tightened to Admins**
  Listing and renaming any team from the admin panel now requires the admin-level team permissions, rather than being reachable at the moderator tier through the coarse role hierarchy.
- [ScanSearch] **[CHANGED]** **Demo Page Rebuilt on the Real Result View**
  The live demo now renders through the same result view the dashboard and history use, so it shows the full modern report (verdict, panels, and findings) instead of a stale, drifted layout. Subdomain discovery works on the demo too: it runs once server-side (or reads the cache) and displays read-only, with no refresh control.
- [ShieldCheck] **[CHANGED]** **Regression Tests Around the Anti-SSRF Fetch Guard**
  The request guard that stops the scanner from being redirected into internal networks or the cloud-metadata endpoint now has direct regression tests covering DNS resolution to private addresses, redirects to metadata and private hosts, cross-host redirects, DNS-rebinding on a same-host redirect, and fail-closed behavior on DNS failure, so a future change can't silently weaken it.
- [ServerCog] **[FIXED]** **A Stuck Scan Can No Longer Crash the Server**
  The watchdog that fails a scan which has run too long now handles a database error while doing so instead of letting it bubble up as an unhandled rejection, which on the wrong Node setting could terminate the whole process (precisely when the database was already struggling). One-line safety guard on a path every scan and crawl arms.
- [Shield] **[SECURITY]** **Demo Subdomain Discovery Is Cache-Only**
  The demo now reads cached subdomains only and never triggers a fresh passive-source or DNS brute-force sweep, so the anonymous demo endpoint can't be used to run outbound enumeration against an arbitrary domain from the shared server or to hold a request open on a live sweep.
- [CreditCard] **[FIXED]** **Browserbase Credit Grants Made Crash-Safe Too**
  The one-time Browserbase-minute credit ledger now applies and reverses purchases in a single atomic statement, matching the AI and GitHub credit ledgers, so a mid-write crash can't record a purchase while failing to add (or claw back) the minutes.
- [Gauge] **[FIXED]** **API-Key Scans Count Against the Daily Scan Limit**
  Authenticated scans triggered with an API key now count against your plan's daily-scan cap like every other scan, instead of being bounded only by the broader API request limit (which is unlimited on the top tier).
- [UserCog] **[SECURITY]** **Admins Can No Longer Act on Peer Admins**
  The role hierarchy is now enforced within the admin tier: an administrator can only disable, delete, demote, or force-reset accounts ranked strictly below them. Acting on a fellow admin requires the super admin, so no single admin can unilaterally remove the others.
- [Users] **[SECURITY]** **Tighter Gates on Cross-Tenant Admin Reads**
  Viewing an individual team's detail (owner and member emails) now requires the same admin-only permission as the team list, closing a path to enumerate every team by id. The active-admins panel (which shows staff IPs and action history) now requires the audit-log permission, and profile re-authentication for an email or password change now uses the strict login rate limit instead of the broad API limit.
- [ShieldAlert] **[FIXED]** **Blocked-Domain Deletion Can't Over-Match**
  Deleting scans for a blocked domain from the admin panel now escapes wildcard characters in the value, so a value containing % or _ can no longer expand into a pattern that deletes far more scan rows than intended.
- [Fingerprint] **[FIXED]** **Disconnecting a Sign-In Method Is Now Race-Safe**
  Removing a linked Google or GitHub account re-checks that another way to sign in remains, in the same atomic step that clears it, so two disconnect requests fired at once can no longer leave an account with no way to sign back in.
- [Bot] **[FIXED]** **AI Chat Requests Are Size-Bounded**
  The AI support chat now limits how much conversation history it forwards to the provider on each request, so an oversized or deeply-nested message list can no longer be used to run up usage.
- [Timer] **[PERFORMANCE]** **Faster Email Two-Factor Verification**
  Verifying an emailed two-factor code now reads the candidate codes in a single query instead of one lookup per candidate.

---

## v3.6.1 - August 22, 2026 **(highlights)**
**Billing Correctness, Discoverability, Mobile Live Viewer**

A polish and correctness release. Billing gets safer: a staff account can no longer be charged through Stripe for a plan their role already grants, a refund or chargeback now reverses the one-time AI, GitHub, and Browserbase credits it paid for, the admin MRR estimate stops overstating yearly subscribers, and the Stripe webhook registers every event those paths depend on. Search results and AI answer engines now see the full capability set, including the active injection testing (SQL injection, XSS, template and command injection) they had been underreporting. The live browser session viewer finally works on a phone, the scanner warns before scanning a page it cannot actually reach, and the browser extension (now 0.1.8) gains a real onboarding page, keyboard-accessible history, and an instant first paint.

### Changes
- [Crown] **[FIXED]** **Staff Plan Changes No Longer Open a Stripe Checkout**
  A staff or super-admin account holds its plan floor for free with no Stripe subscription, but the pricing page still offered to 'downgrade' them to a lower paid tier, which would have created a real subscription and charged them. Changing to any plan at or below that comped floor now updates the account in the database directly, with no Stripe checkout; genuinely paying up past the floor (an admin buying Elite) still goes through Stripe as before.
- [RefreshCw] **[SECURITY]** **Refunds and Chargebacks Reverse One-Time Credits**
  A Stripe refund or dispute on a one-time AI, GitHub-review, or Browserbase credit purchase left the purchased credits on the account, so a buyer could refund and keep the balance. Those events now claw the credits back, at most once per charge and floored at zero, so a partial spend never drives the balance negative.
- [BarChart3] **[FIXED]** **Admin MRR No Longer Overstates Annual Plans**
  The admin billing overview counted every active subscriber at the full monthly price, so a yearly subscriber (billed the discounted annual amount up front) inflated monthly recurring revenue by the annual discount. Yearly subscriptions are now amortized over twelve months, tracked by a new per-account billing interval recorded on every subscription write.
- [Key] **[FIXED]** **Stripe Webhook Registers Every Event It Handles**
  The webhook auto-setup registered fewer events than the handler actually acts on, so the backup credit-grant path and the new refund and dispute reversals only fired if the matching event happened to be registered already. It now registers payment_intent.succeeded, charge.refunded, and charge.dispute.created, and backfills them onto an existing webhook on the next boot.
- [Search] **[ADDED]** **Search and AI Answer Engines See the Full Capability Set**
  The landing FAQ, the SoftwareApplication structured data, and llms.txt now explicitly name the active injection testing (SQL injection, reflected XSS, server-side template injection, OS command injection, and open redirects) alongside the passive checks, so search results and AI answer engines stop reporting that the scanner cannot do them. A new 'Does it test for SQL injection and XSS?' FAQ renders on the page and as structured data. Separately, the auth-gated compare page was dropped from the sitemap and marked noindex so it stops showing up as a crawl error.
- [Globe] **[FIXED]** **Canonical URLs Always Point at the Production Domain**
  The fallback canonical, sitemap, robots, and Open Graph origin defaulted to a non-production host, so any build that forgot to set the public URL would have told search and answer engines the real site lived somewhere else. The default is now the production domain; self-hosted deployments still override it with their own.
- [Smartphone] **[FIXED]** **Live Browser Viewer Works on Phones**
  On a phone the live session's network panel opened by default as a full-screen overlay, burying the browser you came to watch. It now starts closed on small screens and opens as a bottom sheet over the lower half of the screen, with a grab handle and larger tap targets, while desktop still opens it docked to the side by default.
- [AlertTriangle] **[ADDED]** **Scanner Warns Before Scanning a Page It Cannot Reach**
  Pointing the scanner at a search engine, or at a page that immediately redirects somewhere else (for example a dashboard that bounces you to a login), used to scan the wrong thing silently. It now recognizes these cases, explains why the exact page cannot be scanned, and asks whether to proceed, in both the app and the extension. When a supplied login actually works and the page returns normally, no warning is shown.
- [Package] **[FIXED]** **Extension: Onboarding, Keyboard Access, Instant First Paint (0.1.8)**
  First install now opens a proper step-by-step onboarding page instead of the raw settings screen. Scan-history rows are operable by keyboard and screen readers, not just the mouse. The popup paints its themed shell immediately with a 'Connecting...' state instead of a blank flash while it authenticates, and the footer version reads from the manifest so it can never drift from the shipped build.
- [ServerCog] **[FIXED]** **Background Worker Escalation Survives Restarts**
  The background worker tracked its consecutive-failure streak only in memory, so a restart reset the count and could re-send or drop a failure-escalation alert. The streak is now persisted, so escalation state is continuous across restarts.
- [Mail] **[FIXED]** **Admin Broadcasts Dedupe Recipients and Confirm Delivery**
  An admin broadcast marked itself sent before delivery and could email an account more than once when the same address appeared through multiple records. It now dedupes recipients and only records a broadcast as sent after the send actually completes.

---

## v3.6.0 - August 21, 2026 **(highlights)**
**Security and Detection Hardening, Live Browser Redesign**

A security and correctness release. Several ways to slip past the daily scan quota or get billed twice for API scans are closed, sign-in is now tied to the browser that started it, and team roles can no longer be pushed above your own. The scan engine is hardened against pages built to hang it, and a batch of detection fixes stop it from misreading cookie flags, SPF, DMARC, CSP, and TLS chains (Detection Engine bumped to 3.3.1). On the surface, the live browser session viewer is rebuilt to look like a real browser window with the network panel open and streaming, the extension can open in a full resizable tab, and a scan's reported duration finally matches how long you actually waited.

### Changes
- [ShieldAlert] **[SECURITY]** **Closed a Daily Scan Quota Bypass**
  Crawl scans recorded each page's usage in a row the single and bulk scan gate never read, so running a crawl plus a normal day of scans could add up to roughly double a plan's daily cap. Every scan type now counts against one shared daily counter, and a crawl no longer over-charges by a page.
- [Key] **[FIXED]** **API Scans No Longer Billed Twice**
  Each API-key scan counted against the key's daily rate limit twice: once to admit the request and once more to build the response headers. A 50-per-day key was effectively exhausted after 25 scans. The single admission check now supplies the headers too, and the bulk endpoint's early exhaustion check no longer burns a phantom slot.
- [Fingerprint] **[SECURITY]** **Sign-In Is Bound to the Browser That Started It**
  OAuth sign-in and sign-up state carried no per-browser binding, so a valid sign-in link captured by an attacker could be delivered to someone else and silently log them into the attacker's account (login CSRF / session fixation). Starting a sign-in now sets a short-lived, http-only nonce that the callback requires to match before creating a session.
- [UserCog] **[SECURITY]** **Team Roles Cannot Be Escalated Past Your Own**
  A member who could manage members but not manage scans was able to promote someone to admin (handing out a permission the promoter did not have) and to demote or remove higher-privileged admins. Inviting, changing, and removing roles is now capped to roles whose permissions are a subset of your own.
- [Gauge] **[SECURITY]** **Scanner Hardened Against Pages Built to Hang It**
  A response body crafted with thousands of unclosed tags could drive the directory-listing check and dozens of tag and attribute patterns into catastrophic regex backtracking, blocking the scan worker for tens of seconds on a single page. Those patterns are now bounded and run in linear time, so a scanned page can no longer stall the engine.
- [ScanSearch] **[FIXED]** **Detection Correctness: Cookies, SPF, DMARC, CSP, TLS, MTA-STS**
  Cookie flag checks matched the flag name anywhere in the header, so a cookie with Domain=secure.example.com read as having the Secure flag; they now match the actual attribute token. SPF stopped inflating its DNS-lookup count (which false-flagged healthy Microsoft 365 domains) and now follows underscore-prefixed includes. DMARC no longer reads sp=none as p=none, CSP no longer mistakes script-src-elem for script-src, the incomplete-certificate-chain check actually fires now, and MTA-STS reads its enforcement mode from the policy file where it actually lives. Detection Engine is now 3.3.1.
- [Layout] **[ADDED]** **Live Browser Session Viewer, Rebuilt**
  The remote browser viewer now frames the live page as a real browser window, complete with an address bar showing the site you are on, on a proper workspace backdrop. The network panel opens by default and streams new requests every few seconds instead of hiding behind a toggle, and reads like a real devtools Network tab.
- [Package] **[ADDED]** **Open the Extension in a Full Tab**
  The browser extension popup can now open as a full, resizable browser tab from its footer. A toolbar popup is size-locked by the browser, so this is the roomy view for reading a full report; it carries the current site across so the tab scans the same page you were looking at.
- [Timer] **[FIXED]** **Scan Duration Now Matches the Wait**
  A scan that captured a page screenshot reported only the time the security checks took (for example 1.8s) even though you waited for the screenshot to finish too (for example 11s), so the result and the loading screen disagreed. The reported duration now spans the whole job, matching what you actually waited.
- [Eye] **[SECURITY]** **Bulk API Scans Honor 'Private by Default'**
  A bulk scan submitted over the API from an account set to keep scans private published every URL's findings to the public host pages, because the bulk path defaulted to public regardless of the account setting. It now resolves privacy the same way every other scan path does, so the account default is respected.
- [Shield] **[FIXED]** **Account Deletion, Contact Form, Team Webhooks, Session Cleanup**
  Deleting an account now erases its AI-assistant conversation history immediately rather than leaving the content behind with only its owner removed. The contact form validates the email address before sending a confirmation to it. Webhooks assigned to a team now fire for a teammate's scans, not only the creator's. And a browser session whose ownership record failed to save is torn down instead of leaking a concurrency slot and unbilled minutes.
- [List] **[FIXED]** **History View Polish**
  Owner-only controls no longer appear for a signed-out viewer looking at a public scan, deleting the scan you have open now clears it from the address bar so Back does not bounce through a missing record, and the page counter no longer shows an impossible range after the list shrinks beneath the page you were on.

---

## v3.5.1 - August 20, 2026
**Updater Stale-File Cleanup, Build Warning Fix**

A patch release focused on the self-updater. It used to overlay a new release's files without ever removing ones an update had deleted, so a renamed-away module could linger and break the next build after updating. The updater now mirrors the release: files it no longer ships are removed, and dev-only files a running install has no reason to keep are stripped, while your environment file, database backups, uploaded data, dependencies, and build cache are always preserved. Separately, the Tailwind config was renamed so the build no longer prints a Node module-type warning.

### Changes
- [RefreshCw] **[FIXED]** **Updater Now Removes Stale and Unneeded Files**
  The in-app updater overlaid new files but never deleted ones a release had dropped, so a module renamed or removed upstream could linger and break the next build after an update. It now mirrors the release: files no longer shipped are removed, and dev-only files a running install does not need (test suites, CI config, the browser-extension source, and the license/contributing docs) are stripped. Your .env files, database backups, uploaded data, node_modules, and build cache are always preserved and never touched.
- [Wrench] **[FIXED]** **No More Tailwind Config Build Warning**
  The Tailwind theme config was renamed to a form Node reads unambiguously, so the build no longer prints a MODULE_TYPELESS_PACKAGE_JSON warning. Cosmetic only; the generated CSS and build output are unchanged.

---

## v3.5.0 - August 20, 2026 **(highlights)**
**Domain Verification, Live-Browser Metering, Quota Bypass Fixes**

Active-probes scanning (real exploit-attempt payloads, not just passive checks) now requires proving you own the target domain first, via a DNS TXT record, the same model Google Search Console and ACME certificate issuance use. Three of the existing active probes (CORS origin reflection, dangerous HTTP methods, X-Forwarded-Host injection) turned out to run unconditionally on every scan instead of being gated behind that opt-in, so they're fixed alongside two new ones: OS command injection and open redirect. Live-browser sessions are now a real metered plan limit with an account-wide concurrency queue instead of an unbounded feature, and dependency scanning gained a live OSV.dev lookup on top of the old static CVE table. The rest is a run of real quota and account-safety bugs found by auditing every per-plan limit end to end: the daily scan quota was fully bypassable via API key, never enforced on crawl scans at all, and a rejected scan could still permanently burn a quota slot; the bulk-scan URL limit ignored your actual plan; and account deletion was completely broken for every account, full stop. Results also grew a lot richer this release: multi-source threat reputation, a curated open-port sweep, opt-in page screenshots, a software inventory with CVE correlation, and remediation status that survives rescans, all shown consistently on your own, shared, and public result pages. Authenticated scanning and crawling now reach the pages behind a login, credentials never leaving memory for the request, and compliance-mapping reports line findings up against PCI DSS, SOC 2, ISO 27001, and OWASP ASVS as prioritization guidance, not certification.

### Changes
- [ShieldCheck] **[ADDED]** **SSL/TLS Letter Grade**
  Every scan of an HTTPS site now gets an SSL Labs style letter grade, A+ down to F, computed from the negotiated protocol, the certificate's validity and chain, key strength, and the negotiated cipher. It sits next to the risk score on the result and carries through to shared result pages.
- [Network] **[ADDED]** **Full DNS Records on Every Result**
  Scans now capture the domain's full DNS record set (A, AAAA, MX, NS, TXT, CAA, SOA) as a structured, copyable panel, instead of only reading those records internally to raise findings. It appears automatically on your results and on shared ones.
- [ScanSearch] **[CHANGED]** **Subdomains Are Discovered Automatically**
  Subdomain discovery used to be a button you had to press. Now every scan runs it automatically, so a finished result already lists the related subdomains it found, with the same certificate-transparency, passive-DNS, and brute-force sources as before.
- [Network] **[CHANGED]** **More Subdomain Discovery Sources**
  Subdomain discovery now aggregates nine free, no-key passive sources (crt.sh, AlienVault OTX, certspotter, urlscan, the Wayback Machine, and more) on top of the DNS brute-force, each self-bounding so one slow or rate-limited source can never stall or empty the results. That surfaces far more related hosts, including ones that do not currently resolve, which show up under the unreachable list.
- [Radar] **[CHANGED]** **Deeper Crawls With Sitemap Discovery and Higher Page Limits**
  Crawl page discovery now reads the site's sitemap (sitemap indexes and robots.txt references included) and follows links up to three levels deep instead of one, so nested pages are actually found. It surfaces up to 500 pages instead of stopping at 20, while how many you can scan at once follows your plan (25 on the free tier). Crawls stay on the one application's own pages, never subdomains or other hosts.
- [Crosshair] **[CHANGED]** **Active Probes Are Now Nine Separate Toggles**
  The single active-probing switch became nine independent, individually selectable probes (reflected XSS, SQL injection, template injection, command injection, open redirect, GraphQL introspection, CORS reflection, dangerous HTTP methods, X-Forwarded-Host), each with a plain description of what it sends. Each is off by default and still held to the same verified-domain requirement.
- [FileDown] **[ADDED]** **Markdown Report Export**
  Scan results now export as Markdown alongside JSON, CSV, SARIF, and PDF: a clean report grouped by severity with fix steps, ready to paste straight into a pull request, issue, or wiki.
- [Mail] **[CHANGED]** **Every Email Redesigned**
  All transactional emails were rebuilt on one consistent, brand-colored layout and rewritten in plain, specific language, replacing the old one-size template and its rhetorical-question boxes. Colors now come from a single brand source, so an email can no longer drift off-palette.
- [CreditCard] **[ADDED]** **Billing and Account Emails You Were Missing**
  Payments and subscription changes were completely silent before. You now get a receipt on every successful payment, a heads-up when one fails, and a note when your plan is upgraded, downgraded, canceled, or renewed, plus confirmations for account deletion, sign-out-everywhere, and team membership changes.
- [Fingerprint] **[SECURITY]** **Scan History Links Are No Longer Sequential**
  A scan's link used a plain counting number, so anyone could guess neighboring scans by changing it. Every scan, old and new, now carries a random, non-guessable id in its link. Existing bookmarks and the History tab keep working exactly as before.
- [ServerCog] **[FIXED]** **Service Probes Now Report on Every Scan**
  Service probes (SSH, SMTP, IMAP, POP3, FTP, MongoDB banner grabs) were silently dropped on deep and crawl scans, and showed nothing on a normal site whose ports are closed. They now run on every scan type, and each probe you select always reports back: the banner it found, or a plain note that no service was reachable on that port so you can see it ran.
- [List] **[CHANGED]** **Every Scan Option Explains Itself**
  Each check family and service probe in the scan options now shows a one-line description of what it does, and the selector shows an exact count of what is enabled instead of a vague "All" that hid whether the opt-in active probes were part of it.
- [Database] **[FIXED]** **Database Backups in the Admin Panel**
  The finished database-backup tool was fully built but had no way to open it. It now has its own admin tab: run a backup, watch its status, and review past backups and their logs.
- [FileSearch] **[ADDED]** **A Fix Guide for Every Check**
  Every one of the scanner's checks now has its own reference page explaining the issue, why it matters, and how to fix it with copyable examples, alongside per-category overviews and honest comparison pages. Useful on its own, and it helps people find VulnRadar when they search for the specific problem they are hitting.
- [Globe] **[ADDED]** **Domain Ownership Verification**
  Active-probes scanning (form-submission canaries, CORS/method/host-header probes, GraphQL introspection) now requires verifying you control the target domain first: publish a one-time token as a DNS TXT record, then confirm it. Verifying a domain covers its subdomains, matching how DNS-zone-control verification works everywhere else. Manage domains from Profile > Developer.
- [ShieldAlert] **[SECURITY]** **Three Active Probes Ran on Every Scan, Not Just When You Opted In**
  CORS origin reflection, dangerous HTTP method, and X-Forwarded-Host injection checks each submit a crafted request to the target instead of only reading a response already fetched for another check, the same category of action GraphQL introspection was already correctly gated behind. These three weren't: they ran unconditionally on every scan, including ones that never asked for active probing. Moved behind the same active-probes opt-in and domain-verification requirement as every other active check.
- [Target] **[ADDED]** **Two New Active Probes: Command Injection & Open Redirect**
  Command injection uses a shell-metacharacter canary tagged with an arithmetic expression, flagging a form only when the expression comes back genuinely evaluated by a shell, not just echoed back as text. Open redirect never guesses an endpoint blindly: it only probes a redirect-shaped parameter (redirect, next, return_to, and similar) that the page itself already discloses using, then checks whether swapping in a canary URL produces a live redirect to it.
- [Package] **[ADDED]** **Live Dependency Scanning via OSV.dev**
  Client-side library detection (jQuery, Bootstrap, Lodash, Vue, React, and others) now queries OSV.dev live for the exact detected version, instead of relying only on a small, hand-picked table of CVEs frozen at whatever was known when it was written. Findings carry real per-instance CVSS scores parsed from OSV's own advisory data when available.
- [Timer] **[ADDED]** **Live-Browser Sessions Now Have an Account-Wide Concurrency Queue**
  This account's own BrowserBase plan has a real ceiling on how many live-browser sessions can run at once, independent of any one user's monthly minute allowance, and nothing previously tracked it. A request that arrives once that ceiling is hit now queues automatically (paid plans admitted ahead of free) instead of failing outright.
- [CreditCard] **[ADDED]** **Live-Browser Minutes Are a Real, Metered Plan Limit**
  Monthly minute allowances (30/60/150/400 for free/core/pro/elite) replace what was effectively unbounded usage, sized conservatively against this account's actual BrowserBase plan so a handful of accounts can't burn a shared monthly budget on their own. Extra minutes can be purchased in Profile > Billing once the free allowance runs out.
- [Gauge] **[ADDED]** **Concurrent-Scan Capacity Limit**
  How many scans a single account can have running at once (1/2/3/5 for free/core/pro/elite) is now a real, enforced plan limit, separate from the daily scan quota. VulnRadar runs as one server process, not a fleet of workers, so every scan actually in progress shares that process's resources with everyone else's.
- [RefreshCw] **[SECURITY]** **Periodic Domain Re-Verification**
  A verified domain's active-probes permission never expired or got re-checked, so a domain that later changed hands (sold, expired, DNS repointed) kept the original account's scan permission for it indefinitely. Verified domains are now re-checked roughly every 30 days in the background, and permission is automatically revoked the moment the DNS record no longer verifies.
- [Search] **[ADDED]** **Adaptive Confidence Scoring**
  A check with a real, statistically meaningful false-positive rate from user feedback (the same signal the admin Engine Feedback panel already surfaced, previously reporting-only) now has its findings' confidence automatically discounted. A check most users confirm as accurate is untouched either way.
- [Bug] **[FIXED]** **Domain Verification Crashed on Every Failed Attempt**
  Checking a domain that hadn't actually had its DNS record set up yet failed with a database error instead of a normal "not verified yet" response, because the update query reused the same parameter as both a plain value and a comparison inside a CASE expression, which Postgres can't always resolve to one type. Reproduced and confirmed fixed against the real database.
- [AlertTriangle] **[FIXED]** **Bulk-Scan URL Limit Ignored Your Actual Plan**
  The dashboard's bulk-scan box capped entry at a flat 10 URLs for every plan, regardless of the pricing page's advertised 5/10/25/100 tiers: free accounts could enter more than promised, paid accounts less. The form now reads the caller's real, live plan limit instead of a hardcoded number.
- [Bug] **[FIXED]** **A Rejected Scan Could Still Burn a Daily Quota Slot**
  Hitting your daily scan limit and trying one more time bumped the stored count past the limit (25/25 becoming 26/25) even though that scan never actually ran, because the counter incremented unconditionally before checking whether the new total was over the cap. Every rejected attempt afterward kept inflating it further. Fixed at the query level so an already-exhausted quota is never touched at all.
- [ShieldAlert] **[SECURITY]** **Daily Scan Quota Was Bypassable via API Key, Unenforced on Crawls**
  Found by auditing every per-plan limit's real enforcement end to end. An API-key request to trigger a scan was bounded only by the key's own request-rate limit (unlimited on the top plan), never by the actual daily-scans cap every plan advertises, and crawl scans never checked the daily quota at all, for either auth method, despite one crawl being able to trigger many page scans. Both routes, and the bulk-scan endpoint's own separate copy of the same gap, now enforce the real quota atomically regardless of how the request is authenticated.
- [Trash2] **[FIXED]** **Account Deletion Was Completely Broken**
  The delete-account button sent the wrong HTTP method with no request body to an endpoint that required one, so every deletion attempt failed outright for every account, regardless of type. Fixed the request, and while in that code: an account with no password set (Google/GitHub/Discord sign-up) could never have deleted itself either way, since there was nothing to verify a password against. It no longer needs one.
- [GitMerge] **[CHANGED]** **Active Probing Reorganized Into Modules**
  The single 470-line file behind every active probe is now one module per probe under lib/scanner/active-probes/, sharing common request/cancellation/finding-building infrastructure, so a new probe no longer means editing one increasingly large file.
- [ShieldAlert] **[ADDED]** **Multi-Source Threat Reputation on Every Scan**
  Every scan now checks the target against several threat-intelligence sources at once (URLhaus, Google Web Risk, and Quad9's security DNS), shown as a reputation panel on the result. A source that cannot be reached reads as "unavailable" rather than a false all-clear, so an outage never looks like a clean bill of health.
- [Image] **[ADDED]** **Opt-In Page Screenshots**
  A scan can now capture a screenshot of the page it scanned, rendered in a real browser and shown as a collapsible preview that carries through to shared and history views. Off unless you ask for it, since it spins up a metered live-browser session, and re-capturable on demand.
- [Server] **[ADDED]** **Curated Open-Port Sweep**
  An opt-in sweep of common service ports reports which are open, with any banner it grabbed, and lists the checked-but-closed ports in a separate collapsed section instead of flooding the findings list. Held to the same verified-domain requirement as active probing, since it makes this server a scan source against the target.
- [Layers] **[ADDED]** **Software Inventory With CVE Correlation**
  Results now include a structured inventory of the software the scan fingerprinted on the host, each component with its category and, where a version is known, a CVE verdict from correlating that version against known advisories. Version-with-known-CVEs items also raise real findings in the list above.
- [CheckCircle2] **[ADDED]** **Remediation Status That Survives Rescans**
  Mark a finding fixed or accepted-risk and that status now persists across future scans of the same target, so a rescan shows what you have already triaged instead of resetting every finding to new. Previously the only per-finding signal was accuracy feedback.
- [FileText] **[ADDED]** **Compliance Mapping Reports**
  Export a report that maps your scan's findings to common frameworks (PCI DSS, SOC 2, ISO 27001, OWASP ASVS) to show where you stand at a glance. Clearly labeled as guidance to prioritize work, not a certification or an audit.
- [Lock] **[ADDED]** **Authenticated Scanning and Crawling**
  Scan the pages behind a login, not just the public ones: supply a session cookie, an auth header, or real form credentials, and the scanner authenticates once and scans, or crawls the whole site, as a logged-in user. Credentials live only in memory for that one request, never written to the database, a log, or any response, and an authenticated scan stays private unless you explicitly publish it.
- [RefreshCw] **[ADDED]** **Refresh DNS, Ports, Subdomains and Screenshots on Demand**
  The DNS, open-ports, subdomain, and screenshot panels each show how long ago they were captured and when a fresh pull is next available, with a one-click refresh that updates the result in place. On-demand refresh is a Pro feature, gated on the server so it cannot be bypassed from the page.
- [Columns3] **[CHANGED]** **Every Result Surface Shows the Same Panels**
  The DNS, ports, subdomains, screenshot, reputation, SSL grade, and software-inventory panels now render identically on your own result, its history entry, a shared link, and the public host page, so a shared or saved result is as complete as the one you first saw. Authenticated scans also show the risk score and engine confidence, not just a duration.
- [Smartphone] **[FIXED]** **Mobile Fixes for Notifications and Screenshots**
  Site notifications (banner, modal, and toast) and the page-screenshot preview were cramped or overflowed on phone-width screens. They now wrap, stack, and size to the viewport, and a notification modal with a corner close no longer also shows a redundant dismiss button.
- [Layout] **[FIXED]** **Dashboard Recent Scans and Result Links**
  The dashboard's recent-scans list now fits all six entries without scrolling, and finishing a scan lands on a clean, shareable ?scan= result link instead of leaving the long scan-option URL sitting in the address bar.
- [Fingerprint] **[SECURITY]** **Screenshot Links Use the Opaque Scan Id**
  The page-screenshot image link carried the internal sequential scan number; it now uses the same random, non-guessable id the result links already do, so a screenshot URL gives away nothing about how many scans exist or which ids are real.
- [Image] **[CHANGED]** **Uploaded Avatars Moved Into the Database**
  Uploaded profile pictures were stored as files on disk with a base64 fallback on serverless, a second image-storage mechanism alongside the database-backed screenshots. They now live in one place, the database, served through the same access-controlled route, and existing avatars convert over automatically on the next start. Sign-in pictures from Google, GitHub, and Discord stay as their own provider URLs.
- [Database] **[FIXED]** **Backups Encrypt by Default and Fail Loudly Without pg_dump**
  Database backups fell back to plaintext when only the base encryption key was set. They now encrypt with that base key automatically, and restores understand the same fallback, so a separate backup key is optional rather than the only thing standing between you and an unencrypted dump. A backup on a host that has no pg_dump (like a minimal Node container) now reports a clear "install postgresql-client" message instead of failing silently, and the self-hosting docs and .env.example spell out every backup setting.
- [ShieldAlert] **[CHANGED]** **Engine Version 3.3.0**
  The scanning engine's version number moved to 3.3.0: two new active probes, a new live dependency-vulnerability check, and confidence scores that now adapt to real user feedback instead of staying static forever.

---

## v3.4.0 - August 16, 2026 **(highlights)**
**Team-Scoped Resources, Admin Security Hardening**

A big one. Scans, webhooks, and scheduled scans can now be shared with a team instead of only living under one account, with real owner/admin/member/viewer permissions behind it. Alongside that: a proper audit of the admin panel's own security turned up and fixed a handful of real gaps, including a route that skipped 2FA enforcement entirely and a password re-entry prompt that was never actually checked server-side. A broader sweep for the same underlying bug, UI that claims success without checking whether the request behind it actually succeeded, found and fixed a dozen more instances across the admin panel, checkout, scan history, and every copy-to-clipboard button in the app. On top of that: roughly 1,200 real sites got bulk-scanned specifically to hunt down false positives at scale, the browser extension went live on both the Chrome Web Store and Firefox Add-ons, and self-hosted instances now get an automatic database backup before every migration plus an admin alert if a background worker starts failing silently.

### Changes
- [Users] **[ADDED]** **Team-Scoped Scans, Webhooks & Schedules**
  Assign a scan, webhook, or scheduled scan to a team instead of keeping it personal. Team members get access based on their role: owner, admin, and member can manage a shared resource, viewer can see it but not touch it. Re-assigning which team a resource belongs to always stays with the resource's own owner.
- [Crown] **[ADDED]** **Formal Super-Admin Protection (god_mode)**
  The account that can never be modified by anyone else (including a full admin) now runs on a single named permission instead of scattered role checks, and it's applied everywhere team sharing touches an account, not just the existing admin-panel guards.
- [Lock] **[FIXED]** **Admin Team Management Skipped 2FA Enforcement**
  The routes admins use to rename or delete any team on the platform had their own, separate permission check that verified role but never checked whether two-factor authentication was actually enabled, silently bypassing the "require 2FA for staff" setting other admin actions respect. Fixed to go through the same enforcement every other admin route uses.
- [Trash2] **[SECURITY]** **Removed Bulk User Actions**
  The admin Users tab let staff select many accounts at once and role-change, disable, or permanently delete up to 200 of them in a single confirmed request. That concentrates a lot of blast radius behind one compromised admin credential, with password re-entry as the only extra gate, which does nothing if an attacker actually has the password. Removed entirely: every action on a user account is single-target now, the same as any other admin route.
- [Key] **[FIXED]** **Admin Panel Showed a Generic Error When 2FA Was the Real Reason**
  A staff account locked out of /admin by the "require 2FA for staff" setting saw the exact same "Access Denied" screen as someone with no admin access at all, a dead end with no indication that turning on two-factor authentication would fix it. That specific case now shows its own screen explaining why and linking straight to Profile > Security to set it up.
- [UserCog] **[FIXED]** **Super Admin's Role Displayed as "User" on the Edit Screen**
  The role dropdown on a user's admin detail page listed 8 assignable roles but not super_admin, so viewing a super admin's own account showed the dropdown falling back to whatever the browser picks when a select's value matches none of its options: "User", the least-privileged one, the opposite of reality. The dropdown now displays "Super Admin" correctly and is disabled outright for that account, since the role was already non-assignable server-side.
- [Lock] **[ADDED]** **This App Now Redirects Plain HTTP to HTTPS Itself, Not Just the Proxy**
  HTTPS termination is expected to happen in front of this app (Cloudflare, nginx, Caddy), and that front door is expected to redirect HTTP to HTTPS on its own. Not every self-hosted setup gets that configured, though. The app now does it too, reading the reverse proxy's own X-Forwarded-Proto header, so a misconfigured front door no longer means plain-HTTP traffic reaches all the way to the app unredirected.
- [ScanSearch] **[FIXED]** **Scanner Options Panel Closed the Instant You Tried to Scroll It**
  A fix for an iOS Safari scroll hitch closed the Check Families / Active Probing popovers on any page scroll, but the listener couldn't tell the outer page scrolling from the popover's own internal list being scrolled, so scrolling that list closed it immediately, making a list longer than the visible area impossible to actually look through. Now only an actual page-level scroll closes it.
- [Eye] **[FIXED]** **Impersonate User, Finished**
  An admin can now actually start and stop an impersonation session for a support case, complete with a hard 1-hour session cap, a banner while it's active, and a one-click way back to your own account. The password re-entry prompt this action shows was previously cosmetic: the server never checked what was typed. It's enforced now.
- [Bug] **[FIXED]** **Confirm Dialogs and Action Buttons Could Show Success on a Rejected Action**
  Several confirmation dialogs and plain action buttons across the admin panel, account settings, and scan history flipped to their "success" state as soon as the underlying request finished, even when the server had just rejected it: a failed badge delete still closed its confirm dialog, a failed impersonation-stop still navigated away as if it had ended, a failed "clear all history" still emptied the list on screen. All of them now check the actual result first, and stay open with a real error shown instead of dismissing themselves.
- [Copy] **[FIXED]** **Copy Buttons Could Show "Copied" When Nothing Was Copied**
  Every copy-to-clipboard button in the app, share links, API keys, webhook secrets, badge embed code, scan URLs, called the clipboard API and immediately showed its checkmark regardless of whether the write actually succeeded, so a denied permission or an insecure context (plain HTTP, an embedded iframe) still read as "Copied." Consolidated into one shared helper that awaits the real result and only confirms on an actual success.
- [CreditCard] **[FIXED]** **Subscription Checkout Could Show Success Before the Plan Actually Changed**
  After paying, the checkout success page polled for up to ~17.5 seconds waiting for the new plan to show up, then displayed "You're on your new plan" regardless of whether it ever did. A slow webhook or a still-settling payment method could show that screen while the account was still on its old plan. It now shows a genuine "still confirming" state instead, with a link to Billing, until the plan is actually confirmed.
- [Mail] **[FIXED]** **Mass-Email Preview Showed Escaped HTML Instead of the Real Formatting**
  The broadcast-email composer's Content field is explicitly labeled "HTML supported," but its preview escaped every tag before rendering, so writing bold text showed the literal, escaped tag characters in preview while the actual sent email rendered correctly. The preview now renders the same way the real email does, and its iframe is sandboxed as a second layer of protection since it runs inside the admin's own authenticated session.
- [Settings] **[FIXED]** **A Few Displayed Values Had Drifted From Their Own Source of Truth**
  The team invite role dropdown listed its five roles by hand instead of reading them from the same list the backend validates against, so a new role would not have shown up here even though the API would have accepted it. Separately, a gifted-subscription plan name was built by string-replacing the plan id instead of reading its real display name, which was already visibly wrong for one plan ("gifted elite subscription" instead of "Elite Supporter"). Both now read from the actual plan/role catalog.
- [Link2] **[FIXED]** **Checkout Pages Could Redirect to a Dead Route on a Network Blip**
  All three checkout pages correctly sent a signed-out visitor to Login when the auth check came back unauthorized, but a network failure on that same check, as opposed to an auth failure, fell back to a hardcoded path that no longer exists, landing on a 404 instead of the login page.
- [Mail] **[ADDED]** **Admin Password Resets Now Go Out By Email**
  Resetting a user's password from the admin panel used to generate a temporary password the admin could see. It now emails the user a reset link instead, the same as a self-service reset, and includes a searchable delivery log (with any link, code, or token redacted) so staff can confirm an email actually went out without ever seeing its contents.
- [BarChart3] **[ADDED]** **CVSS 3.1 Scoring on Every Finding**
  Every finding now carries a real CVSS 3.1 base score and vector string computed from the actual FIRST.org formula, not a hand-picked number, so severity can be compared against other tools and fed into whatever process already consumes CVSS elsewhere.
- [ShieldAlert] **[ADDED]** **Active Probing: SQL Injection & Template Injection**
  The opt-in active-probing category (real requests submitted to the target, off by default) now checks for error-based SQL injection and server-side template injection alongside the existing reflected-XSS canary probe.
- [GitMerge] **[ADDED]** **GitHub Actions Scan Gate**
  A ready-to-use GitHub Action that scans a URL and fails the build if findings cross a severity threshold you set, so a scan can gate a pull request without writing your own polling loop against the API.
- [Globe] **[ADDED]** **Extension: Live on the Chrome Web Store**
  The browser extension is now installable straight from the Chrome Web Store instead of a manual unpacked-folder install.
- [Bell] **[ADDED]** **Site Notifications Support a Second Action Button**
  A site-wide notification (banner, modal, toast, or bell) can now carry up to two action buttons instead of one, e.g. "Add to Chrome" next to "Add to Firefox" on the same announcement.
- [Wrench] **[FIXED]** **Extension: Auto-Scan URL Filters Could Be Resized Away**
  The whitelist and blacklist text boxes in the extension's Auto-Scan settings had no minimum or maximum height, so dragging the resize handle could shrink one down to a sliver or blow it up past the rest of the page. Now clamped to a sensible range.
- [Code] **[ADDED]** **Try It Live on the API Reference**
  Every documented GET endpoint on the API Reference page now has a live request panel: paste an API key, fill in the parameters, and see the real response, status, and timing without leaving the docs.
- [BellRing] **[ADDED]** **AI Verification and Summaries Now Work With an API Key**
  POST /scan/verify and POST /history/{id}/summary previously only accepted a logged-in session, so a script using an API key could get an AI verdict on a finding but never persist it, and couldn't generate a scan summary at all. Both now accept a Bearer API key with the scan:write scope, the same as every other scan-management endpoint.
- [Bug] **[FIXED]** **Detection Engine v3.2.1: False-Positive Hunt at Scale**
  Bulk-scanned roughly 1,200 real sites (popular third-party hosts plus VulnRadar's own site, both public and behind login) and grouped findings by title and host to spot systemic false positives instead of one-offs. Fixed: exposed-panel checks (Jenkins, Consul, MinIO, phpMyAdmin, Adminer, RabbitMQ) matching any single-page app's generic shell instead of the real panel; Twilio, Mailgun, and Facebook secret patterns matching substrings buried inside unrelated longer tokens; an XSS detector whose pattern could span across unrelated later code in the page; a Connection String check that collided with Sentry's own unrelated dsn= convention (caught scanning roblox.com); a cookie check that contradicted its own advice, flagging the modern, correct syntax and telling you to revert to the deprecated one; a prototype-pollution check matching the standard defensive guard against pollution as if it were the vulnerability itself (flagged critical on google.com); and, from scanning our own site specifically: a login form's missing method attribute misread as a real credential-in-URL bug, an OAuth check matching our own privacy policy's plain-English description of an integration, a bearer-token check tripping on our own API docs example, a SQL-error check (and a differently-named duplicate of it) bridging two unrelated sections of a self-hosting guide into one false match, a DOM-clobbering check flagging an ordinary docs heading anchor, a hardcoded-IP check that didn't know about the reserved documentation IP ranges, an admin-path check whose wording claimed something it never actually verified, and a password-strength check that treated a login field the same as a signup field.
- [RefreshCw] **[FIXED]** **Any Hardcoded-Secret Finding Could Push a Scan to 10/10 Risk**
  The risk-score calculation treated every hardcoded-secret finding as "actively exploitable", including the deliberately low-risk tiers like a key that's already meant to be public client-side. A handful of harmless ones together could push a scan from safe straight to critical. Now only the two genuinely dangerous secret tiers count toward that.
- [Flag] **[FIXED]** **Marking a Finding False Positive Didn't Refresh the Risk Score On Screen**
  The score recalculation itself was already correct and saved right away, but the scan view you were looking at didn't know to refresh, so the risk score looked unchanged until you left and reopened the scan. It now updates in place as soon as you mark a finding.
- [Lock] **[FIXED]** **Five of Our Own Pages Were Wrongly Gated Behind Login**
  Found by scanning our own site with our own scanner: the legal index page, the badge page, the post-checkout confirmation page, team invite links, and public host reports were all silently redirecting a logged-out visitor to the login screen instead of showing the page. Team invite links were the worst of it, since an invite is supposed to work for someone who doesn't have an account yet. All five are public now, the same as they were always meant to be.
- [RefreshCw] **[CHANGED]** **Self-Updater No Longer Builds or Restarts For You**
  Applying an update from the admin panel used to run npm run build as its last step, tying up a live production process while it did. The updater job now stops once files are updated, dependencies are installed, and the database is migrated (backed up first): it tells you when that's done, and you run npm run build and restart the server yourself, on your own schedule.
- [Database] **[ADDED]** **Database Is Backed Up Automatically Before Every Migration**
  Every migration, whether run from the CLI or the in-app self-updater, now takes a full pg_dump backup first (skipped gracefully, never blocking the migration, if pg_dump isn't installed). Backups are written to databases/v{major}/{schema version}/vulnradar_backup_{timestamp}.sql, so backups from different schema versions can never collide or overwrite each other.
- [AlertTriangle] **[FIXED]** **Silent Background & Billing Failures Now Reach the Admin Panel**
  Scheduled scans, the cleanup job, and the posture-digest worker could fail on every tick, forever, with nothing but a log line nobody was watching. Each now sends a single admin alert after 3 consecutive failures, not one alert per failure, and resets as soon as it recovers. Separately, a failed billing_history insert after a successful Stripe webhook was logged in a way the admin Error Logs panel never picks up; it now surfaces there like any other real error.
- [Globe] **[ADDED]** **Extension: Live on Firefox Add-ons**
  The browser extension is now installable straight from Firefox Add-ons (AMO), the same one-click install the Chrome Web Store listing already had. Review took a few days; both browsers now update themselves from their store listing instead of a manual unpacked/packaged install.
- [Mail] **[CHANGED]** **Email Logs: Simpler List, Real Preview**
  Each row in the admin Email Logs table now shows just who it went to, the subject, and whether it sent, instead of crowding the list with truncated body text and error strings. A new View button renders the redacted body through the same branded template real emails use, so you can see roughly what the recipient actually saw.

---

## v3.3.2 - August 13, 2026
**Badge List Deduping, Stray Focus Ring on Menus**

A small patch release. The badge page listed every individual scan of a URL as its own row, so re-scanning the same site kept adding new entries instead of moving the existing one to the top. And a stray blue outline could appear around the first item of a dropdown menu (Export as JSON, etc.) on pages reached right after a scan auto-opened another modal, left over from a focus-visible quirk that only shows up in that specific sequence.

### Changes
- [Layers] **[FIXED]** **Badge Page Listed the Same URL as Multiple Entries**
  Every individual scan of a URL showed up as its own row, so scanning the same site again added a new entry below the old one instead of updating the badge you already had. The list now shows one row per URL, the most recent scan, moved to the top when you scan it again.
- [Keyboard] **[FIXED]** **Stray Focus Ring Around the First Menu Item**
  A dropdown menu (the "..." actions menu on a scan result, and any other Radix-based menu) could show a blue outline box around its first item on open, even when opened with the mouse, if a script had moved focus somewhere earlier on the page (e.g. a modal that auto-opened itself after a scan finished). Radix menu/select items already show which one is highlighted with a background tint, so the extra ring is removed for all of them.

---

## v3.3.1 - August 13, 2026
**Self-Updating Badges, False-Positive Risk Scoring**

A patch release focused on real gaps found while dogfooding: the embeddable badge only ever showed a snapshot of whichever scan you picked when you made it, marking a finding false positive didn't change the risk score it was dragging down, AI verification was timing out on real-world scans with 50+ findings, and two checks (credit card pattern, hardcoded credentials) were flagging ordinary, safe code as Critical.

### Changes
- [RefreshCw] **[ADDED]** **Self-Updating Embed Badge**
  The embeddable badge used to be tied to one specific scan: every time you scanned again, the old embed code kept showing the old result until you regenerated it and swapped the link. Generate a badge for a URL once now and it always shows that URL's latest completed scan by date, no new token or embed code needed.
- [Filter] **[FIXED]** **Marking a Finding False Positive Now Lowers the Risk Score**
  Marking a finding false positive kept the record visible (as intended, for the learning loop) but never changed what counted toward the scan's severity breakdown or numeric danger score, so a confirmed false positive kept dragging down a site's rating. The score and severity counts now recompute from the non-false-positive findings whenever a verdict changes.
- [Timer] **[FIXED]** **AI Verification Timing Out on Large Scans**
  The per-finding AI verify call timeout (40s) was too short for a slower or reasoning-model provider on a site with 50+ findings, silently dropping affected findings to no AI verdict instead of a real answer. Raised to 60s per call, with the overall batch budget raised proportionally so worst-case coverage didn't shrink.
- [Bug] **[FIXED]** **Credit Card Pattern Check Flagged Published Test Card Numbers**
  The check had no Luhn checksum validation at all, so any 16-digit number that merely started with a valid card-network prefix (an order ID, tracking parameter, or cache-busting hash) could trigger it, and its test-card exclusion list didn't include Stripe's own famous 4242 4242 4242 4242. A payment processor's own docs site could flag its own published test cards as a live leak. Now Luhn-validated, with a broader exclusion list covering the major processors' published test cards.
- [Bug] **[FIXED]** **Hardcoded Credentials Checks Flagged Ordinary Frontend Code**
  Three related checks matched any `password:`/`admin:`/`root:` assignment, a username-and-password pair near each other, or a sessionStorage key merely starting with "pwd"/"password", with zero filtering. A React form-state initializer (`useState({ password: "" })`), a role dropdown option (`{ role: "admin" }`), an i18n label blob, or a password-visibility UI toggle (`sessionStorage.setItem("pwdVisible", ...)`) all fired as Critical or High findings. Matched values now have to actually look like a real secret, and the sessionStorage key has to be an exact match, not a prefix.

---

## v3.3.0 - August 13, 2026 **(highlights)**
**Scanner Accuracy Overhaul, ~40 New Checks, One Trust Verdict Everywhere**

Every one of the pre-existing checks got re-verified against real vulnerable and real safe examples: 205 findings had a wrong CWE, a description mismatched to what the detector actually looked for, a context-blind keyword match firing on documentation or defensive code, or a miscalibrated severity, and all of it got fixed. 16 checks with no real backing detector got removed outright. On top of that, roughly 40 new checks shipped across auth/API, headers, information disclosure, supply chain, email/DNS, client-side, secrets, and host-validation, each one checked in both directions before shipping. Separately, a host could show clean on its own results page but yellow ("review before trusting") in History or the browser extension, because each surface had its own ad-hoc logic instead of sharing one scorer; the server now computes the verdict once and every surface reads that same value. Admin-initiated 2FA reset is gone for good, a real account-takeover path closed rather than just hidden. Admin can now see whether a user has linked Discord, Google, or GitHub. Scan history is kept forever on every plan by default. And 52 more previously-hardcoded settings are now adjustable from Admin.

### Changes
- [Bug] **[FIXED]** **Full Accuracy Audit Across Every Existing Check**
  205 findings fixed: metadata describing a different vulnerability than the detector actually looked for, context-blind keyword matches that fired on safe code or documentation, and miscalibrated severities. 16 checks got removed outright for having no real backing detector, including 5 TLS cipher-suite checks Node's own TLS stack can't actually inspect.
- [Radar] **[ADDED]** **~40 New Checks Across Auth, Headers, Supply Chain, and More**
  New detectors for JWT jku/x5u key-confusion headers, OAuth authorize flows missing PKCE, a GraphQL schema exposing a heavy mutation surface, SharedArrayBuffer used without cross-origin isolation, CORS-reflected-origin responses missing Vary: Origin, and more. Every one was verified in both directions before shipping: fires on a real vulnerable example, stays quiet on a safe/defensive counterexample and on documentation.
- [ShieldCheck] **[FIXED]** **One Trust Verdict, Computed Once, Shown Everywhere**
  A host could read as clean on its own results page but show yellow ("review before trusting") in History or the browser extension, because each surface derived its own safe/caution/unsafe judgment from raw severity counts instead of the same weighted scorer the rest of the app uses. The server now computes that verdict once and every surface, web app, API, Discord webhook, extension popup, and extension content-script card, reads the same value.
- [Smartphone] **[SECURITY]** **Admins Can No Longer Reset a User's 2FA**
  Admin-initiated 2FA reset let a compromised or malicious admin strip a user's second factor and take the account over with just the password, or by triggering a password reset next. That action is now permanently disabled server-side, not just hidden in the UI. The only way off 2FA is the account owner's own backup codes or their own recovery flow.
- [Link2] **[ADDED]** **Admin Can See a User's Connected Discord, Google, and GitHub**
  The admin user-detail view had no way to tell whether a user had linked Discord, signed in with Google or GitHub, or connected a GitHub repo for AI code review, useful context for support and abuse investigation. All four now show as plain status pills.
- [Sparkles] **[FIXED]** **Fixed Landing, Login, and Signup Page Animations Running Instantly**
  After an earlier pass moved some inline styles into Tailwind utility classes, the staggered slide-up entrance on these three pages started firing with zero delay, faster than the page could actually render, so nobody ever saw it play. The cause was a CSS shorthand collision (a separate animation-delay rule getting silently reset by another class's animation shorthand); the delay is now folded into the same shorthand declaration so it can't happen again.
- [Database] **[CHANGED]** **Scan History Now Kept Forever, On Every Plan**
  Age-based deletion of old scan history is gone entirely. A scan result is small enough, a few KB of JSON, that automatic deletion wasn't buying anything but data loss. Self-hosters can still configure a retention window per plan from Admin if they want one; the shipped default is unlimited.
- [Settings] **[ADDED]** **52 More Settings Moved Into Admin Config**
  A sweep for hardcoded values that should have been configurable turned up 52 more, spanning scanning, auth, rate limits, cleanup schedules, billing, and AI. All of them are now adjustable from Admin without touching code.

---

## v3.2.2 - August 12, 2026
**AI Chat and Verify Fixes, Focus Ring Cleanup, Self-Updater Port Fix**

Another patch release working through real bug reports. AI verify findings could get cut off mid-word on longer explanations; the hard 300-character limit is gone, replaced with a soft 300-500 character target the model can go past when the evidence actually needs it. Scan summaries were failing with a 502 more often than they should, traced to a timeout that never got raised when the model's token budget did; both AI timeouts are now 40 seconds and admin-configurable. When AI verify confirms a finding or flags it as a likely false positive, that now pre-fills "Mark this result" instead of requiring a separate click, without ever overriding a choice you already made yourself. The chat widget no longer silently eats a message that starts with "/" if it isn't a real command, and stopped reserving scrollbar space it didn't need. A leftover focus-ring bug (a two-tone blue-and-white halo, not the clean single ring the rest of the app uses) is fixed everywhere it was still showing up. The self-updater also no longer wipes a self-hoster's custom start-script port on every update.

### Changes
- [MessageSquare] **[FIXED]** **AI Verify Findings No Longer Cut Off Mid-Word**
  A hard 300-character limit on the AI's verify explanation sliced complete answers mid-word ("...no authentication or sensitive data exposur"). Removed entirely; the prompt now asks for roughly 300-500 characters as a target, not a wall, so a genuinely detailed answer citing a long URL or several signals is never cut short to hit a number.
- [ServerCrash] **[FIXED]** **Fixed AI Scan Summaries Failing With a 502**
  The summary call's own timeout stayed hardcoded at 12 seconds after its token budget was raised to 6000 for a separate fix, so a reasoning model given 15x more room to think routinely got aborted before finishing. Both AI timeouts (verify and summary) are now 40 seconds by default and adjustable from Admin without a code change.
- [CheckCircle2] **[ADDED]** **AI Verify Now Pre-Fills "Mark This Result"**
  When AI verify confirms a finding or flags it as a likely false positive, that verdict now pre-fills the "Mark this result" feedback on the finding automatically. It never overwrites a choice you already made yourself, whether that was by hand or from an earlier AI-verify run.
- [Bot] **[FIXED]** **AI Chat No Longer Swallows Unrecognized Commands**
  Typing "/" followed by anything that wasn't a real command (a typo, a file path, a sentence that happened to start with a slash) cleared the input and went silent, since the failed context lookup behind it returned nothing with no visible error. Unrecognized slash input now just sends as a normal message; a real command that genuinely fails now shows why instead of nothing.
- [Keyboard] **[FIXED]** **Fixed a Two-Tone Focus Ring Left Over on Buttons and Links**
  Modal close buttons and dozens of other interactive elements still had their own old ring-offset styling from before the app switched to a single clean focus ring, so tabbing to them showed a white gap between the element and the blue ring instead of one solid outline. Removed the leftover styling wherever it was still present.
- [Wrench] **[FIXED]** **Self-Updater No Longer Wipes a Custom Start Port**
  The updater overlay-copies the new release's package.json straight over the running app's own, which silently reverted a self-hoster's custom -p/--port flag (common on hosts like Pterodactyl that assign a fixed port) back to the default on every update. The updater now detects a custom port before the copy and reapplies it afterward, unless the new release specifies its own.

---

## v3.2.1 - August 12, 2026
**Auto-Tag Quality Fixes, Severity Badge Colors, Admin Self-Actions**

A patch release focused on cleanup from real user reports. The AI auto-tag suggester could produce garbled non-tag text like "One is" or a bare "The" instead of a real tag name, and once saved, an AI-suggested tag couldn't actually be dismissed from the UI; both fixed. A scan whose only findings are info-severity no longer gets tagged Needs Hardening, since there's nothing on it to actually fix. Every severity level, including info, now gets a colored badge in scan lists instead of falling back to plain text. The super admin account can now perform benign actions, like awarding itself a badge, on its own account through the admin panel, previously blocked outright by the same protection meant to stop other admins from touching it. The Firefox add-on also picks up a manifest field AMO now requires.

### Changes
- [Tag] **[FIXED]** **AI-Suggested Tags Could Read as Garbled Sentence Fragments**
  The AI auto-tag suggester validated tag length, character set, and word count, but never checked whether the output was actually a noun-phrase tag versus a sentence fragment, letting things like "One is" or a bare "The" reach scan chips. A fragment containing an auxiliary verb (is, are, has...) anywhere, or consisting of nothing but a single article, pronoun, or number word, is rejected now.
- [X] **[FIXED]** **AI-Suggested Tags Couldn't Be Dismissed**
  The dismiss action only matched tags with source = 'auto', so clicking the X on an AI-suggested tag (source = 'ai') returned success but silently removed nothing. Both sources are handled now.
- [CheckCircle2] **[FIXED]** **Info-Only Scans No Longer Tagged Needs Hardening**
  A scan whose only findings are all info-severity, which by definition aren't actionable, used to get the same Needs Hardening tag, and the same AI tag-suggestion call, as a scan with real low/medium findings. It's tagged Clean now, and no AI call fires for it.
- [Palette] **[FIXED]** **Every Severity Level Gets a Colored Badge Now**
  Public Scans and History rows drew a colored count box for critical/high/medium/low findings but fell back to plain gray text for info-only scans ("3 info"), the one severity that most needed a consistent look since it's the common case for an otherwise clean site.
- [UserCog] **[FIXED]** **Super Admin Can Modify Their Own Account**
  The account-level protection that blocks anyone from modifying the super_admin account applied even to the super_admin acting on themselves, so something as simple as awarding your own account a badge failed with "This account cannot be modified." Benign actions on your own account go through now; dangerous ones (disable, delete, reset password, role change) stay blocked either way.
- [Globe] **[FIXED]** **Firefox Add-on Fixed for AMO's New Data-Collection Disclosure**
  Firefox now requires every extension to declare what browsing data it collects directly in the manifest; ours didn't have the field yet, so the build was rejected before review. Declared as browsing activity (the current page's URL, sent to VulnRadar's API for the on-page check), matching what the extension already told you it does. Extension version unchanged.

---

## v3.2.0 - August 12, 2026
**Threat Reputation, Active Probing, Host & Share Management, Super Admin**

Admin gets a real way to manage what's public: browse and pull individual hosts or shared scans, not just search-by-blacklist. The extension's on-page card gets meaningfully less naggy for both the known-result and not-scanned-yet cases, and the very first account on a self-hosted instance now gets Super Admin (and Elite) automatically instead of needing a database edit. A mobile layout bug that could affect any grid-based section on iOS is fixed everywhere it appeared, not just where it was first spotted. The engine also picks up two new check categories: an optional threat-reputation lookup against Google Web Risk, and an opt-in active probe that submits a real canary value through page forms to catch confirmed reflected XSS.

### Changes
- [Search] **[ADDED]** **Admin: Browse and Manage Hosts & Shares**
  A new Admin > Content section lists every cached host reputation entry and every scan that's ever had a share link, paginated, with Purge/Unlist/Revoke actions per row. Previously the only way to remove something from the public host directory or the public scans listing was to already know its exact URL and search for it under Blocked Data.
- [UserCog] **[ADDED]** **Super Admin Now Auto-Detected**
  If no account has the super_admin role yet (needed to run the in-app self-updater), the lowest-id account on the instance is promoted automatically on boot, and granted the Elite Supporter plan the same real way staff promotion already grants Pro Supporter. No more hand-editing the database to test the updater on a fresh self-hosted instance.
- [Bell] **[CHANGED]** **Extension: A Quieter Reputation Card**
  The on-page card no longer re-shows an identical result every time you reload, switch tabs, or navigate to a different page on the same site. It now covers both the known-result card and the not-scanned-yet prompt (previously only the known case was covered), and the suppression window is 4 hours instead of a full day, so a card doesn't go stale for as long either.
- [Smartphone] **[FIXED]** **Fixed a Layout Bug That Could Hit Any Grid on Mobile**
  A responsive grid missing its base single-column layout sizes to its widest content instead of the screen on iOS, dragging the whole section wider than the viewport. Found it on the dashboard; swept the entire codebase for the same pattern and fixed every instance: scan results, docs, pricing, checkout, the landing page, legal pages, and several loading states.
- [Keyboard] **[CHANGED]** **Modals No Longer Auto-Focus Anything**
  Every dialog, confirmation modal, and the mobile nav drawer used to auto-focus their first focusable element on open, which for a destructive confirm button meant Enter could fire it before you'd read the prompt. Nothing is focused automatically now; Tab still works normally once you use it.
- [Key] **[FIXED]** **Fixed a Cloudflare False Positive Blocking Authenticated Scans**
  The "sign in first" scan option was refusing to log in on any page whose bundle merely referenced Cloudflare Turnstile, even a site's own legitimate signup widget, mistaking it for an active bot challenge. It's now only treated as a block when paired with an actual human-verification prompt. The error message also now names exactly which signal triggered it, if it ever fires again.
- [Link2] **[FIXED]** **Scan History Now Shows Where a Redirect Actually Landed**
  Scanning a URL that redirects (https://host/ to https://host/landing, for example) used to record the pre-redirect URL in history regardless of where the scan actually ended up. The final, same-host URL is now what gets saved.
- [BookOpen] **[ADDED]** **Docs: Browser Extension Page**
  Install steps, the popup, auto-scan modes, the on-page card, signed-in-page handling, and permissions, all in one place under Docs > Browser Extension.
- [Wrench] **[FIXED]** **Fixed the Self-Updater Failing on npm ci**
  The project's own .npmrc used an install-scripts syntax that a newer npm (v12+) rejects outright for a project-scoped install, failing every update attempt with an unrelated-looking error. Moved to the current, project-scoped-safe mechanism.
- [Database] **[FIXED]** **AI Tag Suggestions Were Silently Failing to Save**
  A database constraint never got updated to allow the 'ai' source value the AI tag suggestion feature writes, so every suggested tag insert failed quietly since the feature shipped. Fixed.
- [ServerCog] **[FIXED]** **Generic Cloudflare/Vercel Server Header No Longer Flagged**
  "Server: cloudflare" or "Server: Vercel" names the CDN in front of a site, not the origin's software or version, and was being flagged as a disclosure finding with nothing an attacker could actually use.
- [ShieldCheck] **[FIXED]** **A Few More Production Header Findings Fixed**
  /robots.txt no longer lists /admin. Expect-CT is now sent (monitor-only). The landing page's inline style attributes dropped from 11 to near zero by moving a staggered-animation effect to precomputed CSS classes instead of per-element inline styles.
- [Bot] **[ADDED]** **AI Chat Knows More About VulnRadar Itself**
  Vera can now answer who builds and owns VulnRadar and a short version of its history, on top of everything it already knew about docs, checks, and the API.
- [RefreshCw] **[FIXED]** **"Back to Scanner" Button Actually Works Now**
  On a failed-scan error page, the button linked to the page you were already on instead of resetting the view, so clicking it appeared to do nothing.
- [MessageSquare] **[FIXED]** **Fixed a False "Message Too Long" Error in AI Chat**
  The length check gating each message ran against the entire conversation, not just the one you'd just typed. The moment /docs or /changelog auto-loaded as context (routinely thousands of characters), every message after that failed with the same rejection, including ones nowhere near the real limit. Only the newest message is checked now.
- [Layout] **[CHANGED]** **Docs Section Headers No Longer Have Icons**
  Every doc page section heading (Permissions, Authentication, Deployment, and the rest) had a decorative icon next to it. Removed across all docs pages: the heading text and the permalink icon on hover are enough.
- [ShieldAlert] **[ADDED]** **New Check Category: Threat Reputation**
  Optionally checks the scanned URL against Google Web Risk for known malware, phishing, and unwanted-software listings. Invisible until a self-hosted instance sets WEB_RISK_API_KEY, the same on-by-configuration pattern the AI features already use.
- [Target] **[ADDED]** **New, Opt-In Check: Reflected XSS via Active Probing**
  The engine's first active check: submits a canary value through every form it finds on a page and flags one that reflects it back unescaped, proof of exploitable reflected XSS rather than a pattern guess. Unlike every other check, this one writes real requests to the target, so it never runs unless a scan explicitly turns it on.

---

## v3.1.1 - August 12, 2026
**GitHub Review Credits, Host Report Parity, a Duplicated Header Fixed**

A fast follow to 3.1.0. GitHub repo AI review can now be topped up with purchased credits the same way AI verification already could, the public host report page catches up to the shared-scan page's redesign and picks up auto-tags of its own, and a real production bug (a security header sent twice on every response) is fixed after we caught it scanning our own site.

### Changes
- [CreditCard] **[ADDED]** **Buy More GitHub Review Credits**
  GitHub repo AI review gets the same one-time credit top-up AI verification already has: pick a token amount on its own checkout page, and once your plan's free per-window allowance runs out, review keeps working by drawing from the purchased balance instead of just stopping. Credits never expire and are never touched by the window resetting, purchased or not-yet-spent, they carry forward exactly as-is.
- [Tag] **[ADDED]** **Public Host Reports Get Auto-Tags Too**
  The public /host/[hostname] page now shows the same rule-computed tags (XSS Risk, Secrets Exposed, Clean, and the rest of the taxonomy) a signed-in scan owner sees on their own results, computed from the same findings and shown right in the report header.
- [Layout] **[CHANGED]** **Host Report Header Matches the Shared Page**
  The host report header had the same problem the shared-scan page's did: a verdict badge and color rail that just repeated what the summary card right below it already said, in shorter form. Both are gone now, and the header's footer row shows tags instead of the Scanned/checks-run/findings stats that were already in the summary card.
- [ShieldCheck] **[FIXED]** **Cross-Origin-Embedder-Policy Was Being Sent Twice on Every Response**
  The header was declared in both next.config.mjs and middleware.ts with the same value, on the assumption that middleware's copy would simply take priority. A real scan of our own production site proved that assumption wrong: Next.js sent both, so the header actually reached browsers as "unsafe-none, unsafe-none". Removed the redundant declaration; middleware's is the only one left.
- [ScanSearch] **[FIXED]** **Robots.txt Sensitive-Path Check Could Double-Count the Same Path**
  A robots.txt with more than one User-agent block (one for "*", another scoped to specific AI crawlers, say) legitimately repeats the same Disallow line under each block, valid syntax, not two different paths. The check counted every regex match without deduping, so a site disallowing one sensitive path under two User-agent blocks got reported as "2 sensitive path(s)" listing the identical line twice. Deduped before counting.
- [Search] **[FIXED]** **DKIM Check Only Knew 7 Generic Selector Names**
  Checked a fixed list of 7 generic selector names (default, google, k1...) and reported "No DKIM Records Found" for any domain using a provider that publishes its own selector names instead, ProtonMail, Fastmail, Zoho, Mailchimp/Mandrill, SendGrid, Klaviyo, and Microsoft 365's second key-rotation selector among them. Caught on our own ProtonMail-hosted domain, which had working DKIM the whole time. The list is ~24 selectors now, covering every provider above.
- [Mail] **[FIXED]** **API Key Rotation Email Could Crash and Silently Fail to Send**
  The rotation notification email's template expected the new key's creation timestamp as a string, but the database always returns it as a real Date object, so building the email crashed before it ever got sent. The notification failing was already non-fatal to the rotation itself, so this only ever affected whether you got the heads-up email, never whether the rotation worked.
- [RefreshCw] **[FIXED]** **Admin Save Confirmation Snapped Back to the Form Right After Saving**
  Confirming a change (a plan change, say) in the admin Save Changes dialog showed the "Changes Saved" checkmark for an instant, then snapped straight back to the same dialog, now reading "0 changes" instead of closing. Saving cleared the pending changes as it should, but that same clear also flipped a value the dialog's own "show success" effect was watching, retriggering it and wiping the success state it had just set. The effect only resets on the dialog actually opening now, not on every recalculation while it's still open.
- [RefreshCw] **[FIXED]** **Admin System Refresh Button Had No Visible Feedback**
  Clicking Refresh on Admin > System's updater status actually worked every time, it just gave no sign of it: no spinner, nothing disabled, nothing to notice if the status happened to come back unchanged. The button now spins and disables itself for the moment the request is actually in flight.

---

## v3.1.0 - August 12, 2026 **(highlights)**
**In-App Self-Updater, Auto-Tagged Scans, and a Blue Rebrand**

A wide release. Admin can now update VulnRadar straight from the app instead of SSHing in, scans get tagged automatically as they finish, and AI finding verification finally has a real per-plan usage quota instead of an informal limit. There's also a new Public Scans directory, an Engine Feedback dashboard for spotting noisy checks, a full mobile pass, and the primary color changed from cyan to blue across the app and extension. It also closes a real privacy gap caught before any of this shipped: the new Public Scans directory, along with sitemap.xml and robots.txt, was unreachable to logged-out visitors and crawlers, and a database default meant fixing that reachability would have retroactively published existing private shares. Below that: a pile of real bug fixes, including one where a fully successful account deletion was reporting itself as failed.

### Changes
- [Download] **[ADDED]** **Admin > System Can Update VulnRadar From the App**
  A new System tab in Admin can check for, download, verify, and apply a new VulnRadar release without touching a terminal: it checksums the downloaded release, checks the cosign signature if one's configured, then runs npm ci, the production build, and the DB migration for you. It never restarts the process itself, you restart manually once it's done, so nothing pulls the rug out from under a scan that's mid-run when you click apply. This is an updater you trigger, not an auto-updater that decides for you. The published Docker image bundles cosign now too, so that signature check actually runs by default instead of silently skipping for anyone on the official image.
- [Gauge] **[CHANGED]** **AI Finding Verification Gets a Real Usage Quota**
  AI verify now has a token quota that resets on a 5-hour window, tracked per user and shown in Profile > Billing so you can actually see how much you have left, instead of running on an informal limit nobody could inspect. AI chat and AI-generated scan summaries stay free and unmetered on every plan; they were never the expensive part. GitHub repo AI code review keeps the separate monthly quota it already had, now listed on the pricing page next to everything else instead of being the one AI feature you had to guess at.
- [Tag] **[ADDED]** **Scans Get Tagged Automatically**
  Every finished scan now picks up tags based on what it actually found, like "XSS Risk," "Secrets Exposed," or "Clean," generated by a fixed set of rules against the findings, not a model guessing. Add your own free-form tags on top, and if an auto-tag looks wrong, dismiss it: that feeds the new Engine Feedback dashboard below instead of just disappearing.
- [FileSearch] **[ADDED]** **Admin > System > Error Logs**
  Real application errors now get captured and shown in a new admin viewer: actual exceptions, not the routine 4xx/5xx noise every app produces. If something's breaking in production, you can see it and its stack trace from inside the app instead of needing server or SSH access.
- [Globe] **[ADDED]** **Public Scans Directory**
  Scans people chose to share now have somewhere to live: a public, unauthenticated page listing them. Sharing a scan lists it there by default, with an account-level setting and a per-share toggle to opt out, and it's a new tab next to your own History rather than a separate destination.
- [BarChart3] **[ADDED]** **Admin: Engine Feedback Dashboard**
  Aggregates two signals we already collected but never surfaced: which checks get marked as false positives most often, and which auto-tags get dismissed most often. It's meant to point at which checks are worth tuning next instead of guessing from anecdote.
- [ShieldAlert] **[SECURITY]** **Public Scans, Sitemap, and robots.txt Were Silently Unreachable**
  The middleware that gates unauthenticated pages had no entries for /sitemap.xml, /robots.txt, or the new Public Scans directory (page or API), so anyone not logged in, including every search crawler, got redirected straight to /login instead of the actual page. All three are listed now. Public Scans had a second issue stacked on top: the share_publicly_listed column defaulted to true, so a share created before the opt-out setting existed would have gone instantly public the moment the directory became reachable. Fixed together with a per-IP rate limit on the listing endpoint, since making it reachable also made it a target.
- [Palette] **[CHANGED]** **Primary Color: Cyan to Blue**
  Swapped the brand color from the original cyan (hsl(190 90% 42%)) to a blue (#60a5fa, hsl(213 94% 68%)) across the main app and the browser extension. Buttons, links, the extension's on-page badge, all moved together so nothing's left on the old color.
- [Smartphone] **[CHANGED]** **Mobile Pass Across the App**
  Went through the app on real small screens and fixed what didn't fit: cramped layouts, overflow, touch targets too small to hit reliably. Not one page, the whole thing.
- [Sun] **[CHANGED]** **Light Mode, Less Stark**
  Light mode's background was a flat, bright white that got hard to stare at for long scan sessions. Softened it in the main app and the extension so it's easier on the eyes without changing how anything reads.
- [Layout] **[CHANGED]** **Changelog Redesigned**
  This page moved from one long scrolling wall of text to a centered column of release cards, and loads releases in batches as you scroll instead of shipping the entire history in one payload.
- [MessageSquare] **[CHANGED]** **AI Chat: 500 to 2,000 Characters**
  The character limit on a single AI chat message went from 500 to 2,000, enough room to paste a stack trace or a chunk of scan output instead of chopping your question in half.
- [UserCog] **[CHANGED]** **Staff Accounts Get a Real Plan, Not Blanket Access**
  Admin, moderator, and support accounts no longer bypass every plan limit by virtue of their role. They're granted an actual Pro Supporter plan instead, the same limits a paying Pro Supporter gets, applied through billing rather than special-cased throughout the app. Losing staff access restores whatever plan you had before; if you'd separately paid for something better while on staff, you keep it. Manually changing a staff member's plan through the ordinary Update Plan admin action now keeps that restore record in sync too, instead of a later demotion silently reverting past the manual change.
- [X] **[CHANGED]** **Modal Close Buttons Are Actually Visible Now**
  The X in the corner of every dialog and sheet used to be a bare, low-contrast icon that could disappear against a busy background. It's a proper button now, background chip and all, and the redundant "Close" buttons that used to sit next to it are gone app-wide since the X already does that job.
- [Share2] **[CHANGED]** **Share Modal Discloses the Public Directory**
  Sharing a scan now tells you upfront, in the same modal, that it'll also be listed in the new Public Scans directory unless you opt out right there. No separate settings page required to find out.
- [FileText] **[CHANGED]** **Terms Modal, Onboarding Tour, and Legal Pages Redesigned**
  The mandatory terms acceptance modal, the new-user product tour, and all seven /legal pages got a real visual pass instead of the generic icon-in-a-box treatment they had before. The terms modal shows per-checkbox progress instead of a bare N/5 counter, the onboarding tour is a sidebar-plus-detail layout instead of a centered dot-pager, and every legal page shares one redesigned header.
- [ScanSearch] **[FIXED]** **Scanner: Fewer False Positives From Framework Noise**
  Three detection patterns were catching things that weren't there. The inline-script checks were matching Next.js's own RSC streaming payloads (self.__next_f.push(...)) and Cloudflare's injected bot-challenge bootstrap script as if a site had authored them itself, neither one is something a site owner wrote or can sanitize. The dangerous-function-usage pattern was matching the plain function( keyword, present in nearly every script on the web, instead of the actual new Function(...) constructor it meant to catch. And hardcoded-ip-addresses was reading SVG icon path coordinates, dense decimal number strings, as dotted-quad IP addresses; it now strips SVG path/points data before scanning and rejects any octet over 255 outright.
- [Image] **[FIXED]** **Social Previews No Longer Show Stale Metadata**
  A leftover app/head.tsx was quietly overriding the real per-page metadata (title, description, OG image) with an old, hardcoded set, the same kind of shadowing bug that broke security.txt in 3.0.1. Removed it, so sharing a VulnRadar link now shows the actual page's title and image instead of whatever was hardcoded months ago.
- [Globe] **[FIXED]** **Extension: No Longer Renders Broken on a Raw File**
  Viewing a raw image, PDF, or other non-HTML resource directly (GitHub's private-user-images host among them) serves a browser-generated document with a CSP tight enough to block even the extension's shadow-DOM-scoped styles, so its on-page card rendered completely unstyled. There's nothing to scan on a raw file URL anyway, so the extension now just skips those pages instead of rendering broken.
- [Link2] **[FIXED]** **Extension: Scan This Link Shows Something's Happening**
  Right-clicking a link and choosing Scan with VulnRadar ran with zero visible feedback: no on-page indicator, no notification, nothing in history until it finished up to 5 minutes later, which read as broken. It goes through the same notify pipeline every other scan trigger uses now. Also dropped two permissions (scripting, activeTab) the extension declared but never actually used.
- [Lock] **[FIXED]** **Admin Password Re-Auth Actually Prompts Now**
  Password-gated admin actions (disable, delete, reset password) require re-entering your password on the backend, but nothing in the UI ever asked for it, so those actions just silently 403'd. A new confirm dialog actually collects the password now, so the gate works the way it was supposed to. That gate now also covers every other Danger Zone action, revoking sessions, revoking API keys, resetting 2FA, force logout, the AI ban toggle, bulk deletes, not just delete and disable, and a timing bug that could pop the wrong confirmation dialog on a fast double-click is fixed too.
- [Eye] **[FIXED]** **Fixed a Contrast Issue From the Color Rebrand**
  White text on the new lighter blue landed around 2.5:1 contrast in a few spots, below what's readable. Adjusted the on-primary color so it holds roughly 8:1 instead, without touching the primary color itself.
- [ShieldCheck] **[FIXED]** **Admin Delete Account Actually Reports Success Now**
  Deleting a user, or any other action audit-logged against a target user, could throw a foreign-key error and return a 500 even though the action had already fully committed: the account was gone, but the audit-log insert that ran right after it tried to reference a user id that no longer existed. The delete itself was never actually broken, only the response was. Fixed, so a completed action now reports as completed.
- [Bug] **[FIXED]** **Auto-Tags: Two Bugs That Could Leave a Scan Untagged**
  A scan's status could flip to completed while its auto-tags were still a beat behind, so a client polling right at that instant could see a finished scan with no tags yet. The status update and the tag save now commit in the same transaction, so they're never out of sync. Separately, a scan whose findings matched the same auto-tag rule twice in one save could trip a Postgres error on the insert and fail to tag the scan at all; duplicates are deduped before the insert now, and a custom tag name can no longer collide with a reserved name like Clean or Critical Exposure.
- [Timer] **[FIXED]** **Admin Updater: No More Stuck "Running," No More Double-Runs**
  If a step in the updater failed partway through (a bad checksum, a failed npm ci), the job could get stuck reporting "running" forever instead of surfacing the failure. And nothing stopped two apply requests from racing each other if you clicked twice. Both fixed: every failure path now marks the job failed with a reason, and only one update job can run at a time. Two more ways it could get stuck: the underlying migration script prompts interactively for confirmation on some steps, which just hung forever with no terminal attached, and a failure logging a job's start event could leave it created but never actually begun. Both handled now: migrations detect they're running unattended and fall back to safe defaults instead of waiting on a prompt nobody can answer, and that log call can no longer block the update it's supposed to be describing.
- [GitMerge] **[FIXED]** **Free GitHub Review Trial Couldn't Be Used Twice by Racing the Request**
  The daily free GitHub AI review trial was marked used only after the review finished successfully, so two requests fired close together could both pass the not-used-yet check and both run for free. It's claimed atomically before the review starts now, and released back if the review fails, so a failed review still doesn't burn your trial.
- [FileSearch] **[SECURITY]** **Error Logs Redact Secrets Before They Reach the Admin Viewer**
  The new Error Logs viewer captures the actual text of console.error calls, and a handful of existing call sites could include something like an Authorization header, an API key, or a connection string password in that text. Common secret shapes are stripped before anything is written to the table now, and a related bug where two distinct long errors sharing the same first 2,000 characters could silently collapse into one is also fixed.
- [RefreshCw] **[FIXED]** **Rotating an API Key No Longer Resets Its Usage Count**
  Rotating a key used to delete the old row and create a brand new one, and since usage history is tied to that row, the replacement started back at zero for the day even though you'd already used part of your daily limit under the old secret. Rotation now swaps the secret on the same row instead, so today's usage (and the daily limit built on it) carries straight through a rotation like it should.
- [Globe] **[FIXED]** **Extension: A Host You Just Scanned No Longer Shows as Unscanned on Refresh**
  Scanning a site never updated the extension's local "have I seen this host before" cache, only a fresh check against the server did, and that check is throttled per host to avoid spamming the endpoint. Reload the page you just scanned within that throttle window and it fell back to whatever was cached before the scan, reporting it unscanned right after scanning it. A scan now writes its own result into that cache immediately, and the throttle itself dropped from 10 minutes to 45 seconds, so a scan by anyone (this browser, another device, another user, a schedule) shows up on your very next real page load instead of sitting stale.
- [Eye] **[FIXED]** **Focus Ring No Longer Bleeds Past Rounded Menus and Dropdowns**
  The site-wide keyboard-focus ring drew a few pixels outside the focused element's own edges, which looked fine on a normal button but visibly poked past the rounded corner of a tightly-packed panel, a dropdown menu item keyboard-focused near the top of its menu, most noticeably. The ring now draws inside the element instead, so it can't bleed past any container's edge regardless of how little padding surrounds it.
- [Users] **[CHANGED]** **Shared Scan Page: Tags Moved Into the Header, Less Duplication**
  The shared-report header used to repeat the same safe/caution/unsafe verdict the summary card directly below it already shows, just in shorter form, and tags sat in their own separate card further down the page. Tags now live in the header itself, on the same row as the actions menu, and the header dropped the redundant verdict badge, so it's about who shared this and what you can do with it, not a rerun of the summary underneath.

---

## v3.0.1 - August 11, 2026 **(highlights)**
**SSRF Fix, Admin App URL Finally Works, AI and Extension Fixes**

A fast follow to 3.0.0. A real SSRF gap in four scanner checks is closed, the app finally listens to the site URL you set in Admin instead of a hardcoded default, and a batch of AI summary/chat and browser extension bugs are fixed.

### Changes
- [ShieldAlert] **[SECURITY]** **SSRF Gap Closed in Four Scanner Checks**
  Four checks (exposed files, GraphQL introspection, robots.txt, security.txt) validated a target's hostname once, before the scan started, but never re-checked it right before actually fetching. A site whose DNS changed mid-scan could redirect those specific checks at an internal address on your network. They now re-resolve and pin the address immediately before every request, the same protection every other live-fetch check already had.
- [Wrench] **[FIXED]** **The App Now Actually Uses the URL You Set in Admin**
  Changing the public app URL in Admin Settings and restarting used to do nothing: signing in with GitHub, Google, or Discord, emails, and every generated link kept using the URL baked in at build time. Sign-in now picks up an Admin-set URL immediately, no restart needed. Everything else (emails, sitemaps, report links) now correctly reads your NEXT_PUBLIC_APP_URL environment variable on your next deploy, instead of ignoring it.
- [Bug] **[FIXED]** **A Finding Could Silently Disappear From an Alert**
  A page with two or more outdated libraries (an old jQuery and an old Lodash, say) produced findings that looked identical internally. Marking one a false alarm could silently mark the other reviewed too, and a real, unrelated high-severity finding could vanish from the critical/high alert email. Each finding now gets its own identity.
- [Bug] **[FIXED]** **Bulk Scans Could Miscount Results on a Duplicate URL**
  If a batch scan hit your daily API key limit partway through, and the batch happened to contain the same URL twice, the response's success/failure counts could come out wrong. Fixed.
- [ScanSearch] **[FIXED]** **AI Summary No Longer Gets Cut Off**
  Generate AI Summary could stop mid-sentence on a longer scan. The reply budget is bigger now, and the summary shows up consistently on every page that displays scan results, not just the shared-link page.
- [MessageSquare] **[ADDED]** **Ask the AI Chat About a Summary**
  A new "Ask about this" button next to any AI summary opens the chat assistant with that summary already loaded, so you can ask follow-up questions without retyping context.
- [Timer] **[FIXED]** **Closing an AI Check Now Actually Cancels It**
  The X on the AI verify, AI summary, and GitHub repo scan windows used to do nothing while a check was running, or in one case not even close the window. Closing now stops the request instead of leaving it running in the background.
- [Image] **[FIXED]** **Fixed a Broken Social Preview Image**
  Sharing a VulnRadar link on Discord showed a broken image and the wrong accent color. The image loads now, matches VulnRadar's actual brand color, and the check-count badge on it is current.
- [Volume2] **[FIXED]** **Extension: Notification Sound Actually Plays**
  The "play a sound" notification setting saved but never did anything. It plays a short tone now, on both Chrome and Firefox.
- [ServerCog] **[ADDED]** **Extension: Service Probes Settings Are Reachable**
  The extension could already scan for exposed SSH, SMTP, IMAP, POP3, FTP, and MongoDB services, and it already sent that data with every scan, but there was no place in Settings to turn any of them on. There is now.
- [Tag] **[ADDED]** **Extension: Shows Its Own Version and VulnRadar's**
  Settings now shows the extension's version alongside the version of whatever VulnRadar instance it's connected to, so you can tell at a glance if either one is out of date.
- [Globe] **[FIXED]** **Extension: Pointed at the Right Server**
  The shipped extension was still configured to talk to our internal sandbox instead of the real vulnradar.dev, so installing it fresh wouldn't have worked. Fixed.
- [Container] **[CHANGED]** **Docker Healthcheck Actually Checks the Database Now**
  The Docker healthcheck only confirmed the app process was up, not that it could reach the database. A database outage could leave a container reporting healthy indefinitely instead of restarting. It now checks the database directly.

---

## v3.0.0 - August 10, 2026 **(highlights)**
**Ephemeral Authenticated Scanning, Background Scan Jobs, Deep-Parse Detection**

The full 3.0.0 release, covering everything shipped since 2.3.1. The headline change: scanning a site behind a login now uses your username and password once, then throws them away immediately, nothing is ever saved. Scans also run in the background with real progress instead of one long-loading page, and the engine gained 43 new checks (695 total) that actually parse a page's forms, scripts, and cookies instead of skimming the text. Everything else, security fixes first, is below.

### Changes
- [ShieldCheck] **[SECURITY]** **Webhooks Are Now Signed and Logged**
  Every webhook delivery now carries a signature your receiving endpoint can check to confirm it really came from VulnRadar, not somewhere else pretending to be us. If a delivery fails, we retry it once and email you if it still doesn't go through. You can also edit or pause a webhook without deleting and recreating it.
- [Key] **[SECURITY]** **API Keys Can Be Scoped to Exactly What They're Allowed to Do**
  New API keys can be limited to just running scans, just reading results, or just deleting scans, instead of always getting full access. Older keys keep working exactly as before.
- [BellRing] **[CHANGED]** **Critical/High Alerts Now Only Fire on Genuinely New Findings**
  The email alert for critical and high severity findings now compares against the site's previous scan and only fires when something new actually shows up, instead of re-sending the same alert every time a scheduled scan reruns and finds the same issue it found last time.
- [Settings] **[FIXED]** **Every Admin Setting Is Now Actually Wired Up**
  A large batch of admin panel settings, from session timeouts to password requirements to rate limits, were previously editable but silently ignored by the app. They're all connected now, so changing a setting in the panel actually changes how VulnRadar behaves.
- [Globe] **[ADDED]** **Extension: Snooze Site Alerts, Move the Popup**
  You can now snooze the on-page site alert for 24 hours instead of only permanently muting a site, and choose which corner of the screen it appears in.
- [Lock] **[SECURITY]** **Authenticated Scanning Is Now Fully Ephemeral**
  You can now scan a website that sits behind a login screen without worrying about where your password ends up. Give VulnRadar your username and password (or a login cookie from your browser) and it's used once, to get past the login screen, then forgotten immediately: it's never saved to disk and never shows up anywhere in your scan history, only the fact that the scan happened while logged in. We even stopped keeping a leftover storage spot for these details that an earlier version had added, since there's nothing left that needs saving. This is turned on by default; an admin can switch it off in the settings.
- [Fingerprint] **[ADDED]** **Real Browser Login, Honest About Bot Protection**
  When you ask VulnRadar to log in to a site for you, it now opens a real, temporary browser window behind the scenes, waits for the login page to fully load, then fills in and submits the login form exactly like a person would. If that page turns out to be one of those 'prove you're not a robot' checks or a security wall, the scan now stops and tells you plainly that it got blocked, instead of guessing wrong and telling you your password was incorrect. To confirm the login actually worked, it compares what the page looks like logged in versus logged out, rather than just assuming success because the page loaded.
- [Code] **[CHANGED]** **authReport on Every Authenticated Scan Response**
  Every time you run a login-based scan, VulnRadar now tells you plainly whether the login actually worked, failed, or worked at first and then dropped partway through. Before, if the login stopped working midway through a scan, you'd just get a normal-looking result back with no warning that it had quietly stopped checking the logged-in parts of the site. Now you'll see a clear message explaining exactly what went wrong: a blocked login, a rejected password, a login page VulnRadar couldn't find, or a site that could be reached before but not after logging in.
- [Activity] **[CHANGED]** **Scans Are Background Jobs With Real Per-Category Progress**
  Starting a scan no longer means holding a request open and hoping it doesn't time out. VulnRadar now hands you back a scan right away and works on it in the background, showing you which step it's on (what it's checking right now, and how many steps are left) as it goes, until it's done or it fails. If something goes badly wrong and a scan gets stuck, it now automatically gives up and marks itself as failed after a set amount of time (5 minutes for a normal scan, up to 30 minutes for a big bulk scan) instead of hanging there forever. Email alerts and other automatic notifications now go out only once the scan is truly finished, not the moment you clicked the button.
- [Timer] **[ADDED]** **Cancel a Running Scan**
  Started a scan by mistake, or one that's taking forever and you just want to stop? You can now cancel it while it's still running instead of waiting it out. It immediately gets marked as cancelled. If the scan already finished (or already failed) by the time you try to cancel it, you'll just be told there's nothing left to stop.
- [ScanSearch] **[ADDED]** **Scanner Engine: 43 New Checks That Actually Parse the Page**
  43 new checks, running on a smarter engine that actually reads and understands a page instead of just skimming the text for suspicious words. It looks at your forms (does the login form leak a password, is it missing the hidden field that stops forged submissions), your scripts (are they loaded from somewhere they shouldn't be), your site's security settings, and every outside site your pages quietly talk to. Every result now comes with a more honest confidence rating (some checks are much more certain than others, and the score now reflects that) and shows you the exact piece of text or setting that triggered it, and duplicate warnings about the same underlying problem get merged into one instead of cluttering your report. New things it looks for include login tokens stored somewhere insecure, sites that could be embedded and tricked into looking like something else, link redirects that could be abused, and outdated versions of common website software. Total checks: 695, up from 652.
- [ShieldCheck] **[SECURITY]** **Sessions and API Keys Can Be Bound to Their Subnet**
  Two new optional security settings for admins: you can now require that your login session and your saved API keys only work from roughly the same internet connection they started on. If someone steals your login session and tries to use it from a completely different network, VulnRadar can automatically log them out, warn you by email, and let you simply log back in as normal. Saved keys used by other programs to talk to VulnRadar get the same protection, locked down even tighter by default. Both of these are switched off unless an admin turns them on.
- [BellRing] **[ADDED]** **Team Invites Land in the Notification Bell**
  Invite a teammate who already has a VulnRadar account and they'll now see the invite pop up right in the app, with an Accept button, not just buried in their email inbox where it might get missed. If they don't have an account yet, they'll still just get the invite by email, since there's nowhere else to show it until they sign up. And invites that have already been accepted, expired, or cancelled clean themselves up automatically so you never see an Accept button for an invite that no longer works.
- [Settings] **[CHANGED]** **Admin Settings Is a Real Registry-Driven UI Now**
  Admin settings moved out of one long, confusing list into clear tabs (General, Branding, SEO, Features, Billing, Rate Limits, Scanning, Authentication, AI, Demo, Advanced), each one telling you what a setting actually does and what values it accepts, and whether a change takes effect right away or needs a restart first. Typing in a bad value now gets caught and rejected instead of silently breaking something, and any setting can be reset back to how it shipped with a single click if an admin isn't sure what it used to be.
- [Globe] **[CHANGED]** **Browser Extension Rewrite: Chrome and Firefox**
  The browser add-on for Chrome and Firefox got rebuilt from the ground up and actually works properly now on both browsers. You can turn on automatic scanning of whatever site you're browsing, choosing whether it triggers when a page loads, when you switch to that tab, or when the address changes, and it won't ever scan VulnRadar's own pages. The little popup window is more reliable about showing you what's actually happening (connecting, scanning, showing results, or an error), and its colors now match the main site exactly.
- [Database] **[CHANGED]** **Database Schema: 5.0.0 Through 5.6.0**
  For anyone running their own copy of VulnRadar on their own server: the way information is stored behind the scenes got updated several times to support everything else in this release, like the feedback button on findings, the notification bell, and the network-lock security options above. If you're self-hosting, run the update command (npm run db:migrate) to bring your installation up to date. If you use the hosted version at vulnradar.dev, this already happened for you automatically and there's nothing to do.
- [Crown] **[SECURITY]** **Super Admin: the First Account Can Never Be Modified From the Admin Panel**
  If you're the first person who ever signed up on a self-hosted VulnRadar (usually the person who set the whole thing up), your account is now permanently protected from every other admin, even a compromised or rogue one. Nobody, not even you clicking around the admin panel by accident, can demote, disable, or delete that account, and that protection can't be handed off to anyone else. Everything you'd normally do yourself, like changing your own password or turning on two-step login, still works exactly the same. This exists so the one account everything else depends on can never get locked out.
- [Layout] **[CHANGED]** **Simpler /dashboard: URL + Right-Side Service Probes**
  The main scan screen is simpler now. Instead of picking from a long dropdown of connection types and clicking through a separate popup to choose what to check, you just type in a website and, if you want, pick a few extra things to check on the side with one click. You can always see and switch between Quick, Deep, and Bulk scanning without losing your place. The main security checks always run, no extra clicking needed.
- [Server] **[ADDED]** **Service Probes by Hostname, Not URL Scheme**
  You can now check whether a website also has other services running on it, like a remote-access tool or an email server, just by picking the service from a list, without needing to know any special web address format to ask for it. Leave the connection number blank and VulnRadar just uses the normal one for that service. Only a safe, approved list of services can be checked this way, so this can't be turned into a tool for poking around at random.
- [Link2] **[ADDED]** **URL State for /dashboard (mode + probes + ports)**
  The dashboard address bar now shows exactly what scan settings you've picked, so you can copy the link and send it to someone else and they'll see the same setup, and your browser's back and forward buttons work properly when you're changing scan options instead of doing nothing.
- [Shield] **[CHANGED]** **Detection Engine v3.0.0**
  The number we use to track the scanning engine's version moved up alongside the dashboard redesign above. Nothing about what gets checked or how it's rated actually changed here: same checks, same categories, same severity ratings. It's just a label update to reflect that the scan screen itself changed.
- [Code] **[ADDED]** **API: `probes` Field on /api/v3/scan**
  If you connect other tools to VulnRadar to trigger scans automatically, you can now also ask it to check for extra services like remote access or email on the same request, not just the website itself. And if you just type a plain address without 'https://' in front, VulnRadar now adds that for you automatically instead of failing.
- [Settings] **[ADDED]** **Per-Family Check Toggle (12 Categories, Auto-Disable for HTTP)**
  A new panel on the scan screen lets you turn any group of checks on or off before you scan, in case you only care about certain things, like cookie security or email settings, and want to skip the rest. If you scan a site that isn't using a secure (locked padlock) connection, the checks that only make sense for secure sites turn themselves off automatically, though you can switch them back on yourself if you want.
- [Code] **[CHANGED]** **API Moved to v3: v1 and v2 Removed**
  If you connect your own tools or scripts to VulnRadar, the older way of doing that has been fully retired, and everything now goes through the newest version. If you were still using an old integration, you'll need to switch it over. The documentation only shows the current way of doing things now.
- [Server] **[ADDED]** **Raw IPv4 Targets + Probe-Only Mode**
  You can now scan a bare numeric internet address directly, not just a normal web address like example.com. Since checks that need a proper website name (like checking security headers or cookies) can't run against a plain number, VulnRadar just skips those automatically and tells you so on screen, while still checking anything else that applies, like other services running on that address. You still can't scan private or internal network addresses, same as always.
- [Eye] **[ADDED]** **BrowserBase Live Browser Sessions (View Page)**
  Self-hosted admins can turn on an optional feature that adds a 'View Page' button to your scan results. Clicking it opens a live, temporary browser window showing the actual website, right there in a popup, with a countdown timer and a button to end the session early. Nothing about what you view is saved anywhere, and the session automatically closes itself after 5 minutes at most.
- [Settings] **[CHANGED]** **Dashboard: Scanners + Probes Split + Compact Controls**
  The one big 'All Scanners' button on the dashboard split into two smaller, clearer dropdowns, one for choosing which security checks to run and one for choosing extra services to check, both sitting neatly next to the Scan button. Everything on the scan bar is a bit more compact now to match the rest of the dashboard.
- [ServerCrash] **[FIXED]** **Dashboard No Longer Crashes on an In-Progress Scan**
  If you were watching a scan while it was still running, the dashboard could sometimes mistake it for a finished scan and crash with a 'Couldn't load VulnRadar dashboard' error, even though the scan was working fine. It now correctly waits until a scan is actually done before trying to show you the results.
- [Link2] **[ADDED]** **Deep-Linkable Findings: ?finding=<id> Selects a Specific Result**
  You can now send someone a link that opens a scan result and jumps straight to one specific issue, already selected, instead of making them scroll through the whole list to find what you're talking about. Clicking a different issue updates the link to match, so you can always copy the address bar and share exactly what you're looking at.
- [Bug] **[FIXED]** **AI Chat Could No Longer Send at Exactly the Character Limit**
  If you typed a message to the AI chat that used every last one of the 500 allowed characters, the send button would just stop working instead of letting you send it, even though your message was perfectly valid. Fixed: filling the box all the way up no longer blocks you from sending it.
- [Lock] **[SECURITY]** **Two IDOR Hardenings Moved Into the SQL Itself**
  Deleting a scan or replacing an old saved key with a new one already made sure you could only do it to your own account's data. That safety check now happens in two places instead of one, so a future coding mistake somewhere else in the app can't accidentally let someone touch another person's scans or keys.
- [ShieldCheck] **[FIXED]** **Admin Account-Delete Could Throw on Its Own FK Constraints**
  Deleting a staff account (for example, when someone honors a data-deletion request or removes an ex-employee) used to fail with an error if that staff member had ever resolved a security alert or changed a system setting, leaving the deletion stuck halfway done. Fixed, so removing a staff account now always completes cleanly.
- [Bug] **[FIXED]** **ApiResponse.forbidden Was Dropping Its meta Argument**
  Some 'access denied' error messages from the app were missing extra helpful details that other error messages normally include, due to a small inconsistency in how those messages got built. Fixed. Separately, changing your password from your profile page used to accept any password of 8 characters or more with no other requirements, unlike signing up or resetting a forgotten password, which are stricter. Now all three follow the same password rules.
- [AlertTriangle] **[SECURITY]** **CodeQL Sweep: SSRF Probes, Duplicate HTML-Stripping, a Host-Substring Bug**
  An automated code-scanning tool caught a handful of quiet bugs and we cleaned them all up. One check could be fooled by a fake website address that just happened to contain a real, trusted address as part of a longer, lookalike name. A few duplicated pieces of internal cleanup code got consolidated into one shared version so they can't drift apart and behave inconsistently. And a handful of checks that make their own test connections to your website now each have their own timer, so one slow response can no longer silently cancel every other check that was running alongside it.
- [Package] **[ADDED]** **Signed Releases: Cosign, SBOM, SHA256SUMS**
  For anyone who downloads and runs VulnRadar themselves: every release now comes cryptographically signed, along with a full list of exactly what software went into building it. This lets you actually verify that what you downloaded is the real thing and hasn't been tampered with, rather than just trusting that it is.
- [FileText] **[FIXED]** **A Stale security.txt Was Silently Shadowing the Real One**
  The page where security researchers find out how to report a vulnerability to us was stuck showing old, outdated contact information no matter how many times we updated it, because a leftover copy of the page was quietly taking priority over the real one. Removed the leftover copy, so it now always shows the current, correct information.
- [CheckCircle2] **[ADDED]** **Test Suite: 168 Files, 5,696 Tests**
  Behind the scenes, we now automatically check our own work far more thoroughly before anything ships: 5,696 automated checks across the whole product, covering things like logging in, billing, scanning, teams, and saved keys, up from a much thinner safety net before. This doesn't change anything you see, but it means real bugs are far more likely to get caught before they ever reach you.
- [GitMerge] **[FIXED]** **Scanner Registry: Check-ID Collisions Now Resolve by Category, Not Load Order**
  78 of our security checks had accidentally ended up duplicated in more than one place over time, and in every case we found, the older, less accurate copy was quietly the one actually running instead of the improved version we thought was live. That's fixed now, so the checks you're seeing results from are the properly tuned, up-to-date ones.
- [FileSearch] **[CHANGED]** **Scanner Engine Rework: Real Evidence, Fix Code, and References on Every Check**
  Every one of the 652 checks in the scanner now shows you the real, specific piece of evidence it found instead of a vague placeholder, plus ready-to-use fix instructions for common website setups and links to trustworthy sources you can read for more detail. Four new categories of checks were added, including ones specifically aimed at problems common in AI-generated code. You can now also mark any individual result as a false alarm, confirmed, or not applicable, which helps make future scans more accurate.
- [ShieldAlert] **[SECURITY]** **Seven Internal Security Audits, 83 Findings Closed**
  Before this release shipped, we ran ourselves through seven rounds of internal security testing and fixed 83 problems we found along the way. Highlights: a trick that could have redirected the scanner to visit places it shouldn't; a gap that could let a lower-level staff member sneak extra permissions by changing an email address; your two-factor login codes and connected Discord account are now encrypted while stored instead of sitting in plain text; a website can no longer trick your browser into taking an action on VulnRadar without you meaning to; a timing bug that could let someone bypass usage limits by sending requests at exactly the same moment got closed; two-factor codes and backup codes can no longer be reused or replayed; and a few checks that look for exposed files (like backup.sql or docker-compose.yml) now confirm the file is exposed without echoing its actual contents back to you.
- [Bot] **[ADDED]** **Site-Wide AI Chat Widget**
  There's now a chat button in the corner of every page. Click it and you can ask questions about your scan results, how the product works, or what a particular warning means, and get an answer written out for you in real time (on your phone, it opens as a panel from the bottom). Self-hosted admins can connect it to a range of different AI services. If the AI shows its own step-by-step thinking before answering, that gets tucked behind a 'View reasoning' toggle instead of cluttering the conversation. Its knowledge of VulnRadar's own features stays up to date automatically as the product changes, and you can turn it off entirely in your account settings if you'd rather not use it.
- [Sparkles] **[ADDED]** **AI-Assisted Finding Verification**
  Not sure whether a specific result is a real problem or a false alarm? You can now ask the AI assistant to double-check any finding for you: it looks at the evidence, checks the site again itself, and gives you a plain verdict (confirmed, likely a false alarm, or unclear) along with a short reason why. You need to be signed in to use this.
- [Gauge] **[FIXED]** **Scan Results: Danger Score and Engine Confidence on the Verdict Card**
  Your scan results now show an overall danger score out of 10 and how confident the scanner is in its own findings, right up top where you'll actually see it. We also stopped a handful of odd false alarms: VulnRadar no longer flags its own website's code as suspicious when you scan vulnradar.dev, example code shown on our documentation pages no longer gets mistaken for a real vulnerability, and a missing, purely optional network header is no longer reported as if it were leaking information.
- [CheckCircle] **[CHANGED]** **Landing Page: Real Counts, Real Sample Finding**
  The numbers shown on our homepage (how many checks we run, how many categories, how fast a scan is) now always reflect what the scanner actually does, instead of being separately written copy that could quietly go stale. The example result shown there is a real one too, not a made-up sample.
- [Key] **[SECURITY]** **2FA: Inline QR Code, Password Gate on Setup, Fails Closed Without Encryption**
  Setting up two-step login (the kind where you scan a code with an authenticator app) now generates that scannable code directly in your own browser instead of sending your secret code out to an outside service just to draw the picture. Turning on two-step login also now requires typing your password again first, so someone who hijacked your browser session can't quietly set up their own authenticator app on your account behind your back.
- [Layout] **[CHANGED]** **Auth Pages: Split-Panel Layout**
  The login, sign-up, and password-reset pages got a visual refresh: your form now sits on one side of the screen with a scan-themed graphic on the other, instead of a plain centered box.
- [CreditCard] **[CHANGED]** **Billing: Stripe Elements Instead of Embedded Checkout**
  The checkout screen for subscribing to a paid plan got switched to a more reliable payment form, and a leftover bug from that switch that could have broken checkout for some people got cleaned up.
- [Bug] **[FIXED]** **Webhook Plan-Change Fallback Could Never Resolve a Real Plan**
  If you changed your subscription plan through the billing portal (rather than directly on our pricing page), your account could get silently downgraded to the free plan instead of correctly recognizing your new paid plan. Fixed, so plan changes made through the billing portal now apply correctly.
- [BarChart3] **[ADDED]** **Admin: Bigger Stats Dashboard, On-Demand Cleanup Trigger**
  For admins: the stats overview doubled from 5 numbers to 10, and there's now a button that lets you clean up old data right away instead of waiting for it to happen automatically on its own schedule.
- [Globe] **[FIXED]** **Extension Follow-Ups: Bearer-Token Auth, CSRF Exemption, Firefox Fixes**
  A batch of fixes for the browser extension: it can now properly recognize you as logged in without needing to share cookies with the main website, it works correctly on more versions of Firefox, and we caught and fixed a real data-loss bug where saving your extension settings was silently erasing your last scan result every single time.
- [AlertTriangle] **[FIXED]** **Signup Was Broken in Production (2.3.1/2.3.2): scrypt Memory Limit**
  For a stretch of time on versions 2.3.1 and 2.3.2, new sign-ups were completely broken due to a tiny miscalculation in the password-scrambling settings, off by a fraction of a percent, though existing accounts could still log in fine the whole time. Fully fixed now, with some extra headroom built in so the same kind of rounding error can't cause this again.
- [Zap] **[PERFORMANCE]** **Password Hashing Moved Off the Event Loop**
  Every time someone signed up, logged in, changed their password, or used a backup two-factor code, the whole server used to briefly freeze for everyone else, including anyone whose scan was actively running at that exact moment. That freeze is gone: password checks now run in a way that doesn't block anything else on the server while they happen.
- [Search] **[ADDED]** **SEO: Sitemap, Robots.txt, and Per-Page Metadata**
  25 of our public pages now have their own proper title and description that show up correctly in search results and when shared on social media, instead of all 43 pages sharing one generic title like before. This mostly helps people find VulnRadar through search engines and see the right preview when a link gets shared.
- [RefreshCw] **[FIXED]** **Periodic Cleanup Moved In-Process, Actually Runs Every 5 Minutes**
  The automatic housekeeping that clears out old data was supposed to run every 5 minutes, but a bug meant it was actually only running once every 24 hours the whole time, despite saying otherwise in the startup logs. Fixed, so cleanup now genuinely runs every 5 minutes like it always should have.
- [ServerCog] **[PERFORMANCE]** **Health Check Now Actually Checks the Database**
  For self-hosters: the automatic 'is this server healthy' check used by Docker was never actually testing whether the database was reachable, so a dead database connection could report everything as fine while every real request was failing. It now genuinely checks the database, and a few common lookups (like usage history and audit logs) got sped up too.
- [Package] **[CHANGED]** **Dependency Maintenance: ~30 Dependabot Bumps, 8 Security Alerts Cleared**
  Routine behind-the-scenes maintenance: about 30 small software updates and 8 known security weaknesses in the underlying tools we build with got patched, none of which change anything you'll notice while using VulnRadar.

---

## v2.3.1 - June 23, 2026
**Tooling Hardening, Node 22 LTS, Schema Version Gate**

A behind-the-scenes stability release with no changes to what you see or use day to day. We rebuilt our internal database update tooling to be more reliable, added a safety check so the app refuses to start with a clear error instead of behaving unpredictably if its database ever falls out of sync, and updated 75 of the software packages we depend on to their latest safe versions.

### Changes
- [GitMerge] **[CHANGED]** **Scripts Restructured Into Version-Aware Framework**
  For anyone self-hosting VulnRadar: the tools used to set up and update your own database got reorganized into something much easier to maintain going forward, which mostly means fewer surprises when you update your installation.
- [Shield] **[SECURITY]** **Schema Version Gate at App Startup**
  For self-hosters: if your installation's database is out of date, the app now refuses to start at all and shows you a clear, obvious error telling you exactly which command to run to fix it, instead of appearing to work but then crashing later with a confusing error the first time something actually needed the missing update.
- [Database] **[FIXED]** **Migration DDL Now Matches instrumentation.ts Exactly**
  For self-hosters: we went through every table our setup and update scripts create and made sure each one actually matches what the live app expects. 11 out of 15 had small mismatches (one was building an entirely different kind of table than the app needed), all now fixed, and 9 tables that were never actually used by anything got removed to simplify things.
- [Settings] **[CHANGED]** **Migration Always Runs, Even On Same Version**
  For self-hosters: running the update tool again on a database that's already current is now completely safe and actually useful, since it double-checks and quietly fixes anything that might have been missed or manually changed, instead of assuming there's nothing left to do.
- [ServerCog] **[CHANGED]** **Node 22 LTS Is the New Minimum**
  For self-hosters: running your own copy of VulnRadar now requires a newer, more current version of Node (the software that actually runs the app) to be installed on your server. If you're on an older Node version, you'll need to upgrade before this update will run.
- [Package] **[CHANGED]** **75 npm Packages Bumped to Latest Within Major**
  Routine behind-the-scenes maintenance: 75 dependencies bumped to their latest within-major versions. Nothing you'll notice directly, just keeping things current and secure.
- [Wrench] **[CHANGED]** **.npmrc Auto-Approves Native Postinstalls**
  For self-hosters and contributors: installing the project's dependencies now completes correctly on the first try instead of silently skipping a couple of setup steps that would have caused the app to break the moment it actually ran.
- [Bug] **[FIXED]** **Detection Engine v2.4.0: False-Positive Overhaul**
  A big cleanup pass to cut down on false alarms in your scan results. Dozens of checks were flagging completely normal, harmless things as problems, like the word 'description' getting mistaken for a security risk because it contains the letters 'des', or every single modern website getting flagged for something that's actually standard and safe. A phone-number detector was even mistaking Cloudflare's internal tracking codes for real phone numbers. All of these got fixed or removed, and a handful of checks that were quietly reporting the exact same issue twice under different names got merged into one. The result: scanning our own website used to turn up 177 warnings, most of them noise; now it turns up about 70, and every one of them is a real, correctly labeled finding.
- [ScanSearch] **[ADDED]** **Scanner Detection Engine: 311 → 709 Checks, 12 Categories**
  Nearly doubled our security checks, from 311 to 709, and organized them into 12 clear categories: things like security headers, cookies, email setup, connection security, and website configuration. New categories include checks for email authentication (helps stop someone from spoofing your email address), and for the actual programming APIs your website exposes to other software. Every one of the 709 checks is now unique, with no duplicates counted twice.
- [Network] **[ADDED]** **9 New Protocols: SSH, SFTP, SMTP, SMTPS, IMAP, IMAPS, POP3, POP3S, MongoDB**
  VulnRadar can now check for 9 more types of services beyond just websites: things like remote-access tools, file transfer, email servers, and database software. Before this, scanning was limited to plain web traffic.
- [Layers] **[CHANGED]** **Scanner Categories UX: New Icons + Total Count Bumped**
  The scan setup screen now shows all 12 check categories with their own icons, and the total check count shown across the site is now accurately '700+' instead of the older, out-of-date '310+'.
- [ShieldAlert] **[SECURITY]** **stripe/setup-products: Now Requires Admin Session**
  A behind-the-scenes tool for setting up our payment plans had no protection at all, meaning anyone who found it could have rewritten our live pricing and billing setup. It now requires admin sign-in, closing a serious security hole before it could ever be exploited.
- [Globe] **[SECURITY]** **scan/discover SSRF Closed (batchHttpCheck)**
  The subdomain-finder feature was checking addresses without first confirming they were safe to visit, which could have been abused to make VulnRadar's own server quietly poke at private, internal computers it should never be able to reach. Fixed, with the same safety checks used everywhere else in the scanner.
- [Eye] **[SECURITY]** **Discord OAuth Callback: No More PII in URL**
  Linking your Discord account used to briefly expose your email address in the web address itself while you were being redirected back to VulnRadar, which could end up saved in your browser history or in server logs elsewhere. That's no longer included. We also fixed how your IP address gets recorded during that process so it can't be faked.
- [Database] **[SECURITY]** **lib/database/db-utils: SQLi in getUserById/updateUser/batchDelete/batchUpdate Closed**
  Closed several internal weaknesses in how VulnRadar looks up and updates account information, the kind of flaw that could theoretically have let someone slip unauthorized commands into the database through a backend bug. Sensitive fields like your account role, password, and two-factor secret can no longer be changed through any path except the ones specifically meant to change them.
- [Globe] **[SECURITY]** **safeFetch: Non-Canonical IPv6 Bypass Closed**
  Found and closed three sneaky ways someone could have disguised a private, internal network address well enough to trick the scanner into treating it as a normal, safe website to scan, each one a differently formatted version of the same private address. All formats are now recognized and blocked equally.
- [Timer] **[SECURITY]** **Discord OAuth State: Bound to userId, TTL 5min → 60s**
  If a Discord-login link ever leaked or got forwarded to someone else, it used to work for up to 5 minutes for whoever clicked it, even a different logged-in person. That window is now 60 seconds, and the link is now tied specifically to the account that started it, so someone else's copy of the link simply won't work on your account.
- [Timer] **[SECURITY]** **Email 2FA Code Consumption: TOCTOU Closed**
  There was a narrow timing gap where sending the same email two-factor code twice, at nearly the same instant, could let both attempts succeed instead of only the first. Closed, so an email code can only ever be used once, exactly as intended.
- [Globe] **[SECURITY]** **Login: Open-Redirect via ?redirect= Closed**
  A specially crafted VulnRadar login link could have sent you to a completely different, malicious website right after you logged in, which is exactly how a convincing phishing scam works. Login links can no longer redirect anywhere outside VulnRadar itself.
- [RefreshCw] **[FIXED]** **Stripe Webhook: Idempotent on Retries**
  If our payment processor tried sending the same billing update twice, which can happen normally as a safety measure on their end, your account could have been upgraded or credited twice for the same payment. Fixed, so a repeated notification is now recognized and safely ignored the second time.
- [Bell] **[SECURITY]** **Admin Notifications: action_url Scheme-Validated**
  An admin creating a site-wide announcement could set its button to run hidden code instead of just linking somewhere, which would then run in the browser of any other admin who clicked it. Announcement links are now restricted to only pointing at real web addresses.
- [Mail] **[SECURITY]** **Mass Email Preview: HTML Injection Closed**
  The preview screen for composing a mass email to users would actually run any code typed into the subject or body instead of just showing it as plain text, meaning a staff member typing certain special text could accidentally trigger it running right in their own browser while drafting. Fixed so the preview always shows plain text safely.
- [Settings] **[SECURITY]** **env.ts: Stricter Validation at Startup**
  For self-hosters: the app is now much stricter about checking your setup settings when it starts, catching things like a weak security key or a mistyped support email address right away, with a clear error message, instead of quietly running in a less secure or broken state without telling you.
- [Database] **[PERFORMANCE]** **DB Pool: statement_timeout + query_timeout + application_name**
  For self-hosters: one unusually slow database request used to be able to tie up the whole database connection pool and slow the entire app down for everyone. Slow requests now automatically get cancelled after 30 seconds instead of hanging indefinitely.
- [Container] **[CHANGED]** **Dockerfile: Node 20 → Node 22**
  For self-hosters running VulnRadar in Docker: it now runs on a newer, still-supported version of Node, since the old one stopped receiving security fixes. Also, if you forget to set a real encryption key when setting things up, the app now refuses to start instead of quietly running with a fake placeholder key that would leave your data poorly protected.
- [Package] **[CHANGED]** **Removed Unused bcrypt, Pinned Caret Deps**
  Routine housekeeping: removed an unused piece of software that was sitting in the project for no reason, and locked a few others to exact versions so unrelated updates can't unexpectedly change behavior.
- [Database] **[SECURITY]** **Database Cleanup: Single Transaction, Always-Released Client**
  The automatic job that clears out old, expired data now either finishes completely or changes nothing at all if it hits an error partway through, instead of potentially leaving things in a half-cleaned, inconsistent state.
- [FileText] **[ADDED]** **Test Count: 39 → 65**
  For contributors: we now automatically double-check our own work more thoroughly before anything ships, including verifying that the private-address-disguise fixes above actually hold up against every variation we know about. Test count went from 39 to 65, all passing.

---

## v2.3.0 - June 20, 2026 **(highlights)**
**Comprehensive Security Patch & Quality Update**

A dedicated security release. We reviewed the entire codebase and fixed every serious issue we found, covering logins, sessions, file uploads, webhooks, and who's allowed to access what. We also added safety nets so future updates are far less likely to reintroduce problems like these, and wrote a large set of automated tests specifically for the most security-sensitive parts of the app.

### Changes
- [Shield] **[SECURITY]** **Database SSL Now Enforces Certificate Validation**
  For self-hosters who turned on secure database connections thinking it protected them: it didn't actually check that the connection was genuinely secure, which meant someone positioned on the network in between could have secretly intercepted it anyway. This was the single biggest issue found in our full security review. It's now properly verified.
- [Lock] **[FIXED]** **Fixed: Resend-Verification Token Hashing Regression**
  If you asked us to resend your account verification email, the link inside it never actually worked. Fixed, so a resent verification link now works exactly like the original one.
- [ShieldAlert] **[FIXED]** **Fixed: 'Log Out All Sessions' Cleared the Wrong Cookie**
  Clicking 'Log Out All Sessions' correctly logged you out everywhere on our end, but your own browser kept sending along a leftover login cookie afterward, due to the wrong cookie being cleared. Fixed, so the actual login cookie now gets cleared properly.
- [Lock] **[SECURITY]** **Removed All Hardcoded Fallback Secrets**
  For self-hosters: a couple of important security keys used to have a hidden built-in backup value if you forgot to set your own, which is exactly the kind of thing that should never happen with a security key. If you forget to set them now, the app simply won't start, with a clear message telling you what's missing.
- [ShieldCheck] **[SECURITY]** **Zod-Validated Environment at Startup**
  For self-hosters: the app now checks that your setup is fully and correctly configured the moment it starts, refusing to run at all if something important is missing, instead of starting up fine and then failing every single request once real visitors show up.
- [Globe] **[SECURITY]** **IP Spoofing Fix (TRUSTED_PROXY_CIDR)**
  The way VulnRadar figured out your actual internet address for things like rate limiting could previously be tricked pretty easily by faking a header in the request, letting someone pretend to be a different visitor than they really were. For self-hosters running behind a proxy, a new setting lets you tell the app exactly which network hops to trust, closing that trick.
- [Image] **[SECURITY]** **Avatar Upload Hardening (XSS Prevention)**
  Uploading a profile picture used to accept a specially crafted image file that could actually run hidden code in the browser of anyone who viewed it, like a booby-trapped picture. Uploads are now restricted to normal, safe image formats only, capped at 5 MB.
- [Key] **[SECURITY]** **Backup Codes Bumped to 80 Bits (NIST 800-63B)**
  Your two-factor login backup codes (the ones you use if you lose access to your authenticator app) are now much harder to guess, following official government security guidance on how random they need to be. They're still formatted in easy-to-read groups, just longer.
- [Eye] **[SECURITY]** **Stripe Webhook No Longer Logs Customer Email**
  Your email address was being written into internal system logs every time a billing event happened, and those logs can stick around indefinitely. That's been removed, so your email no longer ends up sitting in a log file it doesn't need to be in.
- [Eye] **[CHANGED]** **Icon-Only Buttons Get aria-label**
  If you use a screen reader, about 15 buttons across the app that only showed an icon (no text label) now properly announce what they actually do, on profile, admin, sharing, pricing, and the login/sign-up pages.
- [Eye] **[CHANGED]** **Form Labels Now Bound to Inputs**
  About 15 forms across the app (profile, security, admin, billing, search boxes) now have their field labels properly connected to the field itself, so if you use a screen reader, clicking or tabbing to a field correctly announces what it's asking for.
- [Layers] **[CHANGED]** **ConfirmDialog Migrated to Radix AlertDialog**
  The confirmation popup you see before deleting or canceling something used to trap keyboard and screen-reader users, since it didn't support closing with the Escape key or properly holding your focus inside it. Fixed, and six other popups across the app (canceling a subscription, managing team members, staff tools, and more) got the same treatment.
- [Layers] **[ADDED]** **Per-Route Error Boundaries + Loading States**
  If something went wrong on one page, like your Profile, it used to take down the whole app with a blank generic error screen. Now a problem on any major page (Dashboard, Profile, History, Admin, Shares, Teams, Pricing, or Compare) shows a friendly error with a Try Again button while the rest of the app, including navigation, stays working normally. Those pages also now show a proper loading spinner while fetching data instead of a blank flash.
- [Shield] **[SECURITY]** **Typecheck and npm audit Now Block Merges**
  For contributors: code with real programming errors or known serious security weaknesses in its building blocks can no longer get merged into the project by accident. Both now get caught and blocked automatically before anything ships.
- [Settings] **[CHANGED]** **SECURITY.md Updated to v2.4.x**
  Our security policy page, which tells researchers how to report a vulnerability to us, was still listing old, unsupported versions as the ones we'd accept reports for. Updated to correctly point at the current version.
- [Code] **[ADDED]** **Test Infrastructure: vitest + 39 Tests**
  For contributors: there were no automated tests checking our own work before this release. Now there are 39, covering the most security-sensitive parts of the app like encryption, Discord login, password handling, rate limiting, and the avatar upload fix above, so those areas get double-checked automatically going forward.
- [Shield] **[SECURITY]** **API Key Validation is Now O(1)**
  Checking whether one of your saved keys (used by other programs to connect to VulnRadar) is valid used to get slower the more keys existed in our system overall. It's now instant no matter how many keys exist, which matters most as VulnRadar grows.
- [Lock] **[SECURITY]** **Stronger Password Hashing**
  The way your password is scrambled and stored got strengthened to current best-practice standards, making it harder to crack even if our database were ever stolen. You won't notice any difference: your existing password still works exactly the same.
- [ShieldCheck] **[SECURITY]** **Signed Discord OAuth State**
  Logging in with Discord is now cryptographically signed on our end, closing off a theoretical way someone could have forged the login process and signed in as a different linked Discord account.
- [Fingerprint] **[SECURITY]** **Strong Device Trust Cookies**
  The 'remember this device' feature used to identify your device with a code weak enough to potentially be guessed. It now uses a much stronger, effectively unguessable code instead.
- [ShieldAlert] **[SECURITY]** **Re-authentication for Sensitive Changes**
  Changing your name, email, or profile picture now requires you to type your current password first. Before this, if someone stole your logged-in browser session, they could quietly take over your account just by changing the email on file, without ever needing your actual password.
- [Timer] **[SECURITY]** **2FA Rate Limit + Timing-Safe Compare**
  Entering your two-factor login code is now limited to 5 tries every 5 minutes per account, closing off a way someone could have tried to guess your 6-digit code by brute force.
- [Network] **[SECURITY]** **SSRF Re-Validation**
  Testing a webhook (a way to automatically send scan results to another app) or setting up a scheduled scan now double-checks that the target address is actually safe right before contacting it, closing off a rare path where an unsafe address could have slipped through.
- [Eye] **[SECURITY]** **Minimal Staff Endpoint**
  The public page listing our staff used to show more personal detail than it needed to, like profile pictures and seniority order, information that could help someone target a specific staff member with a scam. Now it only shows a name and role.
- [Lock] **[SECURITY]** **Email & Reset Tokens Hashed at Rest**
  Email verification links and password-reset links are now stored in a scrambled form rather than as-is, so if our database were ever stolen, those old links couldn't be used directly to break into accounts.
- [Mail] **[SECURITY]** **No Email Bodies in Logs**
  If an email we tried to send you failed to go out, we used to log the entire email, which can include your password-reset link or two-factor code. Now only basic details like the recipient and subject get logged, never the sensitive content itself.
- [Shield] **[SECURITY]** **Tightened Content Security Policy**
  Tightened one of the security settings our own website uses to control what outside content is allowed to run on it, closing it down to only the specific trusted services we actually use instead of trusting anything broadly.
- [ServerCrash] **[SECURITY]** **1 MiB Request Body Cap**
  Any request sent to our servers is now capped at a reasonable size, which stops someone from trying to overload our servers by sending an enormous, multi-gigabyte request.
- [Timer] **[SECURITY]** **Per-Email Forgot-Password Rate Limit**
  On top of already limiting how often password-reset requests can come from one internet connection, we now also limit how often they can be requested for the same email address specifically, stopping someone from spamming reset emails to a lot of different accounts at once.
- [FileDown] **[SECURITY]** **Data Exports Never Cached**
  When you download a copy of your personal data from us, your browser and any network in between is now told never to save a cached copy of that file.
- [Gauge] **[FIXED]** **Correct Rate-Limit Headers**
  If you connect other tools to VulnRadar, the usage-limit information they receive now correctly shows your actual plan's daily limit instead of always showing a flat 50, no matter your plan.
- [Settings] **[CHANGED]** **Stripe Lazy Accessor**
  For self-hosters who don't use billing at all: pages that touch payment features used to crash outright if billing wasn't set up. They now fail gracefully with a clear message instead.
- [Settings] **[CHANGED]** **Single Source of Truth for Constants**
  Internal cleanup: things like staff role names, page addresses, and severity levels are now defined in exactly one place in our code instead of copied in several spots, which reduces the chance of them accidentally disagreeing with each other down the line.
- [Database] **[CHANGED]** **Plans & Products Consolidated**
  Internal cleanup: our subscription plans are now defined in one place instead of several, so adding or changing a plan in the future is less likely to cause the pricing page and the actual billing system to fall out of sync.
- [Shield] **[CHANGED]** **Admin Role Helpers Consolidated**
  Internal cleanup: the permission checks that decide who's allowed to do what in the admin panel used to be copy-pasted in five different places, and are now shared from one place, reducing the chance of one of those copies quietly falling out of date.
- [Zap] **[CHANGED]** **Notifications Source of Truth**
  Internal cleanup: your notification preference settings are now defined in one consistent place behind the scenes instead of scattered across the code.
- [Code] **[CHANGED]** **SSRF Helpers Consolidated**
  Internal cleanup: all the different safety checks that stop the scanner from being tricked into visiting private, internal addresses now share one single, consistent implementation instead of several slightly different copies.
- [Globe] **[CHANGED]** **SCAN_PROTOCOLS Moved to Protocols Module**
  Internal cleanup: the list of connection types the scanner supports is now defined in one shared place instead of being duplicated, so the options you see on screen can't drift out of sync with what the scanner actually supports.
- [Code] **[CHANGED]** **Client API Helpers Promoted**
  Internal cleanup: the shared code responsible for talking to our servers got tidied up and made more consistent across the app.

---

## v2.2.3 - April 9, 2026 **(highlights)**
**HTTPS Scanning Fix & Security Stabilization**

Fixed a bug from our last security update that broke scanning of secure (HTTPS) websites: VulnRadar was checking the wrong address's certificate, which made valid, safe websites look like they had broken security. That's fixed now, along with some behind-the-scenes stability and configuration improvements.

### Changes
- [Shield] **[FIXED]** **HTTPS Scanning Fix**
  Scanning any secure (https) website was broken after the previous release's security tightening, since it stopped the scanner from properly checking the site's security certificate. Fixed, so scanning secure websites works correctly again while keeping the security protections from the last update.
- [Lock] **[SECURITY]** **Protocol-Specific IP Handling**
  Building on the fix above: the scanner now handles secure and non-secure websites a bit differently under the hood so both work correctly, closing the gap that broke secure scanning in the previous update without giving up any of the security protections that update added.
- [Zap] **[CHANGED]** **Billing Verification & Configuration**
  Cleaner handling of subscription and billing status changes, and clearer error messages if something in the site's setup isn't configured correctly.
- [Network] **[CHANGED]** **Middleware Stability**
  General reliability improvements to how the app handles incoming requests and web addresses, catching more unusual situations so pages load and respond consistently.
- [Bug] **[CHANGED]** **Code Quality Improvements**
  For contributors: over 40 small internal code-quality issues got cleaned up. Nothing you'll notice directly, but it means fewer hidden bugs waiting to cause problems later.

---

## v2.2.2 - April 7, 2026
**Security Hardening & Code Quality Improvements**

Closed several ways a malicious website could have tricked VulnRadar's scanner into reaching internal or private network addresses it should never touch. Updated the software VulnRadar depends on to its latest, safest versions, and improved the error messages you see when a webhook or email notification fails to send.

### Changes
- [Shield] **[SECURITY]** **SSRF Vulnerability Fixes**
  Closed a security gap across every kind of scan (bulk, crawl, discovery, and the free demo) that could have let a specially crafted target trick our scanner into visiting internal, private computers it should never be able to reach.
- [Lock] **[SECURITY]** **Enhanced DNS Validation**
  Improved detection of private, internal network addresses so scanning can't be pointed at internal infrastructure, whether it's an older-style or a newer-style internet address, while still allowing scans of legitimate public websites either way.
- [Network] **[ADDED]** **Fetch Timeout & Abort Control**
  Every check the scanner runs against your website now automatically gives up after 30 seconds if it gets no response, instead of potentially hanging forever on a slow or unresponsive site.
- [AlertTriangle] **[SECURITY]** **Incomplete String Escaping Fix**
  Fixed a small bug in the check that looks for exposed private IP addresses on a page, where certain unusual text patterns could confuse the check and cause it to behave unpredictably.
- [Database] **[FIXED]** **API Key Rate Limiting Fix**
  Fixed a spot in the API usage-limit checking code that could crash under certain unusual conditions instead of failing gracefully.
- [Bug] **[CHANGED]** **Code Quality Improvements**
  Fixed a handful of smaller scanner bugs, including a cookie-security check that wasn't actually reporting what it found, a few checks that were quietly duplicated and reporting the same issue twice, and a pattern-matching bug in the check for exposed personal ID numbers.
- [Zap] **[CHANGED]** **Error Logging Enhancement**
  If an email notification or an automatic scan-result delivery to another app fails to send, that failure now actually gets recorded, so problems with notifications not arriving can be tracked down instead of vanishing without a trace.
- [Package] **[CHANGED]** **Dependency Updates**
  Routine maintenance: the core software tools VulnRadar is built on all got updated to their latest, tested versions.

---

## v2.2.1 - April 5, 2026
**Broadcast Messaging Hotfix**

Fixed a bug that was silently preventing admins from sending announcement messages to users.

### Changes
- [Bell] **[FIXED]** **Broadcast Query Fix**
  Admin broadcast messages had stopped sending entirely due to an internal storage mismatch. Fixed, so admins can send site-wide broadcast messages again, with their status tracked correctly.

---

## v2.2.0 - March 31, 2026 **(highlights)**
**Backend Optimization, API Enhancements & Security Hardening**

Made the app faster and more responsive across the board, and cleaned up the look and feel to be more consistent from page to page. Also patched several important security issues, including a way the scanner could have been tricked into reaching addresses it shouldn't, and tightened up how passwords are stored and how the app checks the information you type in.

### Changes
- [Zap] **[PERFORMANCE]** **Backend Performance Optimization**
  General speed improvements across the site: pages and scan requests respond faster thanks to a range of behind-the-scenes efficiency improvements.
- [Network] **[CHANGED]** **API Enhancements**
  For anyone connecting their own tools to VulnRadar: error messages and responses are now clearer and more consistent, making it easier to build a reliable integration.
- [Palette] **[CHANGED]** **UI/UX Improvements**
  General visual polish across the app: cleaner spacing, more consistent styling, and improvements for people using screen readers or other assistive tools.
- [Shield] **[SECURITY]** **SSRF Vulnerability Patches**
  Closed several security gaps across the scanning system that could have let a cleverly crafted target trick VulnRadar into making requests it shouldn't, by checking web addresses much more strictly before ever visiting them.
- [Lock] **[SECURITY]** **Enhanced Password Hashing**
  Passwords and saved keys are now scrambled and stored using a much stronger method, meaningfully harder to crack if our database were ever stolen. You won't notice anything different when logging in.
- [Bug] **[SECURITY]** **Input Validation & Sanitization**
  Tightened checks on what you can type into various forms across the site, fixed a few spots where specially crafted text could have made a page hang, and improved how the app strips out potentially harmful code from user-entered text.
- [AlertTriangle] **[SECURITY]** **Additional Security Fixes**
  A handful of smaller security fixes: stricter checking of web addresses and email domains, better verification of security certificates, and stronger randomness used anywhere it matters for security.

---

## v2.1.2 - March 27, 2026
**Admin Panel UX Improvements, Gift Subscriptions & Support Role Fixes**

Admins can now gift a subscription plan to a user directly, choosing the plan and how long it lasts. Fixed a visual bug where a popup window could cover the page header, corrected the color used for the "support" staff badge, and cleaned up the actions available on the user list.

### Changes
- [Crown] **[ADDED]** **Gift Subscription System**
  Admins can now gift someone a temporary paid plan, choosing the tier and how long it lasts, anywhere from a week to a year. The recipient automatically gets a Premium badge on their profile while the gift is active.
- [Tag] **[FIXED]** **Plan Name Formatting**
  Plan names in the admin panel were displaying in a raw, computer-friendly format like 'elite_supporter' instead of 'Elite Supporter'. Fixed, so plan names now read normally everywhere they show up.
- [Shield] **[FIXED]** **Support Role Badge Color**
  The badge for the Support staff role had no color at all due to a styling bug. It now shows the correct blue color, matching every other role badge.
- [Layout] **[FIXED]** **Modal Z-Index Fixes**
  Opening the Role or Plan dropdown in the admin panel used to make the page header vanish behind it, which looked broken. Fixed, so every popup on that screen now properly appears on top of the page instead of behind it.
- [Bell] **[FIXED]** **Notifications Manager Modal Fix**
  The admin tool for managing site notifications had the same dropdown-hiding-the-header bug described above. Fixed the same way, so choosing a notification's type, style, or audience no longer breaks the page layout.
- [Key] **[ADDED]** **Premium Badge Auto-Award**
  Gifting someone a subscription or upgrading their plan now automatically gives them the Premium badge on their profile, and moving someone back to the free plan automatically removes it. No manual step needed either way.
- [UserCog] **[ADDED]** **Update Plan/Name/Email API**
  Admins can now update a user's plan, name, or email directly, with the affected user notified by email and the change recorded for accountability. Plan changes are blocked while a gift subscription is active, so you can't accidentally overwrite it.
- [Eye] **[CHANGED]** **Removed Disable Button from User List**
  The Disable/Enable button on the main user list is gone. Disabling an account is now only available from inside that specific user's own detail page, which helps prevent an admin from accidentally clicking it on the wrong row.
- [CheckCircle] **[CHANGED]** **All Actions Use Confirmation Modal**
  Every support action a staff member can take on your account now requires a confirmation step and always emails you about it, instead of happening instantly and silently.

---

## v2.1.1 - March 23, 2026 **(highlights)**
**Profile UI Redesign, Email Notifications for Scans & API Key Security Enhancement**

Redesigned the Settings page with a cleaner sidebar and a more consistent look throughout. You can now get an email when a scan finishes or when it finds something critical. Also made API keys safer: when you generate a new key to replace an old one, the old key is now deleted for good instead of just being set aside.

### Changes
- [Palette] **[CHANGED]** **Complete Profile/Settings Redesign**
  Your Settings page got a full visual redesign: a cleaner sidebar for navigating between sections on a computer, easy-to-use tabs on mobile, and consistent spacing and styling throughout instead of a mix of different looks.
- [Layout] **[CHANGED]** **Sidebar Navigation Overhaul**
  Settings now shows all 7 sections (General, Billing, Security, Developer, Notifications, Privacy, Connected Accounts) in a sidebar that stays visible as you scroll on a computer, or a swipeable row of tabs on a phone.
- [Bell] **[CHANGED]** **Standardized Icon Styling**
  Every section header icon across all of Settings now looks the same, in the same color and style, instead of a mismatched mix of grays and blues from before.
- [Wrench] **[FIXED]** **Notification Card Spacing Fix**
  The notification preference toggles in Settings were cramped and hard to read. Given more breathing room so the list is easier to scan.
- [Zap] **[CHANGED]** **Removed Unnecessary Product Section**
  Removed the 'Product Updates' and 'Tips & Guides' notification toggles, since they weren't tied to anything you actually needed to act on. The Notifications tab now focuses on alerts that matter, like security and scan activity.
- [Mail] **[ADDED]** **Email Notifications for Scan Completion**
  You'll now get an email as soon as a scan finishes, with a breakdown of what was found by severity, how long it took, and a direct link to see the full report. You can turn this off in Settings if you'd rather not get these emails.
- [AlertTriangle] **[ADDED]** **Critical Findings Alert Emails**
  If a scan turns up something serious, a critical or high-severity problem, you'll now get a separate, more urgent-looking email calling it out specifically, on top of the regular completion email. You can turn this off separately in Settings.
- [CalendarClock] **[ADDED]** **Scheduled Scan Email Templates**
  Laid the groundwork for scheduled scans (ones that run automatically on a recurring basis) to send you the same kind of summary email as a manual scan, once that automatic scheduling is fully wired up.
- [Key] **[SECURITY]** **API Key Rotation Security Enhancement**
  Replacing an old saved key with a new one now permanently deletes the old one instead of just marking it inactive and keeping it around. There's no leftover copy of an old key that could ever accidentally still work.
- [RefreshCw] **[FIXED]** **Scan Notification Key Mapping Fix**
  The scan-related notification toggles in Settings were showing the wrong on/off state due to an internal mismatch, even though the actual setting behind them was correct. Fixed, and they now correctly show as on by default.
- [UserCog] **[CHANGED]** **Profile Header Simplification**
  Removed a redundant profile card from the top of the Settings page, leaving just the page title for a cleaner, less cluttered look.
- [CheckCircle2] **[FIXED]** **Import Fix for CheckCircle2**
  Fixed an error that could crash the Notifications tab caused by a missing icon reference. It now loads and displays correctly every time.

---

## v2.1.0 - March 21, 2026 **(highlights)**
**Complete UI/UX Redesign, Support Actions System & Admin Dashboard Overhaul**

Redesigned every page you actually use, not just the admin side. Support staff actions (like adjusting someone's account) now send a confirmation email, so there's always a record of what happened. Fixed a bug where staff weren't correctly getting their unlimited scan access, modernized the whole admin panel, and fixed sorting on lists that had stopped working.

### Changes
- [Palette] **[CHANGED]** **Complete UI/UX Redesign**
  Every major page got a visual refresh toward a cleaner, more professional look: bigger, clearer summary cards, better charts, and a more consistent design throughout the whole app.
- [Layout] **[CHANGED]** **Dashboard Component Revamp**
  The dashboard's summary cards now clearly show your total scans, how many different sites you've scanned, and a breakdown by how the scan was run. Your activity chart is easier to read, and your recent scans list shows friendlier timestamps like '2 hours ago' instead of a raw date.
- [List] **[CHANGED]** **History Page Modernization**
  Your scan History page is now a proper table with clear columns, so you can see at a glance what was scanned, where it came from, how many issues it found, and when. A summary row up top shows your totals, and each row has a menu for quick actions.
- [FileSearch] **[CHANGED]** **Scan Results Pages Update**
  Scan results, the summary, the list of findings, and each individual issue you click into, all got a cleaner, easier-to-read layout, with clearer severity indicators and better-organized supporting details.
- [GitMerge] **[CHANGED]** **Compare Page Redesign**
  Comparing two scans to see what changed is clearer now: a simple side-by-side layout, green for issues that got fixed and red for new ones, and a plain 'No Changes' message when nothing's different between the two.
- [Share2] **[CHANGED]** **Shared & Shares Pages Revamp**
  Pages you share with others now open with a clearer header showing the overall risk level at a glance, and your own list of shared links shows a summary of how many are active, plus a proper table with quick actions for managing each one.
- [Users] **[CHANGED]** **Teams Page Complete Redesign**
  The Teams page got a search box and a cleaner table layout showing members and their roles. Clicking into a team now shows clearly organized sections for members, pending invites, and their scan history, and the page for joining a team is simpler too.
- [Palette] **[CHANGED]** **Badge Page Modernization**
  The page for grabbing a security badge to embed on your own website is now split into two clear halves: pick which scan to show a badge for on the left, then preview and copy the embed code on the right.
- [Pencil] **[CHANGED]** **Profile Pages Restructure**
  Your profile page now has a sidebar on the left showing all 7 sections (General, Security, Connected Accounts, Billing, Developer, Notifications, Privacy), with clean, well-organized forms on the right.
- [ShieldAlert] **[CHANGED]** **Admin Panel Complete Overhaul**
  The admin panel got a big cleanup: clearer summary stats, easier navigation between sections, a searchable user list, and a much more organized view when you click into a specific user's details.
- [Bell] **[ADDED]** **Support Actions System**
  Every action a support staff member takes on your account (forcing a logout, revoking your saved keys, resetting your password, and similar) now goes through a review-and-confirm step first, and you're always notified by email about it, no exceptions.
- [Mail] **[ADDED]** **Support Action Email Notifications**
  If a staff member logs you out, revokes your saved keys, or resets your password on your behalf, you'll now get an email explaining exactly what was done, who did it, and when.
- [Shield] **[FIXED]** **Staff Role Unlimited Access Fix**
  Moderators and support staff were still being held to the normal daily scan limit, even though only admins were supposed to have unlimited scans among staff. Fixed, so every staff role now correctly gets unlimited scans.
- [RefreshCw] **[FIXED]** **Severity Sorting Fix**
  Sorting your scan findings from most to least severe (or the other way around) was completely broken and didn't actually reorder anything. Fixed, so sorting now works correctly in both directions.
- [Settings] **[CHANGED]** **Consistent Token Loading**
  Loading screens across the sharing pages now use one simple, consistent spinner instead of a mix of different loading animations.
- [ShieldCheck] **[CHANGED]** **Form & Modal Improvements**
  Forms and popups across the app got cleaner labels, more consistent toggle switches, and better-organized sections. The delete-confirmation popup now shows you exactly what you're about to delete before you confirm.
- [Shield] **[FIXED]** **Discord Device Trust Fix**
  Checking 'Trust this device for 30 days' during two-factor login after signing in through Discord didn't actually work, so you'd be asked to verify again next time anyway. Fixed for both regular login and Discord login.
- [Wrench] **[CHANGED]** **Request Body Parsing Enhancement**
  Behind-the-scenes improvements to how the app reads incoming requests, giving clearer error messages when something sent to the server is malformed instead of failing in a confusing way.

---

## v2.0.5 - March 17, 2026 **(highlights)**
**API Rate Limiting Complete & Enhanced Legal Documentation**

Every documented part of the API now correctly enforces your daily usage limit, not just some of it. Fixed how deep scans and bulk scans were being counted toward that limit, added a way to delete things through the API that was missing before, and improved our accessibility documentation.

### Changes
- [Key] **[ADDED]** **Complete API Rate Limiting**
  If you connect other tools to VulnRadar, every kind of scan and every way of managing your scan history now consistently enforces your daily usage limit, and tells the connecting tool clearly how much you have left.
- [Gauge] **[ADDED]** **API Usage Tracking**
  Every action you take through our developer tools now correctly counts toward your daily usage total, so your remaining quota shown always reflects what you've actually used. Subdomain discovery stays free and unlimited, as documented.
- [Settings] **[CHANGED]** **Dynamic Daily Limit per API Key**
  Your daily usage limit is now based on your specific saved key's configured limit instead of a flat 50 for everyone, so different keys can be set up with different quotas if needed.
- [Radar] **[FIXED]** **Source Tracking Fix for Crawl/Bulk**
  Crawl and bulk scans triggered through our developer tools were showing up in your history mislabeled as if you'd run them from the website directly. Fixed, so your history now correctly shows how each scan was actually started.
- [Trash2] **[ADDED]** **DELETE Handler for History**
  If you connect other tools to VulnRadar, you can now delete a specific scan from your history that way too, not just from the website itself.
- [Shield] **[SECURITY]** **Terms Acceptance Enforcement on API**
  If you haven't accepted our current terms of service, our developer tools now clearly tell you to log in and accept them before continuing to use them, instead of quietly letting requests through.
- [Link2] **[ADDED]** **Comprehensive History API Rate Limiting**
  Every way of managing your scan history through our developer tools (listing scans, deleting them, updating notes) now consistently checks your saved key and tracks your usage correctly.
- [AlertTriangle] **[CHANGED]** **Rate Limit Exemption for Discovery**
  Discovering subdomains through our developer tools stays completely free, not counted against your daily usage limit, matching what our documentation already promised.
- [FileText] **[CHANGED]** **Enhanced Accessibility Documentation**
  Our Accessibility page now explains how to get help if the 'prove you're not a robot' check gives you trouble, adds notes about our PDF reports, and sets clearer expectations for how quickly we can respond during busy periods.
- [Heart] **[CHANGED]** **Improved Donate Page**
  The donate page looks nicer now, with a glowing heart graphic, a backup donate button in case the automatic redirect doesn't work, and a thank-you message once you've donated.

---

## v2.0.4 - March 16, 2026 **(highlights)**
**Comprehensive Legal Overhaul & API Route Authentication Fix**

Rewrote our legal pages (Privacy Policy, Terms of Service, and related documents) to comply with US state and federal privacy laws, as well as international ones like GDPR. Fixed a bug where some API endpoints weren't properly checking API keys, and added a prompt asking returning users to re-accept our terms whenever they change.

### Changes
- [FileText] **[CHANGED]** **Legal Documents Overhaul**
  Rewrote our Terms of Service, Privacy Policy, Acceptable Use Policy, and Disclaimer to properly comply with US law, and clarified the minimum age to use VulnRadar (13+) along with parental consent requirements for younger teens.
- [Shield] **[ADDED]** **CCPA/CPRA & State Privacy Compliance**
  If you're in California, Virginia, Colorado, Connecticut, or Utah, our Privacy Policy now spells out your specific state privacy rights, including your right to know what data we have on you, delete it, or opt out of certain uses.
- [Bell] **[ADDED]** **Terms Re-Acceptance System**
  If our terms and policies change after you already agreed to them, you'll now see a clearly marked popup explaining what changed, and you'll need to agree again before continuing to use VulnRadar.
- [FileSearch] **[ADDED]** **New Legal Pages**
  Added two new pages: a Copyright Policy explaining how to report content that shouldn't be there, and an Accessibility Statement explaining our commitment to making the site usable for people with disabilities, plus how to tell us if something isn't working for you.
- [Key] **[FIXED]** **API Route Authentication Fix**
  If you connect other tools to VulnRadar using a saved key rather than logging in directly, several features (crawling, bulk scanning, and viewing history) didn't actually work with that key at all. Fixed, so all of them now work correctly with a saved key.
- [Lock] **[ADDED]** **Data Breach Notification Policy**
  Our Privacy Policy now spells out what happens if your personal information is ever caught up in a data breach: we'll notify you without unreasonable delay after we find out.
- [Mail] **[ADDED]** **Contact Form Privacy Notice**
  The contact form now shows a short note explaining what happens to the information you submit, and makes clear it won't be used to send you marketing.
- [FileText] **[ADDED]** **Enhanced Privacy Policy**
  Our Privacy Policy now covers what happens to your data if VulnRadar is ever acquired by or merged with another company, and clarifies that scan results are informational and can include false alarms or missed issues, not a legal guarantee of anything.
- [Shield] **[ADDED]** **Security Tool Disclaimers**
  Our Terms of Service now says plainly what should be obvious but is worth stating clearly: scan results are for information only, may include false alarms or miss things, and no security tool can catch absolutely everything.
- [AlertTriangle] **[ADDED]** **Mass Scanning Prevention**
  Added a rule to our usage policy against large-scale, automated scanning sweeps across the internet: you need to have real permission to scan each specific website you target, not blanket permission to scan broadly.
- [Layout] **[FIXED]** **Public Legal Pages Accessibility**
  Our Copyright Policy and Accessibility pages were showing the logged-in version of the site's header and footer even to visitors who weren't signed in. Fixed, so they now show the correct version for guests too.
- [Link2] **[CHANGED]** **Footer Legal Links Reorganization**
  All 7 of our legal pages (Terms, Privacy, Disclaimer, Acceptable Use, Copyright Policy, Accessibility, and Data Requests) are now listed consistently in the footer, whether you're logged in or just browsing, so you can always find the one you're looking for.
- [Heart] **[CHANGED]** **Accessibility Improvements**
  More detail added to our Accessibility page: how to get help if the 'prove you're not a robot' check is difficult for you, notes on our PDF exports, and a heads-up that response times can vary when we're busy.
- [Wrench] **[FIXED]** **Layout JSON Parse Fix**
  A rare bug could cause the site to throw an error when the page first loaded, due to a leftover empty value saved in your browser. Fixed, so pages load reliably.

---

## v2.0.3 - March 15, 2026
**310+ Security Checks, Config System Overhaul & UI Improvements**

Grew the scanner from a smaller check list to over 310 individual security checks. Simplified how the app is configured behind the scenes (mainly relevant if you're running your own copy), and fixed several display bugs on different browsers and operating systems.

### Changes
- [ShieldCheck] **[ADDED]** **310+ Security Checks**
  Nearly doubled the number of things VulnRadar checks for, from 175 to 310+. New coverage includes deeper checks on your site's security settings, cookie safety, and accidentally exposed login credentials for services like AWS, Stripe, GitHub, and several others.
- [Settings] **[CHANGED]** **Config System Overhaul**
  For self-hosters: the way basic site settings (like the app name and version number) get configured is now simpler and more reliable, and fixes a rare bug where the page could briefly show mismatched or stale information right after loading.
- [FileText] **[CHANGED]** **Updated Documentation**
  For self-hosters: our setup guide got a lot more thorough, with a complete example configuration file, a new section explaining how site settings work, and copy buttons on every code snippet so you can set things up faster.
- [Layout] **[FIXED]** **Modal & Toast Scrolling**
  Long popups and notifications used to overflow past the edge of the screen instead of scrolling. Fixed, so anything too tall to fit now scrolls properly instead of getting cut off.
- [Wrench] **[FIXED]** **Bulk Scan Helper Text**
  The bulk scan form told you every address 'must include https://', which wasn't actually true since VulnRadar adds that automatically. Fixed the misleading instructions.

---

## v2.0.2 - March 14, 2026 **(highlights)**
**Badge page 500 error fixed**

### Changes
- [Wrench] **Bug Fix**
  Fixed a 500 error on the badge page caused by a missing import, so it loads normally again.

---

## v2.0.1 - March 14, 2026
**Detection Engine v2.0.1, Subdomain Caching & Share Modal**

Tuned the scanner to report fewer false alarms. Added caching so re-checking a site's subdomains is faster, and built a proper popup for sharing a scan result, with a much nicer look than the old plain link.

### Changes
- [ShieldCheck] **[CHANGED]** **Detection Engine v2.0.1**
  Cut down on false alarms in your scan results. Sites built with common website frameworks no longer get incorrectly flagged for things those frameworks legitimately need to do, a bug that misidentified the plain text 'https:' as a security risk got fixed, checks no longer mistake documentation and example code for real problems, and a popular analytics script stopped getting flagged as suspicious.
- [Globe] **[ADDED]** **Subdomain Discovery Caching**
  Subdomain discovery results now stay saved for 4 hours so repeated lookups come back instantly, with a 'Refresh Now' button if you want the latest results sooner. Also raised the limit from 150 subdomains found to 1000.
- [Share2] **[ADDED]** **Custom Share Modal**
  Sharing a scan result now opens a clean popup with one-click buttons for X (Twitter), Facebook, LinkedIn, WhatsApp, and email, plus a copy-link button that shows a quick confirmation once it's copied.
- [Bell] **[CHANGED]** **Admin Notifications UI Overhaul**
  For admins: the notification cards in the admin panel got a full visual cleanup, easier to read at a glance, with action buttons that are always visible instead of hidden behind a hover.
- [FileText] **[ADDED]** **Admin User Notes**
  For admins: staff can now leave private internal notes on a user's account that stick around for future reference, showing who wrote each note and when.
- [Settings] **[CHANGED]** **Dynamic Version System**
  For self-hosters: the version number your installation reports is now always accurate the moment the server starts, instead of sometimes being set at build time and going stale.
- [Wrench] **[FIXED]** **Bug Fixes**
  A handful of smaller fixes: an error in the admin activity log under certain conditions, a display glitch on the History page, a bug where the subdomain discovery button behaved oddly, a missing screen-reader label on a dialog, and an off-center notifications popup, all fixed.

---

## v2.0.0 - March 13, 2026
**Stripe Billing, Discord Integration, Admin Notifications & Design System Overhaul**

Our biggest release yet. Added paid subscription plans, the ability to link your Discord account, a proper notification system for admins, and a full visual redesign across the app.

### Changes
- [Crown] **[ADDED]** **Stripe Billing Integration**
  Paid plans are here: Free, Core Supporter, Pro Supporter, and Elite Supporter, each unlocking a higher scan limit. You can manage your subscription, upgrade, downgrade, or cancel any time from a self-serve billing page.
- [Globe] **[ADDED]** **Discord Account Linking**
  You can now link your Discord account to your profile, showing your Discord avatar and username, with a one-click option to unlink whenever you want. This sets things up for future community features, like a Discord bot.
- [BellRing] **[ADDED]** **Admin Notification System**
  Admins can now post site-wide announcements in several styles: a banner across the top, a popup, a small toast in the corner, or a notification bell alert. Each one can be aimed at a specific group of users and scheduled to show for a set period.
- [Palette] **[CHANGED]** **Design System Overhaul**
  A full visual refresh around a refined cyan/teal color as the main accent, with consistent hover colors across the whole app instead of a mismatched mix of blue and purple.
- [Zap] **[CHANGED]** **API v2 Migration**
  If you connect your own tools to VulnRadar, everything moved to a newer version of our developer interface. The older version still works for now, but shows a warning telling you to switch over.
- [Database] **[ADDED]** **Enhanced Database Schema**
  Behind the scenes, the way we store data got expanded to support Discord linking, billing, and site notifications, all the new features above.
- [ShieldCheck] **[ADDED]** **Subscription-Gated Scanning**
  How many scans you can run each month now depends on your plan: 50 for Free, 100 for Core, 150 for Pro, and 500 for Elite, with a clear indicator in the app showing how much you've used. Self-hosters can turn billing off entirely and skip limits altogether.
- [Settings] **[ADDED]** **Admin Notifications Manager**
  For admins: a full screen for creating and managing site notifications, letting you choose the style, target audience, which pages it shows on, how long it runs, and preview exactly how it'll look before publishing it.
- [Bell] **[ADDED]** **Multi-Type Notification Display**
  Site announcements can now appear as a banner at the top, a popup in the middle of the screen, or a small toast in the bottom corner that fades away on its own, and dismissing one doesn't dismiss the others.
- [Link2] **[ADDED]** **Discord Profile Modal**
  A dedicated popup walks you through connecting your Discord account, shows your avatar, username, and Discord ID once linked, and lets you disconnect cleanly whenever you want.
- [BarChart3] **[ADDED]** **Billing Dashboard**
  A new Pricing page shows every plan side by side so you can compare features, highlights your current plan and usage, and lets you upgrade with one click or manage your payment details if you're already subscribed.
- [Wrench] **[ADDED]** **Stripe Webhook Automation**
  Behind the scenes, billing events (a completed checkout, a plan change, a cancellation, or a failed payment) are now handled automatically and reliably, with checks in place so the same billing event can never be processed twice by accident.
- [Activity] **[ADDED]** **Staff Heartbeat System**
  For admins: staff members now show a live online, away, or offline status in the admin panel, which helps coordinate who's around to help with support at any given moment.
- [Filter] **[ADDED]** **Notification Audience Targeting**
  Admin announcements can now be aimed at a specific group, everyone, logged-in users only, guests only, or just admins or staff, and can be limited to showing only on certain pages, with the most important one always shown first if several are active.
- [Timer] **[ADDED]** **Scheduled Notifications**
  Admins can now set a start and end date on a site announcement, and it'll show up and disappear automatically on schedule, handy for maintenance windows or limited-time promotions with nobody needing to remember to take it down.
- [Fingerprint] **[ADDED]** **Unique Cookie-Based Dismiss**
  Dismissing one site announcement no longer dismisses every other one too. Each stays dismissed on its own, for however long that specific announcement is set to stay hidden, even after you close your browser and come back.

---

## v1.9.5-patch.1 - March 9, 2026
**API v1 routes fixed**

### Changes
- [Wrench] **[FIXED]** **Middleware Routing Fix**
  If you connected other tools to VulnRadar using our developer interface, some requests were getting incorrectly redirected to the login page instead of getting a real response. Fixed, while all the normal usage checks and limits still apply as before.

---

## v1.9.5 - March 8, 2026
**API v1 Versioning, Developer SDK Support & Finding Types Endpoint**

### Changes
- [Zap] **[CHANGED]** **API v1 Versioning**
  For anyone connecting their own tools to VulnRadar: our developer interface now uses proper versioning, laying the groundwork for bigger changes coming in version 2.0.
- [FileText] **[ADDED]** **New Finding Types Endpoint**
  Developers building their own tools on top of VulnRadar can now pull a full list of all 110+ security checks we run, with their names, categories, and severity levels, straight from our developer interface.
- [Key] **[ADDED]** **Developer Documentation**
  A new 'Developers' section in our documentation covers how to build your own tools on top of VulnRadar, plus a link to the official Python toolkit we're currently building.
- [Globe] **[CHANGED]** **Updated API Documentation**
  Our developer documentation and every code example in it now reflect the current version of our developer interface.
- [Shield] **[CHANGED]** **Scanner Engine v2.0.0**
  The version number for our security-check definitions was updated to match the scanner engine itself, so everything now stays in sync under one version number.

---

## v1.9.4-patch.1 - February 28, 2026
**API Key Encryption Fix, Stronger Key Entropy & Validation Overhaul**

### Changes
- [Lock] **[SECURITY]** **Fixed Encrypted Key Validation**
  If your saved keys were stored with encryption turned on, they couldn't actually be validated at all, meaning encrypted keys silently stopped working. Fixed, so encrypted keys now work correctly, and older keys created before encryption was enabled still work too.
- [Key] **[SECURITY]** **Increased API Key Entropy**
  Newly generated saved keys are now longer and far harder to guess, making them meaningfully more resistant to someone trying to brute-force their way in.
- [Shield] **[SECURITY]** **Longer Deprecated Placeholders**
  A behind-the-scenes placeholder value used internally for old-style keys is now generated with much stronger randomness, closing off a theoretical weakness in how it was created before.
- [Fingerprint] **[CHANGED]** **Decrypt-and-Compare Validation**
  Building on the fix above: checking whether a saved key is valid now works correctly whether encryption is turned on or not, and keys created before encryption was ever enabled keep working without any changes needed.
- [Zap] **[CHANGED]** **Zero Breaking Changes**
  None of these fixes require you to do anything: your existing saved keys and setup keep working exactly as they did before, just more securely.

---

## v1.9.4 - February 27, 2026
**UI Consistency, Docker Build-Time Vars, Discord Giveaway & Encryption-First API Keys**

### Changes
- [Palette] **[FIXED]** **Unified Landing & Dashboard Fonts**
  The homepage header was using a different font than the rest of the site. Fixed, so the text style now matches everywhere you go.
- [Container] **[FIXED]** **Docker Build-Time Environment Variable Support**
  For self-hosters running VulnRadar in Docker: the 'prove you're not a robot' check on forms wasn't working because a required setting never made it into the build. Fixed, so it now works correctly in Docker installations.
- [Heart] **[ADDED]** **Discord Giveaway Notification**
  A time-limited giveaway notification for 3 free months of our top-tier plan now shows up in the notification bell, with a direct link to enter through our Discord server.
- [Key] **[SECURITY]** **Encryption-First API Key Storage**
  For self-hosters with encryption turned on: newly saved keys are now stored only in encrypted form, with no separate, less-secure copy sitting alongside them.
- [Lock] **[CHANGED]** **Hash-Based Fallback & Conditional Lookup**
  For self-hosters without encryption configured, saved keys still work exactly as before, with the app automatically adjusting to whichever storage method is active without breaking anything.

---

## v1.9.3 - February 25, 2026
**Admin Version Monitoring & Enhanced Admin Controls**

### Changes
- [Bell] **[ADDED]** **Automatic Admin Version Monitoring**
  For self-hosted admins: you'll now automatically get a notification if a newer version of VulnRadar is available, without needing to go check for it yourself.
- [Shield] **[ADDED]** **Intelligent Notification Frequency**
  How often you get reminded about a new version now depends on how far behind you are: more urgent daily reminders if you're behind, with a link straight to what's changed, and a lighter weekly check otherwise, without repeating the same alert over and over.
- [Settings] **[ADDED]** **Extended Admin Management Options**
  For admins: more tools for managing users, teams, security settings, and overall site configuration, with better visibility into what's happening across the platform.
- [Lock] **[SECURITY]** **Enhanced Admin Page Security**
  Every admin action now checks that the staff member actually has permission to do it, and sensitive actions get logged so there's a record of what happened and who did it.

---

## v1.9.2 - February 24, 2026
**Security Hardening, GDPR Compliance & Docker Production Overhaul**

### Changes
- [Lock] **[SECURITY]** **Stricter Password Strength Calculator**
  The password strength meter used to rate 'Password' as 'Fair', which isn't a strong password by any real measure. It's now much stricter, checking against a list of common passwords and flagging things like 'abc' or '123', so the rating you see actually means something.
- [Key] **[SECURITY]** **AES-256-GCM API Key Encryption**
  For self-hosters: saved keys can now be encrypted while stored, giving admins a secure way to recover a key if needed, on top of the existing protection already in place.
- [Globe] **[ADDED]** **Expanded Fix Examples for 8 Security Checks**
  Every major security-header finding now shows fix instructions for several popular web server setups, not just one, so you can copy the fix for whatever you're actually running.
- [Container] **[CHANGED]** **Docker Production Overhaul**
  For self-hosters using Docker: setting up VulnRadar now uses a ready-made version by default, so you don't need to build it yourself, and it comes with sensible defaults like automatic restarts if something crashes.
- [ShieldCheck] **[ADDED]** **GDPR Compliance & Data Request Links**
  If you're in the EU, our Privacy Policy now clearly explains your data rights, with a direct link to download a copy of your data, now easy to find in the footer of every page.
- [FileText] **[CHANGED]** **Privacy Policy Updates**
  Our Privacy Policy now spells out exactly how to exercise your data rights, either in the app or by email, with a commitment to respond to any data request within 30 days.

---

## v1.9.1 - February 23, 2026
**ToS Modal & Header Fixes**

### Changes
- [FileText] **[CHANGED]** **ToS modal wording**
  The terms-of-service popup now makes clear that closing it without agreeing doesn't get you out of your legal obligations, and it now shows up reliably whether you're logged in or just browsing.
- [Layout] **[FIXED]** **Centralized Route & API Constants**
  The site header used to flicker briefly between showing you as logged in or logged out right after a page loaded. Fixed, so it now shows the correct navigation immediately.

---

## v1.9.0 - February 23, 2026
**Auth-Aware Public Pages, Codebase Refactor & Performance**

### Changes
- [Shield] **[ADDED]** **Auth-Aware Public Pages**
  The Demo, Staff, Legal, and Shared pages now show you the full site navigation if you're logged in, or a simpler header with a Sign In button if you're just browsing, instead of one generic look for everyone.
- [Layout] **[CHANGED]** **Centralized Route & API Constants**
  Internal cleanup: page addresses and role names used across the site are now defined in one central place instead of scattered throughout the code, reducing the chance of a stray typo breaking a link somewhere.
- [Wrench] **[CHANGED]** **Role Badge Deduplication**
  Role badges (Admin, Moderator, Support, Beta Tester) now use the exact same colors everywhere they show up across the app, instead of four separate versions that could look slightly different depending on which page you were on.
- [Zap] **[PERFORMANCE]** **Dynamic Imports for Heavy Components**
  Parts of the Dashboard and Profile page that you don't see right away (like export options and the onboarding tour) now load only when you actually need them, which makes the initial page load a bit faster.
- [Lock] **[CHANGED]** **Auth Flow UI Standardization**
  The Forgot Password and Reset Password pages now match the same clean look as Login and Signup, with a password strength indicator shown while you're setting a new one.
- [Globe] **[CHANGED]** **Landing Page Refresh**
  Fixed a broken browser tab icon, added a clearer 'Try the Demo' button on the homepage and in the navigation, and updated the stats section to show accurate, up-to-date numbers.
- [Trash2] **[CHANGED]** **Dead Code Removal**
  Removed an old notification style that had already been replaced by the notification bell, and a leftover duplicate color setting on the Teams page.
- [Eye] **[CHANGED]** **Accessibility Improvements**
  If you use a screen reader, every icon-only button on the Teams page (save, cancel, remove member, close) now properly announces what it does, and the footer's links are easier to navigate too.
- [Link2] **[CHANGED]** **Semantic Navigation in PublicPageShell**
  Navigation links on our public pages now behave like real links (you can right-click to open in a new tab, for instance) instead of acting like buttons that only work with a direct click. Also added a copyright line to the guest footer.

---

## v1.8.0 - February 21, 2026
**Email 2FA, Expanded Notifications & 55+ New Security Checks**

### Changes
- [Mail] **[ADDED]** **Email-Based Two-Factor Authentication**
  A new way to add a second layer of protection to your login: get a 6-digit code emailed to you every time you sign in, instead of using an authenticator app. Turn it on from the Security tab in your profile (you can only have one of the two active at a time). Codes expire after 10 minutes.
- [BellRing] **[ADDED]** **18 Granular Notification Preferences**
  Notification settings went from 5 broad switches to 18 specific ones, grouped into Security, Scanning, Developer tools, Account, and Product updates, so you can turn on exactly the alerts you actually want instead of an all-or-nothing choice.
- [Target] **[FIXED]** **Accurate Notification Routing**
  Password change, two-factor, and account update emails now each respect their own specific on/off switch instead of all being controlled by one generic 'security' toggle, so turning off one type doesn't silence the others.
- [Radar] **[ADDED]** **55+ New Security Checks (175+ Total)**
  Check count jumped past 175, with new coverage for things like: your site accidentally revealing what software it runs on, weaker security settings that let outside scripts run more freely than they should, error pages that leak internal details, and exposed secrets like login tokens, private keys, and configuration files sitting somewhere they shouldn't be.
- [Bell] **[CHANGED]** **Notification Bell in Header**
  Notifications no longer take over your whole screen. A small bell icon in the header now shows how many unread notifications you have, and clicking it opens a dropdown you can dismiss. Anything truly critical, like your backup codes, still gets a full-screen popup since that's worth stopping for.
- [Filter] **[ADDED]** **Scanner Category Selector**
  A new 'Select Scanners' button lets you choose exactly which categories of checks to run, so if you only care about certain things, you can skip the rest and get a faster, more focused scan.
- [Zap] **[PERFORMANCE]** **Major Performance Improvements**
  Every single page you clicked to was making the site pause and re-check who you were, which added up to real lag as you navigated around. Fixed, so the header and navigation now show up instantly instead of waiting on that check every time.
- [Bug] **[FIXED]** **Fixed /shared Page Auth Detection**
  Pages you share with others weren't correctly detecting whether the person viewing them was logged in. Fixed, so shared scan pages now show the right header depending on whether the viewer is signed in or just browsing.
- [ShieldAlert] **[CHANGED]** **Engine Version 2.0.0**
  The scanning engine's version number moved to 2.0.0, reflecting how much bigger and better organized the checks above are.

---

## v1.7.4 - February 20, 2026
**Docker Production Ready, Mobile UX Overhaul & Error Pages**

### Changes
- [Container] **[FIXED]** **Docker Production Ready**
  For self-hosters using Docker: the build process was failing because it needed a working database connection that isn't actually available yet at that stage. Fixed, so setting up VulnRadar with Docker now works reliably from start to finish.
- [Menu] **[CHANGED]** **Mobile Menu Overlay**
  On mobile, the menu used to shove the whole page down when you opened it. It now slides in smoothly from the side instead, without disturbing what's already on screen.
- [Smartphone] **[CHANGED]** **Icon-Only Buttons on Mobile**
  Buttons that showed both an icon and a text label (like 'View Scans' or 'Export') now show just the icon on mobile to save space, with the full label back once you're on a bigger screen.
- [Pencil] **[ADDED]** **Editable Team Names**
  Team owners and admins can now rename a team right on the page: click the pencil icon, type the new name, and save.
- [Image] **[ADDED]** **Team Member Avatars**
  Team member rows now show real profile pictures where available, falling back to a letter icon when someone doesn't have one set.
- [ServerCrash] **[ADDED]** **Custom Error Page**
  Added a proper error page that matches the rest of the site's look when something goes badly wrong, with a copy-to-clipboard error code and links to get back to somewhere useful.

---

## v1.7.3 - February 19, 2026
**Unified Footer, Contact Upgrades & Error Pages**

### Changes
- [Globe] **[CHANGED]** **Version Check via GitHub Releases**
  For self-hosters: checking whether your installation is up to date is now more reliable, and it now points you straight to the specific release when an update is available.
- [Layout] **[CHANGED]** **Unified Footer Across All Pages**
  Every page now shares one consistent footer with clearly organized sections, a donate button, and social links, replacing several different footers that had drifted apart over time.
- [Mail] **[ADDED]** **Contact Email Auto-Fill**
  If you're logged in, the contact form now fills in your email automatically so you don't have to type it again. Your name also fills in but you can still change it.
- [Users] **[ADDED]** **Staff Application via Contact Form**
  You can now apply to volunteer as a Support or Moderator staff member directly through the contact form, with a clear note that these are unpaid volunteer roles.
- [ServerCrash] **[ADDED]** **Error Pages**
  Added a proper error page with a retry button and a link to support, plus a fallback for the rare case where the entire page layout fails to load at all.

---

## v1.7.2 - February 19, 2026
**Self-Hosted Schema & Stability Fixes**

### Changes
- [Database] **[FIXED]** **Scan History Save Fix**
  Scans weren't saving to your history at all due to an internal storage mismatch. Fixed, across quick scans, deep crawls, and bulk scans, so every scan now saves properly.
- [Bug] **[FIXED]** **Bulk Scan Notes**
  Bulk scans weren't getting the same default note that quick scans and deep crawls already included. Fixed, so all three scan types are now consistent.
- [Wrench] **[FIXED]** **Silent Catch Logging**
  If saving a scan to your history failed for some reason, that failure used to happen silently with no record of it anywhere. It now gets properly logged so problems like this can actually be tracked down.
- [Shield] **[FIXED]** **Notification Preferences Cleanup**
  A few notification preference settings referenced storage that had never actually been created, meaning those specific toggles quietly did nothing. Cleaned up so every notification setting is now backed by something real.
- [FileSearch] **[FIXED]** **Docs Column Name Fixes**
  Fixed a setup guide that told self-hosters to check for a field that doesn't actually exist, and updated version numbers across the documentation to match reality.

---

## v1.7.1 - February 19, 2026
**Migration Tool Improvements & Documentation Overhaul**

### Changes
- [GitMerge] **[ADDED]** **Table & Column Rename Detection**
  For self-hosters: the update tool now recognizes when something has simply been renamed between versions and offers to rename it in place, keeping all your existing data instead of treating it as something completely new.
- [Database] **[CHANGED]** **Smarter Migration Prompts**
  For self-hosters: the update tool's prompts are now smarter about their default answers, safe changes default to going ahead, while anything that would actually delete something defaults to not doing it, and requires you to confirm twice.
- [Bug] **[FIXED]** **Migration Parser Rewrite**
  For self-hosters: the update tool used to sometimes falsely report a column as unexpected or extra when it wasn't. Fixed with a much more reliable way of reading your database's structure.
- [FileSearch] **[ADDED]** **Extra Table Detection**
  For self-hosters: the update tool now flags anything in your database that isn't actually part of VulnRadar, showing you how much data is in it and letting you remove it if you want, handy if you're sharing a database with something else.
- [Wrench] **[CHANGED]** **Documentation Overhaul**
  For self-hosters: our setup and developer documentation now covers Deep Crawl, subdomain discovery, and version checking, with clearer, more accurate setup instructions overall.
- [ServerCog] **[ADDED]** **Startup Version Check**
  For self-hosters: your installation now checks for updates every time the server starts, showing a clear message if you're current, or a note pointing you to the latest release if you're behind.
- [Shield] **[FIXED]** **Exact Hostname Crawl Fix**
  Deep Crawl was wandering off to scan unrelated subdomains instead of staying on the exact site you asked it to check. Fixed, so it now stays focused on the address you actually entered.

---

## v1.7.0 - February 18, 2026
**Deep Crawl URL Selector, IP Rate-Limited Demo & Auto Scan Notes**

### Changes
- [Network] **[ADDED]** **Deep Crawl URL Selector**
  Deep Crawl now shows you the pages it found before scanning anything, so you can pick exactly which ones to check, search through the list, or select or deselect them all at once. No more waiting through scans of pages you didn't actually want checked.
- [Filter] **[ADDED]** **Smart Crawl URL Filtering**
  Deep Crawl now automatically ignores things like stylesheets, fonts, and internal technical files, and other clutter with weird encoded characters, so what you're shown to pick from is just real, normal pages you'd actually want checked.
- [Globe] **[FIXED]** **Same-Domain Redirect Handling**
  Websites that automatically redirect you to a slightly different address (like adding a language prefix) used to break Deep Crawl. Fixed, so those sites now crawl correctly.
- [Layers] **[CHANGED]** **Crawl Results Separated by Page**
  Deep Crawl results now show the page you actually entered as the main view, with every other page it checked tucked into a collapsible 'Also Crawled' section you can open up individually.
- [Shield] **[SECURITY]** **IP-Based Demo Rate Limiting**
  The free demo scanner now limits you to 5 scans every 12 hours based on your actual internet connection, instead of a cookie you could just clear in your browser to get more scans.
- [FileText] **[ADDED]** **Auto Scan Notes**
  Every scan you run now automatically gets a note showing which version of VulnRadar and its scanning engine were used, saved right away and visible on shared scans too.
- [Link2] **[CHANGED]** **Full URL Display in History**
  Your History and Compare pages now show the full page address you scanned instead of just the base website name, making it much easier to tell which exact page a scan was actually looking at.
- [Lock] **[CHANGED]** **Demo Subdomain Auth Message**
  Trying Subdomain Discovery on the free demo page while logged out now shows a friendly 'Log in to use this feature' message instead of a confusing generic error.
- [Wrench] **[CHANGED]** **Code Cleanup**
  General text cleanup across the site for clearer, more consistent writing.

---

## v1.6.8 - February 17, 2026
**Metadata & Social Preview Fixes**

### Changes
- [Sparkles] **[FIXED]** **Page Metadata Fixed**
  Page titles and descriptions sometimes failed to show up correctly, which affected browser tabs and how links looked when shared. Fixed, so they now consistently show the right VulnRadar branding.
- [Newspaper] **[FIXED]** **Consistent OG Images**
  Links to VulnRadar shared on Discord, Twitter, or elsewhere sometimes showed a broken or missing preview image. Fixed, so shared links now consistently show the correct branded image.
- [CheckCircle] **[FIXED]** **Canonical & Meta Tags**
  Fixed a rare mismatch where page details could look slightly different depending on how the page loaded, so everything is now consistent across the whole site.

---

## v1.6.7 - February 16, 2026
**Scan Notes Visibility & Team Collaboration**

### Changes
- [Eye] **[ADDED]** **Notes Visible to Team Members**
  Notes left on a scan are now visible to your whole team, not just whoever ran the scan. Before this, the notes section was hidden completely from everyone else, which meant helpful context like known false alarms or fix progress was getting lost.
- [Lock] **[CHANGED]** **Owner-Only Edit Permissions**
  Only the person who originally ran a scan can add or edit its notes. Teammates now see a clean, read-only view with no edit buttons that wouldn't have worked anyway.
- [Share2] **[ADDED]** **Notes on Shared Scans**
  Scan notes now show up on shared links too, so anyone you send a link to can see the same context you left for yourself, not just the raw findings.
- [MessageSquare] **[CHANGED]** **Empty State Messaging**
  Teammates viewing a scan with no notes now see a simple 'No notes for this scan' message instead of a prompt to add one, since only the person who ran the scan can actually do that.

---

## v1.6.6 - February 16, 2026
**Subdomain Discovery Depth & Deep Scan Prefix**

### Changes
- [Search] **[CHANGED]** **Increased Subdomain Discovery Depth**
  Subdomain Discovery now finds up to 150 subdomains per website instead of just 25, giving you a much fuller picture for larger sites.
- [ScanSearch] **[CHANGED]** **Deep Scan URL Prefix**
  Quick Scan and Deep Scan now show a bit of the page's actual path, not just the website name, in the scanner and your history, making it easier to tell exactly which page you scanned.

---

## v1.6.5 - February 16, 2026
**Scan Depth & Performance Improvements**

### Changes
- [Gauge] **[CHANGED]** **Deeper Crawl Limit**
  Deep Scan now checks up to 15 pages on a site instead of 10, giving you more thorough coverage.
- [Zap] **[PERFORMANCE]** **Parallel Fetch with Concurrency Limit**
  Deep scans are noticeably faster now, since the scanner checks several pages at once instead of one at a time, while still pacing itself so it doesn't overwhelm the site being scanned.
- [Timer] **[CHANGED]** **Consistent Fetch Timeout**
  Every request the scanner makes now waits the same amount of time before giving up, instead of a scattered mix of different wait times, making scans behave more predictably.

---

## v1.6.4 - February 16, 2026
**Subdomain Discovery & Real-Time Progress**

### Changes
- [Globe] **[ADDED]** **Subdomain Discovery**
  A new 'Discover Subdomains' feature on the dashboard finds other subdomains related to any website you enter, with a one-click button to scan any of them right from the results.
- [Activity] **[ADDED]** **Real-Time Scan Progress**
  While a scan runs, you can now see exactly what it's doing at that moment (fetching the page, checking headers, checking cookies, and so on) instead of just watching a generic loading bar.
- [Crosshair] **[CHANGED]** **Accurate Progress Tracking**
  The scan progress bar now actually reflects how far along a scan really is, instead of just guessing based on how much time has passed, so you can trust it more during longer scans.

---

## v1.6.3 - February 16, 2026
**Scanner Category Visualization**

### Changes
- [Columns3] **[ADDED]** **Category Breakdown Chart**
  Scan results now include a simple visual bar showing how your findings break down by category (headers, cookies, SSL, and more), so you can see at a glance where most of your issues are coming from.
- [Filter] **[ADDED]** **Category Filtering**
  Click any category in that new breakdown chart to instantly filter your findings list down to just that category, and click it again to see everything.

---

## v1.6.2 - February 15, 2026
**Expanded Security Coverage**

### Changes
- [ShieldAlert] **[ADDED]** **15+ New Security Checks**
  Added new checks for outdated, no-longer-secure connection methods, weak encryption settings, and a few other certificate and security-header issues.
- [AlertTriangle] **[CHANGED]** **Improved Severity Ratings**
  Severity ratings on findings are now more realistic based on how likely something actually is to be exploited, and purely informational notes are now separated from real vulnerabilities so your report is easier to prioritize.

---

## v1.6.1 - February 15, 2026
**Export & Sharing Enhancements**

### Changes
- [FileDown] **[ADDED]** **CSV Export**
  You can now export your scan results as a spreadsheet file, handy for further analysis or feeding into other tools you use.
- [FileSpreadsheet] **[CHANGED]** **Enhanced PDF Reports**
  PDF reports now include a short summary up top and a category breakdown chart, with cleaner formatting overall, closer to something you can hand straight to a client.

---

## v1.6.0 - February 15, 2026
**Deep Crawl Scanning**

### Changes
- [Network] **[ADDED]** **Deep Crawl Mode**
  A new scan mode automatically finds and checks other pages linked from the one you entered, covering up to 10 pages instead of just the single page you typed in.
- [Layers] **[ADDED]** **Aggregated Findings**
  Deep Crawl results combine findings from every page it checked, removing duplicates and showing you which issues show up on more than one page.
- [Link2] **[ADDED]** **Link Discovery**
  The scanner now finds the links on each page it visits to figure out what else on the site is worth checking, giving Deep Crawl a fuller picture of the whole site.

---

## v1.5.0 - February 14, 2026
**Scheduled Scanning & Bulk Operations**

### Changes
- [RefreshCw] **[ADDED]** **Scheduled Scans**
  You can now set a scan to run automatically on a daily, weekly, or monthly schedule, and get an email summarizing what changed since the last time it ran.
- [List] **[ADDED]** **Bulk Scanning**
  You can now scan up to 10 websites at once with a single click, with the results grouped together so you can compare them side by side.
- [Tag] **[ADDED]** **Scan Tags**
  You can now label your scans with your own custom tags, making them easier to find and group together later in your history.

---

## v1.4.0 - February 14, 2026
**Team Collaboration**

### Changes
- [Users] **[ADDED]** **Teams & Organizations**
  You can now create a team, invite people by email, and work together on scans, with everyone able to see the shared scan history and results.
- [UserCheck] **[ADDED]** **Role-Based Access**
  You can now give each team member an Owner, Admin, or Viewer role, each with different permissions for what they're allowed to do.
- [Mail] **[ADDED]** **Team Invitations**
  Team invites now go out as proper emails with a secure link that lets the person accept with just one click.

---

## v1.3.0 - February 11, 2026
**API Access & Webhooks**

### Changes
- [Key] **[ADDED]** **API Keys**
  You can now generate a saved key that lets other programs or scripts trigger a scan on your behalf, useful for connecting VulnRadar into your own automated tools.
- [Zap] **[ADDED]** **Webhooks**
  You can now set up automatic scan-result delivery to Discord, Slack, or any other app that accepts a web notification, so you find out the moment a scan finishes without having to check back yourself.
- [Gauge] **[ADDED]** **Rate Limiting**
  How many requests you can make through your saved key now depends on your plan, and you can always see clearly how much of your quota you have left.

---

## v1.2.0 - February 10, 2026
**Comparison & History**

### Changes
- [Eye] **[ADDED]** **Scan Comparison**
  You can now compare any two scans side by side to see exactly what changed between them: what's new, what got fixed, and what's stayed the same.
- [RefreshCw] **[ADDED]** **Full Scan History**
  Every scan you've ever run is now saved and searchable, so you'll never lose track of a past result again.
- [Share2] **[ADDED]** **Shareable Links**
  You can now create a link to share a scan result with anyone, or keep it limited to just your team, handy for client reports or working together on fixes.

---

## v1.1.2 - February 10, 2026
**Safety Rating Indicator**

### Changes
- [ShieldCheck] **[ADDED]** **Website Safety Rating**
  Scan results now show a simple, plain-language safety rating (Safe to View, View with Caution, or Not Safe to View) right up top, so anyone can understand the result at a glance, even without knowing anything technical.
- [Eye] **[ADDED]** **PDF Report Safety Rating**
  That same easy-to-understand safety rating now shows up in your exported PDF reports too, making them easier to share with clients or anyone else who isn't technical.

---

## v1.1.1 - February 10, 2026
**Metadata & Branding Polish**

### Changes
- [Sparkles] **[CHANGED]** **Consistent Social Cards**
  Every page now shows a consistent preview image and description when shared on Discord, Twitter, or other platforms, instead of a mismatched look depending on which page you shared.
- [Eye] **[CHANGED]** **Unified Page Titles**
  Every browser tab now consistently shows "" in its title, making it easier to spot the right tab when you have several open.
- [Shield] **[SECURITY]** **Enhanced Security Headers**
  Adjusted one of our site's own security settings to properly allow the 'prove you're not a robot' check to work, without weakening any of our other protections.

---

## v1.1.0 - February 10, 2026
**Contact System & UI Enhancements**

### Changes
- [MessageSquare] **[ADDED]** **Enhanced Contact Form**
  The contact form now lets you pick a category (Bug Report, Feature Request, Security Issue, or General Help) so your message gets to the right place, and it sends right away without making you wait on the page.
- [Shield] **[SECURITY]** **CAPTCHA Protection**
  Added a 'prove you're not a robot' check to the contact form to keep out spam and automated junk submissions, without adding an annoying puzzle for real people to solve.
- [Users] **[ADDED]** **Team Collaboration**
  Click 'View Scans' next to any teammate to see their full scan history and results, so your team can actually work from the same information instead of comparing screenshots.
- [Users] **[ADDED]** **Team Invite Emails**
  Team invitations now go out as real emails with a secure link, instead of requiring you to manually walk someone through joining.
- [Sparkles] **[ADDED]** **Professional Email Templates**
  Contact confirmations, password resets, and team invites now arrive as nicely designed emails instead of plain, bare-bones text.
- [Zap] **[PERFORMANCE]** **Instant Response Times**
  Submitting the contact form or requesting a password reset now responds instantly instead of making you sit and wait while the email actually gets sent in the background.
- [Lock] **[CHANGED]** **Smart Email Routing**
  Replying to a contact email now goes straight back to the right place, and you'll always get an automatic confirmation that your message was received.
- [Eye] **[CHANGED]** **Improved Scanner UI**
  Added a 'Scan Another URL' button right above your results, so starting a new scan doesn't mean scrolling all the way back up the page.

---

## v1.0.0 - February 9, 2026
**First Release**

### Changes
- [Shield] **[ADDED]** **65+ Security Checks**
  The first release: over 65 checks covering security settings, secure connections, cookies, information your server might be leaking, and much more.
- [Users] **[ADDED]** **User Accounts & Auth**
  A full account system: sign up, log in, manage your profile, turn on two-step login with backup codes, and securely reset your password if you forget it.
- [Lock] **[ADDED]** **Admin Dashboard**
  An admin panel for managing users, reviewing an activity log, and revoking someone's login session or saved keys if needed.
- [Zap] **[ADDED]** **Webhooks & Notifications**
  Connect Discord, Slack, or any other app that can receive automatic notifications, and get notified the moment a scan finishes.
- [RefreshCw] **[ADDED]** **Scheduled & Bulk Scanning**
  Set a scan to run automatically on a daily, weekly, or monthly schedule, or scan up to 10 websites at once.
- [Eye] **[ADDED]** **Scan Comparison & Sharing**
  Compare two scans side by side to see how things have changed over time, and create a shareable link to send a report to a client.
- [Tag] **[ADDED]** **Scan Tags & History**
  Every scan is saved and searchable, and you can label scans with your own tags to organize them by project, environment, or client.
- [List] **[ADDED]** **PDF Export**
  Export any scan as a professional PDF report, ready to hand to a client or stakeholder.
- [Users] **[ADDED]** **Teams & Organizations**
  Create a team, invite people with an Owner, Admin, or Viewer role, and work together on security scans.
- [Gauge] **[ADDED]** **API Keys & Rate Limiting**
  Generate a saved key that lets other programs trigger scans on your behalf, with built-in usage limits to prevent abuse.
- [MessageSquare] **[ADDED]** **Contact & Support**
  A dedicated page for reporting a problem, suggesting a feature, or just getting help.
- [Eye] **[ADDED]** **Self-Scan Demo**
  Try a one-click demo scan with no account needed, so you can see exactly what a result looks like before signing up.
- [Sparkles] **[ADDED]** **Onboarding Tour**
  A guided walkthrough for first-time users covering everything the app can do.
- [Newspaper] **[ADDED]** **Documentation**
  Full documentation, usage guides, legal pages, and this changelog, all live from day one.

---

## Quick reference

- **Total releases:** 78
- **Total changes documented:** 2197
- **Latest:** v4.0.0 (Unreleased) - The Things That Were Written Down Twice
- **Earliest in file:** v1.0.0 (February 9, 2026) - First Release
