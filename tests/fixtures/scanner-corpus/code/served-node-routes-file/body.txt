import fs from "node:fs";
import { spawn } from "node:child_process";
import serialize from "node-serialize";
import { db } from "./db.js";

export function routes(app) {
  app.post("/login", async (req, res) => {
    const rows = await db.query(
      "SELECT * FROM users WHERE name = '" +
        req.body.name +
        "' AND pin = '" +
        req.body.pin +
        "'",
    );
    res.json(rows.length > 0);
  });

  app.get("/report", (req, res) => {
    res.send(fs.readFileSync("./reports/" + req.query.file, "utf8"));
  });

  app.post("/ping", (req, res) => {
    spawn(`ping -c 1 ${req.body.host}`, { stdio: "inherit", shell: true });
    res.sendStatus(202);
  });

  app.get("/profile", (req, res) => {
    const profile = serialize.unserialize(
      Buffer.from(req.cookies.profile, "base64").toString(),
    );
    res.json(profile);
  });
}
