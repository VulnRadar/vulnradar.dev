import { describe, expect, it } from "vitest";
import { detectors as api } from "@/lib/scanner/checks/api";
import { detectors as clientSide } from "@/lib/scanner/checks/client-side";
import { detectors as code } from "@/lib/scanner/checks/code";
import { detectors as configuration } from "@/lib/scanner/checks/configuration";
import { detectors as content } from "@/lib/scanner/checks/content";
import { detectors as cookies } from "@/lib/scanner/checks/cookies";
import { detectors as headerChecks } from "@/lib/scanner/checks/headers";
import { detectors as disclosure } from "@/lib/scanner/checks/information-disclosure";
import { detectors as secrets } from "@/lib/scanner/checks/secrets-extended";
import { detectors as supplyChain } from "@/lib/scanner/checks/supply-chain";
import { detectors as vibe } from "@/lib/scanner/checks/vibe-code";

/**
 * The spellings each of these checks has to keep reporting. A check that is
 * narrowed so an ordinary page stays quiet can lose a real problem with it,
 * and the corpus holds only a page or two per check.
 */
const all = {
  ...api,
  ...cookies,
  ...headerChecks,
  ...configuration,
  ...content,
  ...disclosure,
  ...supplyChain,
  ...secrets,
  ...vibe,
  ...clientSide,
  ...code,
};
// Random characters, joined to a provider's prefix here and never whole in the
// file: push protection reads this repo too.
const HEX = "9c4be17f03da5" + "82e6b1f0c7da94e35b2";
const MIXED =
  "Qz7RkW2mVx9Lr4Tn8Yc" + "3Hs6Jd1Fg5Pb0KuEaZwXvM4qN7tRiOyLsC2hG9jD";
const headers = new Headers({ "content-type": "text/plain" });
const fires = (id: string, body: string) =>
  all[id]!("https://www.example.test/", headers, body) !== null;
const inPage = (script: string) =>
  `<html><body><script>${script}</script></body></html>`;

