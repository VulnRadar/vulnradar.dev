# VulnRadar Changelog: AI Index

_Auto-compiled from `lib/changelog/data.ts`._

Every release VulnRadar has shipped is listed here, newest first. Recent
releases carry every change with its full description; older ones thin out
to change titles and then to a single line, because the whole history with
full descriptions is far too large to hand over at once.

If someone asks about a release that only appears as a title or a line,
say what you can see and answer from the detail that gets retrieved
alongside their question: the complete entry for every release is indexed
in `lib/ai/changelog-knowledge.md` and pulled in automatically when a
question matches it. Never say a release does not exist because its
detail is not in front of you.

Versioning: major.minor.patch. The engine version (scanner rules) and the
app version (UI/backend) are tracked separately in the config (see
`lib/config/config-values.ts`).

---

## v3.9.7 - December 23, 2026
**Email Links and Ticket Alerts Stay on Your Instance**

Two fixes for self-hosted installs. Links in emails sent by the published Docker image pointed to vulnradar.dev, including password reset and verification links; they now use your own NEXT_PUBLIC_APP_URL. And an install with no support address set emailed its users' support tickets to support@vulnradar.dev; it now sends no staff alert until you set SUPPORT_EMAIL, or Support email under Admin > Settings. If you self-host, pull v3.9.7 or update from the admin panel. No database migration is needed.

### Changes
- [Link2] **[SECURITY]** **Email links use your own address**
  The published Docker image kept the address it was built with, https://vulnradar.dev, and ignored the NEXT_PUBLIC_APP_URL you set. Password reset, email verification, team invite, staff invite and unsubscribe links went there, and opening one sent its token to vulnradar.dev. The image now reads your address when it starts, for every link in emails, reports, Stripe and OAuth return addresses, sitemap.xml, robots.txt and pages. Images you built yourself and source installs were not affected. After updating, check that NEXT_PUBLIC_APP_URL is the address your users open, and send a new link to anyone who got one from the old image. If you take payments and ran the built-in Stripe webhook setup on the published image, it may have created a webhook for vulnradar.dev in your own Stripe account, so your payment events went to our server, which rejects them. Delete that webhook in Stripe, clear STRIPE_WEBHOOK_SECRET, run the setup again, and save the new signing secret there.
- [ShieldCheck] **[SECURITY]** **Ticket alerts go only to your address**
  A new ticket, a reply or a reopened ticket was emailed to vulnradar.dev, with its text and the sender's address, when an install had SMTP configured and no support address of its own. Nothing is sent now until one is set, and the server log says so. The Support email setting in the admin panel is now used for these alerts too; before, only the SUPPORT_EMAIL environment variable was.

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
- [Bot] **[FIXED]** **The Assistant Forgot the Changelog Seconds After Being Handed It**
  Typing /changelog loaded the entire release history into the conversation: every change of every version, 506 KB, about 107,000 tokens measured against the model, in one message. It had grown there one release at a time, and the last one added ninety-eight entries. Nothing errored. The request was accepted, the reply came back, and the assistant answered as though it had never seen a changelog, which is the worst way for this to fail because there is nothing to look at. The command now sends an index: the newest releases with every description intact, then change titles for the ones behind them, then a line each for the rest, so every release we have ever shipped is still named and the recent detail is still there in full. The complete history stays on disk as the retrieval corpus, so asking about a release from six months ago still pulls that entire entry in beside the question. Same trick /checks has used since it outgrew a single message, applied to the file that outgrew it next.
- [Layers] **[FIXED]** **Every Loaded Command Was Sent Twice**
  Both places that build the message list for the AI appended the freshly loaded context by hand, because React had not yet applied the state update that put it there, and neither removed the previous copy sitting in the array they were appending to. So each loaded command went over the wire twice. There was a deduplication step meant to prevent exactly this, and it tested a field that nothing in the codebase ever sets: a leftover from a context pill that was removed when commands were made to load silently, still read in six places, always undefined, so the guard that asks whether a command is already loaded always answered no and reloaded it. With the changelog at half a megabyte that made a request over a megabyte, which is also the default body limit of nginx, and the chat route then dropped one of the two for exceeding its context budget. Both send paths now go through one function that keeps the newest block per command, and the dead field and the pill it belonged to are gone.
- [Gauge] **[ADDED]** **A Budget Whose Comment Was Two Releases Out of Date**
  The chat route splits its input allowance between conversation turns and the knowledge the slash commands load, and it skips anything over the larger budget. The number was chosen to fit every command loaded at once, and the comment beside it listed their sizes: changelog around 250k, docs around 100k. The changelog was 506k by then, and the five of them together no longer fit, so loading a second command silently cost you the first. The sizes were in a comment because nothing measured them. Now a test does, against the constant itself, and it fails with the actual file sizes and the instruction to serve the biggest one from an index rather than to raise the number. It also fails if a single command ever exceeds 200 KB on its own, and if either command with an index is ever changed to read the full file first. And the loader itself now refuses to return more than a message can carry: past that it cuts the content and says in the content that it was cut, so a gap the model can report replaces a block that silently never arrived.
- [Smartphone] **[FIXED]** **The Chat Sheet on a Phone Was a Desktop Panel Stretched to Fit**
  The panel is a 420-pixel widget beside the page on a desktop and a full-screen sheet on a phone, and every size in it was picked for the first one. Replies were 14px, smaller than any other body text in the app, on a surface that on a phone is the whole screen. Code blocks and tables inside those replies were 11px, and the reasoning block 10px. The three context shortcuts under the greeting, the first thing the assistant shows anyone, were 10px type in a chip twenty pixels tall: too small to read and under half the width a thumb reliably hits. The send and slash buttons were 36px squares. All of it now steps up below the desktop breakpoint and is untouched above it, the two composer buttons grow their touch target past the box rather than growing the box, and the disclaimer strip folds away while the keyboard is up, which is exactly when the sheet has no room to spare and the reply being waited on is what should be on screen.
- [CalendarClock] **[FIXED]** **A Generated File Recorded the Day It Was Generated**
  All six knowledge compilers stamped the build date into their output, and CI regenerates every one of them and fails on any difference. That was survivable for the markdown, because the drift check ignores lines matching "compiled from" and the date sat on such a line. It was not survivable for the search index built from those files: that is one unsplittable line of JSON, the ignore rule cannot reach inside it, and the date came in anyway as indexed text. So any commit made near midnight UTC was one CI run away from failing on a diff nobody wrote, and the comment in that file already claimed it was a pure function of its inputs. The date is gone from all six. Running the compilers twice now produces byte-identical output, which is the only property the check was ever asking for.

---

## Earlier releases: change titles

Descriptions omitted. Ask about any of these by version and the full
entry is retrieved.

---

## v3.9.0 - September 8, 2026 **(highlights)**
**Things That Fail Without Saying So**

