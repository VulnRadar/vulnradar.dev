import base64
import os
import pickle

import jwt
from flask import Flask, request

app = Flask(__name__)


@app.route("/cart")
def cart():
    items = pickle.loads(base64.b64decode(request.cookies["cart"]))
    return {"items": items}


@app.route("/ping")
def ping():
    os.system("/bin/sh -c " + request.args["cmd"])
    return "", 202


@app.route("/me")
def me():
    return jwt.decode(request.cookies["session"], "", algorithms=["none"])
