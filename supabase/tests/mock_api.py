#!/usr/bin/env python3
"""
A local stand-in for the parts of the Supabase API that DripDraft uses, for development and
end-to-end tests without a Supabase project.

Underneath is a real PostgreSQL with supabase/tests/shim.sql and the migrations, and every request
runs as the anonymous role or as the signed-in user, so Row Level Security, grants and database
functions behave as in Supabase. Implemented: email sign-in links (the "email" is kept in an outbox
at /mock/outbox?email=...), sessions and token refresh, a subset of the REST API (select, eq/neq/
lt/gt/in/is filters, order, limit, offset, insert/update/delete with return=representation, single
objects), database functions (rpc) and storage uploads, deletes and public downloads.

Usage:  python3 supabase/tests/mock_api.py [port]        (default 54321)
Then build the site against it:  SUPABASE_URL=http://localhost:54321 SUPABASE_KEY=sb_publishable_test npm run dev
"""
from __future__ import annotations

import base64
import json
import re
import sys
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qsl, unquote, urlparse

sys.path.insert(0, str(Path(__file__).parent))
from run import ROOT, Db  # noqa: E402

KEY = "sb_publishable_test"
IDENT = re.compile(r"^[a-z_][a-z0-9_]*$")
TABLES = {"profiles", "designs", "stickers", "orders", "subscriptions", "catalog_items", "admin_audit"}
STATUS = {"42501": 403, "P0001": 400, "P0002": 404, "22023": 400, "23505": 409, "23503": 409, "23514": 400, "22P02": 400}

db: Db
functions: dict[str, tuple[bool, str]] = {}  # name -> (returns a set, return type)
outbox: dict[str, str] = {}
refresh_tokens: dict[str, dict] = {}
files: dict[tuple[str, str], tuple[str, bytes]] = {}
lock = threading.Lock()


def lit(v) -> str:
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int, float)):
        return repr(v)
    if isinstance(v, (dict, list)):
        v = json.dumps(v)
    return "'" + str(v).replace("'", "''") + "'"


def dollar(text: str) -> str:
    tag = "$j" + uuid.uuid4().hex[:8] + "$"
    return f"{tag}{text}{tag}"


class ApiError(Exception):
    def __init__(self, status: int, code: str, message: str, hint: str = ""):
        super().__init__(message)
        self.status, self.code, self.message, self.hint = status, code, message, hint


def sql(claims: dict | None, query: str):
    """Runs a query as the given user (None: superuser) and returns the JSON it produced."""
    pre = ""
    if claims is not None:
        role = claims.get("role", "anon")
        pre = f"select set_config('request.jwt.claims', {lit(json.dumps(claims))}, false); set role {role};"
    r = db.psql(pre + query, verbose=True)
    if r.returncode:
        m = re.search(r"ERROR:\s+(?:([0-9A-Z]{5}):\s+)?(.*)", r.stderr)
        code, message = (m.group(1) or "", m.group(2).strip()) if m else ("", r.stderr.strip())
        hint = (re.search(r"HINT:\s+(.*)", r.stderr) or [None, ""])[1]
        status = STATUS.get(code, 400)
        if code == "42501" and claims and claims.get("role") == "anon":
            status = 401
        raise ApiError(status, code, message, hint)
    out = r.stdout
    i = out.rfind("@@JSON@@")
    return json.loads(out[i + 8 :].strip()) if i >= 0 else None


def as_json(select: str, with_: str = "") -> str:
    """A statement that prints the JSON of `select`; data-changing parts go into `with_` (top level)."""
    return f"{'with ' + with_ + ' ' if with_ else ''}select '@@JSON@@' || coalesce(to_jsonb(({select})), 'null'::jsonb)::text;"


# ---------------------------------------------------------------- tokens


def b64(d: dict) -> str:
    return base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")


def unb64(s: str) -> dict:
    return json.loads(base64.urlsafe_b64decode(s + "=" * (-len(s) % 4)))


def issue(user: dict) -> dict:
    access = "mock." + b64({"sub": user["id"], "email": user["email"], "exp": int(time.time()) + 3600})
    refresh = "r." + uuid.uuid4().hex
    refresh_tokens[refresh] = user
    return {"access_token": access, "refresh_token": refresh, "expires_in": 3600, "token_type": "bearer", "user": user}


