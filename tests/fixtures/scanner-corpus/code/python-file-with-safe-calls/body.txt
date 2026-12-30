import os
import pickle
import sqlite3
import subprocess

import jwt
import yaml


def load_profile(redis, user_id):
    # Written by this program, never by a visitor.
    profile_blob = redis.get(f"profile:{user_id}")
    return pickle.loads(profile_blob)


def connect(path):
    conn = sqlite3.connect(path)
    conn.create_function("slugify", 1, slugify)
    return conn


def restart():
    os.system("systemctl restart shop")
    subprocess.run(["/bin/sh", "-c", RESTART_SCRIPT], check=True)


def session(token):
    return jwt.decode(token, PUBLIC_KEY, algorithms=["RS256"])


def settings(text):
    return yaml.load(text, Loader=yaml.SafeLoader)
