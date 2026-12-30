# VulnRadar Legal Pages: AI Knowledge

_Auto-compiled from `app/legal/*/page.tsx`._

This file is consumed by the AI assistant at runtime (through its
search_knowledge tool) so the assistant can answer questions about
data retention, account access, acceptable use, and liability using
the actual current policy text, not a guess. Edit the source pages;
this file regenerates on `npm run build` and `npm run dev`.

IMPORTANT for the assistant: this is informational context, not legal
advice. Quote or summarize what these pages say; never speculate
beyond what's written here, and tell the user to read the actual page
or contact support for anything this file doesn't cover.

---

## Terms of Service
Route: /legal/terms
Last updated: 2026-08-14

### 1. Description of Service
VulnRadar is a web-based vulnerability scanning tool that analyzes
websites for security misconfigurations, missing security headers,
exposed secrets, and other potential vulnerabilities. Beyond passive
checks (reading response headers, page content, and configuration),
some checks actively probe the target with test payloads (for example,
to detect SQL injection or server-side template injection) to confirm
a finding. The Service provides automated security assessments,
detailed findings with severity ratings, and remediation guidance.

Security Tool Disclaimer:
Scan results provided by VulnRadar are informational only and may
contain false positives or false negatives. The Service does not
guarantee the detection of all vulnerabilities or security issues.

Service Availability Disclaimer:

We do not guarantee that the Service will be uninterrupted, secure, or
error-free.

### 2. Eligibility
You must be at least 13 years of age to use this Service. If you are
between 13 and 18 years of age, you may only use the Service with the
consent and supervision of a parent or legal guardian who agrees to be
bound by these Terms on your behalf.

Parents and guardians: If
you permit a minor to use the Service, you are responsible for their
activity and agree to supervise their use.

### 3. Account Responsibilities
- You are responsible for maintaining the confidentiality of your account credentials, API keys, and 2FA backup recovery codes.
- You are responsible for all activity that occurs under your account.
- You agree to notify us immediately of any unauthorized use of your account.
- We reserve the right to suspend or terminate accounts that violate these Terms.

### 4. Authorized Use Only
You may only scan websites that you own or have explicit written
authorization to test.

Unauthorized scanning of third-party websites may violate laws
including the Computer Fraud and Abuse Act (CFAA).

By using VulnRadar, you represent and warrant that:

- You have permission from the owner or operator of every target you submit to scan it.
- You are using the Service for legitimate security research, testing, or educational purposes only.
- You will not use the Service to discover vulnerabilities for exploitation or malicious activity.
- You will comply with all applicable laws and regulations.

Permission to scan is your responsibility, not ours.

You alone are responsible for having permission from the owner or
operator of every target you submit, whether you submit it through the
website, the API, the browser extension or the CLI, and for every
target submitted with your account or your API keys. Nothing
VulnRadar does gives you that permission: a scan that is allowed to
run, a target that is not blocked, or a verified domain does not mean
you are allowed to scan it. If you scan something you were not allowed
to, you bear the liability for it, not VulnRadar, and you indemnify
VulnRadar against any claim that results, as set out in Section 9.
The

Acceptable Use Policy

says the same.

### 5. Prohibited Activities
You agree NOT to:

- Scan any website without authorization from its owner.
- Use the Service to perform denial-of-service attacks or any form of disruption.
- Attempt to bypass rate limits, authentication, or any security measures of the Service.
- Use the Service for any unlawful, harmful, or malicious purposes.
- Redistribute, resell, or sublicense access to the API.
- Reverse-engineer, decompile, or disassemble any part of the Service.

### 6. API Usage
Access to the VulnRadar API is subject to rate limits and a cap on
how many API keys you may have at once, both based on your
subscription plan. We reserve the right to modify rate limits at any
time. Abuse of the API may result in immediate suspension.

Technical reference: current limits are documented on the
Rate Limits page,
and the endpoints themselves on the
API Reference.

### 7. Data Retention &amp; Deletion
Scan history is kept until you delete it or delete your account,
unless a retention period is set for your plan. That period is an
administrator setting, and where one is set, a cleanup job deletes
scans older than it. API usage logs are retained for 90
days. Data export requests are retained for 60 days.
You may delete your account and all associated data at any time from
your profile page; see the

Privacy Policy's Data Retention section

for the full list of retention windows. What we keep after you delete
your account, and why, is in

section 13 of the Privacy Policy

.

Data Deletion Rights: We reserve the right to delete
any scan data, user account data, or other information associated with
your account at any time and for any reason, including (but not
limited to) policy violations, security concerns, content moderation,
or routine maintenance. Such deletion may be performed without prior
notice and without liability.

You agree that [[OPERATOR.legalParty]] is under no obligation to retain,
restore, or provide backup copies of deleted data. We are not
responsible for any loss or damages resulting from data deletion.

### 8. Limitation of Liability
THE SERVICE IS PROVIDED "AS IS" AND "AS AVAILABLE"
WITHOUT WARRANTIES OF ANY KIND, EITHER EXPRESS OR IMPLIED.

[[OPERATOR.legalPartyAtStart]] shall not be liable for any direct,
indirect, incidental, special, consequential, or exemplary damages
resulting from your use of the Service, including damages from
unauthorized scanning, legal consequences from misuse, or false
positives/negatives in scan results.

TO THE MAXIMUM EXTENT PERMITTED BY LAW, OUR TOTAL LIABILITY SHALL NOT
EXCEED THE GREATER OF (A) THE AMOUNT YOU PAID US IN THE TWELVE (12)
MONTHS PRECEDING THE CLAIM, OR (B) $100 USD.

### 9. Indemnification
You agree to indemnify, defend, and hold harmless
[[OPERATOR.legalParty]] and its operators from any claims, damages, or
expenses arising from your use of the Service or violation of these
Terms.

That specifically includes any claim, demand, investigation or legal
action, whether by the owner or operator of a target or by a
government or law enforcement body, that arises from a scan of a
target you did not have permission to scan, run with your account or
your API keys through the website, the API, the browser extension or
the CLI. You will cover the costs VulnRadar incurs as a result,
including reasonable legal fees.

### 10. Termination
We reserve the right to suspend or terminate your access at any time
for violation of these Terms. Upon termination, your right to use the
Service ceases immediately. You may delete your account at any time.

### 11. Governing Law
[[TERMS_GOVERNING_LAW]]

These Terms are written in English. The site offers other languages so
that more people can understand what they are agreeing to, and any
translation of these Terms is provided for that purpose only. The
English version is the binding one: if a translated version and the
English version differ, or a translation is ambiguous, the English
version governs and is what any legal action is decided on.

