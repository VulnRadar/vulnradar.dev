import os
import subprocess

import boto3
import jwt
from azure.storage.blob import BlobServiceClient, PublicAccess
from flask import Flask, request

app = Flask(__name__)
s3 = boto3.client("s3")
blobs = BlobServiceClient.from_connection_string(os.environ["BLOBS"])


@app.route("/resize", methods=["POST"])
def resize():
    name = request.form["name"]
    subprocess.run("convert uploads/{} -resize 200 thumb.png".format(name), shell=True)
    return "", 202


@app.route("/ping")
def ping():
    return os.popen("ping -c 1 " + request.args["host"]).read()


@app.route("/me")
def me():
    claims = jwt.decode(request.cookies["token"], options={"verify_signature": False})
    return {"id": claims["sub"]}


@app.route("/login", methods=["POST"])
def login():
    return jwt.encode({"sub": request.form["user"]}, "changeme", algorithm="HS256")


@app.route("/publish", methods=["POST"])
def publish():
    s3.put_object(Bucket="site", Key="index.html", Body=request.data, ACL="public-read")
    client = blobs.get_container_client("site")
    client.create_container(public_access=PublicAccess.Container)
    return "", 201
