import express from "express";
import { spawn, execFile } from "node:child_process";
import axios from "axios";
import got from "got";
import * as undici from "undici";
import deepmerge from "deepmerge";
import _ from "lodash";
import jwt from "jsonwebtoken";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { BlobServiceClient } from "@azure/storage-blob";
import { Sequelize } from "sequelize";
import { Order, users, orders, settings } from "./models.js";

const app = express();
const s3 = new S3Client({});
const blobs = BlobServiceClient.fromConnectionString(process.env.BLOBS);
app.use(express.json());

app.get("/preview", async (req, res) => {
  const page = await axios.get(req.query.url);
  res.send(page.data);
});

app.get("/unfurl", async (req, res) => {
  res.send(await got(req.query.link).text());
});

app.get("/health", async (req, res) => {
  const inner = await fetch("http://127.0.0.1:8500/v1/status/leader");
  res.send(await inner.text());
});

app.post("/convert", (req, res) => {
  spawn("convert " + req.body.options, ["in.png", "out.webp"]);
  res.sendStatus(202);
});

app.patch("/settings", (req, res) => {
  settings.current = deepmerge(settings.current, req.body.settings);
  res.json(settings.current);
});

app.patch("/profile", (req, res) => {
  _.merge(req.session.profile, req.body);
  res.sendStatus(204);
});

app.get("/me", (req, res) => {
  const claims = jwt.decode(req.cookies.token);
  res.json({ id: claims.sub, role: claims.role });
});

app.post("/login", async (req, res) => {
  const user = await users.check(req.body);
  res.json({
    token: jwt.sign({ sub: user.id, iat: Date.now() / 1000 }, "s3cret"),
  });
});

app.get("/orders", async (req, res) => {
  res.json(await Order.find(req.query.filter));
});

app.get("/people", async (req, res) => {
  const found = await users.find({
    $where: `this.name == '${req.query.name}'`,
  });
  res.json(found);
});

app.get("/report", async (req, res) => {
  res.json(
    await orders.findAll({
      order: Sequelize.literal("COUNT(*) DESC, " + req.query.sort),
    }),
  );
});

app.post("/avatars", async (req, res) => {
  await s3.send(
    new PutObjectCommand({
      Bucket: "avatars",
      Key: `u/${req.body.id}.png`,
      Body: Buffer.from(req.body.image, "base64"),
      ACL: "public-read",
    }),
  );
  await blobs
    .getContainerClient("avatars")
    .createIfNotExists({ access: "container" });
  res.sendStatus(201);
});

app.listen(3000);
