import type { CheckPack, PackPageCheck } from "./types";
import {
  callsTo,
  isInComment,
  isServerCode,
  namesIn,
  pickedFrom,
  setBefore,
} from "../checks/_sinks";

/**
 * Check pack: accounts, in server code that is handed out as a file.
 *
 * Mistakes in the code around a login that no single dangerous call gives
 * away: a password kept as typed, an admin page that believes a cookie, a
 * reset link built from a header the visitor sends, a page that goes on after
 * the redirect, and a payment message nobody checked. Beside them, an AI
 * model's answer that is run. Each one reads only
 * server code (isServerCode), never a page or a script for the browser.
 */

/** A field the visitor filled in, as each framework hands it over. */
const SENT = String.raw`(?:(?:req|request|ctx\.request)\.(?:body|form|json|POST|data|values)(?:\.get\(\s{0,5}|[.\[]{1,2})["']?|\$_(?:POST|REQUEST)\[\s{0,5}["']|\bparams\[:|\br\.(?:Post)?FormValue\(\s{0,5}"|\$request->(?:input\(\s{0,5}["'])?)`;
const SENT_PASSWORD = String.raw`${SENT}(?:password|passwd|pwd|pass)\b(?:["']\s{0,5}[\])])?`;

/** user.password === req.body.password, in either order. */
const STORED_PASSWORD = String.raw`(?:\$?[\w$]{1,40}(?:\[0\]|\.rows\[0\])?(?:\.|->|\[\s{0,5}["']))(?:password|passwd|pwd)\b(?:["']\s{0,5}\])?`;
const COMPARES_PASSWORD = new RegExp(
  String.raw`(?<![\w$.>])(?!\$?(?:req|request|body|form|data|values|input|this)\b)${STORED_PASSWORD}\s{0,5}[!=]={1,2}\s{0,5}(?:${SENT_PASSWORD}|\$?(?:password|passwd|pwd)\b(?![\w.(\[]|->))|(?<![\w$.])(?:${SENT_PASSWORD}|\$?(?:password|passwd|pwd))\s{0,5}[!=]={1,2}\s{0,5}(?!\$?(?:req|request|body|form|data|values|input|this)\b)${STORED_PASSWORD}(?![\w(])`,
  "gi",
);

const COMPARES_PASSWORD_IN_JAVA =
  /(?<![\w.])(?!(?:form|dto|req|request|body|input|this)\b)\w{1,40}\.getPassword\(\)\.equals\(\s{0,5}(?:password|request\.getParameter\(\s{0,5}"password"\s{0,5}\))\s{0,5}\)|(?<![\w.])password\.equals\(\s{0,5}(?!(?:form|dto|req|request|body|input|this)\b)\w{1,40}\.getPassword\(\)\s{0,5}\)|\bNoOpPasswordEncoder\.getInstance\(\)/g;