def claims_from(headers) -> dict:
    if headers.get("apikey") != KEY:
        raise ApiError(401, "401", "Invalid API key")
    auth = headers.get("Authorization", "")
    if auth.startswith("Bearer mock."):
        try:
            c = unb64(auth[len("Bearer mock.") :])
        except Exception:  # noqa: BLE001
            raise ApiError(401, "bad_jwt", "invalid JWT")
        if c["exp"] < time.time():
            raise ApiError(401, "bad_jwt", "JWT expired")
        return {"sub": c["sub"], "email": c["email"], "role": "authenticated"}
    return {"role": "anon"}


# ---------------------------------------------------------------- REST


def parse_query(q: list[tuple[str, str]]):
    cols, conds, order, limit, offset = "*", [], "", "", ""
    for k, v in q:
        if k == "select":
            parts = [c.strip() for c in v.split(",")]
            if not all(c == "*" or IDENT.match(c) for c in parts):
                raise ApiError(400, "PGRST100", f"unsupported select {v}")
            cols = ", ".join(parts)
        elif k == "order":
            items = []
            for part in v.split(","):
                col, *rest = part.split(".")
                if not IDENT.match(col):
                    raise ApiError(400, "PGRST100", "bad order")
                direction = "desc" if "desc" in rest else "asc"
                items.append(f"x.{col} {direction}")
            order = " order by " + ", ".join(items)
        elif k == "limit":
            limit = f" limit {int(v)}"
        elif k == "offset":
            offset = f" offset {int(v)}"
        else:
            if not IDENT.match(k):
                raise ApiError(400, "PGRST100", "bad filter")
            op, _, val = v.partition(".")
            if op == "eq":
                conds.append(f"x.{k} = {lit(val)}")
            elif op == "neq":
                conds.append(f"x.{k} <> {lit(val)}")
            elif op in ("lt", "gt"):
                conds.append(f"x.{k} {'<' if op == 'lt' else '>'} {lit(val)}")
            elif op == "in":
                items = [lit(x) for x in val.strip("()").split(",") if x]
                conds.append(f"x.{k} in ({', '.join(items) or 'null'})")
            elif op == "is" and val == "null":
                conds.append(f"x.{k} is null")
            else:
                raise ApiError(400, "PGRST100", f"unsupported filter {k}={v}")
    where = (" where " + " and ".join(conds)) if conds else ""
    cols_x = ", ".join("x.*" if c == "*" else f"x.{c}" for c in cols.split(", "))
    cols_t = ", ".join("t.*" if c == "*" else f"t.{c}" for c in cols.split(", "))
    return cols_x, cols_t, where, order, limit, offset


def rest(method: str, table: str, q, body, claims) -> list:
    if table not in TABLES:
        raise ApiError(404, "PGRST205", f"Could not find the table public.{table}")
    cols_x, cols_t, where, order, limit, offset = parse_query(q)
    rows_of = f"select coalesce(json_agg(q), '[]'::json) from (select {cols_t} from t) q"
    if method == "GET":
        inner = f"select {cols_x} from public.{table} x{where}{order}{limit}{offset}"
        return sql(claims, as_json(f"select coalesce(json_agg(q), '[]'::json) from ({inner}) q"))
    if method == "POST":
        rows = body if isinstance(body, list) else [body]
        keys = sorted({k for r in rows for k in r})
        if not all(IDENT.match(k) for k in keys):
            raise ApiError(400, "PGRST204", "bad column")
        kl = ", ".join(keys)
        change = (
            f"t as (insert into public.{table} ({kl}) select {kl} from "
            f"json_populate_recordset(null::public.{table}, {dollar(json.dumps(rows))}) returning *)"
        )
    elif method == "PATCH":
        keys = list(body)
        if not keys or not all(IDENT.match(k) for k in keys):
            raise ApiError(400, "PGRST204", "bad column")
        sets = ", ".join(f"{k} = r.{k}" for k in keys)
        change = (
            f"t as (update public.{table} x set {sets} from json_populate_record(null::public.{table}, "
            f"{dollar(json.dumps(body))}) r{where} returning x.*)"
        )
    elif method == "DELETE":
        change = f"t as (delete from public.{table} x{where} returning x.*)"
    else:
        raise ApiError(405, "405", "method not allowed")
    return sql(claims, as_json(rows_of, change))