- [FIXED] The Chat Answer Arrived All At Once
- [FIXED] A Heading That Changed Size While You Watched
- [FIXED] Four Pages Had Each Built the Same Error Box
- [SECURITY] A Production Backup Was Being Copied Into Every Docker Build
- [ADDED] Guards for the Two Ways This Repository Has Leaked
- [FIXED] One Column Had Three Different Maximum Lengths
- [ADDED] Who Blocked This Domain
- [CHANGED] The Reverse Proxy Mistakes That Give No Error
- [FIXED] Every Payment Record Has Been Storing a Blank Payment Reference
- [FIXED] Report Export Was Broken in Every Chrome Build of the Extension
- [FIXED] The CLI's JSON Output Was Not JSON
- [FIXED] A Migration Could Run Its Destructive Steps With No Backup
- [FIXED] The Guard Against Silent Test Loss Could Itself Fail Silently
- [CHANGED] The Emails Were White
- [FIXED] One Fact, Reported Once
- [FIXED] Four Headers That Were Not Findings
- [FIXED] The XSS Check Was Looking For The Wrong String
- [FIXED] Checks That Fired On Prose, And One That Never Fired At All
- [FIXED] A 2021 CVE Cited At Every Grafana Ever Scanned
- [SECURITY] Anyone Could Rewrite Someone Else's Chat History
- [FIXED] Plan Limits That Two Clicks Could Walk Past
- [ADDED] Broadcasts Started From A Blank Textarea
- [SECURITY] A Button Label Was The One String Nobody Escaped
- [ADDED] Fourteen New Checks, Weighted Toward What Actually Goes Wrong
- [ADDED] The security.txt Check Fetched The File And Never Read It
- [FIXED] VulnRadar Scanned By VulnRadar
- [ADDED] Look This Up Somewhere Else
- [SECURITY] An Admin Delete That Answered To Three Names And Checked One
- [SECURITY] Support Staff Could Read Every Customer's Webhook Secrets
- [SECURITY] The Lockout Message Told You Whether An Account Existed
- [FIXED] Two Ways To Pay Us And Get Nothing
- [FIXED] A Backup That Restored With Duplicate Rows
- [FIXED] A Check We Shipped This Morning Could Be Hung By The Page It Read
- [FIXED] The Extension's Most Complete Setting Was The One That Scanned Least
- [FIXED] The CLI Could Not Be Stopped, And Gave Up Too Easily
- [FIXED] The Extension Build Was Broken And CI Ran Around It
- [FIXED] Your Hundred And First Scan
- [SECURITY] Anyone Could Freeze The Whole Server With A Four Kilobyte Page
- [SECURITY] A Block Button That Blocked Nobody
- [FIXED] The Admin Panel Asked For A Password And Then Said No
- [FIXED] A Scan That Ran Out Of Time Said Three Checks Came Back Clean
- [SECURITY] A Public Page Could Publish The Link You Actually Scanned
- [FIXED] The Daily Scan Limit Stopped Being Enforced When The Database Struggled
- [FIXED] The Alarm Switched Itself Off At The Moment It Went Off
- [FIXED] The Weekly Summary Could Arrive Every Six Hours
- [FIXED] A Scan That Was Never Saved Still Answered With A Report
- [FIXED] Download My Data Left Out Two Thirds Of Your Data
- [SECURITY] A Reply On A Shared Ticket Outlived The Account That Wrote It
- [ADDED] A Way To Follow Along, Once, Without Being Asked Twice
- [SECURITY] A Shared Report Published More Than The Report
- [SECURITY] Anyone Could Make The Host Score Chart Read Every Public Scan
- [FIXED] Badges Did Not Load Outside GitHub
- [FIXED] Revoked Share Links Kept Unfurling In Chat
- [SECURITY] The Demo Scanner Handed Back A Site's Own Cookies
- [ADDED] Two Webhook Controls That Only Existed Over The API
- [FIXED] Scans Stuck On Running Are Now Cleaned Up While The Server Runs
- [FIXED] A Scheduled Scan That Failed To Start Sat There Forever
- [FIXED] Scheduled Scans Could Run Twice And Charge Twice
- [FIXED] Two Workers Reported A Healthy Pass With Nothing Working
- [FIXED] Automatic Backups Went Quiet After A Failed Start
- [FIXED] A Cancelled Subscription Could Cancel The Wrong One
- [FIXED] Out Of Order Stripe Events Could Undo A Successful Payment
- [FIXED] Changing Plans Could Bill You Twice
- [FIXED] A Stripe Hiccup Could Downgrade An Active Subscriber
- [FIXED] Payment Retries Left Accounts Stuck On Past Due
- [FIXED] An Abandoned Checkout Could Cancel The Plan You Were Already On
- [FIXED] A Message Sent Through The Contact Form Could Vanish
- [ADDED] There Was No Way To Turn A Badge Off
- [FIXED] The Demo Scan Called Four Sections Clean Without Running Them
- [FIXED] The Pricing Page Sold A Longer History That No Plan Buys
- [FIXED] The Landing Page Quoted The Top Plan's Bulk Limit To Everyone
- [FIXED] Around 770 Pages Published FAQ Markup You Could Not Read
- [FIXED] Prices And Quotas Typed Into Copy Instead Of Read From The Catalogue
- [FIXED] Link Previews Carried No Account Attribution
- [FIXED] Two Pages Claimed Scans Run In Your Browser
- [FIXED] Billing And Specialist Staff Roles Could Not Use Their Own Permissions
- [ADDED] Two-Factor Lockout Had No Way Back
- [SECURITY] Staff Actions Taken While Impersonating Were Filed Against The User
- [SECURITY] Two Admin Actions Changed Everyone's Data Without Leaving A Record
- [SECURITY] Staff Invites Could Be Sent Without Limit
- [FIXED] Admins Who Signed Up With Google, GitHub Or Discord Were Told Their Password Was Wrong
- [FIXED] The Extension Showed One Page's Result For A Whole Site
- [FIXED] Five Admin Actions Confirmed Themselves With Nothing In Particular
- [SECURITY] Impersonation Could Change The Password And Email Of The Account It Was Impersonating
- [FIXED] Resuming A Paused Scan Ran It Immediately
- [FIXED] Resend Could Mail The Whole User Base Twice From One Double Click
- [ADDED] Every Social Link Is Now An Address Of Ours
- [FIXED] The Email Button In The Footer Went To A Cloudflare Error Page
- [CHANGED] Managing A Domain Is A Page Instead Of A Drawer
- [FIXED] Admin Tables Could Shrink To Little More Than Their Own Header
- [FIXED] Shared Rows Offered Teammates Buttons That Always Failed
- [FIXED] Deep Links Into The Admin Panel Loaded The Wrong Section First
- [FIXED] Admin Panels Jumped When Their Data Landed
- [FIXED] The System Health Card Grew Two Rows Every Time It Loaded
- [FIXED] Screen Readers Were Told Nothing While An Admin Section Loaded
- [FIXED] Leftover Text Sat On Top Of The Pinned Header When You Scrolled An Admin Table
- [FIXED] A Warning Icon Sat Six Pixels Above Its Own Sentence
- [FIXED] Every Email Link On The Site Works Again, And The Addresses Are Better Hidden Than Before

---

## v3.8.5 - September 6, 2026
**Whose Domain Is It**

- [ADDED] You Can Finally Do Something About Scans of Your Own Domain
- [FIXED] The Assistant Was Answering to the Model's Name
- [FIXED] Repo Scans Returned Nothing on an Anthropic Endpoint
- [FIXED] The Code Review Prompt Said What to Look For and Nothing About When Not to File
- [FIXED] The Icons Were Never Quite Lined Up With the Text
- [FIXED] The Chat Window Was Drawn Underneath the Browser's Own Toolbars
- [FIXED] The Repo List Is Now the Same Table as the Scan List
- [FIXED] Asking for a Port Sweep Could Cost You the Whole Scan
- [FIXED] Four Settings Were Being Overridden by the Literal Beside Them
- [ADDED] The Verification Agent Can Now Be Measured Instead of Guessed At
- [SECURITY] A Database Dump Can No Longer Be Committed Unnoticed
- [CHANGED] Stopped Sending a Header Our Own Scanner Says Not to Bother With
- [FIXED] The Release Build Installed an Emulator It Never Used

---

## v3.8.4 - September 6, 2026
**The AI Was Answering Without Thinking**

- [FIXED] Reasoning Was Requested From Claude and Nobody Else
- [FIXED] An Anthropic-Compatible Endpoint Was Treated as an OpenAI One
- [ADDED] The Model List Went From 24 to 36
- [FIXED] The Verifier Called True Findings False Positives
- [FIXED] Every AI Timeout Was Set for a Fast Model
- [CHANGED] Self-Hosting Note: Your Reverse Proxy Has a Timeout Too
- [FIXED] Unreadable Backup Codes Were Reported as Fine
- [FIXED] Deleting a Scan Mid-Verification Filled the Log With Errors

---

## v3.8.3 - September 5, 2026
**The Scanner Reported a Zone It Could Not Actually Walk**

- [FIXED] Zone Walking Was Reported on Zones That Cannot Be Walked
- [CHANGED] The AI Verification Pass Could Not Call a DNS Finding Wrong
- [CHANGED] We Told Most of the Web to Enable Something It Cannot Enable
- [CHANGED] DANE Is Now Checked Where Anything Actually Enforces It
- [CHANGED] We Reported a Browser Default as a Missing Header

---

