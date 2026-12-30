import os
import subprocess

import boto3
import jwt
from azure.storage.blob import BlobServiceClient
from flask import Flask, request

app = Flask(__name__)
KEY = os.environ["JWT_KEY"]


def reload_proxy():
    # was: subprocess.run("systctl reload " + name, shell=True)
    subprocess.run("nginx -t && systemctl reload nginx", shell=True, check=True)
    return os.popen("uptime").read()


@app.route("/resize", methods=["POST"])
def resize():
    subprocess.run(["convert", request.form["name"], "thumb.png"], shell=False)
    return "", 202


@app.route("/me")
def me():
    claims = jwt.decode(request.cookies["token"], KEY, algorithms=["HS256"])
    return {"id": claims["sub"], "exp": claims["exp"]}


@app.route("/login", methods=["POST"])
def login():
    return jwt.encode({"sub": request.form["user"], "aud": "web"}, KEY, "HS256")


@app.route("/publish", methods=["POST"])
def publish():
    boto3.client("s3").put_object(Bucket="site", Key="a", Body=request.data, ACL="private")
    client = BlobServiceClient.from_connection_string(os.environ["BLOBS"])
    client.create_container("site", public_access=None)
    return "", 201
