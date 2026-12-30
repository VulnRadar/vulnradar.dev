const express = require("express");
const { spawn } = require("child_process");
const vm = require("vm");
const path = require("path");
const jwt = require("jsonwebtoken");
const serialize = require("node-serialize");
const db = require("./db");

const app = express();
app.use(express.json());

app.get("/users/:id", async (req, res) => {
  res.json(await db.query(`SELECT * FROM users WHERE id = ${req.params.id}`));
});

app.get("/search", async (req, res) => {
  res.json(await db.query("SELECT * FROM posts WHERE id = " + req.query.id));
});

app.post("/thumbnail", (req, res) => {
  spawn("convert uploads/" + req.body.name + " thumb.png", { shell: true });
  res.sendStatus(202);
});

app.post("/rules/test", (req, res) => {
  res.json(vm.runInNewContext(req.body.expression, {}));
});

app.post("/rules/compile", (req, res) => {
  const rule = new Function("input", JSON.parse(req.body.rule).source);
  res.json(rule(req.body.input));
});

app.get("/cart", (req, res) => {
  res.json(serialize.unserialize(req.cookies.cart));
});

app.get("/files/:name", (req, res) => {
  const file = path.join(__dirname, "files", req.params.name);
  res.sendFile(file);
});

app.use((req, res, next) => {
  req.user = jwt.verify(req.cookies.session, "", { algorithms: ["none"] });
  next();
});

app.listen(3000);