## v3.8.2 - September 5, 2026
**The Updater Stopped Refusing Installs It Had Always Updated**

- [FIXED] The Updater Told Panel Installs to Pull an Image They Do Not Have
- [CHANGED] Updates Stopped Installing Things a Running Copy Has No Use For
- [SECURITY] An Encrypted Database Backup Was Committed to the Repository
- [FIXED] Our Own Compose File Installed the Previous Release

---

## v3.8.1 - September 5, 2026
**A Scanned Page Can No Longer Stall the Server**

- [SECURITY] Making a Scan Private Did Not Revoke Its Share Link
- [SECURITY] Subdomain Discovery Was Sold as Paid and Guarded Only in the Browser
- [FIXED] Google Was Told Two Different Things About the Home Page
- [FIXED] The Boot Banner Named a Schema Version That Never Existed
- [SECURITY] Two Release Workflow Weaknesses, Found by Our Own Code Scanning
- [SECURITY] Nested HTML Could Exhaust Memory and Kill the Process
- [SECURITY] Two Detection Patterns Could Be Made to Run for Minutes
- [FIXED] The Performance Test Suite Now Includes the Shapes It Missed
- [FIXED] A Self-Host Following Our Own Setup Guide Could Never Log In
- [SECURITY] An Invitation Could Be Taken by Someone Who Never Owned the Address
- [SECURITY] An Authenticated Scan That Did Not Finish Showed as Clean
- [FIXED] Form Logins Opened Browser Sessions Nothing Was Paying For
- [FIXED] The Checks People Kept Marking Wrong
- [ADDED] Engine Feedback Shows What a Check Actually Fired On
- [ADDED] Findings Show Their Proof, and Triage Reaches Exports
- [FIXED] The Live Browser Viewer Was Showing the Wrong Shape
- [CHANGED] The Assistant Panel Rebuilt
- [FIXED] Admin Tables Stopped Bleeding Text Through Their Headers
- [CHANGED] Every Email Redrawn
- [FIXED] The Backup List Counted One Backup as Two
- [FIXED] A Backup That Could Not Be Read Was Blamed on Its Format
- [ADDED] Four Switches for When Something Is Going Wrong
- [FIXED] Four Ways to Run a Scan Notified Nobody
- [ADDED] Alerts That Say What Changed, Not Just How Many
- [SECURITY] Seven More Pages That Could Hold the Server Still
- [FIXED] The Speed Tests Now Measure the Whole Sweep, Not Just One Check

---

## v3.8.0 - September 3, 2026 **(highlights)**
**Self-Hosting Works, Scans Tell the Truth, and Nothing Runs Free**

- [FIXED] A Fresh Self-Host Starts on a Blank Postgres
- [FIXED] Your .env Actually Reaches the Container
- [FIXED] You Can Log In to a Self-Host Without Configuring Email First
- [SECURITY] CI Builds the Real Image, Boots It, and Waits for the Test Suite
- [ADDED] ARM64 Images, and a Latest Tag That Means the Latest Release
- [FIXED] Creating, Cloning and Upgrading a Database Stopped Skipping Tables
- [SECURITY] Backups and Encryption Keys Stopped Losing Data Quietly
- [FIXED] An Unfinished Scan Is Never Reported as Clean
- [SECURITY] Ten Checks Gave Up After the First Match on the Page
- [FIXED] Findings That Reported the Wrong Thing
- [SECURITY] A Hostile Page Can No Longer Stall the Scanner
- [SECURITY] More Internal Address Ranges Blocked, and Every Redirect Re-Checked
- [PERFORMANCE] Scans Send About Half the Requests They Used To
- [FIXED] Scans Stopped Failing and Hanging at the Edges
- [FIXED] Deep Scans Honour the Options You Picked
- [FIXED] Five Ways to Run Scans That Charged Nothing
- [FIXED] Billing Bugs That Downgraded the Wrong Account
- [ADDED] One Page for Every Credit Balance
- [CHANGED] The Pricing Page Says What You Get for the Money
- [SECURITY] Sign-In, Sessions and Two-Factor Hardened
- [SECURITY] Endpoints That Had No Rate Limit at All
- [SECURITY] Staff Permissions That Were Not Actually Enforced
- [SECURITY] A Private Scan No Longer Starts Public
- [FIXED] Shared Reports Unfurl, and the Preview Carries Your Own Branding
- [SECURITY] Webhook Secrets Are Encrypted, Rotatable, and Deliveries Are Visible
- [CHANGED] The Scan Verdict Now Leads the Report
- [FIXED] Sorting and Filtering a Report Is Instant and Survives the Back Button
- [FIXED] Scan History Tells You the Real Numbers
- [FIXED] A Failed Load No Longer Reads as an Empty Account
- [FIXED] Actions That Failed in Silence Now Say So
- [ADDED] You Can Scan Your Own Site Without an Account
- [FIXED] Team Scan Sharing Actually Works
- [FIXED] Support Tickets Read Like a Conversation on Both Sides
- [CHANGED] The Admin Panel Opens on a Health Check
- [FIXED] Sixteen Admin Panel Bugs
- [FIXED] Admin Settings That Saved and Then Did Nothing
- [FIXED] Light Mode Is Readable
- [FIXED] Keyboard Focus Is Visible and Skip Links Actually Move Focus
- [FIXED] Every Dialog Behaves Like a Dialog
- [FIXED] Nothing Scrolls Sideways on a Phone Any More
- [FIXED] Loading Screens Match the Page That Arrives
- [FIXED] One Navbar on Every Public Page, and Links That Go Where They Say
- [FIXED] Badges Now Show an A+ to F Grade
- [PERFORMANCE] Lists Stopped Loading Every Finding to Draw a Badge
- [PERFORMANCE] A Lot Less JavaScript on First Load
- [FIXED] The Changelog Page Stopped Downloading Every Release
- [FIXED] Email: One-Click Unsubscribe, Real Expiry Times, No Duplicates
- [FIXED] PDF and CSV Reports Render What You Actually Wrote
- [FIXED] The API Reference Documents the API That Exists
- [FIXED] Documentation Rewritten Where It Was Wrong
- [CHANGED] Documentation You Can Skim
- [FIXED] The Landing Page Says Who It Is For
- [FIXED] The Check Reference Got Search, Filters, and Titles That Do Not Collide
- [SECURITY] The Browser Extension Can Point at Your Own Instance
- [FIXED] The AI Assistant Answers From the Whole Document

---

## v3.7.2 - August 26, 2026
**The AI Assistant Stops Forgetting Loaded Context**

- [FIXED] The Assistant Keeps the Context You Load

---

## v3.7.1 - August 26, 2026
**History Overflow, Dashboard Layout, Discord Sign-In, Staff 2FA**

- [FIXED] Long URLs No Longer Overflow the History List
- [FIXED] Recent Scans Fills the Dashboard Card
- [FIXED] Admin Panel Shows Discord Sign-In Links
- [FIXED] Staff 2FA Enforcement Covers Every Admin Route

---

## v3.7.0 - August 26, 2026 **(highlights)**
**Support Tickets, Report Exports, Attack Surface, GitHub Scanner**