### 12. Dispute Resolution
PLEASE READ THIS SECTION CAREFULLY. IT AFFECTS YOUR LEGAL RIGHTS.

You and [[OPERATOR.legalParty]] agree that any dispute will be resolved
through binding arbitration, rather than in court, except for claims
in small claims court. Before initiating arbitration, contact us
through the legal contact listed on this page to attempt informal resolution.

### 13. Class Action Waiver
YOU AND [[OPERATOR.legalParty.toUpperCase()]] AGREE THAT EACH MAY BRING
CLAIMS ONLY IN YOUR INDIVIDUAL CAPACITY AND NOT AS A PLAINTIFF OR
CLASS MEMBER IN ANY CLASS OR REPRESENTATIVE PROCEEDING.

### 14. Changes to Terms
We may update these Terms at any time. When we make material changes,
we will notify you by displaying a prominent notice within the Service
or by email. Continued use constitutes acceptance of the revised
Terms.

### 15. Contact
For questions about these Terms, please contact us through the legal contact listed on this page.

Related policies: the
Refund Policy,
Support Terms and
the DMCA Policy.

## Privacy Policy
Route: /legal/privacy
Last updated: 2026-08-14

### 1. Information We Collect
Account Information

- Name: provided at registration.
- Email address: used for account identification
and login.
- Password: stored as a salted, cryptographically
hashed value using scrypt.
- Two-factor authentication data: if enabled, your
TOTP secret, encrypted, and your backup recovery codes, hashed the
same way as your password (one-way, so we cannot recover a lost
backup code any more than we can recover a lost password).
- Google sign-in profile: version 4.0 removed
Google sign-in and deleted the Google ID, email address, name and
photo address it had stored.

Usage Data

- Scan history: URLs you scan, scan results, and
timestamps. If you assign a scan (or an API key, webhook, or
scheduled scan) to a team, co-members of that team whose role
grants read access can view it, and co-members whose role grants
write access can modify or delete it. Each team's
Members page shows exactly
what each role can do.
- API usage: timestamps of API requests made with
your API keys.
- Session data: session tokens stored as HTTP-only
cookies.
- IP address and browser user agent: recorded
against each sign-in session (so you can see and revoke your own
sessions from

Profile > Security

), against a device you mark as trusted, and against a security
alert or an administrative action when one is raised. They are not
used to profile you or build an advertising audience.
- AI chat messages: if you use the AI assistant,
your messages and its replies are stored so the conversation can
continue across page loads. The assistant can look up your own
account to answer you: your recent scans and their findings, your
plan and today's scan quota, your scan totals, the name,
prefix and state of your API keys (never the key itself), and your
verified domains. It does not look up anyone else's account,
and it does not do it while a staff member is signed in as you.
For each reply we also keep a record of which tools it called, how
long each took and how it ended, not what they returned. That
record is deleted with the conversation (see Section 6) and is in
your data export.

Data We Do NOT Collect

- We do not use analytics, tracking pixels, or third-party advertising cookies.
- We do not sell, rent, or share your personal information for marketing purposes.
- We do not collect data about websites you scan beyond what is
necessary for the scan report. Producing that report does send the
URL or hostname you scanned to the threat-intelligence and
vulnerability-database services listed in Section 4, and the
optional live browser viewer and browser-based authenticated login
route that one scan through a third-party remote-browser provider.
Nothing beyond the scan itself is shared.
- Login credentials you provide for an authenticated scan are used
only in memory for that single scan and are never written to our
database or logs.

### 2. Browser Extension
The VulnRadar browser extension (Chrome and Firefox) connects to your
{" " + APP_NAME} account using an API key you generate and paste into
the extension's Options page. It talks to the VulnRadar website only (or to
the instance a self-hosted build points at) and sends nothing to any
other origin. It has no analytics, telemetry or third-party scripts,
and it does not run in private windows.

Nothing about a page is sent until you agree, once, to the scanning
rules: only scan sites you own or have permission to test, the
responsibility is yours, and you accept these policies. Your agreement
(its version and time) is stored on your device and not sent to us.

What the extension sends to our servers

- Your API key, as a Bearer token, to authenticate
you. Besides that, the extension checks your key and account when
the browser starts and whenever its popup or Options page opens,
asks for the site's version, fetches your scan history,
follows a running scan and downloads a report you export. None of
those sends a page address.
- The address of a page you scan yourself (the
popup, a rescan, the right-click "Scan this link" menu
item, or the on-page card's "Scan this site"
button), without the part after # and without any
user name and password in it. The scan is saved to your account
history like any other scan.
- Site Alerts (on by default): for each public page
you open, at most once every 45 seconds per site, its hostname and
its address
without the query string or the part after #. A
path with a secret in it (a long token, a UUID or a JWT as one
segment, as in a password-reset or sign-in link) is cut to the
site's root. The lookup only reads existing scans: it does
not start a scan and we do not store the address. The site name
and the address without its query string are kept on your device
for a short time so the card can come back.
- Auto-scan (off by default): the page address
without the part after #. It skips the major search
engines (so searches you make there are not sent), the local names
listed below, and any address with a token, code, key, secret,
signature, OTP, reset or session in its query string or a secret
in its path. It never runs active probing or the port sweep, and
it runs at most once per site per cooldown (6 hours unless you
change it).

Site Alerts and auto-scan never send anything for localhost, an IP
address, or a name ending in .localhost,
.local, .internal, .lan,
.test or .home.arpa, or with no dot at all.
Another internal name with a dot, such as wiki.company.com, is treated
like any public site, so mute it from its card or turn Site Alerts off
if you do not want it looked up. Turning off both Site Alerts switches
stops those lookups everywhere.

Every scan the extension starts is sent as private, so its findings
are not published on the site's public page, whatever your
account's default is. The extension cannot publish a scan; you do
that on the website.

Data categories the extension declares to Firefox

Firefox asks every extension to declare what kinds of data it
collects. Ours declares four, and they are the same four described
above, in plain words:

- Browsing activity: the pages Site Alerts looks up
and auto-scan scans.
- Authentication information: your API key.
- Website content: the links you right-click to
scan.
- Search terms: the address of a search results
page, when you scan one yourself. Site Alerts drops the query
string and auto-scan skips the major search engines, so neither
sends your searches.

What the extension does NOT do

