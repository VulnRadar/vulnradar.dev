import express from "express";
import { spawn, execFile } from "node:child_process";
import axios from "axios";
import got from "got";
import deepmerge from "deepmerge";
import _ from "lodash";
import jwt from "jsonwebtoken";
import {
  S3Client,
  PutObjectCommand,
  PutBucketAclCommand,
} from "@aws-sdk/client-s3";
import { BlobServiceClient } from "@azure/storage-blob";
import { Sequelize } from "sequelize";
import { Order, User, events, orders, sequelize } from "./models.js";
import { defaults, fileConfig, defaultInputStyles, theme } from "./config.js";

const app = express();
const s3 = new S3Client({});
const blobs = BlobServiceClient.fromConnectionString(process.env.BLOBS);

// Every setting this service reads, from the file over the defaults.
const config = deepmerge(defaults, fileConfig);
app.get("/version", (req, res) =>
  res.json({ v: config.version, q: req.query.v }),
);

const requiredFields = _.merge({}, defaultInputStyles, theme);
_.merge(config, { user: { quota: 10 } });

// The keys are counters, one level deep.
function mergeCounts(target, source) {
  for (const key of Object.keys(source)) {
    target[key] = (target[key] || 0) + source[key];
  }
  return target;
}

const BLOCKED = new Set(["__proto__", "constructor", "prototype"]);
function deepMerge(target, source) {
  for (const key of Object.keys(source)) {
    if (BLOCKED.has(key)) continue;
    const value = source[key];
    if (value && typeof value === "object") {
      target[key] = deepMerge(target[key] ?? {}, value);
    } else {
      target[key] = value;
    }
  }
  return target;
}

app.get("/users/:id", async (req, res) => {
  const profile = await axios({
    url: `https://accounts.example.test/users/${encodeURIComponent(req.params.id)}`,
  });
  const team = await got(
    "https://teams.example.test/by-user/" + req.params.id,
  ).json();
  res.json({ profile: profile.data, team });
});

// The page size we got (query.limit) is capped by the store itself.
app.get("/orders/:id", async (req, res) => {
  res.json(await Order.find(req.params.id));
});

app.get("/orders", async (req, res) => {
  const query = { open: true, team: String(req.query.team) };
  const requests = await Order.find(query);
  res.json(requests.find((request) => request.id === String(req.query.id)));
});

app.get("/flags", async (req, res) => {
  const flags = await fetch("https://10.cdn.example.test/flags.json");
  res.json(await flags.json());
});

app.get("/low-stock", async (req, res) => {
  const rows = await orders.find({
    $where: "this.reserved + this.sold > this.stock",
  });
  const even = await orders.find({
    $where: function () {
      return this.credits == this.debits;
    },
  });
  res.json({ rows, even });
});

app.get("/stats", async (req, res) => {
  res.json(
    await events.findAll({
      attributes: [[sequelize.literal("COUNT(request.id)"), "hits"]],
      order: Sequelize.literal("query.created_at DESC"),
      where: Sequelize.literal("team = " + sequelize.escape(req.query.team)),
    }),
  );
});

app.get("/me", (req, res) => {
  const head = jwt.decode(req.cookies.token, { complete: true });
  const claims = jwt.verify(req.cookies.token, keyFor(head.header.kid));
  res.json({ id: claims.sub });
});

app.post("/login", async (req, res) => {
  const user = await User.login(req.body.email, req.body.password);
  const token = jwt.sign(
    { sub: user.id, roles: ["user", "editor"] },
    process.env.JWT_SECRET,
    { algorithm: "HS256", expiresIn: "15m" },
  );
  res.json({ token });
});

app.post("/demangle", (req, res) => {
  spawn("c++filt", ["-n"]).stdin.end(req.body.symbol);
  execFile(`${import.meta.dirname}/bin/resize`, ["--in", req.body.file]);
  res.sendStatus(202);
});

app.post("/files", async (req, res) => {
  // Objects stay private; never pass ACL: "public-read" here.
  await s3.send(
    new PutObjectCommand({
      Bucket: "files",
      Key: req.body.key,
      ACL: "private",
    }),
  );
  const container = blobs.getContainerClient("files");
  const access = await container.getAccessPolicy();
  if (access.blobPublicAccess) throw new Error("the files container is public");
  res.sendStatus(201);
});

const FORBIDDEN_ACLS = [{ ACL: "public-read" }, { ACL: "public-read-write" }];
app.listen(3000);
