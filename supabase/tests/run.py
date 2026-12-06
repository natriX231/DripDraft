#!/usr/bin/env python3
"""
Tests the database migration's security rules against a throwaway local PostgreSQL.

It starts a temporary server, applies supabase/tests/shim.sql (a stand-in for Supabase's roles,
auth and storage) and every file in supabase/migrations, then runs each check as a given user:
anonymous, a signed-in user, an admin or the service role, the way requests arrive through the
Supabase API. Requires PostgreSQL 15+ binaries (initdb, pg_ctl, psql) on the machine.

Usage:  python3 supabase/tests/run.py
"""
from __future__ import annotations

import glob
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PG_BIN = next((p for p in sorted(glob.glob("/usr/lib/postgresql/*/bin"), reverse=True)), "")

ALICE = "00000000-0000-4000-8000-00000000000a"
BOB = "00000000-0000-4000-8000-00000000000b"
CAROL = "00000000-0000-4000-8000-00000000000c"
ADMIN = "00000000-0000-4000-8000-0000000000ad"
ANON, SERVICE, SUPER = "anon", "service", "super"


# the "Grant API access to new tables automatically" project setting
AUTO_GRANTS = """
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
"""


class Db:
    def __init__(self) -> None:
        self.dir = Path(tempfile.mkdtemp(prefix="dripdraft-db-"))
        self.run_as_postgres = os.geteuid() == 0  # PostgreSQL refuses to run as root
        if self.run_as_postgres:
            shutil.chown(self.dir, "postgres")
        self.pg("initdb", "-D", str(self.dir / "data"), "-U", "postgres", "--auth=trust", "-E", "UTF8")
        self.pg("pg_ctl", "-D", str(self.dir / "data"), "-l", str(self.dir / "log"), "-w", "start",
                "-o", f"-k {self.dir} -c listen_addresses='' -c fsync=off")

    def pg(self, tool: str, *args: str) -> None:
        cmd = [os.path.join(PG_BIN, tool), *args]
        if self.run_as_postgres:
            cmd = ["runuser", "-u", "postgres", "--", *cmd]
        subprocess.run(cmd, check=True, capture_output=True)

    def psql(self, sql: str, verbose: bool = False) -> subprocess.CompletedProcess:
        return subprocess.run(
            [os.path.join(PG_BIN, "psql"), "-X", "-q", "-t", "-A", "-v", "ON_ERROR_STOP=1",
             *(["-v", "VERBOSITY=verbose"] if verbose else []),
             "-h", str(self.dir), "-U", "postgres", "-d", "postgres", "-c", sql],
            capture_output=True, text=True,
        )

    def stop(self) -> None:
        self.pg("pg_ctl", "-D", str(self.dir / "data"), "-w", "-m", "immediate", "stop")
        shutil.rmtree(self.dir, ignore_errors=True)


def login(user: str) -> str:
    if user == SUPER:
        return ""
    if user == ANON:
        return "select set_config('request.jwt.claims', '{\"role\":\"anon\"}', false); set role anon;"
    if user == SERVICE:
        return "select set_config('request.jwt.claims', '{\"role\":\"service_role\"}', false); set role service_role;"
    claims = json.dumps({"sub": user, "role": "authenticated"})
    return f"select set_config('request.jwt.claims', '{claims}', false); set role authenticated;"


passed, failed = 0, []


def check(db: Db, name: str, user: str, sql: str, expect: str | None = None, error: str | None = None) -> str:
    """Runs `sql` as `user`. With `expect`, the last result must equal it; with `error`, it must fail
    with a message containing it."""
    global passed
    r = db.psql(login(user) + sql)
    out = r.stdout.strip().splitlines()[-1] if r.stdout.strip() else ""
    ok = (r.returncode != 0 and error.lower() in r.stderr.lower()) if error else (
        r.returncode == 0 and (expect is None or out == expect)
    )
    if ok:
        passed += 1
    else:
        failed.append(name)
        got = r.stderr.strip() if r.returncode else out
        print(f"FAIL  {name}\n      expected {'error ' + repr(error) if error else repr(expect)}, got {got!r}")
    return out