const SERVED: Record<string, string[]> = {
  "code-object-assign-from-user": [
    `Object.assign(user, req.body)`,
    `Object.assign(cfg, request.query)`,
    `Object.assign({}, user, req.body)`,
    `Object.assign(opts, JSON.parse(input))`,
    `router.put("/", async (ctx) => { const { body } = ctx.request; Object.assign(user, body); })`,
    `export async function POST(request) { const body = await request.json(); Object.assign(item, body); }`,
    `exports.handler = async (params) => { Object.assign(state, params.user); }`,
  ],
  "code-sqli-mongodb-regex": [
    `Model.find({ name: { $regex: req.query.q } })`,
    `const q = req.query.q; Model.find({ name: { $regex: q, $options: "i" } })`,
    `db.items.find({"name": {"$regex": request.args.get("q")}})`,
    `Model.find({ name: new RegExp(req.query.q, "i") })`,
    `Model.find({ name: RegExp(req.params.term) })`,
    `app.get("/", ({ query }, res) => { res.json(find({ $regex: query.q })) })`,
  ],
  "code-ssrf-xhr-user-input": [
    `const x = new XMLHttpRequest(); x.open("GET", req.query.url);`,
    `const x = new XMLHttpRequest(); x.open('POST', request.body.target, true);`,
    "const x = new XMLHttpRequest(); x.open('PUT', `http://${req.params.host}/x`);",
    `app.get("/", ({ query }, res) => { const x = new XMLHttpRequest(); x.open("GET", query.url); })`,
  ],
  "api-soap-wsdl-publicly-accessible": [
    `<wsdl:definitions name="A">`,
    `<?xml version="1.0"?><wsdl:definitions xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/">`,
    `<definitions name="A" xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/" xmlns="http://schemas.xmlsoap.org/wsdl/">`,
    `<w:definitions xmlns:w='http://schemas.xmlsoap.org/wsdl/'>`,
    `<description xmlns="http://www.w3.org/ns/wsdl" targetNamespace="urn:a">`,
  ],
  "api-openapi-default-values-sensitive": [
    `{"openapi":"3.0.0","x":{"role":{"type":"string","default":"user"}}}`,
    `{"swagger":"2.0","x":{"isAdmin":{"default":false,"type":"boolean"}}}`,
    `{"openapi":"3.1.0","x":{"password" : { "type":"string", "default" : "changeme" }}}`,
    `{"openapi":"3.1.0","x":{"apiKey":{"enum":["a","b"],"xml":{"name":"k"},"default":"REPLACE_ME"}}}`,
  ],
  "path-traversal": [
    `fs.readFile("/data/" + req.params.name, cb)`,
    "fs.createReadStream(`./files/${req.query.file}`)",
    "readFileSync(`${root}/${params.slug}.md`)",
  ],
  "code-cloud-aws-s3-upload-no-acl": [
    `new PutObjectCommand({ Bucket: b, Key: k, ACL: "public-read" })`,
    `s3.upload({ Bucket: b, Key: k(name), Body: f, ACL: 'public-read-write' }, cb)`,
    `s3.putObject({ Bucket: b, ACL: "public-read" }).promise()`,
    `s3.upload_file(f, b, k, ExtraArgs={"ACL": "public-read"})`,
    `new Upload({ client, params: { Bucket: b, ACL: "public-read" } })`,
  ],
  "code-cloud-azure-blob-upload-no-acl": [
    `blobService.createContainerIfNotExists("a", { publicAccessLevel: "blob" }, cb)`,
    `containerClient.create({ publicAccess: "container" })`,
    `const c = new BlobContainerClient(s, "a"); c.Create(PublicAccessType.Blob);`,
    `azure.create("a", { accessLevel: 'container' })`,
  ],
  "code-cmdi-popen": [
    `subprocess.Popen(cmd, shell=True)`,
    `subprocess.call("ls " + path, shell=True)`,
    `subprocess.run(f"tar xf {name}", shell = True)`,
    `subprocess.check_output("id %s" % user, shell=True)`,
    `Popen(cmd, stdout=PIPE, shell=True)`,
    `os.popen(cmd)`,
    `os.popen("ls %s" % path)`,
  ],
  "code-cmdi-process-spawn": [
    `require("child_process").spawn("git " + arg)`,
    "const { execFile } = require('child_process'); execFile(`tool ${arg}`)",
    "cp.spawn(`git ${arg}`, { stdio: 'inherit' })",
    `import { spawnSync } from "node:child_process"; spawnSync("sh", ["-c", "ls " + dir])`,
  ],
  "code-jwt-decode-only": [
    `const c = jwt.decode(token)`,
    `const c = jwt.decode(token, { complete: true })`,
    `const c = jwt.decode(token, options)`,
    `c = jwt.decode(token, options={"verify_signature": False})`,
    `c = jwt.decode(token, KEY, verify=False)`,
    `c = JWT.decode(token, nil, false)`,
  ],
  "code-jwt-hs256-weak-secret": [
    `jwt.sign(payload, 'secret')`,
    `jwt.sign({ id }, "s3cret", { expiresIn: "1h" })`,
    `jwt.sign({ id: user.id(), roles: ["a", "b"] }, "changeme")`,
    `JWT::encode($claims, 'secret', 'HS256')`,
  ],
  "code-proto-pollution-deep-merge": [
    `_.mergeWith(config, req.body, custom)`,
    `$.extend(true, {}, defaults, params.options)`,
    `extend(true, {}, req.query)`,
    `deepmerge(settings, request.body)`,
    `deepExtend(settings, body.settings)`,
    `import merge from "deepmerge"; merge(settings, req.body)`,
  ],
  "code-proto-pollution-lodash-merge": [
    `_.merge(target, userInput)`,
    `_.merge({}, defaults(), req.body)`,
    `_.merge(config, body)`,
    `_.merge(config, input)`,
    `_.merge(config, request.payload)`,
    `_.merge(user, userUpdates)`,
    `lodash.merge(config, req.body)`,
  ],
  "code-proto-pollution-recursive-merge": [
    `function merge(a, b) { for (const k of Object.keys(b)) { if (typeof b[k] === "object") merge(a[k], b[k]); else a[k] = b[k]; } }`,
    `const deepMerge = (a, b) => { for (const k in b) { a[k] = typeof b[k] === "object" ? deepMerge(a[k], b[k]) : b[k]; } return a; };`,
    `function mergeGroups(a, b) { for (const g of Object.keys(b)) for (const k of Object.keys(b[g])) a[g][k] = b[g][k]; }`,
    `Object.keys(src).forEach(function (k) { target.__proto__[k] = src[k]; })`,
  ],
  "code-sqli-mongodb-where": [
    `db.users.find({ $where: "this.name == '" + name + "'" })`,
    `db.users.find({ $where: Function("return this.x == '" + x + "'") })`,
    `db.users.find({ $where: new Function(code) })`,
    `db.users.find({ $where: req.query.filter })`,
    `db.users.find({"$where": "this.name == '%s'" % name})`,
  ],
  "code-sqli-mongoose-find-user": [
    `User.find(req.query)`,
    `User.find(req.body.filter)`,
    `User.find(JSON.parse(req.query.filter))`,
    `User.find(JSON.parse(request.body))`,
    `db.collection("users").find(query.filter)`,
    `User.findOne(req.body)`,
    `User.find({ ...req.query })`,
  ],
  "code-sqli-sequelize-literal": [
    `Sequelize.literal(req.query.order)`,
    `sequelize.literal("name = '" + body.name + "'")`,
    "sequelize.literal(`SUM(${req.query.field})`)",
    `Sequelize.literal("IF(" + a + "," + params.b + ")")`,
  ],
  "code-ssrf-axios-user-input": [
    `axios.get(req.query.url)`,
    `axios.post(body.webhook, data)`,
    `axios({ url: req.body.url })`,
    `axios({ method: "post", url: requestUrl })`,
    "axios({ url: `http://${host}/status` })",
    `axios.get("https://" + req.query.host + "/v1")`,
  ],
  "code-ssrf-fetch-port": [
    `fetch("http://127.0.0.1:8080/admin")`,
    `fetch('http://localhost/x')`,
    `fetch("http://[::1]:9200/")`,
    `fetch("http://169.254.169.254/latest/meta-data/")`,
    `fetch("http://10.0.0.5/health")`,
    `fetch("http://192.168." + subnet + "/")`,
    "fetch(`http://localhost:${port}/`)",
  ],
  "code-ssrf-got-user-input": [
    `got(req.query.url)`,
    `got(params.target, { timeout: 5 })`,
    `undici.fetch(req.body.url)`,
    `got.post(body.webhook)`,
  ],
  "insecure-deserialization": [
    `$a = unserialize(base64_decode($_COOKIE["cart"]));`,
    `state = pickle.loads(base64.b64decode(request.cookies["state"]))`,
    `cfg = yaml.load(request.data)`,
    `cfg = yaml.load(request.files["f"].read(), Loader=yaml.Loader)`,
    `cfg = yaml.unsafe_load(request.data)`,
    `raw = request.data\ncfg = yaml.load(raw)`,
    `cfg = yaml.load(requests.get(url).text)`,
  ],
  "ssrf-vulnerability": [
    `await fetch(req.query.url)`,
    `await fetch(req.body.webhook, { method: "POST" })`,
    `app.get("/p", async ({ query }, res) => res.send(await fetch(query.url)))`,
    `axios.get(req.query.url)`,
    `axios.post(request.params.target, data)`,
    `http.get(req.query.url, cb)`,
    `const url = req.query.url;\nconst r = await fetch(url);`,
    "await fetch(`https://${req.query.host}/status`)",
    `requests.get(request.args["url"])`,
  ],
  "vibe-disabled-ssl-verify": [
    `new https.Agent({ rejectUnauthorized: false })`,
    `new https.Agent({rejectUnauthorized:!1})`,
    `request({ url, strictSSL: false })`,
    `process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";`,
    `NODE_TLS_REJECT_UNAUTHORIZED=0\nPORT=3000\n`,
    `requests.get(url, verify=False)`,
    `session.verify = False`,
    `client = httpx.Client(base_url=URL, verify=False)`,
    `urllib3.disable_warnings(InsecureRequestWarning)`,
    `warnings.filterwarnings("ignore", category=InsecureRequestWarning)`,
    `InsecureRequestWarning: Unverified HTTPS request is being made`,
    `curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, false);`,
    `curl_setopt($ch, CURLOPT_SSL_VERIFYPEER, 0);`,
    `ssl_verify = false\nchannels = main\n`,
    `tls.Config{InsecureSkipVerify: true}`,
    `http.verify_mode = OpenSSL::SSL::VERIFY_NONE`,
    `ctx = ssl._create_unverified_context()`,
  ],
  "vibe-mass-assignment": [
    `await prisma.update(id, { ...req.body })`,
    `await db.modify(id, { updatedAt: now, ...request.body })`,
    `await User.create(req.body)`,
    `await User.findByIdAndUpdate(req.params.id, { $set: req.body })`,
    `await prisma.user.update({ where: { id }, data: req.body })`,
    `await prisma.user.update({ where: { id }, data: { ...req.body } })`,
    `Object.assign(user, req.body)`,
    `user = User.objects.create(**request.json)`,
  ],
  "vibe-template-injection": [
    `ejs.render(req.body.template, data)`,
    `ejs.render(userTemplate, data)`,
    `nunjucks.renderString("Hello " + req.query.name)`,
    `nunjucks.renderString(userInput, {})`,
    `Handlebars.compile(req.body.source)(data)`,
    `const source = req.body.source;\nHandlebars.compile(source)(data)`,
    `res.render("page", req.query)`,
    `res.render(req.query.page)`,
    `render_template_string("Hello " + request.args["name"])`,
  ],
  "vibe-unrestricted-file-upload": [
    `const upload = multer({ dest: "uploads/" }); app.post("/file", upload.single("file"), save)`,
    `const bb = busboy({ headers: req.headers }); bb.on("file", (n, file) => file.pipe(out))`,
    `const file = (await request.formData()).get("file"); await writeFile(p, file)`,
    `move_uploaded_file($_FILES["f"]["tmp_name"], "uploads/" . $_FILES["f"]["name"]);`,
  ],
  "vibe-auth-check-fails-open": [
    `try { await verify(token); } catch (e) { console.error(e); }`,
    `try { await verify(token) } catch (e) { console.log("bad token", e.message) }\nnext();`,
    `try { req.user = jwt.verify(t, KEY); } catch { }\nnext();`,
    `try { req.user = jwt.verify(t, KEY); } catch (e) { return next(); }`,
    `try { user = authenticate(req); req.user = user; } catch (e) { console.warn(e); } next();`,
    `function ok(t) { try { verify(t); } catch (e) { console.log(e); } return true; }`,
  ],
  "vibe-dynamic-import-user-input": [
    `import(req.query.module)`,
    `await import(request.body.plugin)`,
    "await import(`./pages/${req.params.name}.js`)",
    `const name = req.query.page;\nconst m = await import("./pages/" + name);`,
  ],
  "xml-external-entity": [
    `<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>`,
    `<!DOCTYPE a [<!ENTITY x SYSTEM "http://203.0.113.9/x">]><a>&x;</a>`,
    `<!DOCTYPE a [<!ENTITY % x SYSTEM "http://203.0.113.9/x.dtd"> %x;]><a/>`,
    `<!DOCTYPE a [<!ENTITY x PUBLIC "any" "php://filter/resource=index.php">]><a>&x;</a>`,
    `<!DOCTYPE a [<!ENTITY x SYSTEM "../../config.xml">]><a>&x;</a>`,
    `<!DOCTYPE a [<!ENTITY c SYSTEM "c1.xml"> <!ENTITY x SYSTEM "/etc/hosts">]><a>&x;</a>`,
  ],
  "nosql-error-exposed": [
    `MongoServerError: Authentication failed.`,
    `MongoNetworkError: connect ECONNREFUSED 127.0.0.1:27017`,
    `{"name":"MongoError","code":11000}`,
    `{"error":"MongoServerError"}`,
    `{"message":"E11000 duplicate key error collection: app.users index: email_1 dup key: { email: 1 }"}`,
    `E11000 duplicate key error index: app.users.$email_1 dup key: { : 1 }`,
    `{"message":"Cast to ObjectId failed for value \\"x\\" at path \\"_id\\""}`,
    `com.mongodb.MongoWriteException: Write operation error on server`,
  ],
  "mailchimp-key-exposed": [
    `MAILCHIMP_API_KEY=${HEX}-us14`,
    `{"key":"${HEX}-us6"}`,
    `The key is ${HEX}-us6.`,
  ],
  "npm-token-exposed": [
    `//registry.npmjs.org/:_authToken=npm_${MIXED.slice(0, 36)}`,
  ],
  "sendgrid-key-exposed": [`SG.${MIXED.slice(0, 22)}.${MIXED.slice(8, 51)}`],
  "secret-cohere-api-key": [
    `COHERE_API_KEY=${MIXED.slice(0, 40)}`,
    `{"cohereApiKey":"${MIXED.slice(0, 40)}"}`,
    `{\\"cohere_key\\":\\"${MIXED.slice(0, 40)}\\"}`,
    `new CohereClientV2({ token: "${MIXED.slice(0, 40)}" })`,
    `co = cohere.Client("${MIXED.slice(0, 40)}")`,
    `fetch("https://api.cohere.com/v2/chat", { headers: { Authorization: "Bearer ${MIXED.slice(0, 40)}" } })`,
  ],
  "secret-mistral-api-key": [
    `MISTRAL_API_KEY=${MIXED.slice(0, 32)}`,
    `mistralToken: "${MIXED.slice(0, 32)}"`,
    `client = Mistral(api_key="${MIXED.slice(0, 32)}")`,
  ],
  "secret-datadog-api-key": [
    `datadog_api_key: ${HEX}`,
    `DATADOG_APP_KEY="${HEX}9f31c2ab"`,
    `DD_API_KEY=${HEX}`,
    `headers: { "DD-API-KEY": "${HEX}" }`,
  ],
  "secret-honeycomb-write-key": [
    `HONEYCOMB_API_KEY=${MIXED.slice(0, 22)}`,
    `honeycombWriteKey: "${HEX}"`,
    `"x-honeycomb-team": "${MIXED.slice(0, 22)}"`,
    `OTEL_EXPORTER_OTLP_HEADERS=x-honeycomb-team=${MIXED.slice(0, 22)}`,
    `new Libhoney({ writeKey: "${HEX}", dataset: "web" })`,
    `const key = "hcaik_${(HEX + HEX).slice(0, 58)}"`,
  ],
  "secret-pagerduty-key": [
    `PAGERDUTY_API_KEY=u+${MIXED.slice(0, 18)}`,
    `pagerduty_rest_key: "${MIXED.slice(0, 20)}"`,
    `fetch("https://api.pagerduty.com/users", { headers: { Authorization: "Token token=${MIXED.slice(0, 20)}" } })`,
  ],
  "secret-pinecone-api-key": [
    `PINECONE_API_KEY=pcsk_${MIXED.slice(0, 6)}_${MIXED}`,
    `const k = "pcsk_${MIXED.slice(0, 6)}_${MIXED}"`,
    `pineconeKey: "${HEX.slice(0, 8)}-${HEX.slice(8, 12)}-4${HEX.slice(12, 15)}-a${HEX.slice(15, 18)}-${HEX.slice(18, 30)}"`,
  ],
  "secret-gitlab-deploy-token": [`docker login -p gldt-${MIXED.slice(0, 20)}`],
  "secret-groq-api-key": [
    `gsk_${MIXED.slice(0, 52)}`,
    `?key%3Dgsk_${MIXED.slice(0, 52)}`,
    `"A=1\\ngsk_${MIXED.slice(0, 52)}"`,
  ],
  "secret-huggingface-write-token": [`Bearer hf_${MIXED.slice(0, 34)}`],
  "secret-mapbox-secret-token": [
    `mapboxgl.accessToken = "sk.eyJ1Ijoi${MIXED}.${MIXED.slice(0, 22)}"`,
    `MAPBOX_TOKEN=sk.${MIXED}`,
  ],
  "secret-replicate-api-token": [
    `r8_${MIXED.slice(0, 37)}`,
    `REPLICATE_API_TOKEN=r8_${MIXED.slice(0, 40)}`,
  ],
  "secret-tailscale-key": [
    `tailscale up --authkey tskey-${MIXED.slice(0, 30)}`,
    `tskey-auth-k${MIXED.slice(0, 10)}CNTRL-${MIXED.slice(10, 40)}`,
    `tskey-client-k${MIXED.slice(0, 10)}CNTRL-${MIXED.slice(10, 40)}`,
  ],
  "token-exposure": [
    `Cookie: PHPSESSID=${HEX.slice(0, 26)}`,
    `JSESSIONID=${HEX.toUpperCase()}.node1`,
    `ASP.NET_SessionId=${"q4zk2vw0hm1t" + "x5rj3pyn0bcd"}`,
    `{"JSESSIONID": "node0${"1k8f3zq7m2c9x4" + "b6t5r"}0"}`,
    `<input type="hidden" name="PHPSESSID" value="${HEX.slice(0, 26)}">`,
  ],
  "apache-htaccess-content-leaked": [
    `RewriteEngine On\nRewriteRule ^a$ b [L]\n`,
    `# comment\n\n<IfModule mod_rewrite.c>\n  RewriteEngine On\n</IfModule>\n`,
    `rewriteengine on\nrewriterule ^a$ b\n`,
    `<Files wp-config.php>\nOrder allow,deny\nDeny from all\n</Files>\n`,
    `Order deny,allow\nOptions -Indexes\n`,
    `<VirtualHost *:80>\n  Options -Indexes\n</VirtualHost>\n`,
    `php_value upload_max_filesize 64M\nOptions -Indexes\n`,
  ],
  "rust-panic-trace-exposed": [
    "thread 'main' panicked at 'index out of bounds', src/main.rs:4:5",
    "thread '<unnamed>' panicked at src/pool.rs:41:9:\nbusy",
    "thread 'actix-rt|system:0|arbiter:1' (81) panicked at src/a.rs:1:2:",
  ],
  "phoenix-debug-error-exposed": [
    "** (MatchError) no match\n    lib/shop_web/router.ex:12: ShopWeb.Router",
    "** (Ecto.NoResultsError) none\n    lib/shop_web/controllers/item_controller.ex:9: x",
  ],
  "nodejs-unhandled-rejection-exposed": [
    "(node:1) UnhandledPromiseRejectionWarning: Error: x\n    at run (/srv/app.js:1:2)",
    "UnhandledPromiseRejectionWarning: x\n    at async /srv/app.mjs:1:2",
  ],
  "perl-cgi-error-exposed": [
    "<h1>Software error:</h1><pre>Died at /srv/cgi-bin/a.pl line 3.</pre>",
  ],
  "ldap-error-exposed": [
    "javax.naming.NamingException: no such object",
    "javax.naming.AuthenticationException\n\tat a.b.C.d(C.java:1)",
    "com.unboundid.ldap.sdk.LDAPException(resultCode=49 (invalid credentials))",
    '{"exception":"javax.naming.NamingException"}',
    "<h1>javax.naming.NamingException</h1>",
    "System.DirectoryServices.Protocols.LdapException: The LDAP server is unavailable.",
  ],
  "xml-error-exposed": [
    "System.Xml.XmlException: Root element is missing.",
    "org.xml.sax.SAXParseException; lineNumber: 1; columnNumber: 1; x",
    "libxml2 error: x",
    "libxml error (76)",
    "Warning: simplexml_load_file(): I/O warning",
    "javax.xml.parsers.ParserConfigurationException: x",
  ],
  "supply-chain-requirements-exposed": [
    "a==1.0\nb==2.1.3\nc==0.9 # why\n",
    "flask==3.0.2\r\ngunicorn==21.2.0\r\npsycopg2-binary==2.9.9\r\n",
    '[packages]\nflask = "*"\n[dev-packages]\npytest = "*"\n',
  ],
  "supply-chain-gemfile-exposed": [
    "source 'https://rubygems.org'\ngem 'rails'\n",
    'source "https://rubygems.org"\n\ngem "pg"\n',
    "GEM\n  remote: https://rubygems.org/\n  specs:\n    rack (2.2.3)\n\nBUNDLED WITH\n   2.4.1\n",
  ],
  "supply-chain-composer-json-exposed": [
    '{"require":{"php":"^8.1"},"require-dev":{"phpunit/phpunit":"^10"}}',
    '{"require": {"laravel/framework": "^11.0"}, "require-dev": {}}',
    '{"content-hash": "a", "packages": [{"name": "a/b", "version": "1"}]}',
  ],
  "source-map-exposed-production": [
    "x();\n//# sourceMappingURL=a.js.map",
    "x();//@ sourceMappingURL=/maps/a.js.map\n",
    "x();\n//# sourceMappingURL=https://cdn.example.test/a.js.map?v=3\r\n",
  ],
  "nextjs-dev-mode-exposed": [
    '<script src="/_next/static/development/pages/_app.js"></script>',
    '<!doctype html><script id="__NEXT_DATA__" type="application/json">{"buildId":"development"}</script>',
    '<link rel="preload" href="/_next/static/development/_ssgManifest.js" as="script">',
    '{"props":{},"buildId":"development"}',
  ],
};