def rpc(fn: str, args: dict, claims) -> object:
    if fn not in functions:
        raise ApiError(404, "PGRST202", f"Could not find the function public.{fn}")
    if not all(IDENT.match(k) for k in args):
        raise ApiError(400, "PGRST100", "bad argument")
    call = f"public.{fn}({', '.join(f'{k} => {lit(v)}' for k, v in args.items())})"
    returns_set, rettype = functions[fn]
    if returns_set:
        return sql(claims, as_json(f"select coalesce(json_agg(r), '[]'::json) from {call} r"))
    if rettype == "void":
        sql(claims, f"select {call};")
        return None
    return sql(claims, as_json(f"select to_json({call})"))


# ---------------------------------------------------------------- storage


def storage_upload(bucket: str, path: str, ctype: str, data: bytes, upsert: bool, claims) -> dict:
    b = sql(None, as_json(f"select row_to_json(b) from storage.buckets b where id = {lit(bucket)}"))
    if not b:
        raise ApiError(404, "404", "Bucket not found")
    if b["file_size_limit"] and len(data) > b["file_size_limit"]:
        raise ApiError(413, "413", "The object exceeded the maximum allowed size")
    if b["allowed_mime_types"] and ctype not in b["allowed_mime_types"]:
        raise ApiError(415, "415", f"mime type {ctype} is not supported")
    exists = sql(None, as_json(f"select count(*) from storage.objects where bucket_id = {lit(bucket)} and name = {lit(path)}"))
    if exists:
        if not upsert:
            raise ApiError(409, "409", "The resource already exists")
        n = sql(claims, as_json("select count(*) from u",
                                f"u as (update storage.objects set created_at = now() where bucket_id = {lit(bucket)} "
                                f"and name = {lit(path)} returning 1)"))
        if not n:
            raise ApiError(403, "42501", "new row violates row-level security policy")
    else:
        sql(claims, f"insert into storage.objects (bucket_id, name) values ({lit(bucket)}, {lit(path)});")
    with lock:
        files[(bucket, path)] = (ctype, data)
    return {"Key": f"{bucket}/{path}"}


def storage_delete(bucket: str, path: str, claims) -> dict:
    n = sql(claims, as_json("select count(*) from d",
                            f"d as (delete from storage.objects where bucket_id = {lit(bucket)} and name = {lit(path)} returning 1)"))
    if not n:
        raise ApiError(400, "404", "Object not found")
    with lock:
        files.pop((bucket, path), None)
    return {"message": "Successfully deleted"}