- It does not read, copy, or send the content of the pages you visit (text, images, forms, or scripts), or their titles, or your cookies.
- It checks, on your device only, whether a page has a cookie that looks like a sign-in, so the scan prompt can mention that a signed-in page may look different to the scanner. That check is never sent anywhere.
- It does not monitor clicks, keystrokes, mouse movement, or scrolling on any page.
- It does not run any code it fetches at runtime; everything it executes ships inside the extension package you installed from the Chrome Web Store or Firefox Add-ons.

What is stored on your device

The extension keeps the following in the browser's own extension
storage (

browser.storage.local

), on your device only, not synced across devices and not encrypted:
your API key with your account email, name, user id, plan, role,
two-factor state and avatar address; your settings, including allow
and block lists, muted and snoozed sites; your agreement to the
scanning rules; your recent scan history and last results (addresses
and findings), and a scan in progress; rate-limit figures and
auto-scan times; and the sites Site Alerts looked up, with their
cached results.

Options, Privacy, "Clear cache" removes all of it. Signing
out removes the key, your account details and the scan data, and keeps
your settings. Uninstalling the extension deletes everything. None of
this touches the account or scan history stored on our servers,
covered under Section 1 above and deleted the same way whether or not
you ever installed the extension.

This describes version 0.3.0 and later. Earlier versions filter less:
Site Alerts can send a page path as it is, even when it holds a token,
a scan you start yourself sends the whole address including the part
after # and any user name and password, and the oldest
versions also look up pages in private windows and on local addresses.
Update the extension from its store to get the behaviour described
here.

### 3. How We Use Your Information
- To provide, maintain, and improve the Service.
- To authenticate your identity and manage your sessions.
- To enforce our Terms of Service and prevent abuse.
- To respond to data export requests when you initiate them.
- To send transactional emails (password resets, account notifications, team invitations).
- To improve the AI assistant: when you use
VulnRadar's own AI (not a provider key you connected
yourself), staff may review conversation transcripts and use them
to fix bad responses, tune the assistant's prompts, and,
where we do so, to train or fine-tune the underlying AI models.
The chat assistant always runs on the key the operator configured,
never on a provider account you connected. Your own connected
provider account (Profile > AI settings) is used only for scan
verification, scan summaries and repo code review: those requests
go directly to the provider you chose and are not reviewed or used
by us.
- To provide account support: an admin responding
to a support request can temporarily sign in as your account
(impersonation) to reproduce or fix the issue you reported. This
requires the admin's own password, is logged to the admin
audit trail, ends automatically after one hour, and shows a
persistent on-screen banner in your account for as long as it is
active.