const IN_PAGE: Record<string, string[]> = {
  "code-object-assign-from-user": [
    `const params = Object.fromEntries(new URLSearchParams(location.search)); Object.assign(options, params);`,
    `Object.assign(state, JSON.parse(event.data))`,
  ],
  "code-proto-pollution-object-assign-proto": [
    `Object.assign(state, JSON.parse(localStorage.getItem("s")))`,
    `Object.assign(state,JSON.parse(this.responseText));`,
    `Object.assign(o, JSON.parse(decodeURIComponent(location.hash.slice(1))))`,
    `var raw = atob(part); Object.assign(o, JSON.parse(raw));`,
    `Object.assign(o, JSON.parse("[" + text + "]"))`,
    `Object.assign(o, JSON.parse(JSON.stringify(event.data)))`,
  ],
  "code-react-refs-innerhtml": [
    `this.refs.body.innerHTML = html;`,
    `this.refs.body.innerHTML="<b>"+name+"</b>"`,
    `this.refs.log.innerHTML += line;`,
  ],
  "code-xss-domparser-parsefromstring": [
    `box.append(new DOMParser().parseFromString(html, "text/html").body.firstChild)`,
    `const p = new DOMParser(); const d = p.parseFromString(text, "text/html"); box.appendChild(d.body);`,
    `const d = new DOMParser().parseFromString(svg, "image/svg+xml"); box.appendChild(document.importNode(d.documentElement, true));`,
    `const toDoc = (html) => new DOMParser().parseFromString(html, "text/html"); box.replaceWith(toDoc(x).body);`,
    `function put(h) { box.innerHTML = clean(new DOMParser().parseFromString(h, "text/html")).body.innerHTML; }`,
  ],
  "cs-postmessage-wildcard-origin": [
    `parent.postMessage({ token: t }, "*")`,
    `window.opener.postMessage(JSON.stringify(user), '*');`,
    `frame.contentWindow.postMessage(data, "*", [port])`,
    `e.source.postMessage(reply,"*")`,
    `parent.postMessage(API_TOKEN, "*")`,
    `frames["pay"].postMessage(order, "*")`,
    `top.postMessage("size:" + h, "*")`,
    `frame.contentWindow?.postMessage({ note: "${"a long note ".repeat(15)}", id }, "*")`,
  ],
  "cs-websocket-token-in-query": [
    `new WebSocket("wss://live.example.test/?token=" + t)`,
    "new WebSocket(`wss://live.example.test/?room=1&jwt=${jwt}`)",
    `new WebSocket(base + "?api_key=" + key, ["v1"])`,
    `new WebSocket(address() + "?auth=" + t)`,
    `const url = base + "?access_token=" + t; const s = new WebSocket(url);`,
  ],
  "cs-document-domain-relaxation": [
    `document.domain = "example.test";`,
    `window.document.domain='example.test'`,
  ],
  "document-domain-usage": [
    `document.domain = "example.test";`,
    `document.domain=location.hostname.split(".").slice(-2).join(".")`,
  ],
  "sql-injection-patterns": [
    `var u = "' OR '1'='1";`,
    `q("admin' or 'a'='a' --")`,
    `q("1 UNION ALL SELECT password")`,
  ],
  "vibe-eval-usage": [`eval(code)`, `window.eval( input )`],
  "postmessage-no-origin-check": [
    `window.addEventListener("message", (e) => { run(e.data) })`,
    `var n=window;n.addEventListener("message",function(e){run(e.data)})`,
    `const w = new Image(); parent.addEventListener("message", (e) => run(e.data))`,
  ],
  "ssrf-vulnerability": [
    `app.get("/p", async (req, res) => { const r = await fetch(req.query.url); })`,
  ],
  "vibe-client-controlled-price": [
    `fetch("/api/checkout", { method: "POST", body: JSON.stringify({ total: total }) })`,
    `axios.post('/payments', { amount: cartTotal })`,
    `fetch("/api/orders", { method: "POST", body: JSON.stringify({ items, total }) })`,
    `fetch("/api/checkout", { body: JSON.stringify({ "amount": cart.total * 100 }) })`,
    `fetch(API + "/checkout", { body: JSON.stringify({ price: getPrice() }) })`,
  ],
  "vibe-llm-api-called-from-client": [
    `fetch("https://api.openai.com/v1/chat/completions", { method: "POST" })`,
    `fetch('https://api.anthropic.com/v1/messages', opts)`,
    `axios.post("https://api.openai.com/v1/chat/completions", body)`,
    `const API = "https://api.openai.com/v1/responses"; fetch(API, opts)`,
    `const ai = new OpenAI({ apiKey: key, dangerouslyAllowBrowser: true })`,
  ],
  "code-redirect-window-location-href": [
    `window.location.href = params.url`,
    `window.location = query.next;`,
    `window.location.href = "https://" + target;`,
    `window.location.href = "" + next`,
    `window.location.href = "//" + host + "/x"`,
    `window.location.href = "/" + params.path`,
    `const p = new URLSearchParams(location.search).get("p"); window.location.href = "/" + p`,
    `window.location = params.next ? params.next : "/"`,
    `const params = new URLSearchParams(location.search); window.location.href = params.get("next") || "/"`,
  ],
  "code-redirect-location-replace": [
    `location.replace(params.next)`,
    `window.location.replace(req.query.url)`,
    `location.replace(decodeURIComponent(location.hash.slice(1)))`,
  ],
  "code-redirect-top-location": [
    `top.location = query`,
    `top.location.href = requestedUrl;`,
    `window.parent.location = body.redirect;`,
    `parent.location.href = "https://" + shop + "/admin"`,
  ],
  "code-xss-angular-bypass-dynamic": [
    `const params = this.route.snapshot; this.html = this.s.bypassSecurityTrustHtml(value)`,
    `this.s.bypassSecurityTrustUrl(params.url)`,
    `this.s.bypassSecurityTrustHtml(params["q"])`,
    `@Input() body; get safe() { return this.s.bypassSecurityTrustHtml(this.content) }`,
    `$scope.html = $sce.trustAsHtml(x); el = "</div>"; tpl = '<p ng-bind-html="html"></p>'`,
  ],
  "code-xss-createcontextualfragment": [
    `r.createContextualFragment("<b>" + name + "</b>")`,
    "r.createContextualFragment(`<b>${name}</b>`)",
    `r.createContextualFragment(params.html)`,
    `r.createContextualFragment(location.hash.slice(1))`,
  ],
  "code-xss-dangerouslysetinnerhtml-dynamic": [
    `h("p",{dangerouslySetInnerHTML:{__html:"<b>"+unescape(user.name)}})`,
    "h('p',{dangerouslySetInnerHTML:{__html:`<b>${pick({a:{b:1}}, user.name)}</b>`}})",
    `const a = <p dangerouslySetInnerHTML={{ __html: prefix + body }} />`,
    "const a = <p dangerouslySetInnerHTML={{ __html: `<b>${name}</b>` }} />",
    `h("p", { dangerouslySetInnerHTML: { __html: "<b>" + name } })`,
  ],
  "code-xss-insertadjacentelement": [
    `d.innerHTML = html; el.insertAdjacentElement("afterend", d)`,
    `d = r.createContextualFragment(html); el.insertAdjacentElement("afterend", d)`,
    `d = new DOMParser().parseFromString(html, "text/html").body; el.insertAdjacentElement("afterend", d)`,
    `el.insertAdjacentElement("a", hr); d.innerHTML = "<b>" + name; el.insertAdjacentElement("a", d)`,
  ],
  "angular-bypass-security": [
    `this.s.bypassSecurityTrustHtml(value)`,
    `s.bypassSecurityTrustScript(await load())`,
  ],
  "cs-dynamic-import-untrusted-specifier": [
    `import(location.hash.slice(1))`,
    `import(new URLSearchParams(location.search).get("m"))`,
    "const lang = new URLSearchParams(location.search).get('lang'); import(`./${lang}.js`)",
    `const m = url.searchParams.get("m"); import("/mods/" + m)`,
  ],
  "cs-unsanitized-markdown-render": [
    `out.innerHTML = marked(text)`,
    `out.innerHTML = marked.parse(text);`,
    `out.innerHTML = md.render(text)`,
    `out.innerHTML = markdownit({ html: true }).render(text)`,
    `out.innerHTML = window.markdownit("commonmark").render(text)`,
    `const md = markdownit(options); out.innerHTML = md.render(text)`,
    `const md = markdownit(); md.set({ html: true }); out.innerHTML = md.render(text)`,
  ],
  "cs-websocket-eval-message-data": [
    `const ws = new WebSocket(u); ws.onmessage = (e) => eval(e.data)`,
    `const ws = new WebSocket(u); ws.onmessage = (m) => new Function(m.data)()`,
    `const ws = new WebSocket(u); ws.onmessage = (m) => { const job = JSON.parse(m.data); eval(job.code) }`,
  ],
  "open-redirect-client-js": [
    "window.location = params.next",
    "window.location = query.returnTo;",
    "window.location = location.hash.slice(1);",
    'location.assign(searchParams.get("u"))',
    'window.location.replace(params.get("next"));',
    'location.href = new URL(location.href).searchParams.get("next");',
    'const q = new URLSearchParams(location.search); const to = q.get("to"); const { next } = query; document.location = next;',
  ],
  "vibe-open-redirect": [
    'location.href = searchParams.get("next")',
    "window.location = query.next;",
    "location.href = req.query.next",
    'app.get("/", (req, res) => res.redirect(req.query.next))',
    'router.push(searchParams.get("next") ?? "/")',
    "redirect(searchParams.next)",
    'return NextResponse.redirect(req.nextUrl.searchParams.get("to"))',
  ],
  "sessionstorage-tokens": [
    'sessionStorage.setItem("token", v)',
    "sessionStorage.setItem('jwt', v)",
    'sessionStorage.setItem("auth", v)',
    'sessionStorage.setItem("access_token", v)',
    'sessionStorage.setItem("authToken", v)',
    'sessionStorage.setItem("authUser", v)',
    'sessionStorage.setItem("auth_data", v)',
    'sessionStorage.setItem("jwtPayload", v)',
    'sessionStorage.setItem("tokens", v)',
    "sessionStorage.setItem(`token_${id}`, v)",
    'sessionStorage.setItem("refresh", tokens.refresh)',
    'const KEY = "token"; sessionStorage.setItem(KEY, t)',
    'sessionStorage.setItem("userAuth", v)',
  ],
  "storage-api-usage": [
    'localStorage.setItem("token", v)',
    'localStorage.setItem("jwt", v)',
    'localStorage.setItem("auth", v)',
    'localStorage.setItem("user_auth", v)',
    'localStorage.setItem("password", v)',
    'localStorage.setItem("session", v)',
    'localStorage.setItem("sessionId", v)',
    'localStorage.setItem("secret", v)',
    'localStorage.setItem("api_key", v)',
    'localStorage.setItem("apiKey", v)',
    'localStorage.setItem("credit_card", v)',
    'localStorage.setItem("creditCardNumber", v)',
    'localStorage.setItem("tokenData", v)',
    'localStorage.getItem("token")',
    "const t = sessionStorage.getItem('authToken');",
  ],
  "window-name-storage": [
    "window.name = token",
    "window.name = user.id;",
    'window.name = "token=" + t;',
    "window.name = JSON.stringify({ password: p })",
    "window.name = userData",
  ],
  "window-opener-abuse": [
    'window.opener.location = "/x"',
    "window.opener.location.href = u;",
    "window.opener.document.title = t",
    "if (window.opener) window.opener.refresh();",
    "var c = window.opener.config;",
  ],
  "sw-insecure": [
    'navigator.serviceWorker.register("http://cdn.example.test/sw.js")',
    "navigator.serviceWorker.register('http://a.test/sw.js', { scope: '/' })",
  ],
  "vibe-todo-security-comment": [
    "// TODO: add authentication\n",
    "// TODO add auth check here\n",
    "//TODO: validate input\n",
    "// TODO: sanitize this before saving\n",
    "// TODO: csrf\n",
    "// TODO: SQL injection possible here\n",
    "// TODO: check permissions\n",
    "// TODO: add access control\n",
    "// TODO: this is not secure\n",
    "// TODO: add validation\n",
    "/* FIXME: security hole, anyone can delete */",
    "// TODO(sam): authorization\n",
    "// TODO: we should secure this page\n",
    "// TODO: must sanitise the text first\n",
    "// TODO: this route needs an admin auth check\n",
    "// TODO: works for now, but anyone gets in without authentication\n",
  ],
  "vibe-timing-attack-risk": [
    "if (token === expectedToken) ok()",
    "if (event.key === expectedKey) next(); if (token === expectedToken) ok()",
    "if (password === storedPassword) ok()",
    "return secret === req.body.secret",
    "if (apiKey === storedKey) ok()",
    "provided.token === token",
    "if (input.apiKey === key) ok()",
    "if (key === expected) ok()",
    "if (req.query.token == process.env.TOKEN) ok()",
  ],
  "vibe-insecure-cookie-domain": [
    "document.cookie = `session=${id}; domain=.example.com; path=/`",
    "document.cookie = 'sid=1; domain=.shop.example.co.uk'",
    'document.cookie = "auth_token=" + t + "; domain=.example.com"',
  ],
  "vibe-prompt-injection-risk": [
    "generateText({ model, prompt: `Sum up: ${userInput}` })",
    "ask({ messages: [{ role: 'user', content: `Answer: ${req.body.q}` }] })",
    "openai(`Do ${input}`)",
    "client.chat.completions.create({ prompt: `As ${user.bio}` })",
    'generateText({ prompt: "Sum up: " + req.body.text })',
  ],
  "vibe-weak-file-extension-check": [
    "if (!filename.includes('.jpg')) rejectUpload()",
    'const f = input.files[0]; if (filename.indexOf(".pdf") > 0) send(f)',
    "if (file.name.includes('.png')) upload(file)",
  ],
};

