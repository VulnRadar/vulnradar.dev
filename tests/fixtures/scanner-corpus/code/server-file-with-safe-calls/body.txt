const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const jwt = require("jsonwebtoken");
const db = require("./db");

// None is refused: a token without a signature proves nothing.
const verifier = makeVerifier({
  algorithms: ["RS256"],
  disallowedAlgorithms: ["none"],
});

app.get("/users/:id", async (req, res) => {
  res.json(
    await db.query("SELECT * FROM users WHERE id = $1", [req.params.id]),
  );
});

app.get("/posts/:slug", async (req, res) => {
  const post = await cms.query(
    `{ post(slug: "${params.slug}") { title body } }`,
  );
  const author = await cache.query("author/" + params.author);
  res.json({ post, author });
});

app.get("/files/:name", (req, res) => {
  const file = path.join(FILES_DIR, path.basename(req.params.name));
  fs.readFile(file, (err, data) =>
    err ? res.sendStatus(404) : res.send(data),
  );
});

app.post("/deploy", (req, res) => {
  spawn("npm run build", { shell: true, stdio: "inherit" });
  res.sendStatus(202);
});

const settings = vm.runInNewContext(
  fs.readFileSync("./settings.js", "utf8"),
  {},
);
const column = new Function("row", "return row.body.title");
const parse = new Function("text", "return JSON.parse(text)");
