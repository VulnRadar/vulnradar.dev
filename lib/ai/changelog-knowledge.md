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

## v4.4.1 - January 2, 2027 **(highlights)**
**Private Keys in JSON and Open Rules of More Databases**

The private key check now reads keys written as JSON, the database rules check reads files of Appwrite, PocketBase, Hasura and Amplify, and a script that posts a message is no longer called JSONP.

### Changes
- [Key] **[IMPROVED]** **Private Keys Written as JSON**
  Apps for sign-in and push messages often keep their keys as JSON Web Keys. A scan now says when one reaches the browser with its private part, or when an address hands out a shared signing key. Public keys and examples in a guide are left alone.
- [Database] **[IMPROVED]** **Open Rules in Appwrite, PocketBase, Hasura and Amplify**
  A scan already read Firebase and Supabase rules. It now reads the permission files of these backends too and says when anyone may change or delete what is stored. Lists that anyone may read stay unreported.
- [Link2] **[IMPROVED]** **Code Loaded From an Address in the Link**
  A page that imports a module named in its own link lets whoever makes the link run code. A scan now finds this whatever the variable is called.
- [ShieldCheck] **[IMPROVED]** **Posted Messages Are No Longer Called JSONP**
  A script that sends a message to the page around it looks a bit like a JSONP answer. A scan now tells the two apart.

---

## v4.4.0 - January 2, 2027 **(highlights)**
**Updates Without a Build or a Restart**

Press Update now and the rest happens by itself: VulnRadar builds the new version beside the running one and switches over. For this one update you still build and restart by hand, because the old updater installs it.

### Changes
- [ServerCog] **[ADDED]** **Update Now Does the Whole Update**
  The in-app updater used to stop after copying files and left the build and the restart to you. It now builds the new version in a folder of its own, backs up and migrates the database, and switches over once the new version answers.
- [Eye] **[ADDED]** **Visitors Keep Browsing During an Update**
  The old version answers until the new one is ready, and then has up to 30 seconds to finish its requests. A scan that takes longer has to be started again. Pages that were open before the update keep working, because the files they load stay for 30 days.
- [ShieldCheck] **[IMPROVED]** **A Failed Update Leaves the Running Version Alone**
  When the download, the build or the start of the new version fails, the version you have keeps running. The Updater page says which step failed and why, and the database backup made right before the migration is there if you need it.
- [FileText] **[IMPROVED]** **One Last Restart for This Update**
  The updater you have now installs this version, so run npm run build and restart once more. Docker installs update by pulling the new image, as before. An install without room for a second copy of the app is updated the old way, and the log says so.

---

## v4.3.10 - January 2, 2027
**Server Secrets in Front-End Settings and Open Cloud Access Rules**

Three new checks: server settings with a secret that reach the browser, cloud access rules that let anyone in, and a two-factor key sent to another website. Ordinary vendor snippets and short-lived links are left alone.

### Changes
- [Key] **[ADDED]** **Server Secrets in Front-End Settings**
  Sites often load settings from window._env_, env.js or config.json. A scan now says when they carry something only the server should have, such as a mail password, a session secret or the address and login of a database.
- [ServerCog] **[ADDED]** **Cloud Access Rules That Let Anyone In**
  When an address hands out an Amazon access policy or a Terraform file, a scan now says which rule lets every person on the internet change files, run functions or use the account. Files meant for everyone to read are not reported.
- [Lock] **[ADDED]** **Two-Factor Keys Sent to a QR Code Service**
  A page that asks another website to draw the QR code for two-factor sign-in gives that website the key behind every one-time code. A code drawn by the site itself or in the browser is fine.
- [Link2] **[IMPROVED]** **Vendor Snippets and Short Links Left Alone**
  Loaders such as PayPal, Calendly or Plausible change behind one address, so a scan no longer asks for a fixed hash. Video, map and tag manager frames, private links that end within the hour and settings forms are quiet too.

---

## v4.3.9 - January 2, 2027
**Open Database Rules and AI Answers Run as Code**

Two new checks: one reads Firebase and Supabase rules that let strangers change or copy a database, the other finds server code that runs what an AI model answered. Unpacked archives, proxies and old YAML readers are covered better.

### Changes
- [Database] **[ADDED]** **Database Rules That Let Everyone In**
  When an address hands out Firestore, Storage or Realtime Database rules, or SQL for Supabase, a scan now says which rule lets anyone, or everyone who signs up, change the data. Lists that are meant to be public are not reported.
- [Code] **[ADDED]** **AI Answers Run as Code or SQL**
  Server code that passes the answer of a language model to eval, a shell command or a database query is now reported. An answer that is only shown, saved or used to pick a prepared query is not.
- [FileText] **[IMPROVED]** **Archives, Proxies and Old YAML**
  A scan now finds archives unpacked to the file names written inside them, a proxy that goes wherever the visitor says, YAML read with a schema that can build functions, and an Apollo server with its CSRF protection off.
- [Eye] **[IMPROVED]** **Escaped Templates Left Alone**
  An EJS, Mustache or Nunjucks template that escapes the name it prints is no longer reported as unsafe HTML. One that prints it raw still is.

---

## v4.3.8 - January 2, 2027
**Account Mistakes in Server Code and Free Names at More Services**

Five new checks read published server code for mistakes around accounts: passwords kept as typed, admin rights a visitor can set, and resets that can be taken over. Another new check finds names anyone can claim at fifteen more services.

### Changes
- [Lock] **[ADDED]** **Login, Reset and Payment Code**
  When a server hands out its own code, a scan now reports passwords stored or compared without hashing, an admin page that believes a cookie, a reset link that follows a header, a PHP page that goes on after its redirect, and payment messages that nobody checks.
- [Link2] **[ADDED]** **Names Anyone Can Claim**
  A subdomain that still points at a deleted account of Ghost, ReadMe, Canny, YouTrack, UptimeRobot or ten other services is now reported when the service itself says the name belongs to nobody.
- [Key] **[IMPROVED]** **Guessable Tokens and Cheap Password Hashes**
  Reset tokens made from the time or a plain random number, passwords in plain SHA-256 or with a very low cost, and one fixed key that opens an admin page are now found.
- [ShieldCheck] **[IMPROVED]** **Redirects and Sign-ins Started by Scripts**
  An open redirect is found whatever the script calls its variables. Sign-ins that a script or a client library starts are read like sign-in links, including the implicit flow and plain PKCE.
- [Eye] **[IMPROVED]** **Sign-in Answers Left Alone**
  The form that carries a SAML or OpenID answer to another site is no longer reported, and a short error message alone no longer counts as a name that can be taken over.

---

## v4.3.7 - January 2, 2027
**Secrets in Page Data and Code of Newer Frameworks**

A new check finds passwords, reset tokens and two-factor secrets that a framework has written into a page. Risky code and error answers of many newer tools are recognized as well.

### Changes
- [Key] **[ADDED]** **Passwords Left in a Page's Own Data**
  Next.js, Nuxt, Remix, React Router, SvelteKit, Astro, Inertia and Livewire write the data a page starts from into the page. The new check reads that data and reports a password or a token that only the account's owner may get.
- [Code] **[IMPROVED]** **Server Code of Newer Frameworks**
  Published code of Hono, Koa, NestJS, FastAPI, Ktor, Deno and Bun is now read with the same care as Express and Flask. That covers commands, files, redirects and requests that a visitor can steer.
- [ScanSearch] **[IMPROVED]** **Link Text in Newer Browser Code**
  A scan now notices when text from a link ends up as raw HTML in Solid, Lit or React, in an embedded frame, or decides which script gets loaded.
- [Bug] **[IMPROVED]** **Error Answers of Newer Tools**
  Error answers of Nuxt, FastAPI, Laravel, Symfony, Drizzle, SQLite, ClickHouse and PostgREST that show paths or database details are now found.
- [Settings] **[IMPROVED]** **Keys in Setup Files of AI Tools**
  A random-looking key in a JSON or YAML setup file, such as one for an MCP server, LiteLLM or Aider, is now reported when its name says what it is for.

---

## v4.3.6 - January 2, 2027
**Server Setup Files and More Leaked Keys**

A new check finds setup files of your server that anyone can open. Keys of ten more services are found too, and ordinary Docker Compose files no longer look like a password leak.

### Changes
- [Settings] **[ADDED]** **Setup Files Anyone Can Open**
  The new check recognizes setup files of nginx, Apache, PHP, SSH and PostgreSQL. It also names a dangerous setting when there is one, such as a database that trusts every address.
- [Key] **[ADDED]** **Keys of Ten More Services**
  Keys of Supabase, Netlify, Heroku, Fly.io, AWS Bedrock, 1Password, NVIDIA, PostHog, Langfuse and GitLab are now known by their shape. Passwords in a Dockerfile or a cloud-init file are found as well.
- [Key] **[FIXED]** **Encrypted Secrets Are Not Leaks**
  A password that Kubernetes Sealed Secrets or SOPS has encrypted is made to be shared, and is no longer reported.
- [Database] **[FIXED]** **Docker Compose Files**
  A database address that only names the setting with the password is no longer called a leaked password.

---

## v4.3.5 - January 2, 2027
**Open Tools and Forgotten Setup Files**

A new check finds databases, AI model servers and admin tools that let any visitor in without a login. Passwords in many more kinds of setup file are found too.

### Changes
- [Database] **[ADDED]** **Tools Left Open Without a Login**
  The new check recognizes Ollama, Qdrant, Weaviate, CouchDB, Mongo Express, Redis Commander, Flower, object stores and Kubernetes when they show their data to anyone. A login page or a welcome line is not reported.
- [Key] **[ADDED]** **Passwords in More Setup Files**
  Passwords left in Redis, Mosquitto, Tomcat, Maven, FileZilla, Docker and mail settings are now found, and so are passwords typed into a saved command history and WireGuard private keys.
- [Code] **[ADDED]** **Exposed Java, Go, C# and Ruby Code**
  When a server hands out its own source, the scanner now also finds files, outside requests, redirects and page text that a visitor can control in Java, Go, C# and Ruby, and PHP commands written in backticks.
- [FileText] **[FIXED]** **README Files Are Not Running Code**
  A Markdown file is now only searched for leaked secrets. The code and the errors it shows as examples are no longer reported.
- [Code] **[FIXED]** **Calmer on Popular Libraries**
  Two safe pieces of code, one in Chart.js and one in Livewire, are no longer reported. A form rule written as text is no longer called a password.
- [Settings] **[FIXED]** **Fewer False Alarms in Setup Files**
  A package.json file that names its own repository is no longer reported for an unpinned dependency, and an API description with one old operation is no longer called outdated.

---

## v4.3.4 - January 2, 2027
**Debug Mode and Forged Requests in Server Code**

Two new checks read server code left open to the public: one finds code that shows its errors to visitors, the other finds code that turns off the check against forged requests.

### Changes
- [Bug] **[ADDED]** **Errors Shown and Form Checks Turned Off**
  The new checks know how Flask, Django, Express, PHP, ASP.NET, Rails, Laravel and Spring write these settings. They stay quiet when the setting only runs on a developer's own computer, and when a signature or an API token does the checking instead.
- [Code] **[ADDED]** **More Ways to Write the Same Mistake**
  Risky database queries and open fields in Laravel, unfiltered page output in Django, and Go and Java code that lets every website read its answers are now found too.
- [Key] **[ADDED]** **Session Keys in Source Code**
  A key that signs sign-in sessions, written straight into Express or Flask code, is now found.
- [FileText] **[FIXED]** **Programs That Mention an Error**
  Python and PHP code that only mentions an error message or reads back data it stored itself, and guides that show an error as an example, are no longer reported as a leak.
- [Settings] **[FIXED]** **Scripts That Are Not Settings Files**
  Installers and other shell scripts are no longer called an exposed .env file. Version numbers and made-up example numbers no longer count as addresses or personal data.
- [Search] **[FIXED]** **Checked on Real Programs**
  These rules were tried on thousands of real Python, PHP, shell and JavaScript files and 500 documentation pages, and the false alarms they showed are fixed.

---

## v4.3.3 - January 2, 2027
**Exposed Server Code in More Languages**

Scans now read server code left open to the public in PHP, Python, Go, Java, C# and Ruby, and stay quiet on well-known libraries.

### Changes
- [Database] **[ADDED]** **Database Queries Built From Visitor Input**
  When a site serves its own source code, scans now find visitor input joined straight into a database query in PHP, Python, Go, Java, C# and Ruby. Queries that pass the value separately stay quiet.
- [Code] **[ADDED]** **Commands, Files and Redirects in Server Code**
  Scans also find visitor input that reaches a system command, a file name, a redirect or the page itself in exposed PHP, and the same for commands in Ruby and files in Python and Go.
- [Key] **[ADDED]** **Logins in Exposed Setup Files**
  A password or access token is now found in exposed Kubernetes, Ansible and PostgreSQL password files, and in shell scripts. A Social Security number with its label is found even when it is the only one.
- [ScanSearch] **[FIXED]** **Well-Known Libraries**
  Scripts from popular libraries no longer set off warnings about messages between windows, forbidden object keys, random retry delays or hashes that protect nothing. This was checked on 562 library files.
- [Lock] **[FIXED]** **Locked Storage Buckets**
  An Amazon S3 address that only answers "access denied" is no longer called a missing bucket.
- [Search] **[FIXED]** **Numbers That Are Not Addresses**
  Icon outlines, chart coordinates and section numbers in code comments no longer count as IP addresses.
- [Settings] **[FIXED]** **Saved Settings and Theme Scripts**
  Settings a page saved in the visitor's own browser, and the small script that sets a theme before the page shows, are no longer reported as risky input.

---

## v4.3.2 - January 2, 2027
**Broken Email Records, and Calmer Scans of Security Guides**

Scans find SPF and DMARC records that mail servers ignore, and stay quiet on pages that only write about security.

### Changes
- [Mail] **[ADDED]** **Email Records That Mail Servers Ignore**
  One mistyped word makes mail servers ignore a whole SPF record, and a comma in the wrong place does the same to DMARC. Scans now report both, and an SPF include that lets every server send as you.
- [Eye] **[ADDED]** **Visible Password Fields in More Languages**
  A password field that shows what is typed is now found when its name is in German, French, Spanish, Portuguese, Dutch or Polish, or when only its autocomplete setting says what it is.
- [Link2] **[ADDED]** **Redirect Checks That Do Not Hold**
  A script that only looks for a leading slash, or for the site's name anywhere in the address, still lets a link send visitors to another site. Scans now report that, and two more ways link text becomes page code.
- [ShieldCheck] **[FIXED]** **Pages That Write About Errors and Keys**
  A stack trace shown as code, a database error named in a sentence, the first line of a private key and advice about default logins are no longer reported as leaks.
- [Key] **[FIXED]** **Secrets in Page Data**
  Labels, reset addresses and CSRF tokens in a page's data no longer count as secrets, and a Clerk key is no longer called a Stripe key. A real password there is still reported.
- [Search] **[FIXED]** **security.txt Dates**
  An Expires line that is not a date no longer passes, and a plain-text "Not found" is no longer taken for the file. The example to copy now always names a date that is still ahead.
- [ScanSearch] **[FIXED]** **DMARC Reports and Unused SPF Parts**
  A size limit after a report address no longer reads as another domain, and an SPF include that mail servers never reach is no longer reported.

---

## v4.3.1 - January 1, 2027
**Fewer False Alarms in Page Code**

Scans tell a written-down login from one the visitor types, and find more keys left in scripts.

### Changes
- [Key] **[FIXED]** **Logins the Visitor Types**
  A page that sends what the visitor typed in its login form is no longer reported as having a password written in it. A login that really is in the page still is.
- [ScanSearch] **[ADDED]** **More Secrets and Script Mistakes Found**
  Scans now find keys sent in a script's own request headers, pages that check a password in the browser after asking for it, typed passwords kept in browser storage, and link text that is turned into page code.
- [ShieldCheck] **[FIXED]** **Two Security Policies Read as One**
  When a page sends more than one Content Security Policy, scans and the grade now judge what they allow together, as browsers do.
- [Search] **[FIXED]** **Sign-In Links and Sandboxed Frames**
  A sign-in link protected by PKCE, one printed in a guide, and a frame with a plain sandbox attribute are no longer reported.
- [Eye] **[CHANGED]** **Browser Extension 0.3.2**
  The Chrome and Firefox stores have version 0.3.2 of the extension. Browsers update it on their own.

---

## v4.3.0 - January 1, 2027 **(highlights)**
**A Grade Built on Public Rules**

The letter grade now follows rules anyone can read, so many grades change even though the site did not.

### Changes
- [Gauge] **[CHANGED]** **Your Grade May Change**
  The letter no longer comes from the risk score. It follows 23 public rules, so a site's grade can go up or down on its next scan without the site having changed. Findings, severities and the risk score stay as they were.
- [List] **[ADDED]** **Every Rule on One Page**
  The new Baseline page lists every rule: what it asks, why, the checks behind it and how to fix each one. Anyone may reuse the rules with credit.
- [Search] **[ADDED]** **What Stands Between You and the Next Grade**
  A report now names the rules that still have to hold for the next letter. PDF and Markdown exports show the grade too.
- [Eye] **[CHANGED]** **No Grade When Something Was Not Checked**
  A scan that could not check everything the grade needs now shows no grade and says so, instead of a letter that only looks good.
- [ShieldCheck] **[ADDED]** **A Badge for Your Baseline Grade**
  A new badge shows the grade, the version of the rules and the date of the scan. It needs a verified domain and shows no grade once the scan is 30 days old. It is free on every plan, and badges you already use stay as they are.
- [ScanSearch] **[ADDED]** **Tests for JSON Requests**
  A new optional test sends test text through the JSON requests a site's own scripts make and looks for injection. It is off by default, needs a verified domain and never sends a password.
- [Key] **[ADDED]** **Passwords in Firebase Sign-Ins**
  Scans now report an email address and password written straight into a page's own Firebase sign-in.

---

## v4.2.28 - January 1, 2027
**Leaked Files and Easy Login Cookies**

Scans find private files at any address, and login cookies a stranger could work out.

### Changes
- [Search] **[ADDED]** **Private Files at Any Address**
  Scans now report a page address that hands out a database dump with email addresses or passwords, or a server log, whatever the file is called. Samples and course files are left out, and no row or line is copied into the report.
- [Search] **[ADDED]** **Tables of People and Open Storage**
  Scans now report a CSV table that lists people beside passwords, card numbers, identity numbers or dates of birth, and a storage bucket that lists its files to anyone.
- [Search] **[ADDED]** **Login Cookies That Are Easy to Guess**
  Scans now report a login cookie that is only the hash of something simple, such as a user number, because anyone can make the next one.
- [Search] **[ADDED]** **Cookies That Say Who Is an Admin**
  Scans now also report an unsigned cookie that says a visitor is not an admin or has an ordinary role, since visitors can change it.
- [Search] **[ADDED]** **Tokens of Private Package Registries**
  Scans find the login token in a served .npmrc file for any registry, not only npm's own.
- [CheckCircle] **[FIXED]** **Debug Cookies Named Correctly**
  A cookie of the PHP debugger Xdebug is no longer reported as a login cookie of Rails.

---

## v4.2.27 - January 1, 2027
**Keys, Login Codes and Backups Left in the Page**

Scans find more of the things that let a stranger into an account or a database.

### Changes
- [Search] **[ADDED]** **Keys of Eight More Services**
  Scans now recognise the secret key of Supabase, which opens the whole database, and the keys of Notion, Brevo, LangSmith, Buildkite, Prefect, ClickHouse Cloud and EasyPost.
- [Search] **[ADDED]** **Reset Tokens and Login Codes**
  Scans now report an API that sends a password reset token, a one-time login code or a two-factor secret back in its answer. The value itself is never shown.
- [Search] **[ADDED]** **Logins That Travel in the Open**
  Scans now report a script that puts a login token in a page address, and a script that sends its requests through a free public proxy.
- [Search] **[ADDED]** **Links to Database Backups**
  Scans now report a page that links to a database backup on the same site. Samples and course files are left out.
- [Search] **[ADDED]** **Permissions That Do Nothing**
  Scans now report a Permissions-Policy header that browsers cannot read, such as one in the old style, because they ignore all of it.
- [CheckCircle] **[FIXED]** **More Logins Checked in the Page**
  Scans find more scripts that compare a password in the page itself, and encryption in ECB mode. The finding about links that run code has a clearer name.

---

## v4.2.26 - January 1, 2027
**Passwords and Errors Left in the Open**

Scans find more passwords, database errors and debug pages that a site shows to everyone.

### Changes
- [Search] **[ADDED]** **Four New Checks**
  Scans now report server code that runs a visitor's input as a program, an API that lets every website read its answers, a page that prints a visitor's text back as HTML, and a stored password hash that anyone can read.
