# Security policy

## Reporting a vulnerability

Please report security problems privately through
[GitHub private vulnerability reporting](https://github.com/natriX231/DripDraft/security/advisories/new)
rather than in a public issue. English or Russian is fine. You can expect a first reply within a week.

Useful to include: what you found, how to reproduce it, and what an attacker could do with it.

## Scope

The site at https://natrix231.github.io/DripDraft/ and the code in this repository. DripDraft is
currently a static site with no accounts and no server, so the most relevant issues are script
injection (XSS), problems with uploaded or saved files, and anything that would let someone change
what the site serves (the build pipeline and its dependencies).

How the site is protected is described in [docs/security.md](docs/security.md).