Benchmarks and reminders:
the comparison on a scan result ("lower risk than most sites
scanned here") is worked out from danger scores alone, one per
site, across every account. It is not shown at all until at least
{BENCHMARK_MIN_HOSTS} sites count, and it never names, counts or links
any other site. We send at most one reminder to watch a site, ever,
and one note after each long absence. You can switch them off under
Notifications or from the link in the email.

### 4. Third-Party Service Providers
We may share your information with service providers who help us
operate the Service. These providers only have access to your data as
necessary to perform their functions:

- Payment Processing (Stripe): If you subscribe to
a paid plan, Stripe processes your payment. We do not store credit
card numbers. When you subscribe, start a trial or buy credits, we
collect your billing name and address through our payment
processor, Stripe, which stores it with your payment details so it
appears on your invoices and receipts; VulnRadar does not keep
its own copy.
- Email Service (SMTP Provider): We use an email
service for transactional emails. Only your email and name are
shared.
- Discord OAuth (Optional): If you sign in with
Discord, we receive basic account information. If you turn on
Discord roles, we store that choice and the IDs of the roles we
gave you; we remove those roles when you turn it off, unlink
Discord or delete your account, and may keep your Discord ID for
up to 7 days to finish removing them.
- GitHub OAuth (Optional): If you sign in with
GitHub, we receive basic account information (email address and
profile). If you additionally connect a GitHub account for
repo-based AI code review, we store your GitHub username, user ID,
granted OAuth scopes, and an encrypted copy of the access token.
GitHub's OAuth apps have no read-only scope for private
repositories, so the token is technically capable of read/write
access to whatever repos you authorize, even though the feature
itself only reads the files you select, with one exception: when
you choose to create a GitHub issue from a scan, we use the token
to write that issue to the repository you pick.
- Cloudflare (proxy and CDN): traffic to the
Service passes through Cloudflare, which acts as a proxy and a
subprocessor. It handles the requests you make, including your IP
address and the pages you ask for, in order to deliver the Service
and filter abusive traffic.
- Cloudflare Turnstile (CAPTCHA): Cloudflare may
collect limited device data to prevent abuse.
- Gravatar: when you sign up with an email and
password, our server sends an MD5 hash of your email address to
Gravatar (gravatar.com) to check whether you have a Gravatar
profile picture. If you do, we save its address as your avatar,
and your browser then loads the image from Gravatar whenever your
avatar is shown. Gravatar receives the hash, and your IP address
when your browser fetches the image. No other account details are
sent.
- Threat reputation lookups: a scan checks the
target against public abuse feeds, which means the URL or its
hostname leaves our infrastructure. Google Web Risk receives the
full URL and URLhaus (abuse.ch) receives the hostname, both only
when the operator has configured a key for them. Quad9 receives
the hostname on every scan: it is a public security DNS resolver
that needs no key, so the lookup is a plain DNS query and cannot
be turned off by leaving a key unset. None of these receive your
account, your email, or anything else about you.
- Scam check: a scan, and the link box on the Link
Checker page, ask the public registry when the site's domain
was registered. The registry receives only the domain name. When
you paste a link into the box, our server opens it and follows its
redirects, then runs the threat reputation lookups above on the
first and last address, without anything after a question mark.
Those lookups also send the hostname to Cloudflare's public
DNS resolver. We do not store the link. To limit abuse, we keep a
short-lived count of checks by IP address and by site.
- Scam reports: you can report a link as a scam, or
tell us that a site we warned about is not one, without an
account. We store the link without anything after a question mark,
the type of scam you picked, your note if you write one, and the
date. We do not ask for your name or email, and we do not store
your IP address or your account with the report; a short-lived
count of reports by IP address limits abuse. If you are signed in
and have verified the site's domain, the report says that it
came from the site's owner. Only our staff see reports, and
they are deleted after 180 days. When our staff confirm a scam or
clear a site, we keep that decision with the link or site name and
the date.
- Vulnerability databases (OSV.dev and the NVD):
when a scan fingerprints a server, framework, or library version,
that component name and version is sent to OSV.dev and the NVD
REST API to correlate it with known CVEs. Names and version
numbers only: neither receives the URL you scanned or anything
about your account.
- Remote Browser Sessions (Browserbase, Optional):
Used when you open the live scan viewer or when authenticated
scanning uses browser-based login. Browserbase runs a short-lived
(a few minutes) remote browser session to do this and may record
video and network logs of that session under its own retention
policy. The URL you are scanning, and for browser-based login the
login page itself, is sent to Browserbase to open the session.
Only used if the operator has Browserbase configured.
- AI Chat Assistant & Scan Verification (Optional)

: If enabled, messages you send to the AI assistant, scan findings
submitted for AI verification, and, if you use the GitHub repo AI
code review feature, the source files you select from a connected
repo, are forwarded to a configured AI provider (for example
OpenAI, Anthropic, or a self-hosted model, depending on how the
operator has configured it) to generate a response. You can also
connect your own AI provider account from Profile > AI
settings, in which case scan verification, scan summaries and repo
code review go directly to the provider you choose using your own
API key instead. The chat assistant is not one of those: it always
uses the operator's key.

Self-Hosted Database: Our
database is self-hosted and managed directly by us.

### 5. Data Storage and Security
Your data is stored in a PostgreSQL database hosted on our own
infrastructure. Passwords are hashed using scrypt with random salts.
Session tokens are cryptographically random values, and the database
keeps only a SHA-256 hash of each one, so a copy of the sessions table
cannot be used to sign in as anyone. API keys you generate are kept
only as a one-way SHA-256 digest, so the raw key is shown to you once,
at creation, and cannot be shown again.

Security Disclaimer:
While we implement industry-standard security measures, no method of
transmission over the Internet is completely secure.

Implementation detail for the curious: see the

Authentication section

of the architecture docs.

### 6. Data Retention
- Scan history: kept until you delete it or delete
your account, unless a retention period is set for your plan. The
period for each plan is an administrator setting, and where one is
set, a cleanup job deletes scans older than it. Deleting your
account deletes your scan history immediately.
- API usage logs: 90 days, then
automatically deleted.
- AI chat history: 90 days, then
automatically deleted. Deleting your account deletes it
immediately rather than waiting for that window.
- Expired sessions: removed by an automatic cleanup
pass that runs every few minutes, and again on every server start;
an expired session stops working immediately regardless of when
the row is actually deleted.
- Revoked API keys: 30 days after
revocation, then automatically deleted.
- Data export requests: 60 days,
then automatically deleted.
- Billing and invoice history: kept for as long as
your account exists and deleted when you delete your account. A
record of each payment is kept after that for accounting, in
anonymised form: the amount, currency, dates, plan and the Stripe
ids of the customer, subscription, invoice and payment, with no
name, no email and no link to your account. See
section 13 for
what is kept after deletion.
- Referral program: if you join, we keep your
referral code and, for each day, a count of how many times your
link was opened. The count is a number and nothing else: nothing
about who opened the link is stored. Each account created with a
referral code adds one record holding keyed hashes of that
account's email address (in a normalised form, so plus-tags
and Gmail dots count as one address) and of the network it signed
up from (the first three parts of an IPv4 address, or the first 48
bits of an IPv6 one), and, once it pays, a keyed hash of the
card's fingerprint as Stripe reports it. The hashes are keyed
with a server secret, so the table on its own reveals no address,
network or card. Your code and its daily counts go when you delete
your account. The records stay after either account is deleted,
with the link to the account removed, because they are what stops
one person being rewarded twice. The person who referred you never
sees who you are.
- Free trials: if you start a free trial, we keep a
record of it: the plan, its dates and how it ended, with keyed
hashes of your email address (normalised the same way) and of your
card's fingerprint as Stripe reports it. The card itself is
never stored here. The hashes are keyed with a server secret, so
the record on its own reveals no address or card. It stays after
you delete your account, with the link to the account removed,
because it is what limits each person to one free trial.
- Security alerts: 180 days, then
automatically deleted; deleting your account deletes them
immediately.
- Finding feedback: if you mark a finding confirmed
or not applicable, that verdict and any notes you add are kept for
90 days, then automatically deleted. A false positive
you mark, and any verdict set automatically by AI verification, is
kept until you change it or delete your account, because a false
positive you marked is what keeps that finding hidden. Deleting
your account deletes every entry immediately rather than waiting
for that window, because each one carries the URL you scanned and
whatever you typed into the notes field.
- In-app notifications: the notification-bell feed
(e.g. "your scheduled scan finished") is kept for
90 days, then automatically deleted; deleting your
account deletes them immediately.
- Email delivery logs: a record that an email was
attempted (recipient address, subject line, delivery status, and a
redacted preview of the content, with links, codes, and tokens
stripped out) is kept for 30 days for deliverability
troubleshooting, then automatically deleted. This table has no
account column and is keyed only by the recipient address, so
deleting your account purges it by that address instead, and the
rows go at the same time as everything else.
- Admin notes: 365 days, then
automatically deleted.
- Admin audit log: entries recording what a staff
member did to an account move from the active table to a
permanent, indefinite compliance archive after 365
days, rather than being deleted, so the platform keeps a lasting
record of what administrative action was taken and by whom. If you
delete your account, any entries still in the active table that
reference you as the target of an admin action are de-identified
(the link to your account is removed, the record of what happened
is kept). Entries already moved to the archive before you delete
your account keep their original data, since the archive exists
specifically as an immutable historical record. If you are a staff
member and your account is deleted, what you did as staff stays in
the log under the name "Former staff member", with no
name, address or id.
- Audit log, system events: the log also records
what the platform itself did, such as a worker failing, a payment
failing, an account being locked out or an API key changing.
Routine events are kept 90 days, and warnings and
critical events 365 days, then deleted. These are not
archived. The ones about your own account (a lockout, a payment
failure, a plan or key change, a schedule switched off, a domain
downgraded) are in your data export by name and time only.
- System error logs: when a server-side error
occurs, the diagnostic message is captured for troubleshooting
with secrets and email addresses automatically redacted before
storage. These logs are visible only to administrators and are
kept for 30 days, then automatically deleted.

Backups: deleting your
account removes your data from the live database at once. Encrypted
database backups keep a copy of it until they are pruned. On the
server, scheduled backups are kept 14 days by default (

BACKUP_RETENTION_DAYS

) and the backups taken before a database upgrade 90 days (

MIGRATION_BACKUP_RETENTION_DAYS

). A copy sent to off-site backup storage follows the retention set
for that storage under Admin, Backups, which can be longer, and the
newest copy there is kept until a newer one replaces it. A backup is
only ever restored whole, after an outage, and never to bring back one
account, so a deleted account stays deleted. If you run your own copy
of VulnRadar, every one of these is yours to set.