- [Search] **[FIXED]** **Passwords in Settings Files**
  The password check now reads the lines of .ini, .properties, YAML, JSON, wp-config and .netrc files. It also finds the login in a curl command that was left in a page comment.
- [Search] **[FIXED]** **More Database Errors and Debug Pages**
  Scans now know the errors of SQL Server, Prisma, Sequelize, SQLAlchemy, Hibernate and Redis, the debug pages of Laravel, Symfony and ASP.NET Core, and the open folders that Python, Tomcat and serve show.
- [Search] **[FIXED]** **Links That Change a Page**
  Scans now follow a value from a link through the page's own script to the place that shows it or runs it.
- [CheckCircle] **[FIXED]** **Fewer False Alarms About Passwords**
  A translation file or a form rule with a field named password is no longer reported as an answer that holds a secret.

---

## v4.2.25 - January 1, 2027
**Server Code That Trusts Its Visitors**

Scans find many more mistakes in server code that a site hands out by accident.

### Changes
- [Search] **[FIXED]** **Visitor Input Followed From Line to Line**
  Scans now follow what a visitor sent from the line that reads it to the line that uses it. That finds database queries, file downloads, server requests, login look-ups, record updates and AI prompts that trust it. Database queries are followed in JavaScript, Python and PHP.
- [CheckCircle] **[FIXED]** **Fewer False Alarms in Code**
  Scans no longer report a file that only names an XML library, a request to a fixed address that passes a header on, or a safe query that stands beside other joined text.

---

## v4.2.24 - December 31, 2026
**Real Problems the Scan Walked Past**

Scans find more messages, requests and crash reports that were written in a way the checks did not know.

### Changes
- [Search] **[FIXED]** **More Ways of Writing the Same Mistake**
  Scans now find more data that a page sends to any website packed as JSON, plain HTTP requests made with axios, jQuery or EventSource, the crash message that Node 15 and later print, and scripts that block pasting a password.
- [CheckCircle] **[FIXED]** **A Docs Link No Longer Hides a Finding**
  Checks skip code samples in documentation. A Documentation link in the menu or the word Example in the page title was enough to skip what came after it. An embed that only sends its own height is no longer reported.

---

## v4.2.23 - December 31, 2026
**One Problem, One Finding**

Four problems that a scan used to list two or three times now appear once each.

### Changes
- [Layers] **[CHANGED]** **Duplicate Findings Are Merged**
  A site without HTTPS, a SameSite=None cookie without Secure, a JSONP answer and a server version shown twice now give one finding each. It keeps the highest rating and lists the other checks that agree, so a score can go up a little. A cookie with another problem or a second server still gets its own finding.
- [CheckCircle] **[FIXED]** **Clearer Name for a Cookie Warning**
  One cookie warning said it was about HTTP pages, although it also appears on HTTPS pages. It now says what is wrong: browsers reject the cookie.
- [BookOpen] **[ADDED]** **Scam Check Explained in the Docs**
  The results page in the docs now explains what each answer of the scam check means, what it cannot tell you, and how to report a mistake.

---

## v4.2.22 - December 31, 2026
**DNS and Certificate Checks That Look in the Right Place**

Scanning a www address now checks the DNS records of the whole domain. 36 more DNS, email and certificate checks have saved examples that prove they work.

### Changes
- [Globe] **[FIXED]** **www Addresses Get the Full DNS Check**
  Signing keys, certificate rules and verification records belong to the main domain. A scan of a www address looked for them in the wrong place and found nothing, so you may see a few new DNS findings.
- [ShieldCheck] **[FIXED]** **More Precise Certificate Warnings**
  A certificate that is not valid yet now gets its own warning. When a certificate is not trusted, the scan also reports an outdated signature and weak encryption.
- [CheckCircle] **[FIXED]** **Fewer False DNS and Email Warnings**
  A DNS server that fails to answer no longer counts as a missing record. An email encryption policy (MTA-STS) that is switched off is no longer judged as if it were on.

---

## v4.2.21 - December 31, 2026
**Passwords Asked For Without HTTPS**

The scanner now warns when a site asks for a password over plain HTTP. 49 more checks also have saved pages that prove they work.

### Changes
- [ShieldCheck] **[FIXED]** **The Password Warning Works Now**
  A site that asks for a password before showing anything counted as unread, so this warning almost never appeared. It now works in every kind of scan and when you check a finding again. Nothing else on such a page is judged.
- [CheckCircle] **[FIXED]** **Fewer Warnings About Normal Pages**
  Pages kept in a cache no longer look like a server with a wrong clock. Cookies that name an author, cookies a browser keeps, comments about life hacks and articles about SvelteKit are no longer reported either.
- [Code] **[FIXED]** **Things It Used to Miss**
  The scanner now recognises Rails cookies with longer names, SOAP services in their usual spelling, SvelteKit sites, settings files loaded with a version number and stylesheets with an expiry date long past.
- [Database] **[IMPROVED]** **Clearer Descriptions**
  The descriptions for cache headers and inline styles now say what the check really looks at.

---

## v4.2.20 - December 31, 2026
**More Checks Proven, Two Brought Back to Life**

Over 200 more checks now have a saved page that proves they work. Writing those pages showed two checks that never really worked, and both do now.

### Changes
- [ShieldCheck] **[IMPROVED]** **Two Checks That Were Asleep**
  The check for login tokens that browsers may store never ran on the answers it was made for, and the check for batched GraphQL questions looked for the wrong thing. Both are fixed.
- [CheckCircle] **[FIXED]** **Fewer Warnings About Normal Sites**
  Sign-in links with a page to return to, guides about Docker Compose, security headers sent twice, buttons that open another site and links to someone else's admin page are no longer reported.
- [Code] **[FIXED]** **Error Pages and Build Files It Missed**
  The scanner now finds Express error pages, error traces from newer Ruby versions, newer pnpm lock files, backups linked from Amazon S3 in the older address style and React's development build.
- [Database] **[FIXED]** **The Right Reason When a Trial Is Refused**
  Starting a trial twice at the same moment could blame the email address. The message now says that the account already had its trial.

---

## v4.2.19 - December 31, 2026
**Checks Tested Against Real Pages**

About 100 more checks are now proven on saved pages. That turned up problems the scanner missed and alarms it should not have raised, and both are fixed.

### Changes
- [ShieldCheck] **[IMPROVED]** **Finds More Leaked Database Logins**
  The scanner now also recognises logins for hosted MongoDB, Redis without a user name and Azure SQL, and signed download links whose address is written the way HTML writes it.
- [Code] **[FIXED]** **Unsafe Code Is Read the Way People Write It**
  Webhook signatures compared with an ordinary equals sign, commands built in a template and short signing secrets of several words are now found. Django's current debug page and newer Compose files are too.
- [CheckCircle] **[FIXED]** **Quieter on Ordinary Pages**
  A setup guide with a sample login, a page that says Choose your location, an offline worker that repeats a request and an article about Rails are no longer reported as problems.
- [Database] **[IMPROVED]** **Clearer Wording for Two Checks**
  The texts for a secure cookie set over plain HTTP and for weak sign-in in an OpenAPI file now say what really happens.

---

## v4.2.18 - December 30, 2026
**Fresh Packages and a Quieter Log**

The packages VulnRadar is built on are up to date, and scanning an IP address no longer writes a warning to the server log.

### Changes
- [Package] **[IMPROVED]** **Packages Brought Up to Date**
  Almost every package VulnRadar uses is on a newer version, among them the ones that send email, copy backups to another server and show the payment form.
- [Server] **[FIXED]** **No Warning When You Scan an IP Address**
  A scan of a plain IP address made the server log a deprecation warning about the TLS ServerName. The scanner no longer sends an address where only a name belongs.
- [Mail] **[IMPROVED]** **A Proper Sender When the Mail Login Is No Address**
  If your mail relay uses a login such as apikey and no sender is set, emails now come from noreply at your own domain. The login is never shown as the sender.

---

## v4.2.17 - December 30, 2026
**Every Skipped Version on Discord**

Update past several versions and your Discord changelog channel gets the notes of each one, with a colour and, if you want it, a ping.

### Changes
- [MessageSquare] **[IMPROVED]** **Skipped Versions Are Posted Too**
  An update that jumps over versions now posts the notes of all of them to Discord, oldest first. It posts up to the newest 10 and links to the changelog for the rest.
- [Bell] **[ADDED]** **Ping a Role or Everyone**
  Under Admin, Settings, Advanced, the Discord changelog ping takes everyone, here or the ID of one role. It is off until you set it, and an update pings once.
- [Palette] **[IMPROVED]** **A Colour on Every Post**
  Each version has the colour of what it brings most: green for new things, amber for fixes, red for security, orange for breaking changes and blue for the rest.

---

## v4.2.16 - December 30, 2026
**Report a Scam Link**

Anyone can report a link as a scam or tell us that a warning is wrong, and our staff look at each report.

### Changes
- [Flag] **[ADDED]** **Report a Link as a Scam**
  Check a link on the Link Checker page and a button under the result reports it, no account needed. A report changes nothing until our staff have looked at it.
- [MessageSquare] **[ADDED]** **Tell Us When a Warning Is Wrong**
  Every scam warning has a button that says this isn't a scam, also above your own scan results. Reports from an account that has verified the site come first.
- [ShieldCheck] **[CHANGED]** **Staff Decisions Show in the Scam Check**
  A scam our staff confirmed is shown as one, with the date. For a site they cleared, our own rules stay out of it for 180 days, while warning lists still count. It is never called safe.
- [Lock] **[SECURITY]** **Little Data in a Report**
  A report holds the link without anything after a question mark, what you entered, the date and whether your account has verified the site. No name, email or IP address, and it is deleted after 180 days.
- [UserCheck] **[ADMIN]** **A Queue for Scam Reports**
  Admin has a Scam Reports tab. Check a reported link from the server without opening it yourself, then confirm it, clear the site or dismiss the report. You can withdraw a decision at any time.

---

## v4.2.15 - December 30, 2026
**100 Smaller Checks Tested Both Ways**

100 low and info checks went through the same test as the serious ones: a page with the problem and a page without it.

### Changes
- [CheckCheck] **[ENGINE]** **100 Low and Info Checks Proven**
  Each one now has a stored page it must report and a harmless one it must stay quiet on. Every new version has to pass the same pages.
- [ShieldCheck] **[FIXED]** **Fewer Small False Alarms**
  A cookie being deleted, drawing coordinates that look like phone numbers, a Cancel button that skips a form's checks and a tag that is commented out no longer count as findings.
- [ScanSearch] **[IMPROVED]** **Details We Missed**
  Scans now read form and viewport tags written without quotes, OpenAPI files in YAML, a second kind of New Relic browser key and the DNS zone settings behind a www address.
- [Lock] **[IMPROVED]** **Stricter About Unsafe Script Rules**
  A page that only mentions Next.js, Nuxt or Angular in its text no longer gets the exception meant for sites built with them, so an unsafe Content-Security-Policy there is now reported.
- [Pencil] **[FIXED]** **A Finding With the Wrong Title**
  The finding called Excessive Third-Party Domain Connections was really about scripts that use plain HTTP. Its title, explanation and fix now say so.

---

## v4.2.14 - December 30, 2026
**70 More Checks Tested Both Ways**

70 medium checks went through the same test as our most serious ones: a page with the problem and a page without it.

### Changes
- [CheckCheck] **[ENGINE]** **70 Medium Checks Proven**
  Each one now has a stored page it must report and a harmless one it must stay quiet on. Most of them needed a fix, and every new version has to pass the same pages.
- [ShieldCheck] **[FIXED]** **Fewer Alarms About Normal Pages**
  Frames from your own site, a cookie that remembers a theme, a PIN field with a short limit, an ordinary to-do note in code and a manual that names an error no longer count as findings.
- [ScanSearch] **[IMPROVED]** **Old Libraries and Open Redirects We Missed**
  Scans now find an old jQuery by the version in its folder name, a redirect that keeps the address in a variable first, and crash reports from Rust and Phoenix servers that we could not read before.
- [Tag] **[CHANGED]** **Three Ratings Lowered**
  An external entity in a SOAP message or an SVG is now medium instead of critical, because a scan can't see whether your server would read it. A Twilio key ID is now low, because it does nothing without its secret. Ten other checks now say more exactly what they found.
- [Gauge] **[IMPROVED]** **Less Time Spent Reading Pages**
  Checking the code of a page takes about a fifth less time in our tests.

---

## v4.2.13 - December 30, 2026
**Our Most Serious Checks, Tested Both Ways**

134 critical and high checks were tested on pages with the problem and on pages without it, and most of them needed a fix.

### Changes
- [CheckCheck] **[ENGINE]** **134 Serious Checks Proven**
  Each of these critical and high checks now has a stored page it must report and a harmless one it must stay quiet on. Most of them got one of the two wrong and are fixed. Every new version has to pass the same pages.
- [ShieldCheck] **[FIXED]** **No Alarm on Example Keys and Safe Code**
  A made-up key in a help page, code that already cleans its input, an article that quotes an error and a cookie policy that names a cookie no longer count as findings.
- [ScanSearch] **[IMPROVED]** **Real Problems We Used to Miss**
  Scans now find more keys, for example from Mistral, Cohere, Datadog and Pinecone. They also find broken DNSSEC when you scan the www address, SPF records that let any server send as you, and more ways of switching off certificate checks in code.
- [Lock] **[FIXED]** **Clearer Certificate Results**
  A certificate from a private authority was called self-signed. It is now reported as not trusted, which is what visitors see.

---

## v4.2.12 - December 29, 2026
**Scam Links and Fewer False Alarms**

Paste a link to see whether it shows signs of a scam, and 23 checks no longer raise alarms on ordinary pages.

### Changes
- [ShieldQuestion] **[ADDED]** **Check a Link for Signs of a Scam**
  The Link Checker page has a new box. Paste a link, no account needed, and see where it leads, what the last page asks for and how old its domain is. You get one of five answers, with the reasons and what we could not check. It never says a link is safe. The same answer shows above the results of your own scans.
- [ShieldCheck] **[FIXED]** **No Alarm on Harmless Pages**
  23 checks also fired on harmless pages, such as an article quoting an error or a login form that refuses a common password. They now tell the two apart. PHP errors printed as HTML were missed before and are found now.
- [BarChart3] **[ENGINE]** **Severity That Matches the Proof**
  Ten checks were rated by the worst case instead of by what they can prove, and are now lower. A token in a link is medium instead of critical, for example, and a missing doctype is info. A site's grade can change with its next scan.
- [FileSearch] **[IMPROVED]** **Form Tests Reach More Forms**
  The active form tests now also fill text areas and choice lists, so contact and comment forms are tested. A form gets up to 6 test messages per scan, even when it is on many pages. A form left on a delete or payment choice is not sent.
- [MessageSquare] **[FIXED]** **A Steadier Chat in Your Language**
  The AI chat sometimes mixed Chinese words into other languages. A chat that is not in English now uses one model that does not do this, from the first answer to the last.
- [Crown] **[FIXED]** **Renamed Discord Roles Keep Working**
  Renaming a badge's role in the Discord server used to stop that badge from showing there. VulnRadar now remembers the role itself, not only its name.

---

## v4.2.11 - December 29, 2026
**Badges on Discord**

You can show your badges as roles in our Discord server, and connecting Discord no longer adds you to it.

### Changes
- [Crown] **[ADDED]** **Your Badges as Discord Roles**
  Turn on "Show my badges as roles in the Discord server" in Profile, Social, and each badge that has a role shows there. It is off until you turn it on. The roles come off when a badge or plan ends, when you turn it off, and when you disconnect Discord or delete your account.
- [UserCheck] **[FIXED]** **Connecting Discord No Longer Adds You to the Server**
  Signing in with Discord or connecting it used to add you to our server without asking. Now you join only when you press Join server or agree to it while turning on roles.
- [Newspaper] **[ADDED]** **Release Notes in Your Discord Channel**
  If you host VulnRadar yourself, you can set a Discord webhook in the admin settings. After an update, the server posts that version's release note there once.

---

## v4.2.10 - December 29, 2026
**Truer Results and Better Answers**

Scans no longer call a quoted database error an injection or a refused test a clean result, and the AI chat answers what you asked.

### Changes
- [KeyRound] **[ADDED]** **Stripe, OpenAI and Other Keys in Scripts**
  A scan now also finds Stripe, OpenAI, Anthropic, OpenRouter, xAI, SendGrid, Slack and other secret keys and database passwords in a site's own script files, each provider as its own finding. It reads up to 60 files per page and says when it could not read them all.
- [ShieldCheck] **[FIXED]** **Fewer False SQL Injection Alarms**
  A page that only quotes a database error, such as a help article, could be reported as a critical SQL injection. The scan now reports one only when a quote mark causes the error twice and the same text without it does not.
- [AlertTriangle] **[FIXED]** **A Blocked Test Is Not a Clean Result**
  When a site refuses an active test or does not answer it, the scan now says the active tests did not finish, where it used to look as if nothing was found. One slow test also no longer hides what the others found.
- [MessageSquare] **[IMPROVED]** **Vera Answers What You Asked**
  The AI chat now reads the whole conversation before it answers, and gives server settings only when you ask for a fix. It gets every finding's fix steps in one look-up, so "fix everything" no longer runs out halfway, and it links only to guides that exist.
- [CalendarClock] **[ADDED]** **Run a Schedule Now**
  The round arrows on a scheduled scan now run it straight away. It uses one of your scans, and the next planned run still comes. Resume a paused schedule first.
- [Languages] **[FIXED]** **Translations Without Stray Words**
  Some AI translations of findings and support replies came back with a word from another language. Each one is now checked, asked for again once if needed, and left in English if it is still wrong. If you host VulnRadar yourself with MiniMax M3.1 Flash, translations now use M4, which costs about five times as much per word, and stored finding translations are made again when needed.
- [Bell] **[FIXED]** **Notices Reach Visitors Too**
  Pop-ups and small notices that staff write for people who are not signed in never appeared. They do now, and a visitor still gets only the ones meant for everyone or for guests.
- [Tag] **[CHANGED]** **No AI Tags on API Scans**
  A scan started with an API key, such as one from CI or the command line, no longer asks your AI provider for a tag. It keeps the tags the rules give it.
- [Wrench] **[FIXED]** **Two Smaller False Alarms**
  A missing doctype is no longer reported on JSON or a plain-text answer. A login form that posts to the site's own address over HTTP is no longer also said to post to another site.
- [Gauge] **[IMPROVED]** **Less Waiting on a Busy Server**
  The time limit that stops a stuck check is now shared by the checks on a page. Setting it again for every small group of checks could take longer on a busy server than the checks themselves, so scans of many pages should finish sooner. The checks and their limits have not changed.

---

## v4.2.9 - December 28, 2026
**Patched Image, AI That Thinks as Hard as Needed**

The Docker image moves to Node.js 22.24.0 with patched system packages, and the AI features use fewer tokens for the same answers.

### Changes
- [ShieldCheck] **[SECURITY]** **A Patched Docker Image**
  The published image moves from Node.js 22.23.5 to 22.24.0, a Node.js security release, and now takes Alpine's own fixes for OpenSSL, BusyBox and zlib when it is built. If you build from source, update Node.js too.
- [Sparkles] **[IMPROVED]** **The Right Amount of Thinking**
  With a MiniMax model such as M3.1 Flash or M4, every AI request now says how hard to think: medium for checking findings, code review and chat, low for summaries, tags and translations. A critical or high finding the scanner is unsure of still gets the most. Findings on the same page can also share one copy of that page.
- [FileText] **[ADDED]** **AI Use in the Server Log**
  If you host VulnRadar yourself, the server log now has one line per answered AI request with the feature, the model, the thinking level and the tokens. It never contains the text.

---

## v4.2.8 - December 28, 2026
**Backups Before Updates, Less Shown to Strangers**

VulnRadar now backs up its database before every update, shows strangers less about sites nobody verified, and masks passwords and keys in results.

### Changes
- [Database] **[ADDED]** **A Backup Before Every Update**
  Every way of updating now backs up the database first: the Updater page, npm run db:migrate and the first start of a new Docker image. If that backup fails, the update stops and says why. You can also choose how often automatic backups run.
- [Eye] **[SECURITY]** **Strangers See Less of Unverified Sites**
  Anyone can scan a public website, so its owner may not know about the report. Until the person who ran the scan verifies the domain, public pages, badges, the API and search previews show the grade, the risk score and the header, TLS, DNS and email results. Exposed files, secrets, code findings, software with known CVEs and active test results stay hidden, for old scans too.
- [Lock] **[CHANGED]** **New Accounts Start Private**
  Scans on a new account are private until you choose otherwise. Existing accounts keep their setting and see one notice about it, with a button to go private.