- [ADDED] In-App Support Tickets for Every Plan
- [ADDED] Pull Any Scan's Report Straight from the API
- [ADDED] Compliance Reports Add HIPAA and GDPR
- [ADDED] Attack Surface Portfolio
- [ADDED] Browse Every Public Host, Not Just Your Own
- [CHANGED] Deeper Tech-Stack Detection with Real Brand Icons
- [ADDED] File Findings to GitHub as an Issue
- [ADDED] Cookie Notice
- [FIXED] The Notification Bell Shows on Every Signed-In Page
- [CHANGED] Support Tickets Are a Contact Option, Not a Separate Panel
- [SECURITY] New Support Tickets Pass a Captcha
- [SECURITY] Dropped a Retired Live-Chat Vendor From the Security Policy
- [ADDED] Code of Conduct, Discussions, and a Wiki
- [PERFORMANCE] More of the Project Is Verified in CI
- [FIXED] Session and Device Rows Always Show a Real IP
- [ADDED] See a Usable IPv4 for IPv6 Sign-Ins
- [CHANGED] Redesigned the Sign-In and Account Screens
- [FIXED] Admin Panel Denies Non-Staff Instantly
- [ADDED] Create a Team With Invites, and Act on Invitations In-App
- [FIXED] Open Popovers Close When You Scroll, Everywhere
- [ADDED] Remediation Gets Due Dates and a Teammate Assignee
- [ADDED] Set Remediation on Many Findings at Once
- [ADDED] GitLab CI Scan Gate
- [ADDED] Machine-Readable OpenAPI Spec
- [ADDED] Scan From the Command Line
- [ADDED] Social Preview Link on Scan Results
- [ADDED] Import an API Spec to Find Scan Targets
- [ADDED] API Playground: Try Calls and Copy Them as Code
- [ADDED] Documentation Now Covers the Whole Product
- [FIXED] Unlimited Scan Tiers No Longer Lock Themselves Out
- [ADDED] Skip-to-Main-Content Link
- [CHANGED] Privacy Policy Accuracy Pass
- [SECURITY] Two-Factor Codes Can No Longer Be Replayed Within Their Window
- [SECURITY] Per-Account Login Lockout Against Distributed Brute-Force
- [FIXED] Concurrent-Scan and Crawl-Quota Races Closed
- [SECURITY] Active Probes Pinned Against DNS Rebinding
- [FIXED] Changing Your Email Sends a Verification Link Right Away
- [SECURITY] Credit Grants Verify the Amount Paid
- [FIXED] PDF Reports Stay Valid With Non-ASCII Content
- [SECURITY] Staff-Only Notices Stay Staff-Only
- [SECURITY] Stronger Password and Session Hygiene on Profile Changes
- [SECURITY] Safer Links Throughout the App
- [FIXED] AI Chat Conversation Saves Are Rate-Limited
- [FIXED] Readiness Check No Longer Leaks a Database Connection on a Slow Probe
- [FIXED] Landing-Page Contact Form Works Without a Captcha Configured
- [FIXED] GitHub-Review Credits Are Now Spendable on the Free Plan
- [FIXED] AI Chat No Longer Spends Your Purchased AI Credits
- [FIXED] Credit Purchases Can No Longer Be Lost to a Mid-Write Crash
- [FIXED] A Free GitHub Review That Produces Nothing Is Refunded
- [FIXED] Rejected Scans No Longer Count Against Your Daily Limit
- [SECURITY] Cross-Tenant Team Admin Tightened to Admins
- [CHANGED] Demo Page Rebuilt on the Real Result View
- [CHANGED] Regression Tests Around the Anti-SSRF Fetch Guard
- [FIXED] A Stuck Scan Can No Longer Crash the Server
- [SECURITY] Demo Subdomain Discovery Is Cache-Only
- [FIXED] Browserbase Credit Grants Made Crash-Safe Too
- [FIXED] API-Key Scans Count Against the Daily Scan Limit
- [SECURITY] Admins Can No Longer Act on Peer Admins
- [SECURITY] Tighter Gates on Cross-Tenant Admin Reads
- [FIXED] Blocked-Domain Deletion Can't Over-Match
- [FIXED] Disconnecting a Sign-In Method Is Now Race-Safe
- [FIXED] AI Chat Requests Are Size-Bounded
- [PERFORMANCE] Faster Email Two-Factor Verification

---

## v3.6.1 - August 22, 2026 **(highlights)**
**Billing Correctness, Discoverability, Mobile Live Viewer**

- [FIXED] Staff Plan Changes No Longer Open a Stripe Checkout
- [SECURITY] Refunds and Chargebacks Reverse One-Time Credits
- [FIXED] Admin MRR No Longer Overstates Annual Plans
- [FIXED] Stripe Webhook Registers Every Event It Handles
- [ADDED] Search and AI Answer Engines See the Full Capability Set
- [FIXED] Canonical URLs Always Point at the Production Domain
- [FIXED] Live Browser Viewer Works on Phones
- [ADDED] Scanner Warns Before Scanning a Page It Cannot Reach
- [FIXED] Extension: Onboarding, Keyboard Access, Instant First Paint (0.1.8)
- [FIXED] Background Worker Escalation Survives Restarts
- [FIXED] Admin Broadcasts Dedupe Recipients and Confirm Delivery

---

## v3.6.0 - August 21, 2026 **(highlights)**
**Security and Detection Hardening, Live Browser Redesign**

- [SECURITY] Closed a Daily Scan Quota Bypass
- [FIXED] API Scans No Longer Billed Twice
- [SECURITY] Sign-In Is Bound to the Browser That Started It
- [SECURITY] Team Roles Cannot Be Escalated Past Your Own
- [SECURITY] Scanner Hardened Against Pages Built to Hang It
- [FIXED] Detection Correctness: Cookies, SPF, DMARC, CSP, TLS, MTA-STS
- [ADDED] Live Browser Session Viewer, Rebuilt
- [ADDED] Open the Extension in a Full Tab
- [FIXED] Scan Duration Now Matches the Wait
- [SECURITY] Bulk API Scans Honor 'Private by Default'
- [FIXED] Account Deletion, Contact Form, Team Webhooks, Session Cleanup
- [FIXED] History View Polish

---

## v3.5.1 - August 20, 2026
**Updater Stale-File Cleanup, Build Warning Fix**

- [FIXED] Updater Now Removes Stale and Unneeded Files
- [FIXED] No More Tailwind Config Build Warning

---

## v3.5.0 - August 20, 2026 **(highlights)**
**Domain Verification, Live-Browser Metering, Quota Bypass Fixes**

- [ADDED] SSL/TLS Letter Grade
- [ADDED] Full DNS Records on Every Result
- [CHANGED] Subdomains Are Discovered Automatically
- [CHANGED] More Subdomain Discovery Sources
- [CHANGED] Deeper Crawls With Sitemap Discovery and Higher Page Limits
- [CHANGED] Active Probes Are Now Nine Separate Toggles
- [ADDED] Markdown Report Export
- [CHANGED] Every Email Redesigned
- [ADDED] Billing and Account Emails You Were Missing
- [SECURITY] Scan History Links Are No Longer Sequential
- [FIXED] Service Probes Now Report on Every Scan
- [CHANGED] Every Scan Option Explains Itself
- [FIXED] Database Backups in the Admin Panel
- [ADDED] A Fix Guide for Every Check
- [ADDED] Domain Ownership Verification
- [SECURITY] Three Active Probes Ran on Every Scan, Not Just When You Opted In
- [ADDED] Two New Active Probes: Command Injection & Open Redirect
- [ADDED] Live Dependency Scanning via OSV.dev
- [ADDED] Live-Browser Sessions Now Have an Account-Wide Concurrency Queue
- [ADDED] Live-Browser Minutes Are a Real, Metered Plan Limit
- [ADDED] Concurrent-Scan Capacity Limit
- [SECURITY] Periodic Domain Re-Verification
- [ADDED] Adaptive Confidence Scoring
- [FIXED] Domain Verification Crashed on Every Failed Attempt
- [FIXED] Bulk-Scan URL Limit Ignored Your Actual Plan
- [FIXED] A Rejected Scan Could Still Burn a Daily Quota Slot
- [SECURITY] Daily Scan Quota Was Bypassable via API Key, Unenforced on Crawls
- [FIXED] Account Deletion Was Completely Broken
- [CHANGED] Active Probing Reorganized Into Modules
- [ADDED] Multi-Source Threat Reputation on Every Scan
- [ADDED] Opt-In Page Screenshots
- [ADDED] Curated Open-Port Sweep
- [ADDED] Software Inventory With CVE Correlation
- [ADDED] Remediation Status That Survives Rescans
- [ADDED] Compliance Mapping Reports
- [ADDED] Authenticated Scanning and Crawling
- [ADDED] Refresh DNS, Ports, Subdomains and Screenshots on Demand
- [CHANGED] Every Result Surface Shows the Same Panels
- [FIXED] Mobile Fixes for Notifications and Screenshots
- [FIXED] Dashboard Recent Scans and Result Links
- [SECURITY] Screenshot Links Use the Opaque Scan Id
- [CHANGED] Uploaded Avatars Moved Into the Database
- [FIXED] Backups Encrypt by Default and Fail Loudly Without pg_dump
- [CHANGED] Engine Version 3.3.0