### 7. Your Rights
You have the right to:

- Access your data: Request a full export from your
profile page.
- Correct your data: Update your name, email, or
password from your profile page.
- Delete your data: Permanently delete your account
from your profile page.
- Export your data: Download a JSON file via the
data export feature.

### 8. Cookies
Every cookie we set is strictly functional: none are used for
advertising, tracking, or third-party analytics, so none of them
require your consent.

HTTP-only (not readable by page scripts)

- __Host-vulnradar_session

: maintains your login state. The __Host- prefix means your
browser accepts it only from this exact site, never from another
subdomain. A self-hosted install running without HTTPS drops the
prefix, because a browser accepts it only over HTTPS.
- vulnradar_2fa_pending

: short-lived, set only mid-login while a two-factor code is being
verified.
- vulnradar_device_trusted

: remembers a device you marked as trusted so you are not asked
for a two-factor code on it again.
- vulnradar_step_up

: short-lived (10 minutes), set when an account that has no
password confirms a security change with a code from its email.
- __Host-vr_oauth_nonce

/

__Host-vr_discord_nonce

: short-lived, set while an OAuth sign-in (GitHub or Discord) is
in progress to protect the flow against CSRF. Like the session
cookie, they have no prefix without HTTPS.
- oauth_pending_login

/

discord_pending_login

: short-lived (5 minutes), set only mid-login if you sign in with
an OAuth provider and two-factor authentication is required to
finish.
- __Host-vr_ref

: set only when you open someone's referral link. It holds
that referral code and nothing else, so the discount the link
offers still applies if you sign up a few days later. It lasts
{referralCookieDays} days and is removed when you create an
account. Without HTTPS it is called

vr_ref

.
- Staff-only, when applicable:

__Host-staff_oidc_nonce

(staff single sign-on) and

__Host-imp_return_session

(lets an administrator return to their own session after a logged,
time-limited impersonation; without HTTPS it has no prefix
either).

Preference cookies (not HTTP-only, no personal data)

- vulnradar_last_seen_version

: remembers the last app version you saw so the "what's
new" notification does not reappear.
- post_verify_redirect

: holds the page on this site you were heading to when you signed
up, so verifying your email can take you back there. It is only
sent to the email verification page and lasts as long as the
verification link.
- A per-notification dismissal cookie so a banner or announcement you closed does not reappear.
- vr_plan_change_dismissed

: remembers that you closed the notice about upcoming plan
changes, so it does not reappear. It holds only the date the
changes apply and lasts one year.

### 9. Your Rights Under GDPR (EEA Residents)
If you are in the European Economic Area, you have these rights under
GDPR:

- Right of Access (Article 15) - Request a copy of
your personal data.
- Right to Rectification (Article 16) - Request
correction of inaccurate data.
- Right to Erasure (Article 17) - Request deletion
of your data.
- Right to Restriction (Article 18) - Request we
restrict processing.
- Right to Data Portability (Article 20) - Request
data in machine-readable format.
- Right to Object (Article 21) - Object to
processing of your data.

How to exercise your rights:

Use your
Profile settings or
contact us through the legal contact listed on this page.

### 10. Your Rights Under CCPA/CPRA (California Residents)
California residents have these rights:

- Right to Know - Request information about data we
collect.
- Right to Delete - Request deletion of your
personal information.
- Right to Correct - Request correction of
inaccurate data.
- Right to Opt-Out - We do not sell or share your
personal information.
- Right to Non-Discrimination - We will not
discriminate for exercising rights.

Do Not Sell My Personal Information:

We do not sell your personal information or share it for cross-context
behavioral advertising.

### 11. Children's Privacy
The Service is intended for users 13 years of age and older. We do not
knowingly collect personal information from children under 13. If we
learn we have collected such information, we will delete it as quickly
as possible.

### 12. Support Messages (ModMail)
This section applies only if you message VulnRadar's support bot
on Discord and open a ticket.

- Where the conversation goes: it is copied into a
staff channel on our Discord server. Staff with access to that
channel read it and may add private notes.
- What we keep: when the ticket is closed, the
channel is deleted and we keep a transcript in our database: your
Discord user ID and username, the channel name, when the ticket
was opened and closed, who closed it, and each message's
text, time, author ID and name, plus links to attachments. The
attachment files stay on Discord, so the links may stop working.
Staff notes are not saved.
- Blacklist: if you are blacklisted from the bot,
we keep your user ID and the reason until the entry is removed.
Each change is also posted to a staff log channel.
- Bot logs: the bot's server logs can contain
user IDs and error details. Only a limited number of recent log
files are kept.
- Retention: closed-ticket transcripts are kept
until you ask for them to be deleted. They do not expire
automatically.
- Your access and deletion: you can read your own
closed tickets at

modmail.vulnradar.dev

and ask there for your data to be deleted. When an administrator
approves, your tickets, their messages, your sign-ins and your
account record are removed. The record of your request, the
administrators' activity log and any blacklist entry remain.
- Who can see closed tickets: you, the
dashboard's administrators, and those who run the server and
database.
- Discord: Discord also processes these messages
under its own

privacy policy

, and your direct messages with the bot remain in your Discord
history.

### 13. What We Keep After You Delete Your Account
When you delete your account, everything tied to it is deleted as
described in section 6. A payment record is the exception, and it
exists in two places.

- Our side: an anonymised payment record. It holds
the amount, currency, dates, plan and the Stripe ids of the
customer, subscription, invoice and payment, with no name, no
email and no link to your account.
- Stripe: we do not delete your customer record at
Stripe. Stripe, as our payment processor, keeps the payment and
invoice records, including your name, your email and the billing
name and address you give at checkout. That is the record tax and
accounting law requires.

Why: tax, accounting and
other legal obligations, resolving disputes and chargebacks,
preventing fraud, and establishing or defending legal claims.

How long: these records
are kept for as long as the law requires, typically up to 7 years for
tax and accounting records, and then deleted.

### 14. Changes to This Policy
We may update this Privacy Policy at any time. When we make material
changes, we will notify you by displaying a prominent notice within
the Service or by sending you an email.

### 15. Contact
For questions about this Privacy Policy, please contact us
through the legal contact listed on this page.

## Acceptable Use Policy
Route: /legal/acceptable-use
Last updated: 2026-08-14