const MARKUP: Record<string, string[]> = {
  "blob-url-script": [
    `<script src="blob:https://www.example.test/0f1c"></script>`,
    `<script type=module src='blob:https://www.example.test/0f1c'></script>`,
    `<script src=blob:https://www.example.test/0f1c></script>`,
  ],
  "code-angular-interpolation-bypass": [
    `<p [innerHTML]="post.body"></p>`,
    `<p [innerHtml]='trust(html)'></p>`,
    `<p [innerHTML]="'<b>' + name + '</b>'"></p>`,
    `<p [ngStyle]="styles"></p>`,
    `<p [ngClass]="classesFor(user)"></p>`,
  ],
  "form-action-javascript-scheme": [
    `<form action="javascript:go()"></form>`,
    `<form action='javascript:search(this.q.value)'></form>`,
    `<form method=get action=javascript:go()></form>`,
    `<form action="javascript:void(send())"></form>`,
  ],
  "svg-onload-handler": [
    `<svg onload="go()"></svg>`,
    `<svg onload=go()></svg>`,
    `<svg/onload=go()></svg>`,
    `<svg><image href="a.png" onload='go()'/></svg>`,
  ],
  "outdated-angular": [
    `<script src="/js/angular.min.js"></script>`,
    `<script src="/js/angular.js?v=3"></script>`,
    `<script src="https://ajax.googleapis.com/ajax/libs/angularjs/1.8.2/angular.min.js"></script>`,
    `<script src="https://cdnjs.cloudflare.com/ajax/libs/angular.js/1.6.9/angular.min.js"></script>`,
    `<script src="https://unpkg.com/angular@1.8.2"></script>`,
    `<script src="/js/angular-1.5.8.min.js"></script>`,
    `<script src="/js/angular.min.4f2ca1bd90.js"></script>`,
    `<script data-src="/js/angular.min.js"></script>`,
  ],
  "password-visible-default": [
    `<input type="text" name="password">`,
    `<input type=text name=user_password>`,
    `<input id="new-password">`,
    `<input type="text" id="confirmPassword">`,
    `<input type="text" name="pwd">`,
    `<input type="text" name="passwd1">`,
  ],
  "session-replay-unmasked-sensitive-field": [
    `<script src="https://static.hotjar.com/c/hotjar-1.js"></script><input name="ssn">`,
    `<script src="https://www.clarity.ms/tag/a"></script><input name="cardNumber">`,
    `<script src="https://edge.fullstory.com/s/fs.js"></script><input id="credit_card_cvv">`,
    `<script src="https://cdn.logrocket.io/a.js"></script><input id="applicantSSN">`,
    `<script src="https://cdn.lr-in.com/a.js"></script><input name="social_security_no">`,
    `<script src="https://www.clarity.ms/tag/a"></script><div data-clarity-mask="true"><input name="q"></div><input name="ssn">`,
  ],
  "phpmyadmin-login-exposed": [
    `<title>phpMyAdmin</title><input type="text" name="pma_username">`,
    `<title>phpMyAdmin 5.2</title><input name='pma_username'>`,
  ],
  "vue-v-html-directive": [
    `<p v-html="post.body"></p>`,
    `<p v-html='render(post)'></p>`,
    `<p v-html="a > b ? x : y"></p>`,
  ],
  "iframe-sandbox-missing": [
    "<iframe src='https://a.partner.test/'></iframe><iframe src='https://a.partner.test/'></iframe><iframe src='https://a.partner.test/'></iframe>",
    '<iframe src="//a.partner.test/x"></iframe><iframe src="//a.partner.test/x"></iframe><iframe src="//a.partner.test/x"></iframe>',
    '<iframe width=1 src="http://a.partner.test:8080/x" allowfullscreen></iframe><iframe width=1 src="http://a.partner.test:8080/x" allowfullscreen></iframe><iframe width=1 src="http://a.partner.test:8080/x" allowfullscreen></iframe>',
  ],
  "iframe-srcdoc-no-sandbox": [
    '<iframe srcdoc="Hello"></iframe>',
    "<iframe srcdoc='&lt;p&gt;Hello&lt;/p&gt;'></iframe>",
    "<iframe srcdoc=\"<p title='a'>Hello</p>\"></iframe>",
  ],
  "input-maxlength-short": [
    '<input type="password" name="password" maxlength="8">',
    "<input name=pw type='password' maxlength='10'>",
    '<input type="PASSWORD" id="passcode" maxlength=11>',
  ],
  "meta-referrer-unsafe": [
    '<meta name="referrer" content="unsafe-url">',
    "<meta name='referrer' content='no-referrer-when-downgrade'>",
    '<meta content="Unsafe-URL" name="referrer">',
  ],
  "outdated-jquery": [
    '<script src="/js/jquery-1.12.4.min.js"></script>',
    '<script src="https://code.example.test/jquery-3.4.1.slim.min.js"></script>',
    '<script src="/js/jquery.1.9.1.js"></script>',
    '<script src="/js/jquery2.2.4.js"></script>',
    '<script src="/js/jQuery-v2.1.0.js"></script>',
    '<script src="/npm/jquery@3.3.1/dist/jquery.min.js"></script>',
    '<script src="/libs/jquery/2.1.4/jquery.js"></script>',
    "<script defer src='/js/jquery-1.8.3.js'></script>",
  ],
  "prototype-js-outdated": [
    '<script src="/js/prototype.js"></script>',
    '<script src="/js/prototype-1.7.3.js"></script>',
    '<script src="/javascripts/prototype.js?1294876543"></script>',
    '<script src="/ajax/libs/prototype/1.7.3.0/prototype.js"></script>',
    '<script src="/js/prototype.min.js"></script>',
    '<script src="/assets/prototype-0a1b2c3d4e5f60718293a4b5c6d7e8f9.js"></script>',
    '<script src="/js/combined.php?f=prototype.js,effects.js"></script>',
  ],
  "mootools-outdated": [
    '<script src="/js/mootools.js"></script>',
    '<script src="/js/mootools-core-1.6.0.js"></script>',
    '<script src="/media/system/js/mootools-more.js"></script>',
    '<script src="/ajax/libs/mootools/1.6.0/mootools-yui-compressed.js"></script>',
    '<script src="/js/MooTools-1.2.js"></script>',
  ],
  "wordpress-plugin-version-disclosed": [
    '<script src="https://a.test/wp-content/plugins/a-b/x.js?ver=1.2.3"></script>',
    "<link href='/wp-content/plugins/a/x.css?ver=5.0' rel='stylesheet'>",
  ],
  "remember-me-token": [
    '<a href="/login?remember_token=4f3a9c21d08b">x</a>',
    '<a href="/login?a=1&rememberme=Q2hhcmxpZTpyZWFk">x</a>',
    '<script>go("/login?remember_token=" + token)</script>',
    "<script>go(`/login?remember_token=${t}`)</script>",
  ],
};