- [KeyRound] **[SECURITY]** **Passwords and Keys Are Masked**
  A finding now shows only the first and last characters of a password, key or token. The same goes for everything sent to an AI provider, including tokens inside links. Self-hosters can mask older results with npm run db:mask-saved-secrets, which only counts them until you add --apply.
- [Users] **[FIXED]** **Your Scans Leave a Team With You**
  When you leave a team or are removed, it can no longer open the scans you shared with it. They stay in your own History. This also covers people who left earlier.
- [ShieldCheck] **[SECURITY]** **Common Passwords With an Ending**
  A new password like Password123! or Welcome2024! is now refused. Existing passwords keep working.
- [Gauge] **[IMPROVED]** **Faster Checks, Fair on a Busy Server**
  The time limits on checks cost much less, so a page is checked faster. Time spent waiting for a busy server no longer counts against a check. A crawl that ran out of time looking for pages now says so.
- [Wrench] **[FIXED]** **Clear Answers to Bad Requests**
  A request with a malformed body or id now gets a clear error instead of a server error. Staff can no longer reset their own usage limits.

---

## v4.2.7 - December 27, 2026
**Security Fix**

Security fix, please update.

### Changes
- [ShieldCheck] **[SECURITY]** **Security Fix**
  This release fixes a security problem in the scanner. Update as soon as you can.

---

## v4.2.6 - December 27, 2026
**Fewer False Alarms, Keys in Script Files**

Ordinary library code is no longer reported as a flaw, leaked keys are found in a site's own script files, and scheduled scans stop missing days.

### Changes
- [ShieldCheck] **[FIXED]** **Fewer False Alarms on Library Code**
  We ran every page check over 540 script files of common libraries and apps, core-js among them. Eleven checks took harmless code in them for a flaw, one of them for a critical one. Each now needs real evidence before it reports.
- [KeyRound] **[ADDED]** **Keys in a Site's Own Script Files**
  A scan now also reads the scripts a page loads from its own address and looks for keys in them, such as a GitHub token or an AWS secret key. That is where build tools put a leaked key. The finding names the file. It reads up to 20 files per page and says nothing about keys that belong in a browser.
- [Timer] **[ADDED]** **Blind SQL Injection by Timing**
  Some pages run a visitor’s value as SQL without showing any sign of it. The probe asks MySQL, MariaDB or PostgreSQL to pause for up to 2 seconds through a page’s parameters. It reports a page only when the time it takes follows five pauses in a row, so a slow server does not cause a report. Each pause happens once per query, never once per row. It sends only GET requests, is off by default and needs a verified domain. SQL Server and Oracle are not covered.
- [RefreshCw] **[FIXED]** **Schedules That Do Not Miss a Day**
  A daily scan could skip a day after you resumed or edited its schedule, or when the site's name did not resolve for a moment. The day now counts, and a run stopped by something short is tried again a few minutes later, up to 5 times.
- [Globe] **[FIXED]** **Port Scans of a Subdomain**
  A port scan of a subdomain asked for the token file on that subdomain, even when the main domain already had it. The main domain's file now counts when both are at the same address. A subdomain on another server still needs its own file.
- [FileText] **[ADDED]** **The Token File Stays in View**
  Once a domain was verified over DNS, there was no way to find the token file again. Verified domains now have a Verification button that shows the DNS record and the file.

---

## v4.2.5 - December 26, 2026
**XSS in Page Parameters**

A new opt-in probe tests whether a link to your site can carry script into the page, and the form probes now read search forms the way a browser does.

### Changes
- [Crosshair] **[ADDED]** **XSS in Page Parameters**
  The probe puts a random word in the address of a page and looks where it is printed: in the text, an attribute, a comment, a script or a link. It then sends one value made to get out of that spot and reads the answer the way a browser does. It sends only GET requests, to parameters the page itself shows, and like every active probe it is off by default and needs a verified domain.
- [Search] **[FIXED]** **Search Forms Read as a Browser Does**
  Many search forms do not say how they are sent, and a browser then puts the search in the address. The probes took those forms for POST: some skipped them, others sent a request the site does not expect. All of them now follow the browser.
- [Trash2] **[ADDED]** **Delete a Repo’s Scans**
  Taking a repo off your list on the Repos page now deletes its past scans too, after asking you. Scans of repos you removed earlier are listed there with a Delete button, also when GitHub is disconnected. Before, nothing in the app could delete them, and the badge page kept listing them.
- [Globe] **[IMPROVED]** **Result Titles Lose the Last Slash**
  The title of a scan result now reads example.com instead of example.com/, in your history, on the dashboard, on shared pages and in the domain panel. The full address beside it is unchanged.

---

## v4.2.4 - December 26, 2026
**Lighter Pages**

Every page is about 250 KB lighter, and the app's pages no longer move while they load on a slow phone.

### Changes
- [Zap] **[CHANGED]** **Only the Words a Page Needs**
  Every page carried the text of the whole app, so opening the pricing page also downloaded the scan results, the settings and the support inbox. A page now gets its own words. The sign-in page is less than a third of what it was.
- [Layout] **[FIXED]** **Pages That Hold Still**
  On a slow device the browser showed a page it had half of, and the filters in the history or the buttons in a panel slid sideways as the rest came in. The app's own pages now appear in one piece.

---

## v4.2.3 - December 26, 2026
**Fifty More Products by Version**

The scanner now checks the version of 66 products against their known flaws. It was 16.

### Changes
- [ScanSearch] **[ENGINE]** **66 Products Checked by Version**
  When a site shows the exact version of its software, we look up the flaws known for that version. That now covers build servers, dashboards, wikis, trackers, forums and webmail such as Jenkins, Grafana, Jira, Confluence, Gitea, Cacti and Zabbix, more web servers such as lighttpd, Jetty and OpenResty, and Joomla, WooCommerce and Concrete CMS. A product that hides its version is still named, without a guess about its flaws.
- [Globe] **[FIXED]** **The Subdomain List Arrives Later**
  A scan that ended before the search for subdomains was done left the list out and did not say so. The list is now added to the result when it is ready. Until then, or if the search fails, the API says subdomainsSkipped.

---

## v4.2.2 - December 26, 2026
**Schedules That Review Themselves**

A scheduled scan can have AI check what it found and email you the summary.

### Changes
- [CalendarClock] **[ADDED]** **AI Review for Scheduled Scans**
  Tick Review with AI on a schedule, and after each run that works AI checks every finding and writes a summary. Both are saved with the scan, and the summary is in the report email. It is off until you turn it on. It uses your AI allowance, then your AI credits, or your own AI key. If it cannot finish, the schedule's row says why, and the scan is still complete.

---

## v4.2.1 - December 26, 2026
**Known Flaws That Were Not Yours**

An up-to-date server or CMS was reported with hundreds of flaws from old releases. Scan again and they are gone.

### Changes
- [ScanSearch] **[ENGINE]** **Only the Flaws of Your Version**
  The public flaw database we ask stopped looking at the version we sent, so a site on a current WordPress, PHP, Apache or nginx was told it had every flaw ever filed under a single old release. We ask in a way that works now, and check each answer against your version ourselves before we show it. If a scan listed something like 389 known flaws, scan again.

---

## v4.2.0 - December 26, 2026
**Everything in Your Language**

The docs, the check pages, the legal pages, the admin panel, your scan results and your reports now read in all six languages.

### Changes
- [BookOpen] **[CHANGED]** **The Docs in Six Languages**
  Every docs page, its menus and its search now follow the language you picked. Commands, header names and setting names stay as you have to type them.
- [ScanSearch] **[CHANGED]** **Findings and Checks You Can Read**
  The name and description of every check are translated, on your results, in the history and on the public check pages. The long fix guide is still translated when you open it.
- [FileSearch] **[CHANGED]** **Reports in Your Language**
  PDF, Markdown and compliance reports are written in the language you use the site in. The PDF stays in English for Japanese, because its fonts have no Japanese letters.
- [Globe] **[CHANGED]** **The Legal Pages, Translated**
  The terms, the privacy policy and the other legal pages can be read in all six languages. The English version is the one that counts, and every translated page says so at the top.
- [List] **[FIXED]** **Error Messages and Menus**
  Messages that came from the server were English whatever you had picked, and so were some menus and release notes. They follow your language now. The API still answers in English, so your scripts keep working.
- [KeyRound] **[ADDED]** **API Keys That Do More**
  A key can now manage your webhooks, compare two scans, fetch a scan's screenshot, and mark a finding as fixed or accepted. Managing webhooks and marking findings each need their own permission, which no key has until you tick it.
- [CalendarClock] **[FIXED]** **Scheduled Port Scans That Could Not Run**
  A schedule could ask for a port scan and quietly go without it when the site did not serve your domain's token file. The result and the schedule now say it did not run and what it needs, and the API answers portScanSkipped.
- [KeyRound] **[ENGINE]** **Leaked Cloudflare Tokens Are Found**
  The check for a Cloudflare key in a page only knew the oldest kind. It now also finds the tokens Cloudflare issues today, and leaves placeholders alone.
- [Users] **[SELFHOST]** **The Admin Panel in Six Languages**
  The admin panel, the description of every setting and the audit log follow the language of whoever is reading. Log files and the names of settings stay in English.

---

## v4.1.1 - December 26, 2026
**A Way Back Into Referrals**

Leaving the referral program can be undone, and a scan that left pages out no longer looks complete.

### Changes
- [Users] **[FIXED]** **Join the Referral Program Again**
  Leaving used to be final, with no button and no way for staff to help. You can join again now and get the same code and link back, so links you already shared work. A code staff turned off stays off. The program terms say so too, as version 1.2.
- [Bug] **[FIXED]** **Scans of Named Pages Say When Some Were Left Out**
  A list of pages longer than one scan may read was cut short without a word. The result is now marked partial, the way a site with too many pages already was.
- [Bug] **[FIXED]** **What a Scheduled Run Costs**
  The API reference said every scheduled run spends one daily scan. A run that crawls the site spends one per page.
- [BookOpen] **[FIXED]** **The Python Package in the Docs**
  The docs still called the vulnradar package on PyPI broken. It has worked since its version 3, so they now show how to install and use it.

---

## v4.1.0 - December 25, 2026
**Stricter Grades and API Keys That Do More**

Grades now follow what a scan really found, whole-site scans say what they left out, and an API key can manage badges, schedules, share links, tags and domains.

### Changes
- [KeyRound] **[ADDED]** **API Keys That Can Do More**
  A key can now manage your status badges, scheduled scans, share links, tags and domains, and read what each plan allows. Each part has its own permission, and no key gets a new one until you tick it. Keys still cannot touch sign-in, billing, teams or other keys.
- [Gauge] **[CHANGED]** **Grades That Match the Findings**
  A site with a high finding the scanner is sure of can no longer grade A, and neither can one that sends none of the four main security headers. Both stop at B, and the explanation under the grade says why. Scans you already have keep their grade until you run them again.
- [Crosshair] **[ADDED]** **Three New Active Probes**
  On a domain you have verified, a scan can now test a page's own parameters for path traversal, blind SQL injection and header injection. You choose them yourself: they are off by default, send only GET requests and report only what the answer proves.
- [ScanSearch] **[FIXED]** **Whole-Site Scans Say What They Left Out**
  A page you named that could not be scanned is listed with its reason, and a site larger than your page limit is marked partial. The same problem on many pages is now one finding, and deleting a whole-site scan removes its pages too.
- [CalendarClock] **[ADDED]** **Keep Only the Newest Scheduled Result**
  A schedule can delete its older results for a site each time it finishes, so a daily scan behind a badge does not fill your history. Scans you started yourself and scans with a share link always stay.
- [Globe] **[FIXED]** **Schedules Accept a Plain Address**
  example.com now works without https:// in front of it. When a schedule cannot be saved, the message says whether it is the address, a domain you have not verified, or your plan.
- [Link2] **[ADDED]** **A Notice Before You Leave the Site**
  A link to another website first shows where it goes, with a stronger warning when the address came from a scan or an AI answer. You can turn it off for each site you trust, but not for those addresses.
- [List] **[ADDED]** **A Public Roadmap**
  The new roadmap page, linked from the front page, lists what the next releases bring.
- [Bug] **[ENGINE]** **Fewer False Alarms**
  Guides that mention default passwords, file paths or version numbers are no longer reported for their own text. Linking to API docs you publish on purpose is now a note, not a finding against you.
- [Layers] **[FIXED]** **Bulk Scans of 250 Addresses**
  The API stopped a bulk scan at 100 addresses, even on a plan that includes 250.
- [Bug] **[FIXED]** **Dialogs Stay Clear of the Banner**
  While an announcement was showing, a tall dialog on a phone had its title and close button hidden behind it.
- [Sparkles] **[SELFHOST]** **Ask AI to Review Drafted Checks**
  Admin > Check Research can have your server's own AI model read the waiting drafts. It turns on the ones it is sure about and leaves the rest for you with a reason. It never edits, rejects or deletes, and the audit log says when the AI decided.
- [FileSearch] **[SELFHOST]** **More Advisories Become Checks**
  One version range that could not be read used to set a whole advisory aside. The readable ranges are now used, and the draft says what was left out. Matching advisories can also be exported as JSON.
- [Search] **[SELFHOST]** **Search in Hosts & Shares**
  Admin > Hosts & Shares has a search box for hosts and for public shares, which can also be found by the owner's email.
- [ServerCog] **[SELFHOST]** **Updates Check the Disk First**
  The updater stops before it downloads anything when the server is nearly out of disk space, and says how much is needed.
- [Tag] **[SELFHOST]** **One Staff Tag**
  Staff accounts already show a STAFF tag, so the separate Staff badge is no longer one of the default badges. If you delete it, it stays deleted.

---

## v4.0.3 - December 25, 2026
**Referrals and Phone Menus**

The referral program could not be joined in 4.0. It can now, and the smaller things that got in the way are fixed with it.

### Changes
- [Users] **[FIXED]** **Joining the Referral Program**
  Joining failed with an error for everyone. It works now, on every database, and needs no manual step after the update.
- [UserCheck] **[ADDED]** **A Referral Partner Badge**
  Members of the referral program wear a badge while their code works. Everyone who joined before this update gets it too.
- [Smartphone] **[FIXED]** **Menus That Stay Closed on a Phone**
  Swiping a menu down made it jump back up for a moment before it closed. Menus and phone dialogs now slide off the screen from where you let go.
- [Eye] **[FIXED]** **Discord Pictures Stay Up to Date**
  Changing your picture on Discord left a broken image here. It is now updated each time you sign in with Discord, and a picture that cannot be loaded shows your initial.
- [Settings] **[SELFHOST]** **Referral Members in the Admin Panel**
  Admin > Referrals lists everyone who joined, also before their first sign-up, and lets staff with the right to grant credits swap a member's code for one they choose. The old code and its link stop working at once.
- [CalendarClock] **[FIXED]** **Pausing a Scheduled Scan**
  The pause button on a schedule only ever resumed it, and a paused schedule could not be started again. Both work now.
- [Sparkles] **[SELFHOST]** **MiniMax M3 Is Ending**
  MiniMax ends its M3 model on December 28, 2026, so it is no longer in the model list. If Admin > Settings > AI, AI_MODEL or your own AI settings name MiniMax-M3, change it to MiniMax-M4 or MiniMax-M3.1-Flash before then. The default, M3.1 Flash, is not affected.

---

## v4.0.2 - December 24, 2026
**Clearer Numbers and a More Careful Assistant**

Small fixes from the first days of 4.0: numbers that are easy to read, menus without an outline, an assistant that checks before it compares, and updates that work on a hosting panel.

### Changes
- [Sparkles] **[IMPROVED]** **A More Careful Assistant**
  Vera now looks up the facts on both sides before it says which release or plan is bigger or better, and checks its source again when you doubt an answer instead of defending it. The 4.0.0 notes also say plainly that it is the largest release so far.
- [Table2] **[FIXED]** **Numbers With Thousands Separators**
  Daily scans, history, page counts and the admin tables now write 12,345 instead of 12345, in the form your language uses.
- [ScanSearch] **[IMPROVED]** **What Counts as a Daily Scan**
  The daily usage card now says that every page scanned counts as one, whether the scan came from the site, the API or a schedule. The counting itself has not changed.
- [Eye] **[ADDED]** **Show Your Reason on a Shared Scan**
  A note on a finding can now be shown to your team and to anyone with the share link, so they can see why it is marked as accepted or not being fixed. It is off for every note until you switch it on, and the assignee and due date always stay private. A long note folds behind a More button.
- [Heart] **[FIXED]** **Donate Without Leaving the Page**
  The donate page sent everyone to a Stripe link that no longer worked. It now has its own card form: pick an amount from $5, no account needed, and Stripe emails the receipt if you leave an address. A self-hosted copy points to the project's own page.
- [Mail] **[FIXED]** **Emails That Fit and Match**
  Every email now shrinks to the screen by itself: in phone mail apps that drop an email's style rules, all of them ran off the side. Long names and addresses wrap, every email carries its label beside the logo, and the two confirmation-code emails for security settings now arrive in your language.
- [Menu] **[IMPROVED]** **Menus Without the Outline**
  The row under the mouse shows a hover colour and no box. The outline still appears when you move through a menu with the keyboard.
- [Languages] **[FIXED]** **Severity Words That Agree**
  In Spanish and other languages the severity after a number now has the right form, and the AI choice dialog's buttons no longer get cut off.
- [Search] **[IMPROVED]** **Docs Search Suggests Pages**
  The docs search shows a few pages worth reading before you type, and its button no longer wraps onto a second line.
- [Settings] **[FIXED]** **Lighter Pages That Open in Place**
  Opening a link straight to a settings section, such as Billing, no longer shows General as the selected one first. The dashboard no longer jumps down on a phone when it was slow to load. Every page outside your settings is about 100 KB lighter, because it no longer carries the words of the settings and the emails.
- [Shield] **[FIXED]** **Clearer Note on Framework CSPs**
  The note about 'unsafe-inline' on a Next.js, Nuxt or Angular page now says what it means for styles and what it means for scripts, and its example uses a nonce.
- [FileSpreadsheet] **[SELFHOST]** **Export Matching Advisories**
  Admin > Check research can export every advisory your filters match as a CSV file. A run that only reached its limit says there is more to read instead of finishing with errors, and a CVE that needs a certain platform, such as Windows, is no longer drafted as a check.
- [RefreshCw] **[SELFHOST]** **Updating on a Hosting Panel**
  The updater unpacks releases inside the app folder instead of the system's temporary folder, which is often too small on a panel such as Pterodactyl. It also finds cosign at data/bin/cosign, where an update leaves it alone.
- [Server] **[SELFHOST]** **The Ready Line Is Back**
  The server prints a Ready in line when it has started, which hosting panels wait for before they show it as running. Installing no longer warns about packages whose install scripts are not needed.

---

## v4.0.1 - December 24, 2026
**Small Fixes After 4.0.0**

What the first day of 4.0 on a live server turned up: a history search that looked like an empty account, a DNS record that could not be copied twice, and settings that did not reach everything they name.

### Changes
- [Search] **[FIXED]** **A History Search That Finds Nothing**
  Searching your scan history for something that matched no scan hid the search box and said you had not run any scans. It now says nothing matched, and the search box and filters stay where they are.
- [Globe] **[FIXED]** **Your Domain's DNS Record Can Be Copied Again**
  Attack Surface now shows the Type, Name and Value of the verification record for any domain of yours that is not verified yet, each with its own copy button. If a check fails because the record is on the wrong name, or because the name was pasted as the value, it says so.
- [ScanSearch] **[FIXED]** **Whole-Site Scans Finish What They Start**
  On a slower site, a whole-site scan could end as partial because its check for exposed files ran out of time after 12 seconds. That check now gets longer in a whole-site scan, with no more requests at once than before. A link that leads to another site no longer makes the scan partial either, except in a signed-in scan, where it means the login was lost.
- [CheckCheck] **[FIXED]** **Fewer False Alarms**
  SPF ending in ~all is now information only when an enforcing DMARC policy covers the domain. A link to another site's config.json is no longer reported as a leak on yours. A help article with account in its address is no longer read as a signed-in page. Pages that Cloudflare adds under /cdn-cgi/ are no longer scanned as yours.
- [Link2] **[FIXED]** **Links With & in Them**
  A whole-site scan asked for some addresses with &amp; still written in them, so it could read the wrong page. It now reads the address the way a browser does.
- [Shield] **[FIXED]** **The Content Security Policy Examples Are Complete**
  Pasting one of the examples for a missing Content Security Policy could bring up three new findings, because only the Next.js example set every directive. Now they all set object-src, base-uri and form-action, and all but the HTML meta tag, where browsers ignore it, set frame-ancestors.