### 1. Your Responsibility for What You Scan
You are solely responsible for having permission to scan every
target you submit.

That permission has to come from the owner or operator of the target,
and it applies the same whether you submit the target through the
website, the API, the browser extension or the CLI. Whether you are
allowed to scan something is between you and its owner, not something
VulnRadar decides for you.

- Submitting a target, or letting anyone submit one with your account or your API keys, is your statement that you have permission to scan it.
- Nothing VulnRadar does gives you that permission. A scan that is
allowed to run, a target that is not blocked, or a verified domain
does not mean you are allowed to scan it.
- If you scan something you were not allowed to, you bear the
liability for it, not VulnRadar. That includes claims from the
target's owner or operator and any investigation or action by
law enforcement.
- You indemnify VulnRadar against any claim that results, including
its legal costs, as set out in the

Terms of Service

.

### 2. Permitted Uses
You may use VulnRadar to:

- Scan websites that you own and operate.
- Scan websites for which you have explicit, documented written permission.
- Perform security assessments as part of an authorized bug bounty program where automated scanning is permitted.
- Conduct security research on your own infrastructure or test environments.
- Educate yourself about web security best practices using your own test sites.

### 3. Prohibited Uses
You may NOT use
VulnRadar to:

- Scan any website without authorization from its owner.
- Discover vulnerabilities for exploitation, unauthorized access, data theft, or extortion.
- Perform reconnaissance for malicious purposes.
- Conduct denial-of-service attacks or disrupt any service.
- Bypass rate limits or abuse the API.
- Perform large-scale internet-wide scanning without authorization.
- Scan government, military, financial, healthcare, or critical infrastructure systems without explicit authorization.
- Share scan results publicly that could enable exploitation before remediation.
- Use scan results to blackmail, extort, or coerce website owners.

### 4. Authorization Documentation
When scanning websites you do not own, you must maintain
documentation. Acceptable forms include:

- Written permission (email, letter, or contract) from the website owner.
- Active participation in a bug bounty program that permits automated scanning.
- A penetration testing agreement or security assessment contract.
- Employment where security testing is part of your job duties.

You are solely responsible

for obtaining and maintaining proof of authorization. VulnRadar may
request proof at any time. Failure to provide adequate documentation
may result in account suspension.

### 5. Bug Bounty Programs
If you use VulnRadar for bug bounty hunting:

- Verify that the program scope explicitly permits automated scanning tools.
- Comply with all program rules, including rate limiting and out-of-scope areas.
- Do not scan targets that are explicitly listed as out-of-scope.
- Report findings through the program's designated channels.
- Do not publicly disclose vulnerabilities without following the program's disclosure policy.

Disclaimer: VulnRadar
does not guarantee that any particular bug bounty program permits our
service. You are responsible for verifying program rules.

### 6. Security Research Safe Harbor
We support good-faith security research. If conducting legitimate
research in compliance with this policy:

- You must have proper authorization as described above.
- You must not access, modify, or exfiltrate data beyond demonstrating a vulnerability.
- You must report findings responsibly and allow reasonable remediation time.
- You must not conduct research on critical infrastructure without explicit authorization.

Important: This safe
harbor applies only to your use of VulnRadar. We cannot provide legal
protection for your interactions with third-party targets.

### 7. Responsible Disclosure
If you discover vulnerabilities while performing authorized testing,
we encourage responsible disclosure:

- Report findings privately to the website owner before any public disclosure.
- Allow reasonable time (typically 90 days) for remediation before disclosure.
- Do not exploit discovered vulnerabilities beyond demonstrating the issue.
- Follow the target's vulnerability disclosure policy if one exists.

### 8. Rate Limits and Fair Use
Your account has a daily scan quota and a cap on how many API keys you
may have at once, both set by your subscription plan. These limits
prevent abuse and ensure fair access. Attempting to circumvent rate
limits may result in immediate account suspension.

Full quota table: see
Rate Limits in the
docs.

### 9. Enforcement
Violations of this Acceptable Use Policy may result in:

- Temporary or permanent suspension of your account.
- Revocation of all API keys.
- Reporting to appropriate law enforcement authorities if illegal activity is suspected.
- Legal action to recover damages.
- Cooperation with law enforcement investigations.

### 10. Reporting Abuse
If you believe VulnRadar is being used in violation of this policy,
please report it through the security contact listed on this page. For general legal inquiries, contact
the legal contact listed on this page.

## Disclaimer
Route: /legal/disclaimer
Last updated: 2026-08-14

### 1. No Warranty
THE SERVICE IS PROVIDED "AS IS" AND "AS AVAILABLE"
WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED.

We make no warranty that:

- Scan results are complete, accurate, or free from errors.
- The Service will identify all vulnerabilities present on a target.
- The Service will be uninterrupted, timely, or error-free.
- Remediation guidance will resolve all security issues.
- The Service will meet your specific requirements.

### 2. Not Professional Security Advice
VulnRadar scan results do
NOT constitute
professional security advice, a security audit, or a penetration test.
The results should be used as a starting point for further
investigation. For comprehensive security assessments, consult a
qualified cybersecurity professional.

### 3. Accuracy of Results
VulnRadar performs the current check count (see /checks) automated vulnerability
checks. Most read only what the target already returns: response
headers, page content, certificates, and DNS records. A smaller set
confirms a finding by sending a test payload to the target, and those
run only when a scan asks for them by name and only against a domain
verified on the requesting account. Results may include:

- False positives: issues flagged that are not
actual vulnerabilities in your context.
- False negatives: real vulnerabilities that the
scanner does not detect.
- Incomplete coverage: the scanner checks specific
known issues, not all vulnerability classes.

### 4. Your Responsibility
You are solely responsible for:

- Ensuring you have proper authorization before scanning any website.
- Verifying scan results before taking any action.
- Any consequences resulting from scanning a website.
- Compliance with all applicable laws and regulations.
- Any damages to systems or data resulting from actions based on scan results.

### 5. Limitation of Liability
IN NO EVENT SHALL [[OPERATOR.legalParty.toUpperCase()]], ITS OPERATORS,
CONTRIBUTORS, OR AFFILIATES BE LIABLE FOR ANY DIRECT, INDIRECT,
INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR EXEMPLARY DAMAGES.

OUR TOTAL AGGREGATE LIABILITY SHALL NOT EXCEED THE GREATER OF (A) THE
AMOUNTS YOU HAVE PAID IN THE TWELVE (12) MONTHS PRIOR TO THE CLAIM, OR
(B) $100 USD.