/** What a header has to say for its check to fire, one value a line. */
const HEADERS: [header: string, id: string, values: string[]][] = [
  [
    "content-security-policy",
    "csp-allows-http-sources",
    [
      "script-src http://cdn.example.test",
      "default-src 'self' http://cdn.example.test",
      "script-src 'self'; script-src-elem HTTP:",
      "default-src 'self', script-src http://cdn.example.test",
      "script-src 'strict-dynamic' http://cdn.example.test",
    ],
  ],
  [
    "content-security-policy",
    "csp-data-uri-allowed",
    [
      "script-src 'self' data:",
      "script-src data:; img-src *",
      "default-src data:",
    ],
  ],
  [
    "content-security-policy",
    "csp-object-src-unsafe",
    [
      "object-src *",
      "object-src *.example.test",
      "object-src https:",
      "object-src data:",
      "object-src http://files.example.test",
      "object-src 'self' https:",
    ],
  ],
  [
    "content-security-policy",
    "csp-unsafe-eval-script",
    [
      "script-src 'self' 'unsafe-eval'",
      "default-src 'self' 'unsafe-eval'",
      "default-src 'self', script-src 'unsafe-eval'",
      "Script-Src 'Unsafe-Eval'",
    ],
  ],
  [
    "content-security-policy",
    "csp-unsafe-hashes",
    [
      "script-src 'unsafe-hashes' 'sha256-a'",
      "default-src 'unsafe-hashes'",
      "script-src 'self'; script-src-attr 'unsafe-hashes'",
    ],
  ],
  [
    "access-control-allow-headers",
    "access-control-allow-headers-wildcard",
    ["*", " * ", "Authorization, *"],
  ],
  [
    "access-control-allow-methods",
    "cors-methods-too-permissive",
    ["*", "GET, *"],
  ],
  [
    "set-cookie",
    "f5-bigip-cookie-exposes-internal-ip",
    [
      "BIGipServerpool=1677787402.36895.0000; path=/",
      "BIGipServer~Common~pool=rd5o00000000000000000000ffffc0000201o80; path=/",
      "BIGipServerpool=vi20010112000000000000000000000030.20480; path=/",
      "lb=1677787402.36895.0000; path=/; Secure",
    ],
  ],
];