---

## v3.4.0 - August 16, 2026 **(highlights)**
**Team-Scoped Resources, Admin Security Hardening**

- [ADDED] Team-Scoped Scans, Webhooks & Schedules
- [ADDED] Formal Super-Admin Protection (god_mode)
- [FIXED] Admin Team Management Skipped 2FA Enforcement
- [SECURITY] Removed Bulk User Actions
- [FIXED] Admin Panel Showed a Generic Error When 2FA Was the Real Reason
- [FIXED] Super Admin's Role Displayed as "User" on the Edit Screen
- [ADDED] This App Now Redirects Plain HTTP to HTTPS Itself, Not Just the Proxy
- [FIXED] Scanner Options Panel Closed the Instant You Tried to Scroll It
- [FIXED] Impersonate User, Finished
- [FIXED] Confirm Dialogs and Action Buttons Could Show Success on a Rejected Action
- [FIXED] Copy Buttons Could Show "Copied" When Nothing Was Copied
- [FIXED] Subscription Checkout Could Show Success Before the Plan Actually Changed
- [FIXED] Mass-Email Preview Showed Escaped HTML Instead of the Real Formatting
- [FIXED] A Few Displayed Values Had Drifted From Their Own Source of Truth
- [FIXED] Checkout Pages Could Redirect to a Dead Route on a Network Blip
- [ADDED] Admin Password Resets Now Go Out By Email
- [ADDED] CVSS 3.1 Scoring on Every Finding
- [ADDED] Active Probing: SQL Injection & Template Injection
- [ADDED] GitHub Actions Scan Gate
- [ADDED] Extension: Live on the Chrome Web Store
- [ADDED] Site Notifications Support a Second Action Button
- [FIXED] Extension: Auto-Scan URL Filters Could Be Resized Away
- [ADDED] Try It Live on the API Reference
- [ADDED] AI Verification and Summaries Now Work With an API Key
- [FIXED] Detection Engine v3.2.1: False-Positive Hunt at Scale
- [FIXED] Any Hardcoded-Secret Finding Could Push a Scan to 10/10 Risk
- [FIXED] Marking a Finding False Positive Didn't Refresh the Risk Score On Screen
- [FIXED] Five of Our Own Pages Were Wrongly Gated Behind Login
- [CHANGED] Self-Updater No Longer Builds or Restarts For You
- [ADDED] Database Is Backed Up Automatically Before Every Migration
- [FIXED] Silent Background & Billing Failures Now Reach the Admin Panel
- [ADDED] Extension: Live on Firefox Add-ons
- [CHANGED] Email Logs: Simpler List, Real Preview

---

## v3.3.2 - August 13, 2026
**Badge List Deduping, Stray Focus Ring on Menus**

- [FIXED] Badge Page Listed the Same URL as Multiple Entries
- [FIXED] Stray Focus Ring Around the First Menu Item

---

## v3.3.1 - August 13, 2026
**Self-Updating Badges, False-Positive Risk Scoring**

- [ADDED] Self-Updating Embed Badge
- [FIXED] Marking a Finding False Positive Now Lowers the Risk Score
- [FIXED] AI Verification Timing Out on Large Scans
- [FIXED] Credit Card Pattern Check Flagged Published Test Card Numbers
- [FIXED] Hardcoded Credentials Checks Flagged Ordinary Frontend Code

---

## v3.3.0 - August 13, 2026 **(highlights)**
**Scanner Accuracy Overhaul, ~40 New Checks, One Trust Verdict Everywhere**

- [FIXED] Full Accuracy Audit Across Every Existing Check
- [ADDED] ~40 New Checks Across Auth, Headers, Supply Chain, and More
- [FIXED] One Trust Verdict, Computed Once, Shown Everywhere
- [SECURITY] Admins Can No Longer Reset a User's 2FA
- [ADDED] Admin Can See a User's Connected Discord, Google, and GitHub
- [FIXED] Fixed Landing, Login, and Signup Page Animations Running Instantly
- [CHANGED] Scan History Now Kept Forever, On Every Plan
- [ADDED] 52 More Settings Moved Into Admin Config

---

## v3.2.2 - August 12, 2026
**AI Chat and Verify Fixes, Focus Ring Cleanup, Self-Updater Port Fix**

- [FIXED] AI Verify Findings No Longer Cut Off Mid-Word
- [FIXED] Fixed AI Scan Summaries Failing With a 502
- [ADDED] AI Verify Now Pre-Fills "Mark This Result"
- [FIXED] AI Chat No Longer Swallows Unrecognized Commands
- [FIXED] Fixed a Two-Tone Focus Ring Left Over on Buttons and Links
- [FIXED] Self-Updater No Longer Wipes a Custom Start Port

---

## v3.2.1 - August 12, 2026
**Auto-Tag Quality Fixes, Severity Badge Colors, Admin Self-Actions**

- [FIXED] AI-Suggested Tags Could Read as Garbled Sentence Fragments
- [FIXED] AI-Suggested Tags Couldn't Be Dismissed
- [FIXED] Info-Only Scans No Longer Tagged Needs Hardening
- [FIXED] Every Severity Level Gets a Colored Badge Now
- [FIXED] Super Admin Can Modify Their Own Account
- [FIXED] Firefox Add-on Fixed for AMO's New Data-Collection Disclosure

---

## v3.2.0 - August 12, 2026
**Threat Reputation, Active Probing, Host & Share Management, Super Admin**

- [ADDED] Admin: Browse and Manage Hosts & Shares
- [ADDED] Super Admin Now Auto-Detected
- [CHANGED] Extension: A Quieter Reputation Card
- [FIXED] Fixed a Layout Bug That Could Hit Any Grid on Mobile
- [CHANGED] Modals No Longer Auto-Focus Anything
- [FIXED] Fixed a Cloudflare False Positive Blocking Authenticated Scans
- [FIXED] Scan History Now Shows Where a Redirect Actually Landed
- [ADDED] Docs: Browser Extension Page
- [FIXED] Fixed the Self-Updater Failing on npm ci
- [FIXED] AI Tag Suggestions Were Silently Failing to Save
- [FIXED] Generic Cloudflare/Vercel Server Header No Longer Flagged
- [FIXED] A Few More Production Header Findings Fixed
- [ADDED] AI Chat Knows More About VulnRadar Itself
- [FIXED] "Back to Scanner" Button Actually Works Now
- [FIXED] Fixed a False "Message Too Long" Error in AI Chat
- [CHANGED] Docs Section Headers No Longer Have Icons
- [ADDED] New Check Category: Threat Reputation
- [ADDED] New, Opt-In Check: Reflected XSS via Active Probing

---

## v3.1.1 - August 12, 2026
**GitHub Review Credits, Host Report Parity, a Duplicated Header Fixed**

- [ADDED] Buy More GitHub Review Credits
- [ADDED] Public Host Reports Get Auto-Tags Too
- [CHANGED] Host Report Header Matches the Shared Page
- [FIXED] Cross-Origin-Embedder-Policy Was Being Sent Twice on Every Response
- [FIXED] Robots.txt Sensitive-Path Check Could Double-Count the Same Path
- [FIXED] DKIM Check Only Knew 7 Generic Selector Names
- [FIXED] API Key Rotation Email Could Crash and Silently Fail to Send
- [FIXED] Admin Save Confirmation Snapped Back to the Form Right After Saving
- [FIXED] Admin System Refresh Button Had No Visible Feedback

---

## v3.1.0 - August 12, 2026 **(highlights)**
**In-App Self-Updater, Auto-Tagged Scans, and a Blue Rebrand**