- [Monitor] **[FIXED]** **Page Screenshots in One Click**
  Capture screenshot takes the screenshot straight away instead of asking a second time. The line under it still says that it uses your live-browser minutes.
- [Mail] **[SELFHOST]** **The Support Email Setting Applies Everywhere**
  The support address saved in Admin > Settings now reaches every page and every email. Before, it reached only staff alerts and the legal pages, and the rest needed an environment variable and a rebuild. A saved address wins over the environment, and SUPPORT_EMAIL wins over NEXT_PUBLIC_SUPPORT_EMAIL.
- [Network] **[SELFHOST]** **A Proxy the App Does Not Trust Is No Longer Silent**
  When a reverse proxy sends visitor addresses but is not on the trusted list, every visitor looks like the proxy. The log and System Health now say so, name the proxy's address and give the TRUSTED_PROXY_CIDR line to add. What is trusted by default has not changed.
- [Sparkles] **[SELFHOST]** **Choose the AI Model in the Admin Panel**
  Admin > Settings > AI has a list of models, or you can type a model id. It applies without a restart. AI_MODEL in the environment still works when nothing is saved.
- [Lock] **[FIXED]** **Staff Can Sign In During Maintenance**
  The maintenance page has a Staff sign in link again, in all six languages.
- [Settings] **[FIXED]** **Customized Means What It Says**
  Admin settings marked a setting as Customized even when it was saved with the shipped value. The mark now appears only when the value differs.
- [Database] **[SELFHOST]** **A Clearer Database Encryption Warning**
  The warning about an unencrypted database connection now explains that a database on the same server causes it too when the app reaches it through a public address.
- [Server] **[FIXED]** **Building from Source on a Small Server**
  npm run build stopped on servers where Node limits itself to about 2 GB, even with memory to spare. It now raises that limit itself. The build still peaks at about 4.5 GB, so use a machine with 8 GB, or the Docker image. The number of checks is the same: a scan still runs 1,110+.
- [Settings] **[SELFHOST]** **A Shorter .env.example**
  The example environment file now lists only what Admin > Settings cannot change, plus the few variables still needed beside it, such as the maintenance switch for when the database is down. No variable stopped working: an environment value still applies, and a value saved in Admin > Settings is used before it.
- [CalendarClock] **[FIXED]** **Release Date in the 4.0.0 Notes**
  The 4.0.0 notes gave the wrong day for the 4.0 release. It came out on December 23, 2026. The date the plan changes start, March 2, 2027, was right and has not moved.

---

## v4.0.0 - December 23, 2026 **(highlights)**
**The Things That Were Written Down Twice**

The largest release so far, with over 2,900 commits against about 1,150 for 3.0, and a pass over the whole product rather than one part of it. The theme that kept returning was facts written down in more than one place: a pagination parser copied seven times, a protocol list that silently dropped nine of the fifteen targets its sibling route accepts, API docs describing response shapes the routes do not return, and an example environment file that broke signup for anyone who copied it. Where a second copy earns its place it now has a test holding it to the first; where it did not, it is gone. Alongside that: admins can test a broadcast and save their own templates, the CLI's exit codes finally separate a failed security gate from a failed run, everything draggable works from the keyboard, and a set of performance fixes removed waiting that did not need to happen. Read Breaking Changes before upgrading.

### Changes
- [Container] **[BREAKING]** **Docker Image No Longer Includes npm**
  The image used to ship npm, npx, corepack and yarn from its Node base, and the server never used any of them. That copy of npm also carried old versions of tar and cross-spawn with known security problems, which made the image fail vulnerability scans. They are removed, so the image only has Node. If you run VulnRadar from the Docker image, the database commands change: use docker compose run --rm app node scripts/migrate/migrate.mjs instead of npm run db:migrate, and node scripts/backup-db.mjs and node scripts/restore-db.mjs for backups and restores. The docs, the admin panel and the scripts' own help now show these commands. Installs from source can keep using npm run.
- [CreditCard] **[BREAKING]** **Four Plans: Free, Pro, Team and Business**
  Free, Core Supporter, Pro Supporter and Elite Supporter are replaced by Free at $0, Pro at $9, Team at $29 and Business at $79 a month. Billed yearly, you get two months free (ten monthly payments for the year). Every check runs on every plan. Every export (the compliance-mapped report included), diffing, the CLI, the GitHub Action, the basic badge, share-link expiry and email alerts stay free. Pro adds 10 monitored sites checked daily, Slack, Discord and Microsoft Teams alerts, an alert when a scan comes back worse, the badge builder, opening GitHub issues from findings, 200 scans a day and a bigger AI allowance. Team adds 30 sites every 6 hours and teams of up to 10 with roles. Business adds 100 sites checked hourly, teams of up to 50 and 7 years of history. Features that are not built yet, such as SSO or white-label reports, are not sold and are not on the pricing page.
- [Gauge] **[BREAKING]** **Every Plan Limit Is Now a Number**
  Nothing is unlimited any more. Per plan (Free, Pro, Team, Business): scans a day 20, 200, 750 and 2,000; scans at once 1, 3, 5 and 10; pages per deep scan 25, 100, 250 and 500; URLs per bulk scan 5, 25, 100 and 250; API requests a day 100, 5,000, 20,000 and 50,000; webhooks 1, 5, 25 and 100; live-browser minutes a month 10, 60, 300 and 1,000. This replaces the 20,000 API requests a day cap Elite was going to get. Elite's unlimited API keys, webhooks and scheduled scans become 25, 25 and 30 on Team. Free drops from 25 scans a day to 20, from 3 monitored sites to 2, and from 30 browser minutes to 10. Pro Supporter's team and 3 seats are not part of Pro.
- [CalendarClock] **[BREAKING]** **Nothing Changes Until the Plan-Changes Date**
  The new limits and gates start on a date an admin sets in Admin > Settings > Billing: 2027-03-02 as shipped, ten weeks after 4.0.0 came out on December 23, 2026. Until then every account keeps the higher of its old and new limits, every feature that moves behind a plan stays on for everyone, and no scan history is deleted or hidden. Signed-in users see a notice on the dashboard and the Billing tab with the date and a link to their data export under Profile > Data, so they can take their history with them before anything changes.
- [Crown] **[BREAKING]** **What Moves Behind the Pro Plan**
  From the plan-changes date these need Pro: creating a webhook in the Slack, Discord or Microsoft Teams format or switching one to it, the scan.regressed webhook event (the regression email stays free), saving custom badge options, and opening GitHub issues from findings. Every export format, the compliance-mapped report included, and choosing a share-link expiry stay free. Chat webhooks and saved badges you already have keep working. Only creating or changing them is refused.
- [Database] **[BREAKING]** **Scan History Kept for a Window per Plan**
  Scan history is kept for 6 months on Free, 2 years on Pro, 3 years on Team and 7 years on Business. You can still delete or unlist your own scans at any time. The window is enforced only from the plan-changes date, never before it, and never on an instance with billing turned off, so a self-hosted install keeps everything. If you want older scans, export them first.
- [Code] **[BREAKING]** **CLI Separates Failed Checks From Failed Runs**
  The command-line tool used to finish with the same signal whether your site failed a security check or the tool itself could not run, for example because of an expired key or a network problem. Those are now different signals, so a pipeline can tell a real problem with your site apart from a tool error. If your pipeline treats any failure the same way, nothing changes. If it checks for a specific number, update it to also handle the new one.
- [Webhook] **[BREAKING]** **Webhook Type Is Now Validated**
  The webhook type field used to accept anything, but delivery only understood the valid values. A webhook saved as "Discord" instead of "discord" silently sent plain data instead of a formatted message while still reporting success. The field is now checked, and anything that is not one of the valid options is rejected. If you create or update a webhook, use one of those values exactly, or leave the type out so it is worked out from the web address.
- [AlertTriangle] **[BREAKING]** **Misspelled Check Names Are Refused**
  A scan started from the API, the command-line tool or a pipeline can be limited to certain kinds of checks by name. A misspelled name used to match nothing, so the scan quietly ran no checks and reported no problems, which looked exactly like a clean site. A name the scanner does not recognise is now refused straight away, with the list of names it accepts. A pipeline passing a name that was never valid will now stop with an error instead of passing. It was never actually checking anything.
- [ShieldAlert] **[BREAKING]** **CI Gates Fail When the Page Was Never Read**
  The CLI and the GitHub Action now exit 3 when the site showed the scanner a bot challenge or the page could not be fetched, instead of passing with zero findings, and they always say what was not checked. To accept a partial scan, pass --allow-incomplete (CLI) or fail-on-incomplete: never (Action). Pass --fail-on-incomplete to also fail on any other skipped area. Pipelines that follow the Action's main branch get this on their next run. The GitLab template adds VR_FAIL_ON_INCOMPLETE, off by default in this release so existing pipelines do not start failing; set it to blocking to opt in. Turning it on by default later will be a breaking change.
- [Settings] **[BREAKING]** **Compose Reads Mail and Turnstile Settings From .env Only**
  The production compose file used to pass the SMTP, contact, support and Turnstile settings from your shell as well as from .env. It now reads them only from .env, as the self-hosting docs already describe, so a value exported in the shell before docker compose up no longer reaches the app. If you set SMTP_* or TURNSTILE_* from your shell or your platform's variables, move them into .env before upgrading. Otherwise mail stops sending and signup fails its Turnstile check.
- [UserCheck] **[BREAKING]** **Staff SSO Needs a Verified Email Claim**
  Staff single sign-on now trusts an email address only when the identity provider's token says it is verified. Before, a token with no such confirmation was accepted, and so was one that said "false" as text. If your provider leaves the confirmation out, which Microsoft Entra ID does unless you configure it, every staff SSO sign-in is now refused. Add the claim at your provider, or have the super admin turn on STAFF_OIDC_ACCEPT_MISSING_EMAIL_VERIFIED in Settings, Advanced. A token that says the address is not verified is refused either way.
- [Fingerprint] **[BREAKING]** **Staff Need Two-Step Sign-In to Update or Impersonate**
  A staff account without two-step sign-in can no longer apply an update from the admin panel or sign in as a customer, even with Require 2FA for staff turned off. The server refuses both with a message that points to Profile, Security. Before upgrading, make sure every staff account that does either has two-step sign-in: an authenticator app, or email codes on an account with a password. An account without a password needs an authenticator app.
- [Database] **[BREAKING]** **Rolling Back Needs the Pre-Upgrade Backup**
  After upgrading to 4.0.0 the database no longer holds webhook addresses in plain text or API keys in a form 3.9.1 can check, so an older version on that database sends no webhook deliveries and accepts no API key. The staff single sign-on client secret and the admin alert webhook address and secret are encrypted too, so on 3.9.1 staff sign-on and the alert webhook stop working until they are saved again. Stored data exports are encrypted as well, so 3.9.1 offers them for re-download as unreadable text. To roll back, restore the backup taken before the upgrade. Upgrade every instance that shares a database at the same time: a key created by a 3.9.1 instance after the upgrade only starts working on the next 4.0.0 start.
- [KeyRound] **[BREAKING]** **Everyone Signs In Again Once After Upgrading**
  Upgrading to 4.0.0 signs every user out once, because over HTTPS the session cookie is now __Host-vulnradar_session and the old name is no longer read. Signing back in sets the new cookie. A sign-in that was halfway through when the upgrade happened has to be started again.
- [Key] **[BREAKING]** **API v4 Refuses Old Numeric Scan Ids**
  In API v4 a scan id in the path must be the 32 character hex id. The old numeric id gets a 400 INVALID_ID that points at the migration guide. This is v4 only: v3 still accepts the number.
- [CheckCheck] **[BREAKING]** **API v4 Verify-Batch Checks Each Finding**
  In API v4, POST /scan/verify-batch refuses a finding that is not an object with a non-empty id of at most 200 characters and text title, category, severity and evidence. The 400 response names the element that failed. This is v4 only: v3 still hands such a finding back unverified.
- [UserCog] **[BREAKING]** **Google Sign-In Removed**
  Google is no longer offered as a way to sign in or to link an account. GitHub and Discord remain. Accounts that only ever signed in with Google keep their scans and settings. When email is configured, each one with a verified address gets one email with a link to set a password, and Forgot password on the sign-in page sends the same link. The stored Google profile fields were deleted.
- [Link2] **[BREAKING]** **Webhook, Sign-In and Health Addresses Moved Out of /api/v3**
  The Stripe webhook, the GitHub, Discord and staff sign-in callbacks, the health check, unsubscribe links, avatars, badges and the IPv4 echo moved from /api/v3 to addresses with no API version in them, such as /api/webhooks/stripe and /api/auth/oauth/github/callback, so retiring a version never has to keep part of it alive. Everything the app writes uses the new address from now on. The old addresses are served by the same code until API v3 retires, then stop like the rest of v3. If you self-host, change the Stripe endpoint and add the new redirect addresses in each sign-in console before you upgrade. The upgrade guide has the steps.
- [Lock] **[SECURITY]** **Scans Stay Private Until You Publish Them**
  Pressing Share now makes a private link and nothing else. A scan appears in Public Scans only if you turn on List in Public Scans in the share window, whatever your old account setting says, and the API lists a share only when the request sets publiclyListed to true. Scans you already listed stay listed until you unlist them from the share menu or the Shared page. Several paths no longer inherit a public account default. Extension scans, quick or deep, manual or automatic (including auto-scans of sites you only visited), are private unless the request sends isPublic: true. The server recognises the extension by its chrome-extension:// or moz-extension:// Origin, or by an API-key request carrying Sec-Fetch-Site, which a web page cannot forge, so copies already installed are covered. Scheduled runs are private unless the schedule is set to public. Adding a login to the scan form turns on Keep this scan private, and it stays on unless you turn it off; POST /scan/authenticated is private unless isPublic is true. Only a scan's owner can create a share link, list it or make it public, while teammates can still edit notes and revoke links. Unfinished or failed scans cannot be shared, and their old links and badges no longer show a clean result or appear in the directory. The privacy switch now says what public means, on phones too, and the Unpublish dialog says to revoke a live share link as well. Scans that were already public stay public: switch one to private from History to take it off the host page. Self-hosters get NEW_ACCOUNT_SCANS_PRIVATE under Scanning in the admin settings (off by default, only accounts created after you turn it on), and npm run db:privatize-extension-scans, a one-time cleanup that makes public scans started with an API key before a cutoff private and clears the host pages they fed. It is a dry run unless you pass --apply, and it also catches public scans from the CLI and your own scripts.
- [ShieldCheck] **[SECURITY]** **Every API Request Gets the Same Checks**
  Stripe webhook and plan product setup no longer run from an admin address another site could trigger. They live in the Stripe setup panel on Admin > Revenue, admins only, after the admin password and a second factor, and cross-site requests are refused. The app never shows the webhook signing secret now: copy it from Developers > Webhooks > your endpoint > Signing secret in the Stripe dashboard into STRIPE_WEBHOOK_SECRET. Those setup actions and the badge list and badge site routes return 401 to a signed-out request before any handler runs. State-changing requests to any API path are refused unless they come from this site; an API key waives that only on the public API and is stripped from dashboard routes. Signed-out API calls get a JSON 401, not a login redirect, and errors from this layer carry an error code and request id. API paths ending in .svg, .png, .jpg, .jpeg, .gif or .webp no longer skip the Origin check, 1 MiB body limit, sign-in redirect or maintenance mode. A dashboard link with a site address fills the scan form and waits for you to press Scan, so another site cannot spend your daily scans. Scan ids from links must match the shape VulnRadar issues, and invite tokens, session, device, domain and ticket ids, the admin scan id, sign-in provider, hostnames and link tokens are encoded into request paths, so a crafted link cannot redirect signed-in requests or step up a level. Ticket ids like 12.png, 012 or oversized ones, and non-object bodies or ids like 12abc, 1e3, 0x10 or too large to store on team, schedule, webhook, domain and notification endpoints, get a 400, as does deleting a schedule or webhook without an id. Query parameters named like built-ins stay as typed. A repository test fails if an API handler is reachable signed out and not on the reviewed public list. Self-hosted servers answer broken percent-escapes and unknown /_next addresses with an uncached 404 carrying full security headers. Spec import no longer invents an [object Object] URL from parameters named __proto__, constructor or toString. A failed scan save no longer returns the database's error, and report file names keep only letters, digits, dots and hyphens.
- [UserCheck] **[SECURITY]** **Staff SSO, Invites and Impersonation Locked Down**
  Only the super admin can change staff single sign-on: the issuer URL, client ID, client secret and the new setting that accepts a token without an email confirmation, the same rule as the public application URL. Before, any admin could point staff SSO at their own identity provider and sign in as any staff account, the super admin included. Other admins are refused, and every change and refused attempt is audited. Staff SSO opens a staff account only if it verified the address the provider matched; otherwise it gives the usual generic refusal and files a security alert, labelled as a refused staff SSO sign-in. An unconfirmed address that belongs to staff raises the same high-severity alert, while the answer stays identical for every address. When the operator allows a token with no email_verified claim, the audit entry says so. A staff invite promotes an existing account only if it verified the invited address, otherwise it is refused, stays open and raises an alert. Invites match accounts and pending invites in any letter case, so the super admin protection and duplicate check cannot be bypassed. Require 2FA for staff is on for new installs; an upgrade with staff lacking two-factor keeps it off as an explicit setting and logs how many still need it, and ENFORCE_STAFF_2FA in the environment always wins. Applying an update and starting an impersonation need two-step on the staff account regardless: single-use authenticator codes, no backup codes, a fresh emailed code for email-code accounts, and an authenticator app for accounts without a password. While impersonating, staff cannot sign the user out everywhere, export their data, create, rotate, revoke or unbind API keys, cancel immediately, switch plan, start a subscription or credit purchase, open the billing portal, start authenticator setup, or sync the profile from Discord or GitHub. Cancel at period end still works, and the admin panel's password-checked, recorded actions remain. A language picked while impersonating no longer changes the customer's. Signing out during an impersonation also ends the admin's saved session in that browser; signing out everywhere forgets trusted devices, says so first and shows how many API keys stay active. Stopping an impersonation restores the admin for an ordinary login length, never longer than the admin session, and a stale session cookie no longer breaks the credits pages. Super admins cannot delete themselves from the profile page, staff accounts cannot until a super admin removes the role, and avatars must be complete PNG or JPEG images of at most 1024x1024 pixels and 320 KiB.
- [Trash2] **[SECURITY]** **Account Data, Exports and Erasure Tightened**
  API responses that do not choose otherwise now tell browsers and proxies not to store them, so profile, sessions and billing cannot come back from a shared proxy or the back button; badges, avatars and the API reference keep their own caching. Changing your email to an address another account uses gets the same answer as any other address, and that owner gets a short notice instead of a confirmation link. Email change requests are limited to five an hour, and each address gets at most one such mail per UTC day. Team invites answer just as quickly whether or not the address has an account. Deleting someone else's webhook returns the same not found as a missing one, so a second delete of your own now shows not found too. Scan evidence replaces cookie values with their length and hides pre-filled form values, and an automatic check keeps it that way. The data export drops remembered-device tokens (deviceTrust rows lose device_fingerprint, a format change), leaves platform events out of staff actions, and now lists security and billing events by name and time. Until a changed address is verified, the export leaves out its mail and contact messages, and erasure leaves its mail log, contact messages and staff invites alone. Erasure and export now match an address whatever its letter case, and Re-download saves the real file again. Deleting a user's scans from the admin panel, or purging a blocked domain, also removes their public host pages, audit log export is limited to the roles that can use it, and admin password emails drop the unsubscribe link. The version check shows the engine version, exact app version and update status only to signed-in staff; others get current as the release line and an empty engine, both planned for removal in 4.1. Footers and the health probe still print the release number.
- [Crosshair] **[SECURITY]** **Active Scans Need the Server to Prove Ownership**
  Verifying a domain proves you control its DNS, not every server its names point at. Active probes, form logins and port sweeps now also need the server itself to serve your verification value at /.well-known/vulnradar-verify/ followed by your token, and they connect only to the address that served it, so changing DNS afterwards cannot move them. A name that is an alias for another company's service, or for a host outside your verified domain, is refused. Scheduled scans prove the server again on every run, and so does the owner exemption from the per-target scan limit. A verified domain left unconfirmed for twice the re-check interval now needs verifying again; before, one whose DNS stopped answering stayed verified forever. Re-verification rotates past domains whose DNS never answers, so the rest are still re-checked. Blocking scans of your domain and unpublishing other people's scans of it re-check the record first when it was last confirmed more than a day ago. Turning domain verification off turns off active scanning against every domain at once, and the periodic re-check keeps running. Blocked-domain purges and the owner controls read a scan's host the same way, so a port, query string or credentials in a URL cannot hide a scan from a purge or make another site's scan look like yours. Only the person who verified a domain can remove it; a team owner or admin can stop sharing it with the team instead. The scan form offers a port sweep only for domains you may scan under, and the live browser session limit stays exact when an admin changes it while sessions are open.