describe("checks keep reporting the real spellings", () => {
  for (const [header, id, values] of HEADERS)
    it.each(values)(`${id}: %s`, (value) =>
      expect(
        all[id]!(
          "https://www.example.test/",
          new Headers({ [header]: value }),
          "",
        ),
      ).not.toBeNull(),
    );
  for (const [id, tags] of Object.entries(MARKUP))
    it.each(tags)(`${id}: %s`, (tag) =>
      expect(fires(id, `<!doctype html><html><body>${tag}</body></html>`)).toBe(
        true,
      ),
    );
  for (const [id, bodies] of Object.entries(SERVED))
    it.each(bodies)(`${id}: %s`, (body) => expect(fires(id, body)).toBe(true));
  for (const [id, bodies] of Object.entries(IN_PAGE))
    it.each(bodies)(`${id}: %s`, (body) =>
      expect(fires(id, inPage(body))).toBe(true),
    );
  it.each([
    `<p v-html="post.body"></p>`,
    `<p v-html="'<b>' + name + '</b>'"></p>`,
    `<p v-html='render(post)'></p>`,
    `<p v-html="unsafeHtml"></p>`,
  ])("code-xss-vue-v-html-dynamic: %s", (tag) =>
    expect(
      fires("code-xss-vue-v-html-dynamic", `<html><body>${tag}</body></html>`),
    ).toBe(true),
  );
});