- [ADDED] Admin > System Can Update VulnRadar From the App
- [CHANGED] AI Finding Verification Gets a Real Usage Quota
- [ADDED] Scans Get Tagged Automatically
- [ADDED] Admin > System > Error Logs
- [ADDED] Public Scans Directory
- [ADDED] Admin: Engine Feedback Dashboard
- [SECURITY] Public Scans, Sitemap, and robots.txt Were Silently Unreachable
- [CHANGED] Primary Color: Cyan to Blue
- [CHANGED] Mobile Pass Across the App
- [CHANGED] Light Mode, Less Stark
- [CHANGED] Changelog Redesigned
- [CHANGED] AI Chat: 500 to 2,000 Characters
- [CHANGED] Staff Accounts Get a Real Plan, Not Blanket Access
- [CHANGED] Modal Close Buttons Are Actually Visible Now
- [CHANGED] Share Modal Discloses the Public Directory
- [CHANGED] Terms Modal, Onboarding Tour, and Legal Pages Redesigned
- [FIXED] Scanner: Fewer False Positives From Framework Noise
- [FIXED] Social Previews No Longer Show Stale Metadata
- [FIXED] Extension: No Longer Renders Broken on a Raw File
- [FIXED] Extension: Scan This Link Shows Something's Happening
- [FIXED] Admin Password Re-Auth Actually Prompts Now
- [FIXED] Fixed a Contrast Issue From the Color Rebrand
- [FIXED] Admin Delete Account Actually Reports Success Now
- [FIXED] Auto-Tags: Two Bugs That Could Leave a Scan Untagged
- [FIXED] Admin Updater: No More Stuck "Running," No More Double-Runs
- [FIXED] Free GitHub Review Trial Couldn't Be Used Twice by Racing the Request
- [SECURITY] Error Logs Redact Secrets Before They Reach the Admin Viewer
- [FIXED] Rotating an API Key No Longer Resets Its Usage Count
- [FIXED] Extension: A Host You Just Scanned No Longer Shows as Unscanned on Refresh
- [FIXED] Focus Ring No Longer Bleeds Past Rounded Menus and Dropdowns
- [CHANGED] Shared Scan Page: Tags Moved Into the Header, Less Duplication

---

## v3.0.1 - August 11, 2026 **(highlights)**
**SSRF Fix, Admin App URL Finally Works, AI and Extension Fixes**

- [SECURITY] SSRF Gap Closed in Four Scanner Checks
- [FIXED] The App Now Actually Uses the URL You Set in Admin
- [FIXED] A Finding Could Silently Disappear From an Alert
- [FIXED] Bulk Scans Could Miscount Results on a Duplicate URL
- [FIXED] AI Summary No Longer Gets Cut Off
- [ADDED] Ask the AI Chat About a Summary
- [FIXED] Closing an AI Check Now Actually Cancels It
- [FIXED] Fixed a Broken Social Preview Image
- [FIXED] Extension: Notification Sound Actually Plays
- [ADDED] Extension: Service Probes Settings Are Reachable
- [ADDED] Extension: Shows Its Own Version and VulnRadar's
- [FIXED] Extension: Pointed at the Right Server
- [CHANGED] Docker Healthcheck Actually Checks the Database Now

---

## v3.0.0 - August 10, 2026 **(highlights)**
**Ephemeral Authenticated Scanning, Background Scan Jobs, Deep-Parse Detection**

- [SECURITY] Webhooks Are Now Signed and Logged
- [SECURITY] API Keys Can Be Scoped to Exactly What They're Allowed to Do
- [CHANGED] Critical/High Alerts Now Only Fire on Genuinely New Findings
- [FIXED] Every Admin Setting Is Now Actually Wired Up
- [ADDED] Extension: Snooze Site Alerts, Move the Popup
- [SECURITY] Authenticated Scanning Is Now Fully Ephemeral
- [ADDED] Real Browser Login, Honest About Bot Protection
- [CHANGED] authReport on Every Authenticated Scan Response
- [CHANGED] Scans Are Background Jobs With Real Per-Category Progress
- [ADDED] Cancel a Running Scan
- [ADDED] Scanner Engine: 43 New Checks That Actually Parse the Page
- [SECURITY] Sessions and API Keys Can Be Bound to Their Subnet
- [ADDED] Team Invites Land in the Notification Bell
- [CHANGED] Admin Settings Is a Real Registry-Driven UI Now
- [CHANGED] Browser Extension Rewrite: Chrome and Firefox
- [CHANGED] Database Schema: 5.0.0 Through 5.6.0
- [SECURITY] Super Admin: the First Account Can Never Be Modified From the Admin Panel
- [CHANGED] Simpler /dashboard: URL + Right-Side Service Probes
- [ADDED] Service Probes by Hostname, Not URL Scheme
- [ADDED] URL State for /dashboard (mode + probes + ports)
- [CHANGED] Detection Engine v3.0.0
- [ADDED] API: `probes` Field on /api/v3/scan
- [ADDED] Per-Family Check Toggle (12 Categories, Auto-Disable for HTTP)
- [CHANGED] API Moved to v3: v1 and v2 Removed
- [ADDED] Raw IPv4 Targets + Probe-Only Mode
- [ADDED] BrowserBase Live Browser Sessions (View Page)
- [CHANGED] Dashboard: Scanners + Probes Split + Compact Controls
- [FIXED] Dashboard No Longer Crashes on an In-Progress Scan
- [ADDED] Deep-Linkable Findings: ?finding=<id> Selects a Specific Result
- [FIXED] AI Chat Could No Longer Send at Exactly the Character Limit
- [SECURITY] Two IDOR Hardenings Moved Into the SQL Itself
- [FIXED] Admin Account-Delete Could Throw on Its Own FK Constraints
- [FIXED] ApiResponse.forbidden Was Dropping Its meta Argument
- [SECURITY] CodeQL Sweep: SSRF Probes, Duplicate HTML-Stripping, a Host-Substring Bug
- [ADDED] Signed Releases: Cosign, SBOM, SHA256SUMS
- [FIXED] A Stale security.txt Was Silently Shadowing the Real One
- [ADDED] Test Suite: 168 Files, 5,696 Tests
- [FIXED] Scanner Registry: Check-ID Collisions Now Resolve by Category, Not Load Order
- [CHANGED] Scanner Engine Rework: Real Evidence, Fix Code, and References on Every Check
- [SECURITY] Seven Internal Security Audits, 83 Findings Closed
- [ADDED] Site-Wide AI Chat Widget
- [ADDED] AI-Assisted Finding Verification
- [FIXED] Scan Results: Danger Score and Engine Confidence on the Verdict Card
- [CHANGED] Landing Page: Real Counts, Real Sample Finding
- [SECURITY] 2FA: Inline QR Code, Password Gate on Setup, Fails Closed Without Encryption
- [CHANGED] Auth Pages: Split-Panel Layout
- [CHANGED] Billing: Stripe Elements Instead of Embedded Checkout
- [FIXED] Webhook Plan-Change Fallback Could Never Resolve a Real Plan
- [ADDED] Admin: Bigger Stats Dashboard, On-Demand Cleanup Trigger
- [FIXED] Extension Follow-Ups: Bearer-Token Auth, CSRF Exemption, Firefox Fixes
- [FIXED] Signup Was Broken in Production (2.3.1/2.3.2): scrypt Memory Limit
- [PERFORMANCE] Password Hashing Moved Off the Event Loop
- [ADDED] SEO: Sitemap, Robots.txt, and Per-Page Metadata
- [FIXED] Periodic Cleanup Moved In-Process, Actually Runs Every 5 Minutes
- [PERFORMANCE] Health Check Now Actually Checks the Database
- [CHANGED] Dependency Maintenance: ~30 Dependabot Bumps, 8 Security Alerts Cleared

---

## v2.3.1 - June 23, 2026
**Tooling Hardening, Node 22 LTS, Schema Version Gate**