def main() -> int:
    if not PG_BIN:
        print("PostgreSQL binaries not found (looked in /usr/lib/postgresql/*/bin)")
        return 2
    for auto_grants in (False, True):
        print(f"project setting \"grant API access to new tables automatically\": {'on' if auto_grants else 'off'}")
        db = Db()
        try:
            scripts = [(ROOT / "supabase/tests/shim.sql").read_text()] + ([AUTO_GRANTS] if auto_grants else [])
            scripts += [f.read_text() for f in sorted((ROOT / "supabase/migrations").glob("*.sql"))]
            for sql in scripts:
                r = db.psql(sql)
                if r.returncode:
                    print(f"setup failed:\n{r.stderr}")
                    return 1
            run_checks(db)
        finally:
            db.stop()
    print(f"\n{passed} passed, {len(failed)} failed")
    return 1 if failed else 0


def run_checks(db: Db) -> None:
    c = lambda *a, **k: check(db, *a, **k)  # noqa: E731
    users = ", ".join(f"('{u}', '{n}@example.test')" for u, n in
                      ((ALICE, "alice"), (BOB, "bob"), (CAROL, "carol"), (ADMIN, "admin")))
    c("seed users", SUPER, f"insert into auth.users (id, email) values {users};")
    c("first admin is made by hand", SUPER, f"update public.profiles set role = 'admin' where id = '{ADMIN}';")

    # ---- profiles
    c("profile created on sign-up", SUPER, "select count(*) from public.profiles where role = 'user' and plan = 'free';", "3")
    c("user sees only own profile", ALICE, "select count(*) from public.profiles;", "1")
    c("user cannot make himself admin", ALICE, f"update public.profiles set role = 'admin' where id = '{ALICE}';",
      error="permission denied")
    c("user cannot give himself pro", ALICE, f"update public.profiles set plan = 'pro' where id = '{ALICE}';",
      error="permission denied")
    c("user can set a display name", ALICE,
      f"update public.profiles set display_name = 'Alice' where id = '{ALICE}' returning display_name;", "Alice")
    c("anon cannot read profiles", ANON, "select count(*) from public.profiles;", error="permission denied")

    # ---- designs
    design = "insert into public.designs (title, product, model, data) values ('t', 'tee', 'classic', '{\"v\":1}')"
    c("user saves a design", ALICE, f"{design} returning length(share_slug) || moderation;", "16none")
    c("owner cannot be forged", ALICE,
      f"insert into public.designs (owner, product, data) values ('{BOB}', 'tee', '{{}}');", error="permission denied")
    c("others cannot see a private design", BOB, "select count(*) from public.designs;", "0")
    c("others cannot change it", BOB, "with u as (update public.designs set title = 'x' returning 1) select count(*) from u;", "0")
    c("others cannot delete it", BOB, "with d as (delete from public.designs returning 1) select count(*) from d;", "0")
    c("anon cannot read the table", ANON, "select count(*) from public.designs;", error="permission denied")
    c("moderation is not writable", ALICE, "update public.designs set moderation = 'approved';", error="permission denied")
    c("share slug is not writable", ALICE, "update public.designs set share_slug = 'mine';", error="permission denied")
    c("design data must be an object", ALICE,
      "insert into public.designs (product, data) values ('tee', '[1]');", error="check constraint")
    c("free quota is 10 designs", ALICE, f"{design}, ('t','tee','classic','{{}}'), ('t','tee','classic','{{}}'), "
      "('t','tee','classic','{}'), ('t','tee','classic','{}'), ('t','tee','classic','{}'), "
      "('t','tee','classic','{}'), ('t','tee','classic','{}'), ('t','tee','classic','{}');"
      f" {design};", error="design limit reached")
    c("quota check left 1 design", ALICE, "select count(*) from public.designs;", "1")

    slug = c("read slug", ALICE, "select share_slug from public.designs limit 1;")
    c("private design is not shared", ANON, f"select count(*) from public.get_shared_design('{slug}');", "0")
    c("link sharing", ALICE, "update public.designs set visibility = 'link' returning moderation;", "none")
    c("anyone with the link can open it", ANON, f"select title from public.get_shared_design('{slug}');", "t")
    c("going public needs review", ALICE, "update public.designs set visibility = 'public' returning moderation;", "pending")
    c("pending design is not in the gallery", ANON, "select count(*) from public.gallery();", "0")
    c("users cannot approve", ALICE, "select public.admin_moderate_design(id, 'approved') from public.designs;",
      error="forbidden")
    c("admin approves", ADMIN, "select public.admin_moderate_design(id, 'approved') from public.designs;")
    c("approved design is in the gallery", ANON, "select author from public.gallery();", "Alice")
    c("gallery returns no design data", ANON,
      "select position('data' in pg_get_function_result('public.gallery(int, int)'::regprocedure));", "0")
    c("editing sends it back to review", ALICE, "update public.designs set data = '{\"v\":2}' returning moderation;", "pending")
    c("edited design leaves the gallery", ANON, "select count(*) from public.gallery();", "0")
    c("rejected design is not shared", ADMIN,
      "select public.admin_moderate_design(id, 'rejected') from public.designs; "
      f"select count(*) from public.get_shared_design('{slug}');", "0")

    # ---- admin functions
    c("anon cannot call admin functions", ANON, "select public.admin_stats();", error="permission denied")
    c("users cannot call admin functions", ALICE, "select public.admin_stats();", error="forbidden")
    c("admin stats", ADMIN, "select public.admin_stats() ->> 'users';", "4")
    c("admin lists users with emails", ADMIN, "select count(*) from public.admin_list_users() where email like '%@example.test';", "4")
    c("users cannot list users", BOB, "select * from public.admin_list_users();", error="forbidden")
    c("admin grants pro", ADMIN, f"select public.admin_set_user('{BOB}', new_plan => 'pro', new_plan_until => now() + interval '30 days');")
    c("granted user has pro", BOB, "select public.has_pro();", "t")
    c("action is in the audit log", ADMIN, "select action from public.admin_audit order by id desc limit 1;", "user.update")
    c("users cannot read the audit log", ALICE, "select count(*) from public.admin_audit;", "0")
    c("users cannot write the audit log", ALICE, "select public.audit('fake', 'x');", error="permission denied")
    c("admin cannot ban himself", ADMIN, f"select public.admin_set_user('{ADMIN}', new_banned => true);", error="cannot change")
    c("admin bans a user", ADMIN, f"select public.admin_set_user('{CAROL}', new_banned => true);")
    c("banned user cannot save", CAROL, design + ";", error="row-level security")
    c("banned user has no pro", CAROL, "select public.has_pro();", "f")

    # ---- stickers
    c("user submits a sticker", ALICE,
      f"insert into public.stickers (title, image_path) values ('s', '{ALICE}/s1.png') returning status;", "pending")
    c("not into another user's folder", ALICE,
      f"insert into public.stickers (image_path) values ('{BOB}/s1.png');", error="row-level security")
    c("pending stickers are hidden", ANON, "select count(*) from public.stickers;", "0")
    c("admin approves a sticker", ADMIN, "select public.admin_moderate_sticker(id, 'approved') from public.stickers;")
    c("approved stickers are public", ANON, "select count(*) from public.stickers;", "1")

    # ---- orders
    c("user orders own design", ALICE,
      "insert into public.orders (design_id, product, size) select id, 'tee', 'M' from public.designs returning status;", "new")
    bob_design = c("bob saves a design", BOB, f"{design} returning id;")
    c("cannot order someone else's design", ALICE,
      f"insert into public.orders (design_id, product, size) values ('{bob_design}', 'tee', 'M');", error="row-level security")
    c("status cannot be set by the customer", ALICE,
      "insert into public.orders (product, size, status) values ('tee', 'M', 'done');", error="permission denied")
    c("at most 5 open orders", ALICE, "insert into public.orders (product, size) values "
      "('tee','M'),('tee','M'),('tee','M'),('tee','M'),('tee','M');", error="too many open orders")
    c("others cannot see orders", BOB, "select count(*) from public.orders;", "0")
    c("admin sees orders", ADMIN, "select count(*) from public.orders;", "1")
    c("admin moves an order on", ADMIN, "select public.admin_set_order_status(id, 'in_review') from public.orders;")
    c("customer cannot cancel after review", ALICE, "select public.cancel_my_order(id) from public.orders;", error="cannot be cancelled")

    # ---- subscriptions (written by the payment webhook with the service role)
    c("webhook records a subscription", SERVICE,
      f"insert into public.subscriptions (user_id, provider, provider_ref, status, current_period_end) "
      f"values ('{ALICE}', 'paddle', 'sub_1', 'active', now() + interval '30 days');")
    c("subscription gives pro", ALICE, "select public.has_pro();", "t")
    c("users cannot write subscriptions", ALICE,
      f"insert into public.subscriptions (user_id, provider, provider_ref, status) values ('{ALICE}', 'manual', 'x', 'active');",
      error="permission denied")
    c("users see only their subscription", BOB, "select count(*) from public.subscriptions;", "0")

    # ---- catalog and premium files
    c("users cannot edit the catalog", ALICE,
      "insert into public.catalog_items (id, kind, title) values ('model:cap', 'model', 'Cap');", error="row-level security")
    c("admin adds catalog items", ADMIN,
      "insert into public.catalog_items (id, kind, title, premium, asset_path) values "
      "('model:cap', 'model', 'Cap', true, 'models/cap.glb'), ('pack:free', 'sticker_pack', 'Free', false, 'packs/free.json'), "
      "('model:old', 'model', 'Old', false, null);"
      "update public.catalog_items set active = false where id = 'model:old';")
    c("catalog change is audited", ADMIN, "select count(*) from public.admin_audit where action like 'catalog.%';", "4")
    c("inactive items are hidden", ANON, "select count(*) from public.catalog_items;", "2")
    c("admin uploads premium files", ADMIN,
      "insert into storage.objects (bucket_id, name) values ('premium', 'models/cap.glb'), ('premium', 'packs/free.json');")
    c("users cannot upload premium files", ALICE,
      "insert into storage.objects (bucket_id, name) values ('premium', 'models/x.glb');", error="row-level security")
    c("pro user gets the premium model", ALICE, "select count(*) from storage.objects where bucket_id = 'premium';", "2")
    c("free user gets only free files", CAROL, "select name from storage.objects where bucket_id = 'premium';", "packs/free.json")
    c("anon gets only free files", ANON, "select name from storage.objects where bucket_id = 'premium';", "packs/free.json")

    # ---- storage folders
    c("upload into own folder", ALICE, f"insert into storage.objects (bucket_id, name) values ('previews', '{ALICE}/d.png');")
    c("not into another folder", ALICE,
      f"insert into storage.objects (bucket_id, name) values ('previews', '{BOB}/d.png');", error="row-level security")
    c("others cannot delete my files", BOB,
      "with d as (delete from storage.objects where bucket_id = 'previews' returning 1) select count(*) from d;", "0")

    # ---- account deletion
    c("user deletes the account", BOB, "select public.delete_my_account();")
    c("everything of that user is gone", SUPER,
      f"select (select count(*) from public.profiles where id = '{BOB}') + (select count(*) from public.designs where owner = '{BOB}');", "0")


if __name__ == "__main__":
    sys.exit(main())