- [Shield] **[SECURITY]** **Scanner Stays on Public, Unblocked Addresses**
  Every scanner connection, including active probes and subdomain discovery sources, now goes to the exact address the safety check approved, over http and https, and the name is never looked up again. A domain that switches its DNS to an internal address mid-scan cannot steer the scanner there, and plain-HTTP sites behind a CDN or shared host are scanned as themselves instead of by IP. The private-address check now refuses Azure's WireServer host endpoint, internal IPv4 written in IPv4-compatible IPv6 or 6to4 form, the SIIT form (::ffff:0:a.b.c.d) and the local-use NAT64 range 64:ff9b:1::/48; public addresses in those forms still scan. The zone-transfer probe is tested never to reach a private name server, and a repository check fails the build if code opens a raw TCP or TLS connection without checking the address is public. A crawl whose start page points into a private network is refused up front, before anything is charged or saved, and a scan the daily limit could not be charged for is refused with the daily limit error instead of running uncounted. IP blocklist rules now stop any hostname that resolves into them; a malformed rule is ignored and the admin panel refuses to save one. A trailing dot (blocked.com. or its percent-encoded form) no longer slips past the blocklist on scans, crawls, bulk scans, discovery or AI verification. Crawl page discovery and port sweep refresh refuse blocked domains, discovery counts against the per-target scan limit, and a form login during discovery needs the same server proof as a port sweep. Subdomain discovery spots a wildcard DNS record and checks that server once instead of several hundred times, and skips blocked subdomains. The registrable domain now comes from the ICANN Public Suffix List, so per-target limits, discovery and the mail-domain fallback no longer treat every site under nat.tn, org.in or com.tr as one domain.
- [Timer] **[SECURITY]** **Rate Limits That Extra Domains and Headers Cannot Dodge**
  The hourly per-site scan limit now also counts per server address for each account, shared by every name pointing at it, so cheap extra domains no longer multiply a budget. It is per account because thousands of unrelated sites share addresses at Cloudflare, Fastly or CloudFront; demo scans count per visitor. Each server address also has a total across everyone, 2,000 scans an hour by default and adjustable in admin settings. Authenticated and scheduled scans now count against the per-site limit too, verified domain owners stay exempt, a scheduled run over it waits for its next occurrence instead of being disabled, and anonymous demo scans get a smaller per-site limit. Completing a password reset now shares the request limit, and the public badge image is limited per address. Opening tickets is limited per account, closing one no longer frees its slot at once, resolve and reopen flips are limited, and staff get at most one reopen email per ticket per hour. A refused request writes nothing, concurrent requests cannot push a bucket past its cap, and reputation lookups and API key identity checks get admin-set limits. Windows longer than 24 hours, like the 72-hour demo cap, no longer reset after a day. History and dashboard failure reasons are worded for people. A direct request can no longer forge its IP with X-Forwarded-For: only loopback, Docker bridge peers or TRUSTED_PROXY_CIDR may set it, and boot warns when the app looks exposed with no proxy named. When upgrading, a TRUSTED_PROXY_CIDR value replaces the Docker ranges, and a proxy elsewhere, such as a Kubernetes ingress on 10.x or a CDN connecting straight to the app, must be listed or every visitor is recorded as the proxy.
- [Bug] **[SECURITY]** **Security Tests That Stop a Bad Build**
  Every change is now checked by scanning every page of our public site with the customer scanner, given no special treatment, and a real finding stops the change. Only three known items pass: two notes on a deliberate styling choice and our published API description. Cross-tenant isolation is tested on a real database for scans, share links, schedules, webhooks, API keys, domains, support tickets, assistant conversations, tags, screenshots, browser sessions and team invitations: a stranger, a read-only teammate and a call with no session must be refused, get none of the owner's data and change nothing, while the owner still succeeds. Both screenshot endpoints are tested, including malformed, expired, revoked and badge share tokens, and must serve the image under a policy that stops scripts. New tests fail on SQL text built from a value outside a reviewed fixed set, a sign-in destination that skips the redirect check or lets a lookalike host through, and a line break in a mail subject or reply-to that could add a recipient. The security policy gains a threat model of 22 threats with the code and tests behind each, open items and accepted risks; a test fails when a named file disappears. It lists 4.0.x as supported, and a test fails if a minor release ships without updating that table. The incomplete-test-run guard now checks every section, including the browser extension's tests. Tests use the database version self-hosting uses, the extension gained the Windows-regenerated lockfile check, and the version number, plan limits and payment events are checked for consistency. Every build boots the real image and checks the API v3 addresses, permanent URLs and API v4, and a pre-release replay checks 3.9.1 clients still work; v3 addresses are deprecated and answer for six months after 4.0.0. The weekly full-history secret scan skips only findings reviewed one by one, each listed by commit and line with a reason. The daily dependency audit issue shows every run's report. The routing spike harness builds in a new private temporary directory per run instead of a fixed folder another account could create first, and the knowledge compilers read and overwrite through one file handle.
- [Bot] **[SECURITY]** **AI Passes Reserve Credits Before They Run**
  AI finding verification and GitHub repo review now set aside what a pass can use from your window allowance and AI or GitHub review credits before they start (for repo review, before any file is fetched), give back what goes unused, and stop at the first finding or file the allowance cannot cover instead of spending past it. Two verifications at once can no longer draw on the same credits. A second repo review on the same account that must reserve tokens while the first is running gets HTTP 429; start it again once the first finishes. Every call is counted at its worst case before it is sent, so emoji, CJK text or dense code cannot make it cost more than was reserved, and a pass that would not fit stops and reports what was left unverified. A repo review therefore covers fewer files on the same allowance, though you are charged only for what it used. The per-run review limit on repo scans counts one token per byte, on a free trial review, your own AI key or a server with billing off. The verification probe stops reading at its snippet size and probe timeout. A findings array with a repeated id can no longer give one finding another's verdict, and findings after the stop carry none. POST /scan/verify and POST /scan/verify-batch answer a JSON null body with a 400 instead of a 500. Chat reference text is added only by the server, to the message that asked for it, so typing a block's opening tag no longer claims a bigger allowance, and the conversation save endpoint stops reading an oversized body at the size limit as it streams.
- [ShieldAlert] **[SECURITY]** **AI Respects Your Settings and Ignores Page Text**
  Text on a scanned page or repository now reaches the AI verifier as data, and a page that tries to talk to it gets an uncertain verdict. AI verdicts no longer lower a site's public safety rating, danger score or badge; only your own verdicts do. Content a scanned site or a teammate wrote reaches the assistant with hidden and direction-changing characters removed, length-capped and labelled as data. If your account has AI switched off and the setting cannot be read, verification, summaries, repo reviews and automatic tag suggestions refuse or skip, and AI actions stay hidden until it can be read. Resetting to the built-in AI removes only the saved provider, model and key instead of switching AI back on. Repo scans no longer send source code to the AI when it is off; paid plans still get the secret scan and the free plan is told why the scan cannot run. A saved AI key that no longer decrypts refuses those features with a reason and a warning in AI settings, instead of using the instance's AI. The model list for your own AI provider is current for all eleven providers (GPT-6.3, Claude 5.6, Gemini 4, Grok 4.7, MiniMax M4 and more), retired models are gone from it, and Other model takes any model ID the provider serves; saving checks the ID with the provider, and a model you already saved is never changed. Requests follow each model's own thinking rules, so newer Claude, MiniMax and Mistral models answer instead of refusing. API keys whose owner has not accepted the current Terms can no longer run single or batch AI verification, AI summaries or subdomain discovery polling, on v3 and v4. Batch verification refuses targets blocked by the blocklist or the domain's owner before sending anything. Chat replies drop the header carrying the AI provider's address, the assistant no longer passes your email to the provider, and during staff impersonation it does no account lookups at all. Values from requests, scanned sites, providers and your own model and endpoint are escaped and shortened before the admin error log, so line breaks cannot forge entries. The Developer and billing tabs now show your plan's real API key and daily scan limits, including admin changes, gifts and staff access.
- [ShieldCheck] **[SECURITY]** **Contact Form, Request Bodies and Outside Calls Bounded**
  The contact form no longer shares the API's 100 requests an hour; it has its own much tighter limit, and creating support tickets and changing their status have their own, all adjustable under Admin, Settings, Rate Limits. The staff email for a submission is now a short pointer to the admin contact inbox with no message text and no reply-to address, the confirmation no longer greets the typed name, and an unused landing-page contact endpoint that could mail any text to any address is removed. The email field accepts only a plain address, so a sender can no longer append a hidden second recipient to a staff reply. The form names a missing or too-long field, caps each one and counts the message as you type, and security reports state the 48 hour acknowledgement. Request bodies are counted as they arrive and refused past 1 MiB with a 413 even with no declared length, including on the unsubscribe link endpoint, which needs no sign-in; this applies to npm start and the Docker image. A repository check now covers text, form data, array buffer and blob reads as well as JSON. The captcha check, live browser sessions, Discord sign-in and the Discord connection stop waiting after ten seconds, and the captcha then asks you to try again. Pages for unknown check and alternative names are kept in memory only, and a made-up check, category or comparison page answers a 404 no cache may keep, in every language, with CI proving hundreds of them write nothing to disk.
- [ShieldQuestion] **[SECURITY]** **Secrets Kept Out of Pages, Emails and Logs**
  The admin alert webhook address, its signing secret and the staff single sign-on client secret are now treated as secrets. The settings page only says whether one is saved, the box is write-only, the address is no longer shown after saving, the audit log records that a value changed but not what it is, and settings exports leave them out, so staff below admin cannot read them. Audit rows written before this are redacted on the next start. If you saved any of these before this release, replace it with a new one. Every audit entry is also cleaned before it is stored: undeclared fields are dropped, and secrets, tokens, email addresses and full URLs are removed or shortened to the host. Sign-in and billing code emails no longer put the code in the subject line, where a locked phone shows it, and webhook emails show only enough of the address to recognise it, since a Discord or Slack webhook address works as a password for your channel. Cookie, Authorization and CSRF headers from a scanned site are redacted at the point the scan result is saved, on top of each scan type's own redaction. A credential found in an exposed file is shown only by its name and first and last four characters, or by its length when short, and private key contents are never shown.
- [Eye] **[SECURITY]** **Strangers Can No Longer Shape a Site's Public Verdict**
  Marking a finding as a false positive now changes only your own scan. A host's public reputation, shown by the extension and the public host page, moves only when you have verified the domain, and its tags are recalculated when it does. A scan of chosen categories, or one whose target type a person chose, no longer updates the public host report, its score history, the extension's verdict or a badge that follows anyone's scans; the last scan that graded the whole site stands, and a deep scan of chosen categories says so in its scope. When a badge shows a scan someone else ran, its severity counts and danger score come from the complete findings (the shared report's link preview uses the same counts), and only generated tags show, not typed ones. Badges, and the report, screenshot and preview card behind them, follow only the newest scan that is public and not run behind a login. AI summaries appear on a public host report only when the scan's owner verified the domain. Each crawl builds its software inventory from its own pages, where a signed-in crawl could leak components and stale CVEs into another user's public crawl for five minutes. Shared reports and the public list say Staff instead of the exact role, share data carries only the opaque public id instead of the sequential scan id, and a private, expired or revoked link unfurls a plain card. Host preview images show only a real hostname or a generic title. Site Alerts in the extension look pages up without the query string or fragment, and not at all in private windows or for localhost, IP addresses and internal hostnames. Until the server matches stored scans without a query string, a page whose public scan was stored with one shows the host-level result.
- [ServerCrash] **[SECURITY]** **Crafted Pages Can No Longer Stall the Scanner**
  Some checks read a page in a way whose time grew with the square of its size, so a page full of an unfinished comment, an unclosed image tag or text shaped like the start of a login token could hold the scanner for many minutes and delay everyone else's scans. Eighteen checks and the sign-in form reader used by authenticated scans now read the page in a single pass, and a new test measures how every check's time grows with page size. The internal-path disclosure check no longer stalls on repeated /opt/, /home/, /var/www or /usr/local prefixes. The GraphQL schema, compose and Cargo detectors match each line on its own, so long runs of blank lines are harmless. The Django and Laravel debug-page, cross-site WebSocket and HMAC timing checks finish in milliseconds on a repeated word, with the same results as before, and database connection string patterns stop at a length no real credential reaches. The first check that decides whether a response is a web page now takes time based only on its size, and the admin tool that turns a broadcast email into plain text was fixed the same way. A page of unclosed tags used to hold about 1.4 GB of memory for six seconds; it now takes well under a second and about 60 MB. Reads of robots.txt, security.txt, the exposed-file probes, the MTA-STS policy, the active form probes and the page itself stop at a fixed size and time limit, so an endless or compressed-bomb body cannot exhaust memory. The Spring Boot heap dump check asks for only the first 64 bytes with a Range request.
- [Package] **[SECURITY]** **Releases and Updates Only Ship Signed, Checked Code**
  A release is now built only from a commit whose checks passed: publishing waits for them on that exact version and refuses otherwise, and each package's version is checked against what was already published. The arm64 image workflow confirms its trigger was a real push to this repository, checks the whole tag and checks out the tag itself, so fork code or a same-named branch cannot be built. The release-assets job runs only after a Docker publish started by a tag pushed here, or a release published by hand, and the tag must be a real version tag that exists in the repository. The build runs read-only with no signing token; a separate job with no package installs signs and attaches the source release, and the CLI is published from the tagged source. The image verify command in the security policy named the wrong signer for releases with the ARM64 build; it is fixed and runs right after signing, so a bad signature stops the release. The in-app updater refuses a release missing either signature bundle, verifies the checksum file's signature before any hash, and accepts only signatures from the release workflow on main or a version tag. On a host without cosign the update stops unless the operator sets VULNRADAR_UPDATER_ALLOW_UNSIGNED, and such an update is marked unsigned in the admin panel. Image code is owned by root, the server writes only to its cache, backups and data folders, base images are pinned by digest, and the unused cosign binary, Vitest with its bundler and an unused UI package are gone. A new package install script fails a repository check until reviewed. Dependabot patch auto-merge now checks Dependabot opened the pull request. Every job reads Node 22.23.4 from .nvmrc, and CI fails if the Dockerfile, .nvmrc, .node-version or runner disagree. The CLI is tested on Windows, macOS and Linux, on its oldest and newest Node, from the packed download. The scan-gate GitHub Action stops waiting after a set time, keeps your API key out of its log and command line, and warns on an unencrypted API address.
- [Fingerprint] **[SECURITY]** **Passwords, Two-Step Sign-In and Lockouts**
  Accounts that sign in with GitHub or Discord and have no password now confirm security changes with an emailed code: setting a password, changing the email, two-step settings, backup codes, linking another provider, deleting the account and staff actions. Before, a stolen session was enough. If that code expires during an admin action, the dialog asks for a new one instead of staying on Confirmed. Remembered devices are stored as a one-way hash, so a database copy cannot skip two-step; a device remembered earlier asks once more. Passwords on the older, cheaper hash are re-hashed at the current cost at next sign-in, and two first sign-ups on a fresh install can no longer both become super admin. The sign-in lock treats every address alike, registered or not, and its message no longer mentions an account. It spends an attempt before the password is checked, so parallel guesses cannot pass the hourly cap. The right password from a browser you chose to trust still gets in during a lock, with a few tries, and a password reset clears it. The warning email now goes out on the wrong password that uses the last attempt, naming its address, at most once an hour, with the account's real limit. The audit log records sign-in and two-factor locks (once an hour per account, never for an address with no account), a wrong password on a confirm-it-is-you step, a session or API key used from another network, and rate-limit bursts from one address. During a database outage, sign-in, sign-up and staff invites return a server error instead of a wrong password or a missing account. Email codes switch on only after you enter a code sent to you, are not offered on a server that cannot send mail, and take your password exactly as typed; it used to be trimmed. Two-step works with a password and a provider sign-in both in progress, using the most recent, and signing in no longer cancels a pending confirmation code. Backup-code sign-in no longer holds the account locked while checking, and a code still works once. Security tab forms open in dialogs that keep your input on failure, a first password shows at once, the authenticator key is dropped on close and has a copy button, the password dialog says saving signs out other devices, re-asks trusted devices and revokes API keys, and accounts without two-factor see a short explanation at the top.
- [Lock] **[SECURITY]** **Safer GitHub and Discord Sign-In and Redirects**
  Signing in with GitHub or Discord no longer opens an existing account that lists the same email but never verified it, or replaces the provider account already connected to it; the sign-in page says the address is in use. GitHub emails count as verified only when GitHub says so explicitly. The signed tokens for OAuth sign-in, Discord linking, the two-factor step and IP detection accept only one spelling of their signature, and tokens already issued keep working. The callbacks refuse a signed state whose purpose or action they never issue, connecting Discord must come from the same signed-in account that started it, and a Discord start with any action other than connect or login is refused at once. Connecting GitHub or Discord to an account with a password now asks for it, and an admin signed in as you cannot link, disconnect or grant GitHub repo access at all. An account created with a provider can connect only the identity already on it or one whose verified email is the account's address. A password reset disconnects every linked sign-in except the one that created the account. Disconnecting, replacing a GitHub connection or deleting an account, by you or an admin, revokes the stored tokens at GitHub and Discord; before, a read and write repo token stayed valid. Over HTTPS the session cookie is __Host-vulnradar_session, the impersonation return cookie is __Host-imp_return_session, and the GitHub, Discord and staff SSO flow cookies carry the same prefix, so a hostile subdomain cannot sign you into someone else's account. Installs without HTTPS keep the plain names. A redirect hiding a tab or line break between two slashes could send you off-site; redirects, and the forms after a password or two-factor code, now accept only a path on this site, otherwise the dashboard. Login, signup and connected-accounts errors come from a fixed list, so link text never reaches the alert and a stray percent sign no longer crashes the page. The name and picture sync dialog shows only what is stored for your connection and opens only right after you connect, and the profile update no longer accepts arbitrary Discord links as a picture. Also fixed: code exchange and profile lookups give up after 10 seconds, or on invalid data, and return to login. Your destination survives the provider buttons, signup, a two-factor prompt or restart and email verification. Repo access with a GitHub account another VulnRadar account uses says so, and the sign-in code email states your configured lifetime. Opening the Social tab no longer rejoins the Discord server (use Join server), and Discord cannot be disconnected when it is your only sign-in.
- [MailOpen] **[SECURITY]** **Email Changes and Verification Links Tightened**
  Changing your email now takes effect only when you open the link sent to the new address. Until then you sign in and get mail at the current one, which gets a security notice once the change goes through. The change is cancelled if another account takes the new address first, or if an admin changes the address meanwhile, so opening the old link later cannot swap a pending address back in. A verification link verifies only the address it was mailed to, and changing your email cancels every link sent to the old address. Asking for a second verification email no longer cancels the first: every link sent to the same address works until it expires, so somebody who pressed Resend just after signing up can open whichever email arrives first. A link that is not recognised, is from before the current format, or is for an address the account has moved away from now says it expired and asks for a new one. Email and password changes use the same current-password check as the rest of settings and refuse the change if the account cannot be looked up. If the verification email fails, other sessions are still signed out, and saving again sends a new link, at most one a day per address. Name and email are edited in a dialog with Save and Cancel; the password an email change asks for stays in it and is forgotten on close, and if the email is refused after the name saved, the dialog says so. Two password reset requests at the same moment, or one sent by staff from the admin panel, can no longer leave two working links: only the newest works. A new address at signup, in a staff invite, or in a profile or admin email change needs a single @, a domain with a dot, no spaces or control characters, no commas, semicolons, colons, quotes, backslashes, parentheses or brackets, and at most 254 characters, so admin@localhost is refused. Signup mails the same lowercased, trimmed address it stores. Existing accounts sign in and resend verification as before. Accounts saved with capital letters before normalisation can again sign in, reset a password (to the address on the account), use GitHub, Discord or staff SSO, handle team invites, and accept a staff invite without a password prompt, and signing up with that address no longer tries to make a second account. A taken address in different case, an overlong display name and very long addresses at signup or reset now get a clear answer instead of a server error.