### 6. Indemnification
You agree to indemnify, defend, and hold harmless
[[OPERATOR.legalParty]] and its operators from any claims, damages, or
expenses arising from:

- Your use of and access to the Service.
- Your violation of any term of these Terms or related policies.
- Your violation of any third-party right.
- Any claim that your use of the Service caused damage to a third party.
- Unauthorized scanning of websites you do not own or have permission to test.

### 7. Legal Compliance
Unauthorized computer scanning may violate criminal and civil laws
including:

- United States: Computer Fraud and Abuse Act
(CFAA), 18 U.S.C. § 1030
- Missouri: Missouri Computer Tampering Laws, Mo.
Rev. Stat. § 569.095-569.099
- United Kingdom: Computer Misuse Act 1990
- Germany: Strafgesetzbuch (StGB) Section 202c
- European Union: Directive 2013/40/EU on attacks
against information systems

It is your responsibility to understand and comply with the laws
applicable in your jurisdiction and the jurisdiction where the target
systems are located.

### 8. Governing Law
[[DISCLAIMER_GOVERNING_LAW]]

### 9. Contact
For questions about this Disclaimer, please contact us through the legal contact listed on this page.

## DMCA Policy
Route: /legal/dmca
Last updated: 2026-08-14

### 1. Designated Agent
Send copyright infringement notices to the contact shown on this page.

To report a security vulnerability in VulnRadar, please
use the contact in our
security.txt
or our
security advisories
page. For other questions, please use our normal support channels.

### 2. Filing a Notice of Infringement
If you believe content on VulnRadar infringes your copyright, for
example a user-uploaded image, a shared report or a public scan page,
send a written notice to the contact shown on this page that includes:

Your physical or electronic signature, as the copyright owner or a
person authorized to act for them.

A description of the copyrighted work you believe has been
infringed. If several works are covered by one notice, a
representative list of them.

The exact location of the infringing material, such as the full URL,
so we can find it.

Your contact information: name, mailing address, phone number and
email address.

A statement that you have a good faith belief that the use of the
material is not authorized by the copyright owner, its agent or the
law.

A statement that the information in your notice is accurate and,
under penalty of perjury, that you are the copyright owner or are
authorized to act on the owner's behalf.

Notices that are missing required information may not be acted on.
When we receive a valid notice, we will remove or disable access to
the reported material and notify the user responsible for it.

### 3. Filing a Counter-Notice
If you are a VulnRadar user and believe your content was removed by
mistake or misidentification, you may send a counter-notice to
the contact shown on this page that includes:

Your physical or electronic signature.

Identification of the material that was removed or disabled, and
where it appeared before it was removed.

A statement, under penalty of perjury, that you have a good faith
belief the material was removed or disabled as a result of mistake
or misidentification.

Your name, address and phone number, and a statement that you
consent to the jurisdiction of the federal district court for the
judicial district where your address is located (or, if you are
outside the United States, any judicial district in which
[[OPERATOR.party]] may be found), and that you will accept service of
process from the person who filed the original notice or their
agent.

When we receive a valid counter-notice, we will forward it to the
person who filed the original notice. If that person does not tell us
within 10 business days that they have filed a court action seeking to
restrain the alleged infringement, we may restore the removed material
within 10 to 14 business days after receiving the counter-notice.

### 4. Repeat Infringers
[[OPERATOR.partyAtStart]] will, in appropriate circumstances, suspend or
terminate the accounts of users who are repeat infringers.

### 5. False Claims
Under 17 U.S.C. § 512(f), anyone who knowingly misrepresents that
material is infringing, or that material was removed by mistake, may
be liable for damages, including costs and attorneys' fees. If
you are unsure whether material infringes your copyright, consider
speaking with a lawyer before sending a notice.

### 6. Open-Source Code
VulnRadar's source code is licensed under GPL-3.0. Questions
about using or redistributing the code under that license are not DMCA
matters; please see the LICENSE file in our repository.

### 7. Changes to This Policy
We may update this policy from time to time. The current version is
always available on this page.

## Refund Policy
Route: /legal/refunds
Last updated: 2026-08-14

### 1. Your First Purchase
The first purchase of a paid plan is fully refundable for 14 days. You
get a full refund and we do not ask why.

### 2. Renewals and Cancelling
- Renewals are not refundable.
- You can cancel anytime. You keep access to the end of the period you already paid for.

### 3. Credit Packs
- Unused credits are refundable within the same 14 days.
- Used credits are not refundable.

### 4. How to Ask
Send the request through the
contact page or a
support ticket. See the
Support Terms for
reply times, and the
Terms of Service
for everything else about your account. Please open a ticket rather
than disputing the charge with your bank: a dispute removes any
credits the payment bought.

## Support Terms
Route: /legal/support
Last updated: 2026-08-14

### 1. Reply Times
We reply within 2 business days, on the Free plan and on every paid
plan.

### 2. Hours
Monday to Friday, US Central Time.

### 3. Security Reports
Reports of security vulnerabilities follow the timeline in the
disclosure policy,
not the reply times above.

### 4. How to Reach Us
- The contact page
for anything.
- A support ticket to
follow a conversation in your account.

## Accessibility Statement
Route: /legal/accessibility
Last updated: 2026-08-14

### 1. Conformance Status
We strive to conform to the Web Content Accessibility Guidelines
(WCAG) 2.1 Level AA standards. These guidelines explain how to make
web content more accessible for people with disabilities and more
user-friendly for everyone.

### 2. Accessibility Features
Our website includes the following accessibility features:

- Keyboard Navigation: All interactive elements can
be accessed using keyboard navigation.
- Screen Reader Compatibility: Our pages are
structured with proper headings, landmarks, and ARIA labels.
- Color Contrast: We maintain sufficient color
contrast ratios between text and backgrounds.
- Focus Indicators: Visible focus indicators help
users navigate with keyboards.
- Alternative Text: Images include descriptive alt
text where appropriate.
- Responsive Design: Content is accessible across
different screen sizes and zoom levels.
- Form Labels: Form inputs carry associated labels
or accessible names.
- Skip Links: Skip navigation links allow users to
bypass repetitive content.

### 3. Technologies Used
Accessibility of VulnRadar relies on:

- HTML
- CSS
- JavaScript
- WAI-ARIA

These technologies are relied upon for conformance with accessibility
standards.

### 4. Known Limitations
Despite our best efforts, there may be some limitations:

- Third-party content: Some integrations (such as
CAPTCHA) may have limitations. If unable to complete a CAPTCHA
challenge, please contact us through the support contact listed on this page.
- Complex data visualizations: Some security scan
result charts may require additional screen reader descriptions.
- PDF exports: Exported PDF reports may not be
fully accessible. We recommend using the web interface for the
most accessible experience.

### 5. Feedback
We welcome your feedback on the accessibility of VulnRadar. Please
let us know if you encounter barriers:

- Email: the support address, if this page lists one
- Contact Form:

{APP_URL.replace(/^https?:\/\//, "")}/contact

We try to respond to accessibility feedback within 5 business days.

### 6. Compatibility
VulnRadar is designed to be compatible with:

- Screen readers (NVDA, JAWS, VoiceOver, TalkBack)
- Screen magnification software
- Speech recognition software
- Keyboard-only navigation

VulnRadar is not compatible with browsers older than 3 major versions
or Internet Explorer.

### 7. Assessment Approach
VulnRadar assessed accessibility by:

- Self-evaluation by the maintainers, not by an external auditor
- Manual keyboard-only navigation and screen reader passes over the main flows
- Review of colour contrast and focus visibility against WCAG 2.1 AA

We do not currently run an automated accessibility test suite in
continuous integration. Adding one is on the roadmap, and this section
will be updated when it lands rather than in advance of it.

### 8. Continuous Improvement
We are committed to maintaining and improving accessibility. New
features get the same manual keyboard and screen reader pass described
above, and reported barriers are treated as bugs rather than requests.

## Referral Program Terms
Route: /legal/referral-program
Last updated: 2026-12-25

### 1. Who Can Join
Any member with a verified email address and an account in good
standing can join the program from the Referrals section of their
account, while the program is running on vulnradar.dev. Staff accounts
cannot join, and nobody can join while a staff member is signed in as
them. Leaving the program turns your code off: links stop working, and
nobody else is ever given that code. You can join again later, under
the terms in force then, and your code works again unless staff had
turned it off. Credit you already earned stays with you.

The program belongs to the hosted service. A self-hosted instance has
no referral program unless its operator turns on billing and the
program, and then the numbers on that instance are the operator's
to set.

### 2. How a Referral Is Counted
Opening a referral link stores one first-party cookie that holds only
the code, for 30 days, and takes the visitor to the
sign-up page. The first link wins: a later link does not replace the
code already stored. The sign-up form shows the code it will use and
lets the visitor remove it.

A referral is counted when a new account is created with that code, by
email or by signing in with GitHub or Discord. A code can only be
added while the account is being created. It can never be added to an
account that already exists.

### 3. What the New Member Gets
The new member gets 50% of the plan's monthly
price off the first invoice of their first paid subscription, once. On
the current prices that is Pro $4.50, Team $14.50, Business $39.50. On a monthly plan that
is 50% off the first month. On a yearly plan it is the
same amount off the first year, so a yearly sign-up never costs more
than a monthly one.

- The discount is valid for 90 days after the
account is created.
- It applies only to the first paid subscription, and only to an account that has never paid before.
- It never applies to one-time credit purchases.
- After a free trial, the discount comes off the first paid invoice, not the free trial invoice.

### 4. What the Referrer Gets
When the new member's first payment succeeds, the referrer earns
credit of 50% of that plan's monthly price, and
never more than the new member actually paid on that first invoice
before tax. On the current prices that is Pro $4.50, Team $14.50, Business $39.50. The credit
is paid 30 days after the payment clears, and only if the
payment was not refunded or disputed in the meantime.

- The credit is a balance on your Stripe customer account. It comes off your next subscription invoice by itself.
- It has no cash value, cannot be withdrawn, and cannot be transferred to anyone. It never reaches one-time credit purchases.
- If you are on the free plan when it is paid, it waits on your account and reduces your first subscription invoice.
- A referrer earns at most 12 rewards in any
rolling year and $240 in total. A referral over a limit
earns no reward, and the new member keeps the discount.
- Credit still unspent 365 days after it was paid,
with no subscription invoice in between, is removed. The Referrals
section shows the date.

You see counts and amounts, never who signed up, and no email names
the person you referred.

### 5. When Credit Is Taken Back
A refund, in whole or in part, or a dispute of the new member's
first payment cancels the reward before it is paid. If it happens
after the credit was paid, we take back what is still unspent: at most
the reward, and at most the balance you have. It never turns into a
debt, and credit you already used on an invoice is not recovered.

If the referrer deletes their account before the reward is paid, the
reward is forfeited. If the new member deletes their account, the
reward is still paid unless that payment was refunded.

### 6. What Does Not Qualify
A referral earns no reward when any of these is true:

- The new account is the referrer's own account, or uses the referrer's own email address. Plus-tags are ignored, and so are dots in gmail.com and googlemail.com addresses.
- The new account signed up with a throwaway email domain.
- The email address was referred before, including by an account that has since been deleted. One email address earns one reward, ever.
- The new account is a staff account, or shares a team with the referrer when the first payment is made.
- The first payment was made with a card the referrer has also used.
- The new member's first paid subscription started more than
90 days after their account was created.
- Its first payment came after those 90 days and
more than a week after the free trial ended, or after the
subscription started when there was no trial.
- The referrer has reached a limit in section 4.

Some signals also show up for honest people, so they put a referral on
hold for a person to review instead of rejecting it: both accounts
using the same network, both owning the same verified domain, the
referrer's account being disabled when the reward falls due, and
an unusual number of sign-ups on one code in a day. A reviewed
referral is either released and paid, or rejected with the reason
recorded.

Creating accounts to refer yourself, buying and refunding, or
otherwise gaming the program can end your participation, remove the
credit involved, and fall under the

Acceptable Use Policy

.

### 7. What We Store
A click on a referral link adds one to a counter for that code and
that day. We keep nothing about the visitor, so someone who clicks and
never signs up leaves nothing behind. Each sign-up with a code becomes
one record that holds its state, its amounts and its dates. The new
member's email address and card are kept only as keyed digests
that cannot be turned back into the address or the card.

When an account is deleted, its records keep their state, amounts and
digests but no longer point at anyone, which is how one email address
stays limited to one reward. The cookie, the rest of what we collect
and how long we keep it are in the
Privacy Policy.

### 8. Changing or Ending the Program
We can change the amounts, the limits or these terms, or end the
program, at any time. A change is posted on this page with a new
version and date, and applies to referrals counted after it. Credit
you have already been paid stays on your account and is used and
expires under the rules above, even if the program ends.

### 9. Contact
Questions about a referral or a reward go through
contact. Please do not open a
payment dispute for a referral question: a dispute takes back the
credit it bought.
