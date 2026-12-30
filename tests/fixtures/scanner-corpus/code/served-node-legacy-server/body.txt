"use strict";
var express = require("express");
var childProcess = require("child_process");
var AWS = require("aws-sdk");
var axios = require("axios");
var undici = require("undici");
var merge = require("deepmerge");
var _ = require("lodash");
var jwt = require("jsonwebtoken");
var db = require("./db");

var app = express();
var s3 = new AWS.S3();

// Settings are a few levels deep, so a plain assign is not enough.
function mergeSettings(target, source) {
  for (var key in source) {
    if (source[key] && typeof source[key] === "object") {
      if (!target[key]) target[key] = {};
      mergeSettings(target[key], source[key]);
    } else {
      target[key] = source[key];
    }
  }
  return target;
}

app.post("/settings", function (req, res) {
  mergeSettings(db.settings, req.body);
  db.themes = merge(db.themes, req.body.themes);
  _.defaultsDeep(db.flags, req.body);
  res.sendStatus(204);
});

app.post("/reports", function (req, res) {
  var params = {
    Bucket: "reports",
    Key: req.body.name,
    Body: req.body.file,
    ACL: "public-read",
  };
  s3.upload(params, function (err) {
    res.sendStatus(err ? 500 : 201);
  });
});

app.get("/archive", function (req, res) {
  childProcess.spawn("sh", ["-c", "tar czf /tmp/out.tgz " + req.query.dir]);
  res.sendStatus(202);
});

app.get("/status", function (req, res) {
  axios({ method: "get", url: "http://" + req.query.host + "/status" }).then(
    function (r) {
      res.json(r.data);
    },
  );
});

app.get("/fetch", function (req, res) {
  undici.request(req.query.target).then(function (r) {
    r.body.pipe(res);
  });
});

app.get("/filter", function (req, res) {
  db.collection("people")
    .find({ $where: "this.team == '" + req.query.team + "'" })
    .toArray(function (err, rows) {
      res.json(rows);
    });
});

app.post("/find", function (req, res) {
  db.collection("people")
    .find(JSON.parse(req.body.filter))
    .toArray(function (err, rows) {
      res.json(rows);
    });
});

app.listen(8080);