- [Key] **[SECURITY]** **Keys Digested, Secrets Encrypted, Rotation Finished**
  API keys are now stored only as a SHA-256 digest, converted on the first 4.0.0 start, so rotating the encryption key, or removing the previous key afterwards, no longer breaks them. Keys that stopped working in an earlier release stay refused. A new key can expire after 30 days, 90 days or a year: its row shows the time left, you get an email a week before, and keys made without a lifetime never expire. With API key IP binding on, rotating a key clears its pinned network. Emailed sign-in, step-up and billing codes are stored as a keyed digest, so a code requested just before the update stops working; request a new one. Admin reset links use the same keyed digest as self-service resets. Webhook addresses (only the service's host stays readable), the secret admin settings and the stored data export copy are encrypted at rest and migrated on first start, the settings once an encryption key is set. A webhook address that can no longer be read asks its owner to enter it again. npm run db:rotate-key re-encrypts everything still on the previous key: a dry run by default, it asks you to confirm a fresh backup, works in small batches while the app runs, is safe to rerun, and its last line says when the previous key can go. db:repair and db:repair-2fa now try PREVIOUS_API_KEY_ENCRYPTION_KEY and leave old-key values alone instead of revoking keys, deleting connections and switching off two-factor. API_KEY_ENCRYPTION_KEY must be exactly 64 hex characters or the server stops at startup; a non-hex key never encrypted anything, needs replacing before upgrading and should be treated as exposed.
- [Languages] **[ADDED]** **Six Languages Across the Product**
  Pick English, Spanish, French, German, Brazilian Portuguese or Japanese from the account menu, the public site's top bar or your profile. It follows your account, visitors get their browser's language, and emails and the AI assistant use it. Translated: dashboard, scan form and results, history, compare and shared reports, account settings, the Developer tab, Teams, repos, badge, domains, sign-in and password screens, support tickets, chat, home, pricing, security, donate, demo, tools, credits, checkout, host reports, public scans, the live viewer, notifications, the unsubscribe page, Assets, dialogs, error pages and tours. Dates, numbers and severity words follow your language, while URLs, header names, finding IDs and code stay as they are. Signed-in non-English readers can translate a finding, cached per check. Support threads translate both ways and keep the original. API and server errors show as sentences in your language. Every email follows your account language, except the two-step code email, which is English. The duplicate signup notice now uses the existing account's language, not the form filler's. Plan lists on checkout and the brand kit stay English, and untranslated text falls back to English.
- [Share2] **[ADDED]** **Referral Program**
  The referral program ships switched off, with a Referrals settings tab for admins and a REFERRALS_ENABLED switch (it stays off unless billing is on). Once on, members join in account settings, share a link and code, and see opens, sign-ups, payments and credit. A link keeps the first code for the attribution window, and sign-up shows the code and its discount with a Remove button. Referred people get part of the monthly price off a first paid subscription (half by default), shown at checkout; with a free trial it comes off the first paid invoice. Referrers earn credit on their Stripe balance after a hold period, capped at 12 a year and $240 by default. Abuse rules: another spelling of the referrer's address, throwaway email domains, staff accounts, the referrer's own card and teammates earn nothing, and the referrer's own network, a shared verified domain or going past the daily limit on one code waits for staff review. Refunds and disputes reverse unpaid or unspent credit, and unused credit expires a year after payout. Deleting an account cancels unpaid rewards and removes the code; your export includes your referral data, never who signed up. Emails come in your language, with a Referral sign-ups preference (one a day), bell notices, a terms page and a privacy policy update. Staff get a Referrals tab, hold, release, reject, reverse and disable-code actions, and audit log entries.
- [Timer] **[ADDED]** **Free Trials on Paid Plans**
  Free trials are built in but off until billing and the trial switch are both on. Any paid plan can start with one: the card is verified first, nothing is charged, and the plan bills by itself when the trial ends unless you cancel. It is one trial per person, ever. An account, email address or card that had one is refused, even after deletion, and only keyed hashes of the email and card fingerprint are kept. Staff who can gift plans can allow one more trial per person, with a required reason. Switching plans mid-trial keeps the end date, and a referral discount comes off the first paid invoice. A reminder email and notice go out two days before the end by default, naming the date, card and amount, and the dashboard shows the same in the last 48 hours. The billing page has a Cancel trial button that asks first, and you keep your plan until the trial ends. Admins set the length in days and the reminder hours. Self-hosters who create the Stripe webhook by hand should add customer.subscription.trial_will_end, which is only recorded. Trials show in your data export and the audit log.
- [Newspaper] **[IMPROVED]** **Check Pages, Search Results and the Changelog**
  Over 170 check pages now explain what triggers a finding, what a false positive looks like and how to fix it, with their own search descriptions and corrected references, including 47 dead links. Check pages link their neighbours, and removed checks forward to their replacement. Docs, check pages and shared reports are available as Markdown by adding .md, listed in /llms.txt. Shared reports stay out of search results, and the home address no longer contradicts its canonical. Share cards and the changelog were rebuilt: every release has a page, there is an Atom feed at /changelog/feed.xml, and the sitemap carries honest dates and language links. The public footer links only public pages. Link previews for host and shared reports render again. Structured data claims only verified profiles. Setting HTML language is now Content language, and a Social card alt text setting was added.
- [BookOpen] **[IMPROVED]** **New and Rewritten Docs, With Search**
  Blocking VulnRadar is a new docs page for site owners: the exact User-Agent, a robots.txt group, paste-ready Cloudflare, nginx and Apache rules, how to get a domain blocked, and what blocking cannot stop. New pages cover verifying a domain, Run Your First Scan, Alerts, how a scan is scored, What VulnRadar checks, Glossary, Getting help, API Quickstart, Fail a build on findings, Building an SDK and Contributing. Triage, Teams, Scheduled Scans, Sharing, Reports, GitHub, AI, Extension, Account and Billing guides were corrected against the product, and no longer list session-only endpoints. The docs now say a finished scan is published by default. The docs home is a router, the sidebar is grouped by audience, search opens with Ctrl K, Cmd K or /, code is highlighted, pages show a last-updated date, and the config page has a filter. The 4.0.0 release page has a summary and six steps for moving from API v3 to v4.
- [FileText] **[IMPROVED]** **Company, Legal and Comparison Pages Made Accurate**
  The legal pages, footer, receipts and pricing page now name who operates the site, from the server's own settings; nothing needs to be accepted again. A self-hosted copy names nobody and says "the operator of this instance" until its owner sets OPERATOR_NAME and, for copyright notices, the DMCA_AGENT settings. Its legal pages and security.txt send people to its own contact page until LEGAL_EMAIL and SECURITY_EMAIL are set, and it emails no ticket or contact alerts until SUPPORT_EMAIL is set; they used to go to vulnradar.dev. New pages: /about, /security/hall-of-fame (no one listed yet, no paid bounty) and a /brand kit with logos, colours and a ZIP. The privacy policy now states scan history retention, Gravatar and Cloudflare, the real cookies, that session tokens and API keys are stored only as hashes, the audit log, the extension and AI chat, and how long backups keep deleted data. The check count now says how many are deterministic and how many heuristic. Scan times are no longer promised in seconds, each compliance framework says it is a mapping, not an audit, and docs list what a scan does not test. Comparisons add OWASP ZAP, Nikto and the MDN HTTP Observatory. The footer names the host, and webappanalyzer is credited.
- [MessageSquare] **[IMPROVED]** **Vera Looks Things Up Instead of Guessing**
  Vera now has tools. She searches the docs, features, changelog and legal pages, reads a check's fix steps by id or topic, and for you only opens your scans, findings, plan, today's scan quota, API keys (never the secret) and verified domains. Plan prices, limits, scanner categories, grades and settings are read live, so after an admin changes a limit she quotes the new number. A reply makes at most eight lookups, three at a time, and always ends in a written answer. If a provider rejects tool steps she answers without them. Self-hosted models without tools get the best matching excerpts instead. Search ranks the page about your question first, and ids come from the scanner, so she no longer names checks that do not exist. She explains how sure the scanner is about a finding, answers general site security questions, and asks when a message like "asdf" makes no sense. Replies no longer show reasoning, keep their spaces, and slash commands are gone: just ask. Asking for scans of an address with % or _ now matches literally. On phones, chat opens full screen from the More sheet.
- [Smartphone] **[IMPROVED]** **Pages Fit Phones, Tablets and Small Screens**
  Fixed the impersonation bar, site notices and cookie notice covering the header, and the top navigation hiding behind the notification, language and theme buttons: links now sit inline from 640 pixels wide. Tall dialogs keep their footer buttons above the cookie notice, and dialog actions stack full width at 44 pixels on phones. The pricing table keeps its limit names pinned and no longer widens the page on a narrow phone, and pricing shows one plan at a time. Pages no longer swipe sideways on iPhone. Sign-up fits 320px phones, long URLs and subdomains wrap, long dropdowns scroll, and scan result rows and host report buttons no longer collide. History and Shares drop columns between 640px and 1024px. Icons line up with their text, letters like g, p and y are no longer cut off, and small text is no longer double-spaced. Emails fit a 320 pixel screen with properly rounded boxes, brighter small text and a dark-on-light-blue main button. The home page is much shorter on phones and the cookie notice is about 60 pixels tall. Sheets and menus on a phone open in 0.2 seconds instead of half a second, close faster still, and every bottom sheet closes with a swipe down. Opening a scan, team, repo or ticket from a list starts at its top, and going back returns you to your place in the list. On the badge page, choosing a scan takes you to its badge. A new mobile audit workflow, a layout gate on every interface pull request and skeleton and layout shift checks now fail the build on regressions.
- [Bot] **[IMPROVED]** **AI Feedback, Providers and Summaries**
  Each of Vera's replies has a thumbs up and down, visible only to reviewing staff and included in your data export. The admin AI chats page counts unhelpful and failed replies from the last seven days and shows model, lookups, cost and outcome per reply. Provider fixes: MiniMax's /anthropic address now works, GPT-5 and o-series models retry with max_completion_tokens, and tag suggestions retry without a rejected reasoning option. All AI features share one request path and one availability request. Security: a key of only spaces no longer lets a provider switch send the old key to the new provider, and the server refuses a switch without a key (HTTP 400). The AI tab shows provider, model and the key's last four characters, and edits happen in a dialog. Unreadable personal keys are logged per account, usually after rotating the encryption key without PREVIOUS_API_KEY_ENCRYPTION_KEY. Chat, summaries and tag suggestions no longer use your verification allowance. Summaries lead with the surest findings. Translated support replies drop the model's notes.
- [Sparkles] **[IMPROVED]** **AI Verification Reads What the Scan Saw**
  AI verification now sees what the scan saw: the same User-Agent as the page fetch (so one rule on VulnRadar/1.0 covers both), the response headers the scan received, each crawled page's own response, and the real DNS records for DNS and email findings. If the re-check gets a 401, 403, 429, server error, bot challenge or a different page, the finding stays uncertain and no AI call is made, so a block page can no longer clear a finding. A wrong key or unknown model now stops after the first refusal with one log line, not one error per finding. It starts with less of your allowance free (about 22k tokens on default settings, not a 429 at about 17k of 80k) and never spends past your reservation. A finding only the AI doubted still triggers alerts, stays in the digest and counts in its score; only your own verdict hides it. The verifier asks about zone ownership and real mail, knows more false-positive patterns, lists up to four checks it made with sources it really read, and follows a fixed confidence scale (90 or more needs the live response to show the problem; under 70 is uncertain). Verdicts never change the grade. The second-opinion panel is marked Not the scanner, with Re-run and Disagree, and Undo removes the verdict Disagree wrote. The AI's reason and probe status are kept.
- [Mail] **[IMPROVED]** **Email Preferences, Reminders and Redesigned Emails**
  Emails use a new layout with a footer naming the setting that governs the message, a proportional severity bar and stacked findings. Email Logs records template, relay reply code and the refused step. Preferences work properly: one-click unsubscribe turns off only the category of that message, security notices carry none, and Critical findings and Team invitations switches now do what they say. Reminders and Certificate expiry are new switches. Sites you watch on a schedule get a warning by email and in the notification bell 14, 7 and 1 day before their TLS certificate expires, and a renewed certificate stops the warnings on its own. Security: broadcasts honour Product Updates unsubscribes and never reach disabled accounts. Turning off email for a deployment no longer stops sign-in, password, two-step, session and deletion warnings. Unsubscribe links can no longer silence security warnings. Optional mail waits for a confirmed address. Mail retries up to twice when the server is briefly unavailable. New emails: a watch reminder a week after your first scan, certificate expiry warnings 14, 7 and 1 day out, and a note after two quiet months. Fixed broadcast plain text on broken HTML staying fast. Reset and verification emails state their real lifetime. The account deleted email says someone had your password, and API v3 notices show the exact sunset day.
- [Layout] **[IMPROVED]** **New Navigation, Pages and Dialogs**
  Phones get a bottom tab bar with Scan, History, Teams and More. The signed-in top bar shows Scan, History, Compare, Repos, Teams and Badge, with the rest in the avatar menu. New pages: /support for tickets and /notifications for everything the bell holds. Account settings has a section picker on phones, a floating save bar, a Data section for export and deletion, and a compact API keys page. The contact page is two columns, and the home page opens on a scan field. Sign-in problems open a dialog with the next step. Changing existing things opens one shared edit dialog with Save and Cancel, and about thirty controls that changed data on click now ask first, including making a scan public, removing a trusted device and every quota reset. Confirm dialogs keep Cancel working and show Try again on failure. Longer explanations moved behind info hints. Toasts have success, info, warning and error styles and pause while you read them. Failed pages keep the header and a Back to scanner button. Buttons no longer shrink on press, and pop-ups open the same way.
- [FileText] **[IMPROVED]** **Result Page, Reports, Badges and Repos**
  A scan opens on one verdict card with the grade, a Fix first line and a severity strip, with evidence beside triage and a scan form behind one Options button. Findings link to their own fix guide, also in SARIF and GitHub issues, which drop query strings and mentions, link only public scans and warn with a 504 if GitHub times out. Page scans save a full result. Report timestamps are UTC. Shared reports have a redesigned page, header and share dialog, with Try again on a failed load. Badges store their look on the server and the builder offers styles, sizes and themes, with the original look available. Their grade ignores other people's marks. Repo scans take a branch, tag or commit, reopen with AI coverage and show the right findings. Fixed: Retry-After on tag limits, 400 on bad bodies, a list of exactly 500 findings no longer reported as truncated, a failed domain load, and a badge URL cap of 50.
- [CheckCircle2] **[IMPROVED]** **Rescan, Re-Check, Watch and Get Started**
  Every result's menu has Scan this site again, which asks first and repeats the original privacy, port scan and screenshot settings, and Scan this site on a schedule. Re-check one finding runs only its kind of check, uses no daily scan allowance, adds no history, marks a gone finding Fixed, and allows 20 a day. Watching a site is one request for a private weekly quick scan, never duplicated, emailing only for a new critical or high finding or an expiring certificate. A recurring scan has an Edit button, and only its owner changes the address. Notes, tags, finding details and bulk status open in dialogs. A getting-started checklist tracks first steps, and tours, now short and per page, follow your account across devices. The demo keeps your address through signup.
- [BellRing] **[IMPROVED]** **Webhooks and Alert Delivery**
  Scan results can go to Microsoft Teams through a Teams Workflows webhook, and Alerts and webhooks has one-click Slack, Discord and Teams setup that sends a test first. Webhooks have their own page, with Scheduled scans on another, and the list is cards on a phone. Each webhook picks every completed scan or only new critical and high findings, and API users can set a minimum severity. New Discord and Slack webhooks start on new critical or high only. A failing webhook sends one email per streak and pauses after 5 failures in a row, or at once on 410 Gone. Changing its address, type, team or paused state emails its creator. Deliveries carry id, event, attempt and timestamp headers with an optional timestamped signature, and the test button is signed like a real delivery. Security: type detection now checks the URL's real host, so lookalike hostnames get the generic payload. Only the creator can change a shared webhook's URL or type, and teammates see only its host. Discord URLs with /api/v10/ get embeds, while /slack and /github endpoints get payloads they can read. Team webhooks follow the team. The admin alert webhook now displays in Slack and Discord.
- [Palette] **[FIXED]** **Fewer Wrong States and Silent Failures**
  A dismissed staff notice no longer flashes a 1 on the bell. Pages that treated a failed request as empty now say the list could not be loaded and offer Try again: badge, attack surface, the admin staff list, notification settings, API keys, webhooks, scheduled scans and the bell's team invites. A tab left open across an update reloads itself once, and a rate limit or maintenance page no longer drops you into the signed-out layout (checks stop after three retries). Scan options no longer crash the dashboard on Safari. Light mode no longer flashes dark, because the theme script was being blocked by the site's own Content Security Policy. The sign-in email field is labelled so password managers recognise it. Pressing Escape during a save no longer loses what you typed, and billing no longer says check your email before the code is sent. Loading placeholders now match the real layout. A session that ended says Your session expired. Sign in again. Anchor links scroll in Chrome and Edge, and dates, prices, verdict wording and the Discord icon are consistent.
- [AlertTriangle] **[FIXED]** **Failed, Cancelled and Partial Scans Say What Happened**
  Failed scans now record why: cancelled, daily limit, never reached in a bulk batch, or a scanner fault, shown as failureKind in the status API, so the admin Overview only counts real scanner failures and a database fault is no longer blamed on your site. A down site no longer fails the scan: DNS, TLS and reputation still run and the page is listed as not checked. Refusals (401, 403, 407, 429, 451), server errors and unfollowed redirects are no longer graded as your page. Crawls that hit their time limit finish as partial and are not charged for pages never started. Unread pages and a lost sign-in no longer read as Clean; a crashed check lowers confidence, and partial results name the missing areas. Cancelling now stops the scan and its in-flight request, including a cancel from another part of the server. A failed tag write no longer loses results, and scans that never ran show zero duration. The fetch timeout setting works up to two minutes, same-host redirects on http:// sites are followed, and stalled login responses are cut off. The dashboard keeps following long scans through dropped connections. File probes cap at 25 requests (quick) or 150 (deep) and stop when rate limited.
- [RefreshCw] **[FIXED]** **Schedules, Crawls and Bulk Scans Behave**
  Hourly and every-6-hours schedules run on every slot. A DNS timeout no longer revokes verified domains or switches a schedule off; a failed run emails you once, and cancelling is not a failure. Each schedule records why a run was skipped (plan, daily limit, too many scans running, site rate limit) with one email, retries a busy run minutes later, and shows a status line. Schedules keep their own privacy, mode, scanner, port scan and screenshot settings, deep ones crawl to your plan's page limit, and each run is charged before it starts. Port scans only run against a verified domain. Disabling an account pauses its schedules. Redirecting sites no longer re-alert every scan, and plain-HTTP scans stop recording the server IP. Crawls compare with the previous crawl, so scan.regressed stops firing every time. Crawl finding ids are stable (earlier triage marks on crawl findings do not carry over), and a trailing slash or fragment no longer scans a page twice. Queued bulk URLs no longer block single scans, and a bulk scan sends one summary email. A crawl's result now shows the DNS, TLS, email and reputation findings, which are checked once per host; its page entries are marked as page checks only and carry no grade. The first finished URL or page shows right away while the others are still being scanned. Login pages that differ only in where they send you back, and addresses that only redirect to another page, no longer count as pages of their own.
- [GitMerge] **[FIXED]** **History, Assets and Compare Stay Accurate**
  Dashboard, Assets and the badge builder use each site's latest completed scan, and the dashboard counts URL scans only. example.com and https://Example.com/#top are one site with one history. False-positive marks no longer expire after 90 days, a marked finding stays out of the summary, count and grade on every later single-page or signed-in scan of the same site, and finding ids survive trailing slashes and letter case. Scans store what is new or fixed, and results show a New pill and Show only new. History filters survive reloads, follow running scans, ignore stale searches, page stably, and Load older scans always appears. Select scans to rescan, tag, export or delete. Findings filters moved to fq, fsev, fcat, fsort and fgroup, so old ?sev= or ?q= links no longer apply. Assets keep your page and cap hosts, not scans. Compare refuses unfinished scans, matches findings by ID, shows severity changes, takes ?b= for the previous scan, runs each pair once, recovers from a deleted scan, and opens on what moved. The host trend charts one point per crawl.
- [CircleSlash] **[FIXED]** **Clearer Refusals, Protocol URLs and Repo Limits**
  Refusals now say which rule applied. Three limits that shared one screen now read as your daily allowance, a busy address that clears within the hour, or your own scans running. An access-rule refusal returns a reasonCode (owner block, admin block, approved list only, rules unreadable), the admin's reason stays private, and a watched site is not switched off when rules cannot be checked. Demo errors tell a spent limit, a bad address and an unreachable scanner apart. Bulk and single scans accept ssh, ftp, smtp, imap, pop3, mongodb and the other advertised protocol URLs, all fifteen types, with private addresses still refused. http:// targets stay on plain HTTP. Every scan request, including source map, MTA-STS and subdomain probes, and the page fetch, sends VulnRadar/1.0. Hidden form fields with numeric HTML entities are decoded, and one-host probes stay off www. GitHub repo scans return 404, 422, 429 with Retry-After, or a reconnect prompt. Large repos get a partial AI review, with the secret scan covering every file; the free plan is refused with a 403 when no batch is payable. An oversized file is skipped and named.
- [CreditCard] **[CHANGED]** **Checkout, Refunds and Subscription Handling**
  Subscribing, starting a trial and buying credits now ask for a billing name and address through Stripe's address form, saved on your Stripe customer record and not kept by VulnRadar. A new Refund Policy at /refunds makes your first paid-plan purchase refundable for 14 days, and unused credit packs too; renewals and used credits are not. Support replies within 2 business days, Monday to Friday, US Central Time. Upgrades to a higher plan or longer billing period charge the prorated difference at once and the plan starts when it goes through; a declined card keeps your current plan. Cancel immediately now gives no proration credit, through one cancel path instead of two, and the duplicate billing endpoint is gone. Malformed cancel requests answer 400, not 500. A delayed Stripe update can no longer revive a cancelled subscription, since the webhook reads current state from Stripe first. The plan follows the billed price, so portal changes apply. A failed renewal keeps the plan and warns of a retry; a second failure cancels, moves the account to free and sends a resubscribe email. Staff and gifted plans are exempt, and their emails carry no cancellation warning. A gifted plan can no longer be given an expiry in the past, which used to end the active gift at once, and the gift dialog saves the expiry in your local time zone. Deleting an account cancels its Stripe subscription first, and if Stripe cannot confirm, the account is kept. A gifted plan no longer hides a paid subscription on the Billing tab, which also loads without a Stripe key. Live-browser minutes after a timeout are not billed, and gift expiry uses your local time and cannot be in the past.
- [Users] **[CHANGED]** **New Plan Limits and Where Old Plans Went**
  Core Supporter and Pro Supporter accounts are now on Pro, and Elite Supporter accounts are now on Team. A migration rewrites the plan the first time the new version starts, and a Stripe subscription bought before 4.0 is read as the new plan until it ends. Staff without a higher paid or gifted plan are treated as Pro, which has no teams, so creating teams and inviting members stops for them. The super admin is raised to Business, the top plan, and a staff member on a paid or gifted Elite plan keeps Elite limits. Verified domains are capped at 3 on Free, 10 on Pro, 50 on Team and 200 on Business; domains already verified stay verified. The fastest schedule is weekly on Free, daily on Pro, every 6 hours on Team and hourly on Business, with 2, 10, 30 and 100 watched sites. After the plan-changes date a schedule over your count is skipped with one email, and a schedule faster than your plan allows is slowed to the fastest cadence it allows, not deleted. On the free plan, a repo review with the free review used and too few GitHub credits now gets HTTP 403 instead of a pattern scan, and a repo with no file small enough for one AI batch gets that 403 without spending anything. A super admin whose subscription is gone in Stripe returns to Elite Supporter. The scan-limit prompt names the next plan up, or says the limit resets at midnight UTC on the top plan. The demo limit message quotes the real free-plan daily cap, and leaves it out when billing is off. The account menu shows plan names, and staff cannot edit the plan of an account Stripe is billing.
- [Users] **[CHANGED]** **Team Ownership Transfer and Team Fixes**
  Team owners can hand a team to another member from the team menu, or with PATCH /api/v3/teams and a newOwnerId. The new owner's plan must cover the team's members and pending invites, the old owner stays on as an admin, and both get an email. Staff can do the same from the admin Teams tab. Deleting an account that owns a team with other members is refused until it is transferred or deleted, and the Data tab lists those teams. Renaming, inviting and changing a role now open dialogs that keep your text and show refusals inside, and the invite dialog offers only roles you can grant. Sharing a webhook, scheduled scan or domain is chosen in a dialog and applies on Save. Deleting a team asks you to type its name. Leaving a team now works for members and viewers, and team invitations are created again after a server error. Invite emails refuse addresses that could never receive mail. The team list returns member_count as a number instead of a numeric string. Invalid team ids get a 400. The teams page counts only teams you own against your plan limit and keeps the invite link on screen. Security: leaving or being removed ends what you shared with the team, so teammates can no longer run active scans or port sweeps against your domain. The invite bell goes only to a verified address.
- [Zap] **[PERFORMANCE]** **Lighter Pages and Faster Queries**
  Pages download less: the command palette, dialogs, report writers, chat code, language menu and tour text load only when needed, and Settings loads each tab when opened. The Repos page looks up only picked repositories. Pages that waited on two lookups in sequence now load them together, bulk scans save URLs in one step, and shared and host reports fetch data while the page loads. The cookie notice arrives with the page, and badges cache for five minutes. Scanning is leaner: certificate checks share one connection, three checks share one download, and HTML checks index a page once, about eight times faster on 1 MB pages. Server side, there is one database pool and one settings cache, so admin changes apply at once instead of up to 30 seconds later. Password hashing runs two at a time, staff invite acceptance hashes before taking a lock, and health checks share one probe for two seconds. The audit log export streams in pieces and stops rather than finishing a partial file. New indexes cover public scans, shares, scan history, hosts and audit log filters, built on first start after upgrading. The browser viewer stops polling in hidden tabs.
- [ScanSearch] **[ENGINE]** **Page Checks Stop Flagging Look-Alike Pages**
  Scanning our own docs used to raise about 120 false alarms, because checks treated example code and words in headings as code the site runs. Checks now read a page the way a browser uses it, and every check runs over a stored set of look-alike pages and real examples. The ViewState and internal IP checks need real evidence, a cut-off Next.js text block is no longer reported as eval(), and eval of a constant string is ignored. Secret checks now look inside a page's own scripts while skipping example code. Checks judge the page reached after redirects, and the skip rules for Next.js and Cloudflare scripts match the whole script. A random-address probe drops answers from sites that reply to every path (the .env case). Weak randomness, document.cookie, window.open, innerHTML, setAttribute, tabnabbing, Secure flag, login autocomplete, Shopify storefront token and security.txt checks, among others, now require real evidence. Open redirect probes catch the half-fix that allows any path starting with a slash. The XSS probe confirms only where a marker could run. X-Runtime no longer assumes milliseconds. Passive mixed content is not high. Message listeners that check the sender in a named function, deleted cookies, placeholder images and the old Google Analytics snippet are no longer flagged.
- [Layers] **[ENGINE]** **One Finding Per Problem, Calmer Severities**
  Duplicate findings now merge across the whole scan, the free demo uses the real engine, and a crawl reports each problem once with the page count instead of thousands of copies. Merge rules that had silently stopped working are fixed and tested, and old and new checks fold into one finding: Supabase service_role, takeover and dangling CNAME, CSRF, prototype pollution, and the open redirect link check. An outdated library is one finding, worst first, with one upgrade. First scan after upgrading shows new IDs for these; re-set false positives on them. Engine 3.5.0. Many severities are lower: four to low, and missing HSTS, CSP or unsafe-eval are medium. Heuristic checks are low or info, and robots.txt, web.config, CAA, TRACE and MX are calmer. Scores can change; a CI gate on medium may stop tripping. The safety rating classifies by check, not title. Fix pages link to the right references, with working cookie and header examples, and Apache and Caddy rules. A hidden check or info override applies from the next scan, and comparisons, regression emails and the scan.regressed webhook treat it as unchanged. Wrong CWE tags are removed, and compliance cites PCI DSS 4.0.1 and ASVS 4.0.3.
- [FileSearch] **[ENGINE]** **New Exposed File, Panel and Cloud Checks**
  Check packs let a group of checks live in one file with its write-up, evidence class and rating tier, each with its own /checks page. New: 5 exposed-service checks (Go diagnostics page, Symfony debug panel, open Grafana, open Elasticsearch or OpenSearch, open Jupyter), 16 subdomain takeover checks that need the CNAME plus the service's own sign, 21 exposed-file checks (version-control metadata, CI files, credential files, config backups), 15 checks for backups, dumps and logs in the web root, 30 for admin panels and developer tools (Spring Boot actuator, Jenkins, Kibana and more), and 15 for WordPress, Drupal, Joomla, Magento, Ghost, Strapi and TYPO3. Error-page and stack-trace checks cover Spring Boot, Tomcat, ASP.NET, Xdebug and others, plus /elmah.axd and /trace.axd on a deep scan. 6 cloud storage checks cover open buckets and Firebase databases. 3 more report scripts loaded from a deleted S3, Google Cloud or S3-compatible bucket, rated exploitable like a takeable subdomain. Findings are confirmed from content, not status codes.
- [Network] **[ENGINE]** **New Header, Script, TLS, DNS and Mail Checks**
  17 new Content-Security-Policy checks read every policy a response carries, including meta and report-only ones, and further checks flag directives a browser ignores. New header checks cover HSTS set to zero, bad Referrer-Policy, COOP, COEP and CORP values, and retired or leaky headers. A nonce that does not change between two loads is reported without printing it. 7 supply-chain checks flag polyfill.io, unhashed integrity attributes and version-range CDN scripts. 5 cross-origin checks cover postMessage and CORS with credentials. 12 JavaScript runtime checks read library banners (React and Vue dev builds, AngularJS 1.x, jQuery 1.x and 2.x, Bootstrap 3, Moment.js), and others flag local paths, Nuxt state and debug flags. New TLS checks cover CA certificates, internal names and chains from staging CAs, and a mismatched or untrusted certificate now gets its own finding. 11 DNS and email checks read record values, and a www scan checks the zone's own nameservers. Mail servers that no longer exist are reported, high severity when another company's domain could be registered.
- [Search] **[ENGINE]** **Secret, Webhook and Bot Challenge Accuracy**
  Encoded fonts and images are no longer reported as leaked AWS keys, and the secret key must be labeled or sit beside a real key ID. Secrets written with JSON-escaped slashes in a settings blob or script, such as webhooks and connection strings, are now reported, and one secret spelled both ways counts once. Leaked Discord webhooks are found in any letter case, with versioned paths like /api/v10/webhooks/, any Discord subdomain, a port or no scheme. Tracker and leaked Slack, Discord and Firebase findings check the whole hostname, not a lookalike. Leaked armored PGP private keys are reported. A site behind a bot challenge (Cloudflare, AWS WAF, DataDome, HUMAN, Vercel, Anubis, proof-of-work gates) is no longer graded by the challenge page, and the result says why. JSON and plain-text answers are no longer graded as HTML pages, and scans record which response was graded. A ZIP download link counts as a backup only when its name or folder says so. Repository scans now review packages directories in monorepos. A still-served WordPress or Drupal installer, or a Strapi with no administrator, is critical.
- [Globe] **[ENGINE]** **Headers, Cookies, DNS and Mail Read Correctly**
  A broken DNSSEC setup is now reported as high severity instead of being misread as no DNSSEC. Subdomain takeover warnings need solid proof the target is gone. DNS and email checks (SPF, DKIM, DMARC, MX, MTA-STS, TLS-RPT) run on your registrable domain, and hosting-platform zones like vercel.app are skipped. Missing SPF is reported correctly, and a retired empty DKIM key is informational. DMARC reports to the parent domain are not external, and a redirected MTA-STS policy counts as missing. Mail servers offering encryption are not called plaintext. Weak certificate keys are rated by how breakable they are. HSTS no longer demands preload, X-Frame-Options and Vary: Cookie are read the way browsers read them, and a Server-Timing finding needs Timing-Allow-Origin: *. Subresource Integrity compares a resource with the page and lists up to three URLs. CSRF cookies like XSRF-TOKEN are not HttpOnly findings. Rails and Laravel session cookies are no longer confused. A multi-hop http-to-https redirect is followed. Each loose CSP rule that allows anywhere gets its own finding. Broken cipher primitives are named, 3DES medium and the rest high.
- [Tag] **[ENGINE]** **Library and Software Version Detection Fixes**
  Outdated library checks are more accurate: a site's own file in a folder named bootstrap is no longer called Bootstrap, WordPress ?ver= versions are read for libraries it ships, and a release candidate is no longer treated as newer than the final release. Problems with no fix say so, and ones rated only on the newest scoring system count. When OSV.dev cannot be reached, the scan now says that part did not complete, and the software list shows unknown instead of clean. The software inventory uses a fingerprint engine with confidence scores and version kinds (exact, major only, partial, prerelease), and lists vendors only when code loads from their exact hostname. New: Laravel, Livewire, Statamic, Paymenter, Pterodactyl, FOSSBilling, Blesta, DirectAdmin, cPanel, Moodle, Redmine, Rails and Phusion Passenger. Only exact, confident versions are matched against CVEs, and a distro banner is capped at medium. AngularJS, CKEditor 4, Select2, DataTables, Swiper, Chart.js, Highcharts, Socket.IO client, Video.js and Quill are recognised, and wrappers like swiper-react are not read as React, Vue or GSAP.
- [Target] **[ENGINE]** **Confidence Scores, a Wider Grade Curve and Target Types**
  Every finding carries one confidence score from 1 to 99 with plain reasons: the kind of evidence, how people judged the check across sites, and any re-check or AI verdict. The same detection scores the same everywhere (a pattern match is 55 in both old and new checks), and proof the scanner found itself scores highest. Findings get a High confidence label and an (i) breakdown, can be filtered and sorted by confidence in the address, and appear in SARIF and Markdown exports. Confidence now weighs on the grade, which uses A+ to F fully; F needs a critical the scanner is sure of. Feedback closed an abuse path: accuracy counts distinct sites, marking a check noisy needs three people, the AI alone cannot, marking is rate limited and needs a finding the scan reported, and v3 POST /scan/feedback now requires scanHistoryId. The discount floors at 30. Results show grade change since the last scan and a 90-day comparison (never under 100 sites), scored on the same curve. Scores explain themselves with an (i). Scans detect their target type; confident JSON APIs set aside browser-only headers, which changes what v3 returns. Choose it with Target type or targetType in v4, change it on a result, and filter history by type.
- [Key] **[ENGINE]** **New Secret, Cookie, Sign-In and API Checks**
  25 new client-side secret checks cover credentials from 21 more services, such as Slack app-level tokens, OpenAI keys, Shopify Admin, Telegram, Doppler, Vault, Pulumi and Sentry tokens. Findings show the service, location and first and last four characters. GitHub tokens are confirmed by checksum, Discord bot tokens by bot id, Supabase keys by role, and Google service account keys by a full private key beside the email. Cookie checks verify Flask, Django, Express and HS256 JWT signatures locally against published default secrets, and report long-lived sessions and serialized objects. New checks cover ASP.NET ViewState without a key, ;jsessionid= links, JWK Sets, OpenID and OAuth discovery documents, and OAuth sign-in links. 14 API exposure checks find OpenAPI, GraphiQL, Swagger UI, WSDL and similar. Postman collections with typed credentials, internal OpenAPI operations and route tables are reported. An API quality report with 14 items and its own A to F grade appears for API scans, and never changes the security grade. Two opt-in probes, active-probes:api-methods and active-probes:graphql-depth, complete it. The report also appears for OpenAPI documents over 64 KB, honors servers set on one path, and our own API is held to its top grade on every change. OpenAPI documents are checked for credentials in URLs and open write operations.
- [Radar] **[ENGINE]** **Version Checks and Check Research**
  A published advisory can now be a version check: it fires only when the inventory proved the product at an exact version inside an affected range, never on distro, partial, prerelease or low-confidence matches. Every check is gated against generated cases, and duplicates or unreadable versions are refused. Server-added checks live in the database, survive updates, and a check from a newer release never runs. On start, copies the release now covers are turned off, and unupgradable ones are set aside, with audit log rows. Single-page scans and crawls run all of them, with KEV and exploit labels. Check research reads CISA KEV, NVD (faster with the optional NVD_API_KEY) and OSV, and drafts checks for admin review, with the AI writing only wording and a daily token cap. It proposes updates, retirements and upstream exports, and runs on a schedule that is off by default, at least every 6 hours. A new Manage check research permission, for admins and the super admin only, and an audit row for each action secure it. The admin tab and internal API manage drafts, and enabling needs a passed gate. Findings from them say Added by this server.
- [Code] **[API]** **API v4 Is Live and v3 Is Retiring**
  API v4 answers at /api/v4 with one hex scan id, camelCase keys, one error envelope with a code, 202 plus a Location header on scan creation, null for unlimited quotas, and a closed Scan resource that sends no internal row numbers, server-side check names or raw save errors. Every v4 result and finished status carries an outcome (complete, partial, blocked or unreachable) and a reason when not complete, so a bot-blocked scan never reads as a clean site. v4 bulk scans return one row per entry; an unscannable entry is a failed row with code INVALID_REQUEST, and a batch with none is still a 400. v4 report export takes minConfidence 0 to 99 and says how many findings it left out, and results document apiQuality (v3 gets that key too). /api/v4/openapi.json describes the contract at revision 4.0.0. v3 keeps answering through internal rewrites, not redirects, so bodies, cookies and query strings arrive unchanged. It now carries Deprecation and Sunset headers and can answer 410 on an instance that enforces the sunset, never forced on self-hosted. That includes GET /api/v3/finding-types (successor /api/v4/finding-types); /api/v3/openapi.json is frozen at 4.0.0 with everything deprecated except finding types and health. v3 scan results gain tlsNotAfter, the TLS certificate end date as an ISO timestamp; v4 results do not carry it. Web app routes moved to /api/internal, and OAuth callbacks, the Stripe webhook, unsubscribe links, health, avatars and badges have permanent unversioned addresses. GET /api/version has an api block, new public GET /api/health lists served versions, the retirement date and current CLI, extension and Python SDK releases (never the server's own versions, rate limited per address), and unknown API paths answer a JSON 404 with a code, for v4 and unversioned addresses with or without a key. Every public answer links its OpenAPI document (Link, rel=service-desc). GET /api/v4/finding-types is limited to 60 calls a minute per address, reports the limit in RateLimit and RateLimit-Policy, and is no longer stored by shared caches. Keys now record the version and client they last called with, Admin > API Versions lists them with v3 keys first, and admins can email key owners the v3 sunset notice and three reminders, each confirmed by an admin, not repeatable within a week, honoring the API key activity email preference and audit logged.
- [Gauge] **[API]** **Error Codes, Retry-After and Public Scan Ids**
  Errors sent through the shared API helpers now carry a machine-readable code and, where known, a request id, next to the fields they already had. v3 fields are unchanged, and the list is closed. Every 429 on scans, crawls, bulk, authenticated, demo, history, report, ports, DNS, screenshot and identity routes sends Retry-After and names the limit: DAILY_LIMIT, CONCURRENT_SCAN_LIMIT, and per row on bulk BLOCKED, TARGET_RATE_LIMIT, DAILY_LIMIT or API_QUOTA_EXCEEDED. The bulk burst limit now applies to API keys. Scan creation returns publicId and a quota block; status, history, bulk and authenticated responses include the public id, and feedback, tags and the badge accept the 32 character id. A numeric id with leading zeros such as 007 now answers 404. A body that is not a JSON object on scan endpoints is a 400 INVALID_REQUEST and leaves no pending row holding a slot; a failed authenticated login reports AUTH_FAILED. Bad ids and malformed requests on account, billing, admin and support endpoints are 400, and team, schedule, webhook, domain and notification failures return JSON with a request id. GET /auth/me with a key reports the key, its scopes and quota (up to 30 seconds stale, 60 checks a minute per key), and survives a slow quota read. Bearer in any case now works, so a lowercase scheme is no longer refused as cross-site. Key metering uses one connection, so bursts no longer exhaust the pool. Paging no longer crashes on page zero or a huge page size. POST /scan/verify-batch rejects a non-http(s) url with 400, and both verify endpoints report an ai field. POST /api/v3/scan/github returns aiReviewStoppedAtBudget, aiReviewStoppedAtRunCap, aiReviewCoverage and aiReviewAllowanceMessage instead of 413 or most 403s. Finding types list the live probes, and the schedules endpoint returns outcomes and options.
- [BookOpen] **[API]** **API Docs, Playground and Web App on v4**
  The API reference is rebuilt from the v4 OpenAPI document, with the finding object, a status code table and a per-operation note on how it differs from v3. Routes only the web app calls are labelled internal and unsupported, and old reference links forward to the pages that own them. New pages cover API versioning, a v3 to v4 migration guide, an error codes page generated from the server's own list, and a rewritten rate limits page. They open with a notice that the old /api/v3 webhook, sign-in and health addresses are being removed, with the retirement date and what to change in Stripe and each sign-in console. The reference was checked against the API: scanning linked pages costs one quota unit per page, not one. The OpenAPI document gained missing scan options and correct crawl and sign-in shapes. Quickstart examples check responses, poll with a deadline and honor Retry-After. Polling costs no daily quota, webhooks skip failed, cancelled and timed-out scans, and keys are created under Profile > Developer > API keys > Create key. The playground defaults to v4, shows whether each operation takes an API key or nothing, sends public operations without a key, sends health and version checks to their permanent addresses, and escapes request bodies in its code samples. It has filtering, groups, deep links and a delete or scan confirmation. The dashboard, History, compare, repo timelines and share lists now call API v4 and read errors by code. Old bookmarks such as /history?scan=456 still open for the owner and move to the public id.
- [LifeBuoy] **[ADMIN]** **Support Inbox, Broadcasts and Settings**
  Broadcasts: staff can send a [TEST] copy to themselves first, save their own templates for every staff member, see each broadcast's audience, delivered and failed counts, and confirm how many people a send or resend will mail. A send to one address matches any capitalisation, and one that reaches nobody is refused. The default category is now called General announcement. The preview shows the real email logo. Support inbox: search tickets, page past 200, Assign to me, read contact messages, and keep reply drafts per ticket. Alert emails open the contact messages view or the ticket itself. A new ticket opens in a dialog, ticket sharing is staged and saved together, and Translate is hidden where no AI provider is configured. Settings: a search box, a Changed only filter, a section side list and one plan limits table. Saved changes across sections go together. About forty settings that are built into the app are read-only, with the config file setting and environment variable named, and two unused ones were removed. Help text is clearer and long explanations sit behind info icons. Maintenance mode answers signed-out visitors and crawlers with 503 and Retry-After. Revoking a staff invite asks first, and no admin text is smaller than 11 pixels. The administration guide covers incident switches, maintenance mode and staff SSO.
- [FileSearch] **[ADMIN]** **Audit Log Records and Filters Far More**
  The audit log is no longer just staff actions. Rows record who acted (staff, a user, the system or an integration), severity, a non-account target, the request and structured detail, and every action has a readable label and category. System, billing, Stripe, API key, domain, browser session, incident switch, worker, AI provider, mail outage, boot, backup and update events now write rows (each start records its version and a version change since the previous recorded start; the first start after upgrading from 3.x has no earlier row, so it is recorded as a change from 3.x (unrecorded) when the database already has users or scans), and team changes are filed as the member's own actions. Filter by actor, area, severity, event, person, request id, IP and date range, with removable chips and the filters in the address bar so a view can be shared as a link. A search looks back 30 days unless you widen it. Clicking a row opens a drawer with local and UTC time, IP, request id, a before and after for settings, and raw metadata. Ops can read system events but not staff actions on accounts. Routine system events are removed after 90 days by default, warnings and critical events kept for a year. Export follows the current filters and takes the whole log only when asked by name. Fixed audit export so a name or email starting with = or @ cannot run as a spreadsheet formula, and a lone carriage return no longer breaks a CSV row. The first-account super admin bootstrap now shows as a critical system action instead of the account promoting itself, and like every system event it is kept for the critical window (365 days by default) and is not archived. A failed audit write no longer breaks the action it records, expired rows are archived exactly once, and staff entries survive deleting the staff account as Former staff member.
- [Wrench] **[ADMIN]** **Scanner Queue, Engine Feedback and Diagnostics**
  The Scanner Queue's Failed count now covers only scanner failures, groups them by error message, and loads details only when opened. Admins can cancel a scan in progress, fail stuck scans from the warning, and open any scan in the scan inspector. The Overview shows whether the cleanup, stale-scan, scheduled-scan, digest, domain re-check and backup workers are running. Error Logs link a row to its request and scan, and find an Error ID from the 500 page. OAuth sign-in failures log provider, step, HTTP status and error code, never tokens. Browser session problems reach the error log. Admins can hide a check or show it as info for up to 90 days, with a reason and an audit entry. Engine Feedback counts verdicts in sites, keeps AI verifier verdicts in their own columns, reads only verdicts inside the retention window, and lets an admin remove a promoted auto-tag rule. Blocked-domain cleanup previews exactly what the delete removes and confirms the real number. Content moderation answers 403 instead of 401 for a missing permission and only accepts a real positive scan id. AI Chats show each tool call's outcome and sort and filter across every page. Admin tabs render without waiting on the user list, failed loads show Try again, links switch tabs without a reload, loading placeholders match the panels, and the sidebar scrolls on its own.
- [UserCog] **[ADMIN]** **Admin User, Staff and Security Controls**
  Edits to a user's name, email, plan, staff role, badges or an admin note now open a dialog with Save and Cancel, and email and role changes ask for your password or a code first. Fixed notify-the-user so unticking the box on one save no longer carries into the next: name and plan changes now always send the user one email listing what changed, and an email change sends its own notice to both the old and the new address. Admin notes can only be changed through the account they are about, by their author or an admin. Only the super admin can change the public application URL, it must be an https address with nothing after the domain and port (http only for localhost), and refused attempts are audited. Site notices for staff or admins no longer reach a staff account locked out by the 2FA requirement. Admin-only notices reach admin and super admin accounts only. Support can revoke one API key instead of all of them. Actions on accounts your role cannot touch are greyed out up front, Force Logout All says whether API keys were revoked or left in place and no longer claims it revoked them when your role cannot, and Clear rate limits also lifts the sign-in lock. Panels show failures with a retry instead of looking empty, security alerts show unresolved ones first and name their account, and expired staff invites can be revoked. Deleting a staff account keeps their notes and the plans they gifted. New: usage meters and AI spend, credit removal with a reason, Resend Verification, a new-account retention view, and the staff list names staff without two-factor and Google-only accounts without a password.
- [BarChart3] **[ADMIN]** **Revenue and Billing Tools for Staff**
  The admin Revenue page is rebuilt around what Stripe actually bills: MRR, subscribers, revenue at risk, revenue leaving and 30-day net revenue, with a needs-attention list, an MRR and cash chart, renewals, recent payments and a plan mix of Stripe, comped, gifted and free. Trials are left out, and payments from deleted accounts show as Deleted account. Behind it is an append-only, anonymised ledger of every money event, including failed renewals, refunds and disputes. The Overview gets a Payments row that turns red for a missed non-payment cancellation, a dispute due within three days, or an unmatched payment. Disputes alert admins with amount, reason and due date, and a payment matching no account raises a critical alert. A refund arriving before a credit purchase now stops the grant, a won dispute returns exactly the credit it took, and demoting staff no longer restores an unpaid plan. Deleted accounts keep an anonymous payment record. Staff with the right role can grant AI, GitHub review and browser credits with a reason and their own password, never to themselves. The Users list filters by billing state, and each account has a Billing card that also shows its free trial. Info hints replace the long explanations.
- [Code] **[CLI]** **CLI and CI Gates: Reports, Cancel and Safer Scan Ids**
  The CLI chooses check categories, visibility and teams, retries rate limits, and takes a report format and output file (SARIF, PDF, Markdown, spreadsheet, compliance crosswalk), fetched before the gate decides so a failing run still leaves the report. With --json or a stdout report, progress goes to stderr; a negative --max-critical or --max-high is rejected, and a plain http:// base to another host needs --allow-insecure. Ctrl-C or CI cancel now cancels the scan and exits 130 or 143, even right after Started scan; --cancel-on-timeout does the same. A busy slot is waited out without using --timeout, a spent quota is reported, and the deadline gets one final check. It needs Node 22.12 or newer and publishes to npm with provenance through trusted publishing. Gates (CLI, GitHub Action, GitLab template) skip findings you marked false positives (--include-suppressed, include-suppressed or VR_INCLUDE_SUPPRESSED counts them), but AI-doubted findings count again, so a build can start failing; mark one yourself to keep it out. Security: scan ids are used only if letters, digits, hyphens and underscores, else exit 2, so an id cannot send your API key to another path or add a log line. A non-whole severity count now exits 2 instead of passing, and newlines or percent escapes in API replies no longer add log lines or Action outputs. The empty-key message no longer holds a live secrets expression. The GitLab template exits 2 on non-numeric VR_MAX_CRITICAL or VR_MAX_HIGH. The Action defaults to v4 and reads v3, the GitLab template tolerates v4, and both take min-confidence (VR_MIN_CONFIDENCE, default 0). Five failed status checks in a row fail the run. New API key panels show CI snippets using VULNRADAR_TOKEN. The CLI now lives at github.com/VulnRadar/vulnradar-cli.
- [Puzzle] **[EXTENSION]** **Browser Extension Privacy, Safety and Messages**
  The extension (now 0.3.0, repo github.com/VulnRadar/vulnradar-extension) needs Chrome 120 or newer, runs only on http and https pages and loads on Firefox for Android. The API key field is hidden and cleared once saved. Docs and privacy policy now match it: Site Alerts is on by default and sends a site's address at most every 45 seconds per site, drops the query string and after #, cuts secret-bearing paths to the root, skips local names like .local or .internal, stores no address, and sends no page titles. The documented permission list now matches what it requests. Auto-scan skips private windows, private addresses and token-bearing addresses, never runs active probing or the port sweep, and waits 6 hours per site by default. The Site Alerts card can no longer be clicked by the page, Scan this site uses the offered address, and internal messages have their sender checked. Page reputation finds public scans stored with a query string or different trailing slash, never returns the stored query string, and has its own rate limit. Unreachable errors are plain, and unscannable pages say so. Install docs now have three steps.
- [Keyboard] **[ACCESSIBILITY]** **Screen Reader and Keyboard Fixes**
  Scan completion and failure are announced, and focus moves to the new view. Findings have their own heading and keep your place. History rows are one button, tickets and the changelog keep focus, and dialogs, side sheets and tours return focus to where you were. Buttons that linked somewhere were a button inside a link and are now one tab stop. Copy confirmations are announced for shares, badges, invite links, chat and error IDs. Pagination is a labelled region, the contact category picker is a radio group, link expiry works with the arrow keys, and the profile cropper and assistant panel handles work from the keyboard. Mobile menus now really block the page behind them. The browser session clock no longer reads every second. Toasts pause on hover or focus, errors are announced at once, billing notices read as ordinary content, and show password buttons report their state. Names follow your language, including the skip link. Fixed the activity caption showing over the scan form, and tabs and menus show a focus ring.
- [Eye] **[ACCESSIBILITY]** **Bigger Tap Targets and Readable Colours**
  Back links, breadcrumbs, footer and sign-in links, marketing links and the scan form buttons now meet the 24 pixel minimum, and Import spec and Clear are 44 pixels tall on a phone. Text fields and selects are 44px tall with 16px text, so iPhone and iPad no longer zoom on focus. Report chips use 11px type. Notes under the scan options, previously hidden on narrow screens, have an info button. Severity badges and link text clear AA contrast in both themes. Critical findings use a lighter red than high in dark mode, and warning text reaches 4.5:1 in light mode. Badges made from 4.0.0 on use darker status colours, while older embedded badges keep theirs. Docs body text is one size at every width and links are underlined. Scrolling tab strips bring the current tab into view, endpoint tables stack on a phone, and long labels wrap on sign-in screens. Drag ending outside a dialog no longer closes it.
- [BookOpen] **[SELFHOST]** **Self-Hosting Docs Rewritten and Checked**
  With billing off nothing is gated or capped and no history is deleted. The guide is now three pages: install (prebuilt image or your own build), Going to production (TLS, email, Stripe, AI providers, Node host, hardening checklist) and Backups, upgrades and rollback. Fixes to what it said: the compose file is downloaded from your release, not the development branch, so there is no "manifest unknown" error; the database password setting, external-database config file and own-build steps now match reality; manual database steps create the database owned by the app user, which works on PostgreSQL 15 and later; and the database CA setting takes the certificate's contents, not a path. The example .env no longer breaks signup (captcha key and payment key placeholders are off, SMTP lines are commented out, with a note on recovering an unverified account), and a database setup step was removed. Added: a Network egress section naming every outbound host, a key rotation runbook, health check and updater reference, OAuth redirect URIs, TRUSTED_PROXY_CIDR under Reverse proxy, an nginx example, a systemd unit and PM2 line, a Turnstile note (three endpoints), serverless marked unsupported, and a table of which NEXT_PUBLIC variables need a source build. A runtime setting can be pinned by an environment variable named after its key, such as RATE_LIMIT_LOGIN_ATTEMPTS=10, but a value saved in the admin panel wins. Startup accepts APP_URL alone. The per-run AI review limit defaults to 300,000 (about 300 KB of code) and can be raised to 2,000,000 in admin settings. Staff SSO on Microsoft Entra ID has an upgrade note naming the super-admin setting that accepts a token without email_verified. Facts like versions are now checked against the code.
- [Database] **[SELFHOST]** **Database, Backup and Restore Commands Hardened**
  Security: DATABASE_SSL and DATABASE_SSL_CA are no longer lost when DATABASE_URL carries sslmode, and migrations, repairs, backups and restores connect under the same verified TLS rule as the app instead of possibly running in plaintext. With DATABASE_SSL=true, a DATABASE_URL setting sslcert or sslkey is refused. A production install reaching a remote PostgreSQL without TLS warns at startup and on Admin System Health; set DATABASE_SSL_REQUIRED=true to refuse to start, and the db commands then refuse to connect whatever NODE_ENV is (sockets, localhost and single-label names count as local, and a value other than true or false is refused). A failed settings read no longer resets every override for half a minute, so staff two-factor enforcement stays on. Backups and restores: db:migrate writes its dump to the pre-migration folder in BACKUP_DIR (default ./backups), stops without changes if it cannot, and takes --skip-backup. db:restore falls back to PREVIOUS_API_KEY_ENCRYPTION_KEY, reads the whole file every time (no random "not made by VulnRadar" failure), and has --replace, which drops the public schema and loads in one transaction; --force only lets the attempt start. Only one backup runs at a time. Restores and migrations write an audit row. db:migrate on an up-to-date database names anything missing, the broken db:migrate-avatars script is gone, and db commands read .env.local then .env. Upgrades from schema 1.0.0 or 2.0.0 complete again. db:create clones 3.x and v1 databases, copies every table and stops with table names if rows would be lost; --target names the new database. Cleanup runs on your interval, skips a stuck table and prunes old scans in batches; usage counters follow the usage retention setting, and Stripe replay markers go after 30 days. Restarts take no table locks on an up-to-date database, wait at most five seconds for a lock, and give schema work ten minutes. Id sequences only move forward. Boot promotes only the lowest-id verified, non-disabled account to super admin and logs it. Repairs can revoke an unreadable old API key, pause webhooks with unopenable addresses, and clear unreadable data exports. 4.0.0 columns are added for the new features.
- [Container] **[SELFHOST]** **Docker Installs Boot and Run Correctly**
  The Docker quick start now works on a fresh .env: empty optional addresses such as the support and contact emails count as not set, and on localhost the stack opens over plain HTTP instead of redirecting to an https address nothing listens on. The health check is no longer redirected, so installs stop showing as unhealthy, and plain-HTTP deployments on a trusted network can stay signed in. Published images are built with no site address set. Email links (password reset, verification, signup, staff and team invites, unsubscribe) now use APP_URL, then NEXT_PUBLIC_APP_URL as the running container sees it, never the URL saved in Admin > Settings; with a plain docker run or Kubernetes, set one of the two at container start. GitHub, Discord and staff sign-in redirects use the Admin > Settings URL, then APP_URL, then NEXT_PUBLIC_APP_URL. Your own domain no longer needs your own build: pages, link previews, canonical tags, the sitemap, robots.txt, llms.txt, the API document, reports and the other emails follow the same two variables from the moment the container starts, and they win over the value an image was built with. Contact alerts go to SUPPORT_EMAIL, so set it to your own address. Two things to know if you ran a self-hosted copy before 3.9.7: from 3.7.0, with email configured and no SUPPORT_EMAIL set, the staff alert for a support ticket, including its text and the sender's address, went to VulnRadar's own support address, and the published 3.9.6 image put vulnradar.dev in emailed links such as password resets, even with APP_URL set. Both were fixed in 3.9.7: alerts go only to an address you set, and links use your own site. If you ran the built-in Stripe webhook setup on that image, look in your own Stripe account for a webhook pointing at vulnradar.dev: delete it, clear STRIPE_WEBHOOK_SECRET, run the setup again and save the new signing secret. GOOGLE_SITE_VERIFICATION and BING_SITE_VERIFICATION can be set on the running container. GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are no longer read: a deployment still setting them logs one warning, and they and the Google Cloud OAuth client can be deleted. The development compose file passes your whole .env. Shutdown waits up to 30 seconds for running scans (compose allows 40), the image runs 16 libuv threads and is about 160 MB smaller, and the security.txt now carries your own contact and address. Starting with next start instead of npm start or node server.mjs logs a warning, because a client can then choose the IP that rate limits and audit entries record. The PORT comment now says npm start reads PORT from the process environment before .env is loaded.
- [Download] **[SELFHOST]** **Updater, 4.0.0 Upgrade Steps and Moved Addresses**
  Take a backup before upgrading to 4.0.0: API keys, webhook addresses and secret settings change in a way 3.9.1 cannot read, so rolling back means restoring the backup from just before, and everyone is signed out once. A 4.0.0 backup needs only its file and the key; older ones still need their .json sidecar. The update from 3.9 to 4.0.0 still runs the 3.9 updater, so first back up config-values.ts and anything added under public, then run npm ci --include=dev before npm run build. From then on the updater merges your config-values.ts edits into the new copy and saves a backup first, stops if the same lines changed, keeps added files, never touches public/local, ships .env.example, and installs dev dependencies. It will not downgrade: Update now is off on a newer build, and a release candidate like 4.0.0-rc.1 is offered 4.0.0. When disabled in Docker it says to change the image tag first. Add charge.dispute.closed to your Stripe webhook endpoint in the Stripe dashboard (the env template now lists all nine events); re-running the admin setup does not add it once STRIPE_WEBHOOK_SECRET is set. A restricted key needs Disputes write permission, or a later win raises an admin alert to restore the credit by hand. The readiness check is GET /api/health/ready (200 or 503, like /api/v3/health); GET /api/health stays the version check. Old /api/v3 callers are logged once an hour and shown under Old v3 addresses in Overview for 30 days. Stored avatar addresses move to /api/avatar. API_V3_SUNSET_ENFORCE is opt-in: without it v3 keeps answering after the sunset date.
- [FileDown] **[SELFHOST]** **Off-Site Backup Targets**
  Admin > Backup can copy every backup to up to three off-site targets: S3-compatible storage (Amazon S3, Cloudflare R2, Backblaze B2, Wasabi, MinIO), Azure Blob, SFTP or WebDAV (Nextcloud, ownCloud). Only encrypted backups are sent, including ones using the API_KEY_ENCRYPTION_KEY fallback; the panel recommends a separate BACKUP_ENCRYPTION_KEY since that key also protects saved target passwords. Credentials are stored encrypted, covered by key rotation, and only the last four characters are shown. Targets on a private network need super admin approval, and cloud metadata addresses are always refused. SFTP takes a password or private key, pins the host key fingerprint and refuses a different key before login, and uploads under a temporary name, renames, then checks size. Each target can keep the newest backups or delete old ones. A stored backup can be fetched back to the server, verified against the key, with the restore command shown; super admins can download it encrypted. Encrypted backups now hold their IV and auth tag, and a failed upload fails the run. A 3.x db:restore cannot open this format, so keep a pre-update backup if you may roll back. The backup worker checks every 15 minutes and after boot.
- [Trash2] **[REMOVED]** **Retired Checks, Dead Code and Dependency Updates**
  Fifty already-disabled checks and three never built were removed from the total, which now stands at 1,110+, the number a scan actually runs, along with 111 pieces of detection code that could never run. Ten duplicate checks no longer run and their pages redirect to the covering check: code-clickjack-x-frame-options to clickjack-missing, mixed-content to page-mixed-content-active, image-protocol-relative to page-mixed-content-passive, cors-reflected-origin-no-vary to vary-origin-missing-cors, target-blank-no-noopener to page-anchor-target-blank-no-noopener, open-redirect to page-open-redirect-param-shape, and sri-missing, third-party-script-no-sri and supply-chain-sri-external-script to page-script-missing-sri, and sri-stylesheet-missing to page-stylesheet-missing-sri. Old scans keep their stored text. About 260 lines of unused code and old logo files went too. VulnRadar runs on Next.js 16 and every direct dependency is on its newest release, except TypeScript, which stays on 6 until lint tooling reads 7; npm audit is clean in the app and extension. Source builds use Turbopack, which needs Linux x64 or arm64, macOS or Windows, or the build stops with an error naming the --webpack flag. Docker images work as before, and Node 22 is still the version to use. External URLs held by other services are pinned by tests, and package.json names the real repository.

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

- **Total releases:** 126
- **Total changes documented:** 1214
- **Latest:** v4.4.1 (January 2, 2027) - Private Keys in JSON and Open Rules of More Databases
- **Earliest in file:** v1.0.0 (February 9, 2026) - First Release