- [CHANGED] Scripts Restructured Into Version-Aware Framework
- [SECURITY] Schema Version Gate at App Startup
- [FIXED] Migration DDL Now Matches instrumentation.ts Exactly
- [CHANGED] Migration Always Runs, Even On Same Version
- [CHANGED] Node 22 LTS Is the New Minimum
- [CHANGED] 75 npm Packages Bumped to Latest Within Major
- [CHANGED] .npmrc Auto-Approves Native Postinstalls
- [FIXED] Detection Engine v2.4.0: False-Positive Overhaul
- [ADDED] Scanner Detection Engine: 311 → 709 Checks, 12 Categories
- [ADDED] 9 New Protocols: SSH, SFTP, SMTP, SMTPS, IMAP, IMAPS, POP3, POP3S, MongoDB
- [CHANGED] Scanner Categories UX: New Icons + Total Count Bumped
- [SECURITY] stripe/setup-products: Now Requires Admin Session
- [SECURITY] scan/discover SSRF Closed (batchHttpCheck)
- [SECURITY] Discord OAuth Callback: No More PII in URL
- [SECURITY] lib/database/db-utils: SQLi in getUserById/updateUser/batchDelete/batchUpdate Closed
- [SECURITY] safeFetch: Non-Canonical IPv6 Bypass Closed
- [SECURITY] Discord OAuth State: Bound to userId, TTL 5min → 60s
- [SECURITY] Email 2FA Code Consumption: TOCTOU Closed
- [SECURITY] Login: Open-Redirect via ?redirect= Closed
- [FIXED] Stripe Webhook: Idempotent on Retries
- [SECURITY] Admin Notifications: action_url Scheme-Validated
- [SECURITY] Mass Email Preview: HTML Injection Closed
- [SECURITY] env.ts: Stricter Validation at Startup
- [PERFORMANCE] DB Pool: statement_timeout + query_timeout + application_name
- [CHANGED] Dockerfile: Node 20 → Node 22
- [CHANGED] Removed Unused bcrypt, Pinned Caret Deps
- [SECURITY] Database Cleanup: Single Transaction, Always-Released Client
- [ADDED] Test Count: 39 → 65

---

## v2.3.0 - June 20, 2026 **(highlights)**
**Comprehensive Security Patch & Quality Update**

- [SECURITY] Database SSL Now Enforces Certificate Validation
- [FIXED] Fixed: Resend-Verification Token Hashing Regression
- [FIXED] Fixed: 'Log Out All Sessions' Cleared the Wrong Cookie
- [SECURITY] Removed All Hardcoded Fallback Secrets
- [SECURITY] Zod-Validated Environment at Startup
- [SECURITY] IP Spoofing Fix (TRUSTED_PROXY_CIDR)
- [SECURITY] Avatar Upload Hardening (XSS Prevention)
- [SECURITY] Backup Codes Bumped to 80 Bits (NIST 800-63B)
- [SECURITY] Stripe Webhook No Longer Logs Customer Email
- [CHANGED] Icon-Only Buttons Get aria-label
- [CHANGED] Form Labels Now Bound to Inputs
- [CHANGED] ConfirmDialog Migrated to Radix AlertDialog
- [ADDED] Per-Route Error Boundaries + Loading States
- [SECURITY] Typecheck and npm audit Now Block Merges
- [CHANGED] SECURITY.md Updated to v2.4.x
- [ADDED] Test Infrastructure: vitest + 39 Tests
- [SECURITY] API Key Validation is Now O(1)
- [SECURITY] Stronger Password Hashing
- [SECURITY] Signed Discord OAuth State
- [SECURITY] Strong Device Trust Cookies
- [SECURITY] Re-authentication for Sensitive Changes
- [SECURITY] 2FA Rate Limit + Timing-Safe Compare
- [SECURITY] SSRF Re-Validation
- [SECURITY] Minimal Staff Endpoint
- [SECURITY] Email & Reset Tokens Hashed at Rest
- [SECURITY] No Email Bodies in Logs
- [SECURITY] Tightened Content Security Policy
- [SECURITY] 1 MiB Request Body Cap
- [SECURITY] Per-Email Forgot-Password Rate Limit
- [SECURITY] Data Exports Never Cached
- [FIXED] Correct Rate-Limit Headers
- [CHANGED] Stripe Lazy Accessor
- [CHANGED] Single Source of Truth for Constants
- [CHANGED] Plans & Products Consolidated
- [CHANGED] Admin Role Helpers Consolidated
- [CHANGED] Notifications Source of Truth
- [CHANGED] SSRF Helpers Consolidated
- [CHANGED] SCAN_PROTOCOLS Moved to Protocols Module
- [CHANGED] Client API Helpers Promoted

---

## v2.2.3 - April 9, 2026 **(highlights)**
**HTTPS Scanning Fix & Security Stabilization**

- [FIXED] HTTPS Scanning Fix
- [SECURITY] Protocol-Specific IP Handling
- [CHANGED] Billing Verification & Configuration
- [CHANGED] Middleware Stability
- [CHANGED] Code Quality Improvements

---

## v2.2.2 - April 7, 2026
**Security Hardening & Code Quality Improvements**

- [SECURITY] SSRF Vulnerability Fixes
- [SECURITY] Enhanced DNS Validation
- [ADDED] Fetch Timeout & Abort Control
- [SECURITY] Incomplete String Escaping Fix
- [FIXED] API Key Rate Limiting Fix
- [CHANGED] Code Quality Improvements
- [CHANGED] Error Logging Enhancement
- [CHANGED] Dependency Updates

---

## v2.2.1 - April 5, 2026
**Broadcast Messaging Hotfix**

- [FIXED] Broadcast Query Fix

---

## v2.2.0 - March 31, 2026 **(highlights)**
**Backend Optimization, API Enhancements & Security Hardening**

- [PERFORMANCE] Backend Performance Optimization
- [CHANGED] API Enhancements
- [CHANGED] UI/UX Improvements
- [SECURITY] SSRF Vulnerability Patches
- [SECURITY] Enhanced Password Hashing
- [SECURITY] Input Validation & Sanitization
- [SECURITY] Additional Security Fixes

---

## v2.1.2 - March 27, 2026
**Admin Panel UX Improvements, Gift Subscriptions & Support Role Fixes**

- [ADDED] Gift Subscription System
- [FIXED] Plan Name Formatting
- [FIXED] Support Role Badge Color
- [FIXED] Modal Z-Index Fixes
- [FIXED] Notifications Manager Modal Fix
- [ADDED] Premium Badge Auto-Award
- [ADDED] Update Plan/Name/Email API
- [CHANGED] Removed Disable Button from User List
- [CHANGED] All Actions Use Confirmation Modal

---

## v2.1.1 - March 23, 2026 **(highlights)**
**Profile UI Redesign, Email Notifications for Scans & API Key Security Enhancement**

- [CHANGED] Complete Profile/Settings Redesign
- [CHANGED] Sidebar Navigation Overhaul
- [CHANGED] Standardized Icon Styling
- [FIXED] Notification Card Spacing Fix
- [CHANGED] Removed Unnecessary Product Section
- [ADDED] Email Notifications for Scan Completion
- [ADDED] Critical Findings Alert Emails
- [ADDED] Scheduled Scan Email Templates
- [SECURITY] API Key Rotation Security Enhancement
- [FIXED] Scan Notification Key Mapping Fix
- [CHANGED] Profile Header Simplification
- [FIXED] Import Fix for CheckCircle2

---

## v2.1.0 - March 21, 2026 **(highlights)**
**Complete UI/UX Redesign, Support Actions System & Admin Dashboard Overhaul**

- [CHANGED] Complete UI/UX Redesign
- [CHANGED] Dashboard Component Revamp
- [CHANGED] History Page Modernization
- [CHANGED] Scan Results Pages Update
- [CHANGED] Compare Page Redesign
- [CHANGED] Shared & Shares Pages Revamp
- [CHANGED] Teams Page Complete Redesign
- [CHANGED] Badge Page Modernization
- [CHANGED] Profile Pages Restructure
- [CHANGED] Admin Panel Complete Overhaul
- [ADDED] Support Actions System
- [ADDED] Support Action Email Notifications
- [FIXED] Staff Role Unlimited Access Fix
- [FIXED] Severity Sorting Fix
- [CHANGED] Consistent Token Loading
- [CHANGED] Form & Modal Improvements
- [FIXED] Discord Device Trust Fix
- [CHANGED] Request Body Parsing Enhancement

---

## v2.0.5 - March 17, 2026 **(highlights)**
**API Rate Limiting Complete & Enhanced Legal Documentation**