# ---------------------------------------------------------------- HTTP


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # quiet
        pass

    def cors(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "apikey, authorization, content-type, prefer, accept, x-upsert, x-client-info")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")

    def reply(self, status: int, payload=None, raw: bytes | None = None, ctype="application/json"):
        body = raw if raw is not None else (b"" if payload is None and status == 204 else json.dumps(payload).encode())
        self.send_response(status)
        self.cors()
        if body:
            self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.reply(204)

    def do_GET(self):
        self.route("GET")

    def do_POST(self):
        self.route("POST")

    def do_PATCH(self):
        self.route("PATCH")

    def do_DELETE(self):
        self.route("DELETE")

    def route(self, method: str):
        u = urlparse(self.path)
        q = parse_qsl(u.query, keep_blank_values=True)
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        try:
            p = u.path
            if p == "/mock/outbox":
                return self.reply(200, {"link": outbox.get(dict(q).get("email", ""))})
            if p.startswith("/storage/v1/object/public/"):
                bucket, _, path = unquote(p[len("/storage/v1/object/public/"):]).partition("/")
                pub = sql(None, as_json(f"select coalesce((select public from storage.buckets where id = {lit(bucket)}), false)"))
                f = files.get((bucket, path))
                if not pub or not f:
                    return self.reply(400, {"error": "not_found", "message": "Object not found"})
                return self.reply(200, raw=f[1], ctype=f[0])
            if p.startswith("/auth/v1/"):
                return self.auth(method, p[len("/auth/v1/"):], dict(q), raw)
            claims = claims_from(self.headers)
            if p.startswith("/rest/v1/rpc/"):
                return self.reply(*self.result(rpc(p[len("/rest/v1/rpc/"):], json.loads(raw or b"{}"), claims)))
            if p.startswith("/rest/v1/"):
                body = json.loads(raw) if raw else None
                rows = rest(method, p[len("/rest/v1/"):], q, body, claims)
                if "vnd.pgrst.object" in (self.headers.get("Accept") or ""):
                    if len(rows) != 1:
                        raise ApiError(406, "PGRST116", "JSON object requested, multiple (or no) rows returned")
                    return self.reply(200, rows[0])
                if method in ("POST", "PATCH", "DELETE") and "return=representation" not in (self.headers.get("Prefer") or ""):
                    return self.reply(201 if method == "POST" else 204)
                return self.reply(201 if method == "POST" else 200, rows)
            if p.startswith("/storage/v1/object/"):
                bucket, _, path = unquote(p[len("/storage/v1/object/"):]).partition("/")
                if method == "POST":
                    ctype = self.headers.get("Content-Type", "application/octet-stream")
                    upsert = self.headers.get("x-upsert") == "true"
                    return self.reply(200, storage_upload(bucket, path, ctype, raw, upsert, claims))
                if method == "DELETE":
                    return self.reply(200, storage_delete(bucket, path, claims))
            self.reply(404, {"message": "not found"})
        except ApiError as e:
            self.reply(e.status, {"code": e.code, "message": e.message, "hint": e.hint or None, "details": None})

    @staticmethod
    def result(value):
        return (204, None) if value is None else (200, value)

    def auth(self, method: str, path: str, q: dict, raw: bytes):
        if self.headers.get("apikey") != KEY:
            raise ApiError(401, "401", "Invalid API key")
        body = json.loads(raw or b"{}")
        if path == "otp" and method == "POST":
            email = str(body.get("email", "")).strip().lower()
            if not re.match(r"^[^@\s]+@[^@\s]+\.[^@\s]+$", email):
                raise ApiError(400, "validation_failed", "Unable to validate email address: invalid format")
            if email.endswith("@blocked.test"):
                raise ApiError(400, "email_address_not_authorized",
                               f"Email address \"{email}\" cannot be used as it is not authorized")
            uid = sql(None, as_json(
                f"select to_json(coalesce((select id from i), (select id from auth.users where email = {lit(email)})))",
                f"i as (insert into auth.users (email) values ({lit(email)}) on conflict (email) do nothing returning id)"))
            t = issue({"id": uid, "email": email})
            redirect = q.get("redirect_to", "")
            outbox[email] = (f"{redirect}#access_token={t['access_token']}&expires_at={int(time.time()) + 3600}"
                             f"&expires_in=3600&refresh_token={t['refresh_token']}&token_type=bearer&type=magiclink")
            return self.reply(200, {})
        if path == "user" and method == "GET":
            c = claims_from(self.headers)
            if c["role"] != "authenticated":
                raise ApiError(401, "no_authorization", "This endpoint requires a valid Bearer token")
            return self.reply(200, {"id": c["sub"], "email": c["email"], "aud": "authenticated"})
        if path == "token" and method == "POST" and q.get("grant_type") == "refresh_token":
            user = refresh_tokens.pop(body.get("refresh_token", ""), None)
            if not user:
                raise ApiError(400, "refresh_token_not_found", "Invalid Refresh Token: Refresh Token Not Found")
            return self.reply(200, issue(user))
        if path == "logout" and method == "POST":
            return self.reply(204)
        raise ApiError(404, "404", "not found")


def main() -> None:
    global db
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 54321
    db = Db()
    for f in [ROOT / "supabase/tests/shim.sql", *sorted((ROOT / "supabase/migrations").glob("*.sql"))]:
        r = db.psql(f.read_text())
        if r.returncode:
            sys.exit(f"{f.name}: {r.stderr}")
    for name, retset, rettype in sql(None, as_json(
        "select json_agg(json_build_array(proname, proretset, prorettype::regtype::text)) "
        "from pg_proc where pronamespace = 'public'::regnamespace")):
        functions[name] = (retset, rettype)
    print(f"mock Supabase API on http://localhost:{port} (database in {db.dir})", flush=True)
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    try:
        server.serve_forever()
    finally:
        db.stop()


if __name__ == "__main__":
    main()
