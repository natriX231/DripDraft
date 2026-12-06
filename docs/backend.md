# Backend (Supabase)

DripDraft's accounts, cloud designs, share links, sticker library, print orders, premium and the admin
panel run on [Supabase](https://supabase.com): managed sign-in, a Postgres database protected by Row Level
Security, and file storage. The frontend stays a static site and talks to Supabase over HTTPS.

## How it fits together

```
browser (static site) ── publishable key + the user's session ──► Supabase
                                                                  ├─ Auth: email magic link, Google
                                                                  ├─ Postgres + Row Level Security  (supabase/migrations)
                                                                  ├─ Storage: previews, stickers (public), premium (private)
                                                                  └─ Edge Functions (later): payment webhook, print-on-demand
```

The browser only ever holds the **publishable key**, which has no rights of its own: every request runs
as `anon` or as the signed-in user, and the database's policies decide what that user may see and change.
The **secret key** bypasses those policies and is used only by server code (the future payment webhook).

## Data model

| Table           | What it holds                                                                                        | Who can read / write                                                                     |
| --------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `profiles`      | One row per account: display name, role (`user`/`admin`), plan (`free`/`pro`) and its end date, ban  | Own row; only the display name is editable. Role, plan, ban: admins only                 |
| `designs`       | Saved designs (the editor's state), visibility `private` / `link` / `public`, moderation, share slug | Owner. Shared and gallery designs are read through `get_shared_design()` and `gallery()` |
| `stickers`      | Stickers submitted to the shared library, with review status                                         | Approved ones are public; owner sees own; admins review                                  |
| `orders`        | "Get it made" requests: design, size, quantity, delivery details, status                             | Customer and admins. Status is changed by admins                                         |
| `subscriptions` | Payment subscriptions, written by the payment webhook                                                | Own rows (read only)                                                                     |
| `catalog_items` | Premium models, sticker and brush packs, feature switches                                            | Active items are public; admins edit                                                     |
| `admin_audit`   | Every admin action and catalog change                                                                | Admins (read only, written by the database itself)                                       |

Built-in limits: 10 cloud designs on the free plan and 500 on Pro, 20 stickers waiting for review and
5 open orders per user, 2 MB per design.

## Admin panel

The admin panel is a page of the app that appears for admins. It does not protect anything by itself:
each action calls a database function (`admin_list_users`, `admin_set_user`, `admin_moderate_design`,
`admin_moderate_sticker`, `admin_set_order_status`, `admin_stats`) that first checks the caller's role
in the database and then writes the audit log. An admin cannot change their own role or ban themselves,
so the last admin cannot be locked out by mistake.

## Premium

- `profiles.plan` and `plan_until`, checked by `has_pro()`. An admin can grant Pro by hand, with or
  without an end date; later the payment webhook does it through `subscriptions`.
- Premium models and packs are files in the private `premium` bucket. The storage policy serves a premium
  file only to Pro users, so the browser cannot unlock them.
- Unlimited cloud designs are enforced by the database quota.
- Print-ready files and 3D video are made in the browser today. To make them truly premium-only they will
  be rendered by an Edge Function; anything computed in the browser can be unlocked by a determined user.
- Payments come later through a merchant of record (Paddle or Stripe Managed Payments): their webhook
  calls an Edge Function that verifies the signature and writes `subscriptions`; a trigger extends the plan.

## Setting up the project

1. Create an account at supabase.com and turn on two-factor authentication for it.
2. **New project:** name `dripdraft`, region **Central EU (Frankfurt)**, a strong database password from a
   password manager, Free plan. Data access: keep **Enable Data API** on, turn on **Enable RLS on new tables
   automatically** (a safety net), leave **Grant API access to new tables automatically** off (the migration
   grants exactly what is needed). Postgres type: the default Postgres.
3. **SQL Editor → New query:** run each file of `supabase/migrations` once, in order of their names. A migration
   that has already run is never run again ("relation already exists" means it has); later changes come as new files.
   (With the Supabase CLI: `supabase link` then `supabase db push`.)
4. **Authentication → Sign In / Providers:** keep Email on (magic link) with email confirmation.
   Google sign-in can be added later; it needs an OAuth client from Google Cloud.
5. **Authentication → URL Configuration:** Site URL `https://natrix231.github.io/DripDraft/`; Redirect URLs:
   `https://natrix231.github.io/DripDraft/**` (the editor and the admin page) and `http://localhost:5173/**` for local
   development.
6. **Make yourself admin:** sign in once (or add your user under Authentication → Users), then in the SQL
   Editor:
   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'you@example.com');
   ```
7. **Settings → API Keys:** the Project URL and the **Publishable key** (`sb_publishable_…`) go into
   `site.config.json`. They are public by design. Never share or commit the **Secret key** (`sb_secret_…`) or the
   database password.
8. **Before opening sign-up to everyone:** connect your own email sender under Authentication → Emails → SMTP
   Settings (for example Resend or Brevo). Supabase's built-in sender is for testing: it delivers only to the members
   of your Supabase organization and only a few emails per hour. Until then the site shows other visitors that
   accounts are in closed testing.

## The frontend

- `site.config.json` holds the project URL and the publishable key. The build writes them to `config.json` and puts
  the API origin into the Content-Security-Policy, so the page may talk to exactly this project and nothing else.
- `src/cloud/client.ts`: a small client without dependencies: email sign-in links (the session tokens arrive in the
  link's `#fragment`, are checked with the server and removed from the address bar), token refresh, the REST API,
  database functions and storage uploads.
- `src/cloud/designs.ts` and `src/cloud/ui.ts`: the account button and card: save the current item (with a preview
  image), open, rename by saving, delete, share by link or publish to the gallery, print requests and their status,
  display name, sign-out and account deletion. `?d=<slug>` opens a shared design (validated before it is shown);
  `?open=<id>` opens a saved design by id (the admin panel uses it for customers' designs).
- `public/admin.html` and `src/admin/main.ts`: the admin panel: overview, users (Pro, bans, admin rights),
  moderation of designs and stickers, orders with their status, the premium catalog and the audit log.

## Local development without Supabase

```bash
python3 supabase/tests/mock_api.py              # a stand-in API on http://localhost:54321
SUPABASE_URL=http://localhost:54321 SUPABASE_KEY=sb_publishable_test npm run dev
```

The stand-in runs the real migrations on a throwaway PostgreSQL and executes every request as the anonymous or
signed-in user, so the security rules behave as in Supabase. Sign-in emails are not sent: the link is at
`http://localhost:54321/mock/outbox?email=you@example.com`.

## Testing the rules

```bash
python3 supabase/tests/run.py
```

Starts a throwaway local PostgreSQL, applies a small stand-in for Supabase's roles, auth and storage
(`supabase/tests/shim.sql`) and the migrations, then checks the rules as an anonymous visitor, signed-in
users, an admin and the service role: nobody can promote themselves, read others' designs or orders,
forge an owner, skip moderation, exceed the quotas or reach premium files without Pro. The same tests
run in CI on every push.

## Known limits

- Designs are stored as JSON together with their images (up to 2 MB each). When the 500 MB of the free
  database starts to matter, images move to Storage.
- Deleting an account removes all its rows; the client deletes the user's files from Storage first.
- Free projects pause after a week without activity.