- [ADDED] Complete API Rate Limiting
- [ADDED] API Usage Tracking
- [CHANGED] Dynamic Daily Limit per API Key
- [FIXED] Source Tracking Fix for Crawl/Bulk
- [ADDED] DELETE Handler for History
- [SECURITY] Terms Acceptance Enforcement on API
- [ADDED] Comprehensive History API Rate Limiting
- [CHANGED] Rate Limit Exemption for Discovery
- [CHANGED] Enhanced Accessibility Documentation
- [CHANGED] Improved Donate Page

---

## v2.0.4 - March 16, 2026 **(highlights)**
**Comprehensive Legal Overhaul & API Route Authentication Fix**

- [CHANGED] Legal Documents Overhaul
- [ADDED] CCPA/CPRA & State Privacy Compliance
- [ADDED] Terms Re-Acceptance System
- [ADDED] New Legal Pages
- [FIXED] API Route Authentication Fix
- [ADDED] Data Breach Notification Policy
- [ADDED] Contact Form Privacy Notice
- [ADDED] Enhanced Privacy Policy
- [ADDED] Security Tool Disclaimers
- [ADDED] Mass Scanning Prevention
- [FIXED] Public Legal Pages Accessibility
- [CHANGED] Footer Legal Links Reorganization
- [CHANGED] Accessibility Improvements
- [FIXED] Layout JSON Parse Fix

---

## v2.0.3 - March 15, 2026
**310+ Security Checks, Config System Overhaul & UI Improvements**

- [ADDED] 310+ Security Checks
- [CHANGED] Config System Overhaul
- [CHANGED] Updated Documentation
- [FIXED] Modal & Toast Scrolling
- [FIXED] Bulk Scan Helper Text

---

## v2.0.2 - March 14, 2026 **(highlights)**
**Badge page 500 error fixed**

- Bug Fix

---

## v2.0.1 - March 14, 2026
**Detection Engine v2.0.1, Subdomain Caching & Share Modal**

- [CHANGED] Detection Engine v2.0.1
- [ADDED] Subdomain Discovery Caching
- [ADDED] Custom Share Modal
- [CHANGED] Admin Notifications UI Overhaul
- [ADDED] Admin User Notes
- [CHANGED] Dynamic Version System
- [FIXED] Bug Fixes

---

## v2.0.0 - March 13, 2026
**Stripe Billing, Discord Integration, Admin Notifications & Design System Overhaul**

- [ADDED] Stripe Billing Integration
- [ADDED] Discord Account Linking
- [ADDED] Admin Notification System
- [CHANGED] Design System Overhaul
- [CHANGED] API v2 Migration
- [ADDED] Enhanced Database Schema
- [ADDED] Subscription-Gated Scanning
- [ADDED] Admin Notifications Manager
- [ADDED] Multi-Type Notification Display
- [ADDED] Discord Profile Modal
- [ADDED] Billing Dashboard
- [ADDED] Stripe Webhook Automation
- [ADDED] Staff Heartbeat System
- [ADDED] Notification Audience Targeting
- [ADDED] Scheduled Notifications
- [ADDED] Unique Cookie-Based Dismiss

---

## v1.9.5-patch.1 - March 9, 2026
**API v1 routes fixed**

- [FIXED] Middleware Routing Fix

---

## v1.9.5 - March 8, 2026
**API v1 Versioning, Developer SDK Support & Finding Types Endpoint**

- [CHANGED] API v1 Versioning
- [ADDED] New Finding Types Endpoint
- [ADDED] Developer Documentation
- [CHANGED] Updated API Documentation
- [CHANGED] Scanner Engine v2.0.0

---

## v1.9.4-patch.1 - February 28, 2026
**API Key Encryption Fix, Stronger Key Entropy & Validation Overhaul**

- [SECURITY] Fixed Encrypted Key Validation
- [SECURITY] Increased API Key Entropy
- [SECURITY] Longer Deprecated Placeholders
- [CHANGED] Decrypt-and-Compare Validation
- [CHANGED] Zero Breaking Changes

---

## v1.9.4 - February 27, 2026
**UI Consistency, Docker Build-Time Vars, Discord Giveaway & Encryption-First API Keys**

- [FIXED] Unified Landing & Dashboard Fonts
- [FIXED] Docker Build-Time Environment Variable Support
- [ADDED] Discord Giveaway Notification
- [SECURITY] Encryption-First API Key Storage
- [CHANGED] Hash-Based Fallback & Conditional Lookup

---

## v1.9.3 - February 25, 2026
**Admin Version Monitoring & Enhanced Admin Controls**

- [ADDED] Automatic Admin Version Monitoring
- [ADDED] Intelligent Notification Frequency
- [ADDED] Extended Admin Management Options
- [SECURITY] Enhanced Admin Page Security

---

## Earlier releases: one line each

- **v1.9.2** (February 24, 2026) Security Hardening, GDPR Compliance & Docker Production Overhaul: 6 changes (2 security, 2 added, 2 changed)
- **v1.9.1** (February 23, 2026) ToS Modal & Header Fixes: 2 changes (1 changed, 1 fixed)
- **v1.9.0** (February 23, 2026) Auth-Aware Public Pages, Codebase Refactor & Performance: 9 changes (7 changed, 1 added, 1 performance)
- **v1.8.0** (February 21, 2026) Email 2FA, Expanded Notifications & 55+ New Security Checks: 9 changes (4 added, 2 fixed, 2 changed, 1 performance)
- **v1.7.4** (February 20, 2026) Docker Production Ready, Mobile UX Overhaul & Error Pages: 6 changes (3 added, 2 changed, 1 fixed)
- **v1.7.3** (February 19, 2026) Unified Footer, Contact Upgrades & Error Pages: 5 changes (3 added, 2 changed)
- **v1.7.2** (February 19, 2026) Self-Hosted Schema & Stability Fixes: 5 changes (5 fixed)
- **v1.7.1** (February 19, 2026) Migration Tool Improvements & Documentation Overhaul: 7 changes (3 added, 2 changed, 2 fixed)
- **v1.7.0** (February 18, 2026) Deep Crawl URL Selector, IP Rate-Limited Demo & Auto Scan Notes: 9 changes (4 changed, 3 added, 1 fixed, 1 security)
- **v1.6.8** (February 17, 2026) Metadata & Social Preview Fixes: 3 changes (3 fixed)
- **v1.6.7** (February 16, 2026) Scan Notes Visibility & Team Collaboration: 4 changes (2 added, 2 changed)
- **v1.6.6** (February 16, 2026) Subdomain Discovery Depth & Deep Scan Prefix: 2 changes (2 changed)
- **v1.6.5** (February 16, 2026) Scan Depth & Performance Improvements: 3 changes (2 changed, 1 performance)
- **v1.6.4** (February 16, 2026) Subdomain Discovery & Real-Time Progress: 3 changes (2 added, 1 changed)
- **v1.6.3** (February 16, 2026) Scanner Category Visualization: 2 changes (2 added)
- **v1.6.2** (February 15, 2026) Expanded Security Coverage: 2 changes (1 added, 1 changed)
- **v1.6.1** (February 15, 2026) Export & Sharing Enhancements: 2 changes (1 added, 1 changed)
- **v1.6.0** (February 15, 2026) Deep Crawl Scanning: 3 changes (3 added)
- **v1.5.0** (February 14, 2026) Scheduled Scanning & Bulk Operations: 3 changes (3 added)
- **v1.4.0** (February 14, 2026) Team Collaboration: 3 changes (3 added)
- **v1.3.0** (February 11, 2026) API Access & Webhooks: 3 changes (3 added)
- **v1.2.0** (February 10, 2026) Comparison & History: 3 changes (3 added)
- **v1.1.2** (February 10, 2026) Safety Rating Indicator: 2 changes (2 added)
- **v1.1.1** (February 10, 2026) Metadata & Branding Polish: 3 changes (2 changed, 1 security)
- **v1.1.0** (February 10, 2026) Contact System & UI Enhancements: 8 changes (4 added, 2 changed, 1 security, 1 performance)
- **v1.0.0** (February 9, 2026) First Release: 14 changes (14 added)

---

## Quick reference

- **Total releases:** 78
- **Total changes documented:** 879
- **Latest:** v3.9.7 (December 23, 2026) - Email Links and Ticket Alerts Stay on Your Instance
- **Earliest:** v1.0.0 (February 9, 2026) - First Release