describe("checks that read a call's arguments stay linear", () => {
  const UNITS: [string, string][] = [
    [
      "postmessage-no-origin-check",
      `n.addEventListener("message",(e)=>e.origin);`,
    ],
    ["code-xss-dangerouslysetinnerhtml-dynamic", "__html:`${{"],
    ["path-traversal", "readFile(`${{a+"],
    [
      "code-cloud-aws-s3-upload-no-acl",
      `s3.upload(a,b,{ACL:x}) ACL:"public-read" `,
    ],
    ["code-cloud-azure-blob-upload-no-acl", "ContainerClient publicAccess "],
    ["code-cmdi-popen", "os.popen(("],
    ["code-cmdi-process-spawn", "child_process.spawn(`${"],
    ["code-jwt-decode-only", "jwt.decode(["],
    ["code-jwt-decode-only", "jwtjwtverify"],
    ["code-proto-pollution-deep-merge", "deepmerge({"],
    ["code-proto-pollution-recursive-merge", "function merge(){for(a in b){"],
    ["code-proto-pollution-recursive-merge", "mergemerge"],
    ["code-redirect-window-location-href", `window.location="https://"+h;`],
    ["code-sqli-mongodb-where", "$where:'"],
    [
      "code-xss-insertadjacentelement",
      "d.innerHTML=h;d.insertAdjacentElement(a,d);",
    ],
    ["code-xss-vue-v-html-dynamic", `v-html="a(`],
    ["cs-unsanitized-markdown-render", "x.innerHTML=h;h=md(("],
    ["cs-dynamic-import-untrusted-specifier", "let a=location.hash;import(a["],
    ["cs-websocket-eval-message-data", "new WebSocket(eval(a.data+b.data,"],
    ["cs-clipboard-writetext-hardcoded-secret", "clipboard.writeText('sk-"],
    ["insecure-deserialization", "yaml.load(a,"],
    ["ssrf-vulnerability", "app.get(fetch(u);u=1;"],
    ["vibe-dynamic-import-user-input", "import(a+b);a=1;b=1;"],
    ["ssrf-vulnerability", "app.get(fetch(url);url=req.query"],
    ["vibe-auth-check-fails-open", "try{verify("],
    ["vibe-auth-check-fails-open", "try{verify(a)}catch(e){}"],
    ["vibe-client-controlled-price", `fetch("/order",{total:`],
    ["vibe-disabled-ssl-verify", "verify=False((("],
    ["vibe-dynamic-import-user-input", "import(a);a=req.query;"],
    ["vibe-llm-api-called-from-client", "fetch(u);u=1;"],
    ["vibe-mass-assignment", "await a.b.c.d({...req.body,"],
    ["vibe-mass-assignment", "a.a.a.a.a"],
    ["vibe-template-injection", "render(a.b);b=req.query;"],
    ["xml-external-entity", `<!DOCTYPE a [<!ENTITY a SYSTEM "a">`],
    ["nosql-error-exposed", "MongoMongoError "],
    ["outdated-angular", "<script src=/angular-1.1.1.1.1.1>"],
    ["password-visible-default", "<input name=password-hint "],
    [
      "session-replay-unmasked-sensitive-field",
      "clarity.ms/tag<input name=ssn>",
    ],
    [
      "session-replay-unmasked-sensitive-field",
      "clarity.ms/tag<p fs-mask><input name=ssn>",
    ],
    ["svg-onload-handler", "<svg><!-- onload=a"],
    ["svg-onload-handler", "<svg><a onload=''></svg>"],
    ["mailchimp-key-exposed", "0123456789abcdef"],
    ["token-exposure", "PHPSESSID=aaaaaaaaaaaaaaaa"],
    ["secret-mistral-api-key", "api.mistral.ai Mistral("],
    ["secret-mistral-api-key", "mistral_key ====="],
    ["secret-groq-api-key", "gsk_"],
    [
      "secret-huggingface-write-token",
      "hf_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ",
    ],
    ["secret-mapbox-secret-token", "sk.eyJaaaaaaaaaaa."],
    ["secret-tailscale-key", "tskey-"],
    ["code-object-assign-from-user", "Object.assign(a,JSON.parse("],
    ["code-object-assign-from-user", "Object.assign(a,b) b=1;"],
    ["code-sqli-mongodb-regex", "$regex:req.query.a+b;b=1;"],
    ["code-ssrf-xhr-user-input", "XMLHttpRequest.open(a,req.url,"],
    [
      "code-xss-domparser-parsefromstring",
      "return DOMParser.parseFromString(a+b)",
    ],
    ["cs-postmessage-wildcard-origin", "parent.postMessage({a:"],
    ["cs-websocket-token-in-query", "new WebSocket(u);u=1;"],
    ["cs-document-domain-relaxation", "document.domain="],
    ["code-angular-interpolation-bypass", `[innerHTML]="`],
    ["code-react-refs-innerhtml", "this.refs.a.innerHTML="],
    ["api-soap-wsdl-publicly-accessible", "<description "],
    ["api-soap-wsdl-publicly-accessible", "<aaaaaaaaaaaaaaaa"],
    [
      "api-openapi-default-values-sensitive",
      `"openapi":"3","role":{"default":`,
    ],
    ["iframe-sandbox-missing", '<iframe srcdoc="<iframe '],
    ["iframe-sandbox-missing", "<!--<iframe>"],
    ["iframe-srcdoc-no-sandbox", "<iframe><!-- "],
    ["meta-referrer-unsafe", "<script><!--<meta "],
    ["outdated-jquery", "<script src=/jquery/1.1.1.1.1>"],
    ["prototype-js-outdated", "<script src=/prototype-1.1.1.1.1.1>"],
    ["prototype-js-outdated", "/prototype.1"],
    ["ldap-error-exposed", "LDAPException LDAPException"],
    ["ldap-error-exposed", ':"a.a.a.a.a.a'],
    ["ldap-error-exposed", "<p><p a.a.a"],
    ["xml-error-exposed", "org.xml.sax.SAXParseException   "],
    ["rust-panic-trace-exposed", "thread 'a panicked at a.rs:1 "],
    ["phoenix-debug-error-exposed", "** (a.a.a lib/a_web/router"],
    [
      "nodejs-unhandled-rejection-exposed",
      "UnhandledPromiseRejectionWarning at a:1:",
    ],
    ["perl-cgi-error-exposed", "Software error: at a line "],
    ["remember-me-token", "?remember=a"],
    ["storage-api-usage", 'localStorage.setItem("a",'],
    ["storage-api-usage", 'localStorage["a'],
    ["sessionstorage-tokens", "sessionStorage.setItem(a,b);a=1;"],
    ["window-name-storage", "window.name='"],
    ["window-opener-abuse", "'window.opener.a "],
    ["window-opener-abuse", "window.opener.a`${"],
    ["sw-insecure", "serviceWorker.register("],
    ["wordpress-plugin-version-disclosed", '"wp-content/plugins/a/'],
    ["wordpress-plugin-version-disclosed", "(wp-includes/css/&ver="],
    ["open-redirect-client-js", "location.href=a;a=params.get(b);"],
    ["vibe-open-redirect", "redirect(a);const{a}=req.query;"],
    ["vibe-todo-security-comment", "// TODO a "],
    ["vibe-todo-security-comment", "\n"],
    ["vibe-todo-security-comment", "// TODO  "],
    ["vibe-todo-security-comment", "// TODO add add a "],
    ["vibe-todo-security-comment", "// TODO we to we to "],
    ["vibe-todo-security-comment", "// TODO auth modal "],
    ["vibe-timing-attack-risk", "req.a.a.token==="],
    ["vibe-timing-attack-risk", "token===expected("],
    ["vibe-timing-attack-risk", "event.key===expectedA;expectedA=1;"],
    ["vibe-timing-attack-risk", "token===expectedA;"],
    ["vibe-timing-attack-risk", "a.a.a.a.token"],
    ["vibe-insecure-cookie-domain", 'document.cookie="session=a;'],
    ["vibe-prompt-injection-risk", "messages:[`${input"],
    ["vibe-weak-file-extension-check", "filename.includes('.a"],
    ["supply-chain-requirements-exposed", "a>=1,>=1,>=1,"],
    ["supply-chain-requirements-exposed", "a==1\n"],
    ["supply-chain-gemfile-exposed", "GEM\n\n source "],
    ["supply-chain-composer-json-exposed", '"require":{"a.a.a'],
    ["nextjs-dev-mode-exposed", 'self.__next_f.push([1,"0:'],
    ["nextjs-dev-mode-exposed", "<script src=/_next/static/chunks/a%5B"],
    ["source-map-exposed-production", "//# sourceMappingURL=a.map"],
    ["code-sqli-mongodb-regex", "$regex:q;const {q:{q}}=req;"],
    ["code-sqli-mongodb-regex", "const {q,"],
    ["prototype-pollution", 'a["__proto__"]'],
  ];
  it.each(UNITS)("%s on %j", (id, unit) => {
    const text = unit.repeat(Math.ceil((256 * 1024) / unit.length));
    const body = id in SERVED ? text : inPage(text);
    const run = () => {
      const started = performance.now();
      fires(id, body);
      return performance.now() - started;
    };
    // The first run also pays for the shared view of the page, and a busy
    // runner gets one retry.
    expect(Math.min(run(), run())).toBeLessThan(1500);
  });

  // The check for a look at the address runs only once a page navigates to one.
  it.each(["valid", "allow_", "isA"])("a redirect before %j", (unit) => {
    const body = inPage(
      `const next = params.get("next"); location.href = next;\n${unit.repeat(50_000)}`,
    );
    const started = performance.now();
    expect(fires("open-redirect-client-js", body)).toBeTruthy();
    expect(performance.now() - started).toBeLessThan(1500);
  });
});