/** filter(password=...), where('password', ...) and create(password=...). */
const LOOKS_PASSWORD_UP = new RegExp(
  String.raw`(?:\.(?:filter|filter_by|get|create)\([^;\n]{0,200}(?<!\w)password\s{0,5}=\s{0,5}|(?:->|::)where\(\s{0,5}["']password["']\s{0,5},\s{0,5})${SENT_PASSWORD}`,
  "gi",
);
/** Prisma and Drizzle store what they are given. */
const STORES_RECORD =
  /\bprisma\.\w{1,40}\.(?:create|update|upsert)\(|\.insert\(\s{0,5}\w{1,40}\s{0,5}\)\s{0,20}\.values\(/g;
const PASSWORD_AS_IT_IS =
  /[{,]\s{0,20}password\s{0,20}(?:[,}]|:\s{0,5}(?:password|(?:body|data|input|values)\.password)\s{0,20}[,}])/;

/** A query that looks the password up, or one that stores it. */
const PASSWORD_QUERY =
  /\b(?:SELECT\b[^"`;]{0,300}\bWHERE\b[^"`;]{0,300}\b(?:password|passwd|pwd)\s{0,5}=\s{0,5}(?:\?|\$\d|:\w|%s|@\w)|INSERT\s{1,5}INTO\b[^"`;]{0,100}\([^)"`;]{0,300}\b(?:password|passwd|pwd)\b[^)"`;]{0,300}\)\s{0,20}VALUES\b)/gi;
const PASSWORD_GIVEN = new RegExp(
  String.raw`(?<![\w$.>])(?:${SENT_PASSWORD}|\$?(?:password|passwd|pwd)\b(?=\s{0,5}[,)\]]))`,
  "gi",
);
const HASHES =
  /(?:hash|crypt|argon|digest|scrypt|pbkdf|md5|sha\d|encode)\w{0,20}\b/i;

function keepsPassword(body: string): string | null {
  for (const pattern of [
    COMPARES_PASSWORD,
    COMPARES_PASSWORD_IN_JAVA,
    LOOKS_PASSWORD_UP,
  ])
    for (const m of body.matchAll(pattern))
      if (!isInComment(body, m.index))
        return "The code compares the stored password with what the visitor typed, so passwords are kept as they are.";
  for (const { args, index } of callsTo(body, STORES_RECORD))
    if (
      args.some((a) => PASSWORD_AS_IT_IS.test(a)) &&
      !setBefore(body, "password", index).some((v) => HASHES.test(v))
    )
      return "The code saves the password as the visitor typed it.";
  for (const m of body.matchAll(PASSWORD_QUERY)) {
    if (isInComment(body, m.index)) continue;
    const start = m.index + m[0].length;
    const values = body.slice(start, start + 300).split(/;\s*\n|\n\s*\n/, 1)[0];
    for (const given of values.matchAll(PASSWORD_GIVEN)) {
      // bcrypt.hash(req.body.password) and password = hash(password) are fine.
      if (HASHES.test(values.slice(Math.max(0, given.index - 60), given.index)))
        continue;
      const name = /^\$?\w+$/.exec(given[0])?.[0];
      if (name && setBefore(body, name, m.index).some((v) => HASHES.test(v)))
        continue;
      return "The code puts the password into the database query as the visitor typed it, so passwords are kept as they are.";
    }
  }
  return null;
}

/** What a route does, from its address to the next route. */
const handlerAfter = (body: string, route: RegExpExecArray): string =>
  body
    .slice(route.index + route[0].length, route.index + 1500)
    .split(/\n\s{0,8}(?:app|router|server)\.\w+\(|\n@/, 1)[0];

/** What the visitor's own request says about being an admin. */
const SAYS_ADMIN = new RegExp(
  [
    String.raw`\b(?:req|request|ctx)\.(?:cookies|COOKIES)(?:\.get\(\s{0,5}|[.\[]{1,2})["']?(?:is_?)?(?:admin|role|user_?role|staff)\b["']?[\])]?\s{0,5}(?:===?|!==?)\s{0,5}(?:["'][^"']|true\b|\d)`,
    String.raw`\b(?:req|request)\.(?:query|args|GET|headers)(?:\.get\(\s{0,5}|[.\[]{1,2})["']?(?:x-)?(?:is[_-]?)?admin\b["']?[\])]?\s{0,5}(?:===?|!==?)\s{0,5}(?:["'][^"']|true\b|\d)`,
    String.raw`\$_COOKIE\[\s{0,5}["'](?:is_?)?(?:admin|role|user_?role|staff)["']\s{0,5}\]\s{0,5}(?:===?|!==?)\s{0,5}(?:["'][^"']|true\b|\d)`,
    // Rails signs cookies.signed and cookies.encrypted, and only those.
    String.raw`(?<![\w.])(?:cookies\[:(?:is_?)?(?:admin|role|user_?role|staff)|params\[:(?:is_?)?admin)\]\s{0,5}[!=]=\s{0,5}(?:["'][^"']|true\b|\d)`,
    String.raw`\.get\(\s{0,5}["'](?:is_?)?(?:admin|role|user_?role|staff)["']\s{0,5}\)\??\.value\s{0,5}[!=]==?\s{0,5}["'][^"']`,
    String.raw`\bRequest\.(?:Cookies\[\s{0,5}"(?:is_?)?(?:admin|role|user_?role)"|(?:Headers|Query)\[\s{0,5}"(?:x-)?(?:is-?)?admin")\s{0,5}\]\s{0,5}[!=]=\s{0,5}"[^"]`,
    String.raw`\br\.(?:Header|URL\.Query\(\))\.Get\(\s{0,5}"(?:x-)?(?:is-?)?admin"\s{0,5}\)\s{0,5}[!=]=\s{0,5}"[^"]`,
    String.raw`@CookieValue\(\s{0,5}(?:(?:value|name)\s{0,5}=\s{0,5})?"(?:is_?)?(?:admin|role|user_?role)"`,
    String.raw`\.getHeader\(\s{0,5}"(?:x-)?(?:is-?)?admin"\s{0,5}\)\s{0,5}(?:\)|\.equals)`,
    String.raw`\$_(?:GET|REQUEST)\[\s{0,5}["'](?:is_?)?admin["']\s{0,5}\][^;{]{0,40}\{\s{0,10}\$_SESSION\[`,
  ].join("|"),
  "gi",
);
const SAYS_ADDRESS =
  /(?:\bheaders(?:\.get\(\s{0,5}|\[\s{0,5})["']x-(?:forwarded-for|real-ip|client-ip)["']\s{0,5}[\])]|\$_SERVER\[\s{0,5}["']HTTP_(?:X_FORWARDED_FOR|X_REAL_IP|CLIENT_IP)["']\s{0,5}\])\s{0,5}={2,3}\s{0,5}["'](?:127\.0\.0\.1|::1|localhost|10\.|192\.168\.)/gi;

/** A sign-up route that writes the role it was sent. */
const SIGNS_UP =
  /["'`]\/[\w/-]{0,60}(?:sign-?up|register|registration)\/?["'`]/gi;
const ROLE_SENT =
  /\b(?:role|is_?admin|user_?role)["']?\s{0,5}(?::|=>?)\s{0,5}(?:(?:req|request|body|data|form)\b[\w.]{0,20}[.[(]{1,2}["']?|\$_(?:POST|REQUEST)\[\s{0,5}["'])(?:role|is_?admin|user_?role)\b/i;

function believesVisitor(body: string): string | null {
  for (const m of body.matchAll(SIGNS_UP))
    if (!isInComment(body, m.index) && ROLE_SENT.test(handlerAfter(body, m)))
      return "The sign-up code takes the new account's role from the form, so anyone can sign up as an admin.";
  for (const m of body.matchAll(SAYS_ADMIN))
    if (!isInComment(body, m.index))
      return `The code decides who is an admin from ${/cookie|\.value/i.test(m[0]) ? "a cookie" : /header/i.test(m[0]) ? "a request header" : "the page address"}, which every visitor can set.`;
  for (const m of body.matchAll(SAYS_ADDRESS))
    if (!isInComment(body, m.index))
      return "The code trusts an address in a forwarding header as its own, and every visitor can send that header.";
  return null;
}

/** A link with a token whose host comes from the request. */
const HOST_SENT = String.raw`(?:\br\.Host\b|\.getHeader\(\s{0,5}"(?:host|origin)"\s{0,5}\)|\b(?:req|request)\.(?:headers\.(?:host|origin)|hostname|host_url|url_root|host\b|(?:get|header)\(\s{0,5}["'](?:host|origin)["']\s{0,5}\)|headers(?:\.get\(|\[)\s{0,5}["'](?:host|origin)["']\s{0,5}[\])])|\$_SERVER\[\s{0,5}["']HTTP_HOST["']\s{0,5}\])`;
const LINK_TO_SENT_HOST = new RegExp(
  String.raw`${HOST_SENT}[^\n;]{0,20}/[\w./-]{0,60}(?:reset|forgot|recover|password|magic|verif|confirm|activat)[^\n;]{0,80}(?:token|code|key)`,
  "gi",
);
const SENDS_MAIL = /mail|sendgrid|resend|postmark|\bses\b/i;
/** A route that sends a code or a link, and an answer that holds it too. */
const ASKS_FOR_A_CODE =
  /["'`]\/[\w/-]{0,60}(?:forgot|send-?(?:otp|code)|request-?(?:otp|code|reset)|otp\/send|reset-?request)[\w/-]{0,30}["'`]/gi;
const ANSWERS_WITH_CODE =
  /(?:\bres\.(?:status\(\d{3}\)\.)?(?:json|send)|\bjsonify|\bjson_encode|\bResponse\.json)\(\s{0,10}[{[]?[^;]{0,200}?(?<![\w$.])(?:otp|(?:reset|verification)_?(?:token|code)|token)["']?\s{0,5}(?:[,}\])]|(?::|=>|=)\s{0,5}\$?[a-z_][\w.]{0,40}\s{0,5}[,}\])])/i;

function resetCanBeTaken(body: string): string | null {
  if (SENDS_MAIL.test(body))
    for (const m of body.matchAll(LINK_TO_SENT_HOST))
      if (!isInComment(body, m.index))
        return "The link that is mailed takes its host from the request, so whoever asks for the reset decides which site the token goes to.";
  for (const m of body.matchAll(ASKS_FOR_A_CODE)) {
    if (isInComment(body, m.index)) continue;
    if (ANSWERS_WITH_CODE.test(handlerAfter(body, m)))
      return "The answer to a request for a reset or a login code holds the code itself, so it never has to reach the account's owner.";
  }
  return null;
}

/** if (!isset($_SESSION["user"])) { header("Location: ..."); } and on it goes. */
const GOES_ON = new RegExp(
  String.raw`\bif\s{0,5}\(\s{0,5}(?:!|empty\(|[^{};]{0,80}(?:!=|={2,3}\s{0,5}(?:false|null|["']["'])))[^{};]{0,120}\$_SESSION[^{};]{0,120}\)\s{0,10}\{\s{0,20}(?:\$[^;{}]{1,120};\s{0,20}|//[^\n]{0,100}\n\s{0,20}){0,3}header\(\s{0,5}["']Location:[^;{}]{1,200}\);\s{0,20}\}(?!\s{0,20}else)\s{0,20}\S`,
  "gi",
);
const GOES_ON_SESSION_FIRST =
  /\bif\s{0,5}\(\s{0,5}\$_SESSION[^{};]{0,80}(?:!==?|={2,3}\s{0,5}(?:false|null|["']["']))[^{};]{0,80}\)\s{0,10}\{\s{0,20}header\(\s{0,5}["']Location:[^;{}]{1,200}\);\s{0,20}\}(?!\s{0,20}else)\s{0,20}\S/gi;

function goesOnAfterRedirect(body: string): string | null {
  if (!/^\s*<\?php/.test(body)) return null;
  for (const pattern of [GOES_ON, GOES_ON_SESSION_FIRST])
    for (const m of body.matchAll(pattern))
      if (
        !isInComment(body, m.index) &&
        !/^(?:exit|die|return)\b/.test(body.slice(m.index + m[0].length - 1))
      )
        return "Somebody who is not signed in is sent to another page, and the rest of this page still runs and is sent along.";
  return null;
}

/** What Stripe, PayPal, Paddle and Lemon Squeezy call a payment that went through. */
const PAID =
  /(?:={2,3}\s{0,5}|\bcase\s{1,5}|\bin\s{0,5}[([]\s{0,5})["'](?:checkout\.session\.completed|payment_intent\.succeeded|invoice\.(?:paid|payment_succeeded)|customer\.subscription\.(?:created|updated)|charge\.succeeded|PAYMENT\.(?:CAPTURE|SALE)\.COMPLETED|CHECKOUT\.ORDER\.APPROVED|BILLING\.SUBSCRIPTION\.ACTIVATED|transaction\.completed|order_created|subscription_created)["']/g;
const READS_MESSAGE =
  /\b(?:req|request)\.(?:body|json|get_json|data)\b|php:\/\/input|\brequest\.(?:json|text)\(\)|->getContent\(|@RequestBody\b|\br\.Body\b/;
const CHECKS_MESSAGE =
  /construct_?event|signature|hmac|verif(?:y|ied|ication)|(?:events|sessions|paymentIntents|payment_intents|checkouts?|orders?|transactions?)\s{0,5}(?:\.|->|::)\s{0,5}(?:retrieve|get)\b|webhook_?secret|unmarshal/i;

function believesPayment(body: string): string | null {
  if (!READS_MESSAGE.test(body) || CHECKS_MESSAGE.test(body)) return null;
  for (const m of body.matchAll(PAID))
    if (!isInComment(body, m.index))
      return "The code acts on a message that a payment went through without checking who sent it.";
  return null;
}

/** A call to a language model, and the text in its answer. */
const ASKS_A_MODEL =
  /\b(?:completions\.create|messages\.create|responses\.create|generateText|generateContent|generate_content|invoke_model|converse|ollama\.(?:chat|generate))\s{0,5}\(/;
const MODEL_ANSWER =
  /\bchoices\[0\]!?\.message\b|\.content\[0\]!?\.text\b|\.output_text\b|\bresponse\.text\b/;
const RUNS_IT =
  /(?<![\w$.])(?:eval|exec|execSync)\s{0,5}\(|\bnew\s{1,5}Function\s{0,5}\(|\bvm\.(?:runIn\w{1,20}|compileFunction)\s{0,5}\(|\bchild_process\.exec(?:Sync)?\s{0,5}\(|\bos\.system\s{0,5}\(|\bsubprocess\.\w{1,20}\s{0,5}\(|(?<![\w$.])(?:db|pool|client|conn|connection|sql|cursor|cur|knex|prisma|sequelize)\.(?:query|execute|raw|unsafe|\$queryRawUnsafe|\$executeRawUnsafe)\s{0,5}\(|\bread_sql(?:_query)?\s{0,5}\(/g;

/** Whether a value is what a model answered, through a few variables. */
function fromModel(
  body: string,
  value: string,
  at: number,
  depth = 3,
): boolean {
  if (MODEL_ANSWER.test(value) || ASKS_A_MODEL.test(value)) return true;
  // REPORTS[plan.report] picks one of the queries the code holds.
  if (/^[\w$.]{1,60}\[(?!["'\d])[^\]]{1,80}\]!?$/.test(value.trim()))
    return false;
  return (
    depth > 0 &&
    namesIn(body, value).some((name) =>
      [...setBefore(body, name, at), ...pickedFrom(body, name)].some(
        (v) => v !== value && fromModel(body, v, at, depth - 1),
      ),
    )
  );
}

function runsModelAnswer(body: string): string | null {
  if (!ASKS_A_MODEL.test(body)) return null;
  for (const { callee, args, index } of callsTo(body, RUNS_IT))
    if (args[0] && fromModel(body, args[0], index))
      return /query|execute|raw|unsafe|read_sql/i.test(callee)
        ? "The code sends what a language model answered to the database as SQL."
        : "The code runs what a language model answered as a program.";
  return null;
}

/** Every pattern this pack runs over text from the scanned site, for the linear-time test. */
export const ACCOUNT_CODE_PATTERNS: readonly RegExp[] = [
  COMPARES_PASSWORD,
  COMPARES_PASSWORD_IN_JAVA,
  LOOKS_PASSWORD_UP,
  STORES_RECORD,
  PASSWORD_AS_IT_IS,
  PASSWORD_QUERY,
  PASSWORD_GIVEN,
  HASHES,
  SAYS_ADMIN,
  SAYS_ADDRESS,
  SIGNS_UP,
  ROLE_SENT,
  LINK_TO_SENT_HOST,
  SENDS_MAIL,
  ASKS_FOR_A_CODE,
  ANSWERS_WITH_CODE,
  GOES_ON,
  GOES_ON_SESSION_FIRST,
  PAID,
  READS_MESSAGE,
  CHECKS_MESSAGE,
  ASKS_A_MODEL,
  MODEL_ANSWER,
  RUNS_IT,
];

/** What they have in common: read from a file, never tried. */
const SHARED = {
  category: "code",
  method: "body-pattern",
  evidenceClass: "inferred",
  confidence: 75,
  evidenceNote:
    "Read from server code the address hands out. Nothing was sent to try it.",
  owasp: "A07:2021",
  tier: "exploitable",
} as const;

const finds =
  (read: (body: string) => string | null): PackPageCheck["run"] =>
  (ctx) => {
    if (!isServerCode(ctx.body)) return null;
    const evidence = read(ctx.body);
    return evidence ? { evidence } : null;
  };

export const pack: CheckPack = {
  pageChecks: [
    {
      ...SHARED,
      id: "code-password-kept-as-typed",
      title: "Passwords are stored without hashing",
      severity: "high",
      description:
        "Server code stores or compares passwords exactly as people typed them, without hashing them first.",
      riskImpact:
        "Anyone who gets to see the database, through a backup, a leak or one injection, has every password in plain text. Most of them also open the same person's email and other accounts.",
      explanation:
        "The check reads server code that the address hands out. It reports a comparison between the stored password and the one in the request, and a database query that is given the password from the request as it is. A password that goes through bcrypt, Argon2, scrypt or password_hash first is not reported. Saving through a model such as User.create is left out, because the model may hash on its own.",
      fixSteps: [
        "Hash every password with Argon2id or bcrypt when it is set, and store only the hash.",
        "Check a login with the library's own function, such as bcrypt.compare or password_verify, never with == or in the query.",
        "Hash the passwords that are already stored, then ask people to choose new ones if the table may have been seen.",
      ],
      codeExamples: [
        {
          label: "Node.js with bcrypt",
          language: "javascript",
          code: "const hash = await bcrypt.hash(password, 12);\n// at the login\nconst ok = await bcrypt.compare(password, user.passwordHash);",
        },
        {
          label: "PHP",
          language: "php",
          code: "$hash = password_hash($password, PASSWORD_DEFAULT);\n// at the login\n$ok = password_verify($password, $user['password_hash']);",
        },
      ],
      references: [
        "https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html",
        "https://cwe.mitre.org/data/definitions/256.html",
      ],
      cwe: "CWE-256",
      seoDescription:
        "Finds server code that stores or compares passwords as typed, without bcrypt or Argon2, and shows how to hash them in Node.js and PHP.",
      // vibe-timing-attack-risk reads the same comparison.
      dedupeGroup: "secret-compared-directly",
      run: finds(keepsPassword),
    },
    {
      ...SHARED,
      id: "code-admin-decided-by-visitor",
      title: "Admin access rests on something the visitor sends",
      severity: "high",
      description:
        "Server code decides who is an admin from a cookie, a header, the page address or the sign-up form, and a visitor can change all of them.",
      riskImpact:
        "Anyone can open the browser's tools, set the cookie or add the parameter, and is an admin from then on.",
      explanation:
        "The check reads server code that the address hands out. It reports a comparison such as req.cookies.role === 'admin', $_COOKIE['admin'] == '1' or req.query.admin === 'true', a sign-up that saves the role it was sent, and code that treats a visitor as local because the X-Forwarded-For header says so. A role kept in the session or looked up in the database is not reported.",
      fixSteps: [
        "Keep the role in the database, and look it up for the signed-in account on every request that needs it.",
        "Put only a session id in the cookie, and keep what belongs to it on the server.",
        "Read the visitor's address from the connection, and use a forwarding header only when your own proxy sets it.",
      ],
      codeExamples: [
        {
          label: "Express",
          language: "javascript",
          code: "app.get('/admin', async (req, res) => {\n  const user = await User.findById(req.session.userId);\n  if (user?.role !== 'admin') return res.status(403).end();\n  res.json(await stats());\n});",
        },
      ],
      references: [
        "https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html",
        "https://cwe.mitre.org/data/definitions/565.html",
      ],
      cwe: "CWE-565",
      owasp: "A01:2021",
      seoDescription:
        "Finds server code that decides who is an admin from a cookie, a parameter or a header the visitor can change, and how to fix it.",
      run: finds(believesVisitor),
    },
    {
      ...SHARED,
      id: "code-reset-can-be-hijacked",
      title: "A password reset can be taken over",
      severity: "high",
      description:
        "Server code builds the reset link from a header of the request, or sends the reset or login code back in its answer.",
      riskImpact:
        "An attacker asks for a reset of somebody else's account. With the link pointing at their site, or the code in the answer, they get what was meant for the owner and take the account over.",
      explanation:
        "The check reads server code that the address hands out. It reports a mailed link with a token whose host is taken from the Host or Origin header, which the one who asks can set to any site, and a route that sends a code and also puts it in its answer. A link built from a fixed address or a setting is not reported.",
      fixSteps: [
        "Build links in emails from an address in your settings, never from the request.",
        "Answer a request for a reset with the same plain sentence every time, without the token and without saying whether the account exists.",
        "Let a token work once, for an hour at most, and end the other sessions when the password changes.",
      ],
      codeExamples: [
        {
          label: "Express",
          language: "javascript",
          code: "const link = `${process.env.APP_URL}/reset?token=${token}`;\nawait sendMail(user.email, link);\nres.json({ message: 'If the account exists, an email is on its way.' });",
        },
      ],
      references: [
        "https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html",
        "https://cwe.mitre.org/data/definitions/640.html",
      ],
      cwe: "CWE-640",
      seoDescription:
        "Finds server code whose password reset link follows the Host header, or that returns the reset code in its answer, and how to fix it.",
      run: finds(resetCanBeTaken),
    },
    {
      ...SHARED,
      id: "code-page-runs-after-redirect",
      title: "A protected PHP page still runs after the redirect",
      shortTitle: "PHP page runs on after its redirect",
      severity: "high",
      description:
        "A PHP page sends visitors without a login to another page but does not stop, so the protected part is sent to them too.",
      riskImpact:
        "A browser follows the redirect and shows nothing. Any other program ignores it and reads the whole protected page, and the actions on that page work without a login.",
      explanation:
        "The check reads PHP code that the address hands out. It reports a test of the session that answers with header('Location: ...') and has neither exit nor die nor return after it, while more code follows. header() only adds a line to the answer; it does not end the script.",
      fixSteps: [
        "Write exit; on the line after every header('Location: ...').",
        "Put the login test and the exit in one function or file that every protected page calls first.",
        "Ask for the page with curl and without a cookie, and check that nothing but the redirect comes back.",
      ],
      codeExamples: [
        {
          label: "PHP",
          language: "php",
          code: "if (!isset($_SESSION['user'])) {\n    header('Location: /login.php');\n    exit;\n}",
        },
      ],
      references: [
        "https://cwe.mitre.org/data/definitions/698.html",
        "https://www.php.net/manual/en/function.header.php",
      ],
      cwe: "CWE-698",
      owasp: "A01:2021",
      seoDescription:
        "Finds PHP pages that redirect visitors without a login but keep running, so the protected content is sent anyway, and how to stop them.",
      run: finds(goesOnAfterRedirect),
    },
    {
      ...SHARED,
      id: "code-payment-message-unchecked",
      title: "Payment messages are accepted from anyone",
      severity: "high",
      description:
        "Server code acts on a webhook that says a payment went through without checking that the payment provider sent it.",
      riskImpact:
        "Anyone who knows the address can send the same message and gets the plan, the credit or the order without paying.",
      explanation:
        "The check reads server code that the address hands out. It reports code that reads the body of a request and acts on an event such as checkout.session.completed, when nothing in the file checks a signature or asks the provider for the payment again. If the check happens in another file, this finding does not apply.",
      fixSteps: [
        "Check the signature of every message with the provider's own library and the secret of that webhook, before reading anything else from it.",
        "Give the library the raw body. A body that was parsed and written again no longer matches the signature.",
        "Look through past orders for ones the provider has no payment for.",
      ],
      codeExamples: [
        {
          label: "Express with Stripe",
          language: "javascript",
          code: "app.post('/webhook', express.raw({ type: 'application/json' }), (req, res) => {\n  const event = stripe.webhooks.constructEvent(\n    req.body, req.headers['stripe-signature'], process.env.STRIPE_WEBHOOK_SECRET);\n  // act on event only from here on\n  res.end();\n});",
        },
      ],
      references: [
        "https://docs.stripe.com/webhooks#verify-official-libraries",
        "https://cwe.mitre.org/data/definitions/345.html",
      ],
      cwe: "CWE-345",
      owasp: "A08:2021",
      seoDescription:
        "Finds webhook code that accepts a payment message without checking its signature, so anyone can fake an order, and how to check it.",
      run: finds(believesPayment),
    },
    {
      ...SHARED,
      id: "code-model-answer-run",
      title: "An AI model's answer is run as code or SQL",
      severity: "high",
      description:
        "Server code asks a language model and runs the answer as a program, a command or a database query without a limit.",
      riskImpact:
        "Whoever writes the question, or a text the model reads, can talk it into other commands. The server then runs them with its own rights: reading every table, deleting data, or taking the machine over.",
      explanation:
        "The check reads server code that the address hands out. It follows the text of a model's answer, such as choices[0].message.content, into eval, exec, a shell command or a database query. An answer that is only shown, saved or parsed as JSON is not reported. The check cannot see a database account that may only read, or a sandbox around the code.",
      fixSteps: [
        "Let the model choose from actions you wrote, with values your code checks, instead of writing code or SQL.",
        "If it has to write SQL, run it with a database account that can only read the tables meant for that person, inside a read-only transaction with a time limit.",
        "If it has to write code, run it in a separate sandbox with no network and no secrets, never in the web server.",
      ],
      codeExamples: [
        {
          label: "Node.js: the model picks, your code runs",
          language: "javascript",
          code: "const { report, year } = Choice.parse(JSON.parse(answer));\nconst sql = REPORTS[report]; // queries you wrote\nconst { rows } = await db.query(sql, [year]);",
        },
      ],
      references: [
        "https://genai.owasp.org/llmrisk/llm052025-improper-output-handling/",
        "https://cwe.mitre.org/data/definitions/94.html",
      ],
      cwe: "CWE-94",
      owasp: "A03:2021",
      seoDescription:
        "Finds server code that runs an AI model's answer with eval, exec or as SQL, and shows how to let the model choose without giving it control.",
      run: finds(runsModelAnswer),
    },
  ],
  tlsChecks: [],
  dnsChecks: [],
  pathProbes: [],
  referenced: [],
};
