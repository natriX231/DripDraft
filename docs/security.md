# Security

## Where things stand

DripDraft is a static site: HTML, CSS, JavaScript, fonts and 3D models served by GitHub Pages. There is no
server, no database, no accounts and no secret in the code. Designs stay in the visitor's browser
(`localStorage`). So the realistic risks are:

1. **Script injection (XSS):** someone gets their JavaScript to run on the page.
2. **Hostile files:** an upload or a saved design built to break or abuse the editor.
3. **Supply chain:** the code is changed on its way to the site: build tools, GitHub Actions, the GitHub account.
4. **Leaking visitor data** to third parties.

## What is in place

| Risk                | Protection                                                                                                                                                                                                                                                                                                                 |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Script injection    | Content-Security-Policy in `index.html`: scripts, styles, fonts and requests only from the site itself; no inline scripts or styles, no plugins, no `<base>` or form hijacking. User text is only ever drawn on a canvas, never inserted as HTML; UI templates escape every value and colours are applied through the DOM. |
| Tampered saved data | `src/sanitize.ts` validates everything read from storage: objects, colours, fonts, stickers, photo settings, image data. Anything invalid is dropped. Images must be raster `data:` URLs (no SVG, no links).                                                                                                               |
| Hostile uploads     | PNG, JPEG, WebP and GIF only (SVG is refused: it can carry scripts), at most 20 MB, 12,000 px a side and 40 megapixels (protects against "decompression bombs"). Every image is redrawn into a canvas and re-encoded, which also removes metadata such as the GPS position of a phone photo.                               |
| Third parties       | Fonts are self-hosted (`public/fonts`, SIL Open Font License). The page makes no request to any other site, sets no cookies and has no trackers, so there is nothing to put in a cookie banner.                                                                                                                            |
| Supply chain        | No runtime dependencies. Build tools at exact versions, installed with `--ignore-scripts`. GitHub Actions pinned to commit SHAs, each job with the minimum permissions, no stored credentials after checkout. Dependabot opens weekly update pull requests.                                                                |
| Reporting           | [SECURITY.md](../SECURITY.md) and `/.well-known/security.txt`.                                                                                                                                                                                                                                                             |
| Headers (next host) | `public/_headers` holds the full set of HTTP security headers (CSP with `frame-ancestors`, HSTS, `nosniff`, Permissions-Policy, COOP) for Cloudflare Pages or Netlify. GitHub Pages cannot send custom headers and ignores the file.                                                                                       |

## One-time settings on GitHub

These are switches only the repository owner can flip:

1. **Two-factor authentication** on the GitHub account (a passkey or an authenticator app). Whoever controls the account controls the site.
2. **Settings → Code security:** turn on Dependabot alerts, Secret scanning with Push protection, CodeQL (Default setup) and Private vulnerability reporting.
3. **Settings → Rules → Rulesets → New branch ruleset** for the default branch, enforcement Active: turn on "Restrict deletions" and "Block force pushes". Leave "Require status checks to pass", "Require a pull request" and "Require signed commits" off: changes are pushed straight to `main`, and those rules would block that.
4. **Settings → Actions → General:** Workflow permissions "Read repository contents and packages permissions"; leave "Allow GitHub Actions to create and approve pull requests" off.

## When the site moves to its own domain

- Host on Cloudflare Pages (or Netlify) so `public/_headers` takes effect.
- Turn on two-factor authentication at the domain registrar and the host, plus registrar lock and DNSSEC.
- Keep HTTPS-only (HSTS is already in `_headers`).

## Rules for the backend (accounts, admin panel, premium, orders)

The moment there are accounts, payments and an admin panel, the server becomes the thing to protect. The rules:

- **Never trust the browser.** Who is an admin, who has paid, what a design contains and what something costs are decided on the server. The admin panel is protected by a role checked by the server or the database on every request, not by a hidden URL or an `if` in JavaScript.
- **Managed sign-in.** No home-made password storage: email magic links or Google/Apple sign-in from the auth provider. Multi-factor authentication required for the admin account.
- **Row Level Security.** Every table is locked by default; users read and write only their own rows; admin rights come from a role checked in the policies. The service key lives only in server functions, never in the frontend or the repository.
- **Payments.** Only the provider's hosted checkout. Premium status is set only by a webhook whose signature is verified, processed idempotently. The browser never says "I paid".
- **Premium that is worth money runs on the server** (cloud saves, high-resolution print files, premium packs from protected storage, AI). Anything computed in the browser can be unlocked by a determined user.
- **Uploads to storage:** size and type limits on the server too, server-side re-encoding, random file names, a folder per user, never served as HTML or SVG from the main domain.
- **Shared designs are untrusted input:** validate them with `src/sanitize.ts` before rendering.
- **Rate limits** on sign-up, sign-in, uploads, AI and orders; a CAPTCHA (for example Cloudflare Turnstile) on sign-up if bots show up.
- **Secrets** only in the host's secret store; `.env` files are git-ignored. Rotate any key that leaks.
- **Operations:** an audit log of admin actions, backups with a tested restore, spending caps and alerts.
- **Privacy (GDPR):** a privacy policy, collect only what is needed, account deletion and data export, data stored in an EU region, data processing agreements with the providers.
