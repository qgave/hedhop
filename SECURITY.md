# Security Policy

## Supported Versions

Security fixes are issued for the latest 2.x release.

| Version | Supported |
| --- | --- |
| 2.x | Yes |
| 1.x | No |

## Reporting a Vulnerability

Do not open a public issue for a vulnerability.

Use GitHub's private vulnerability reporting form on the repository's Security tab:

<https://github.com/qgave/hedhop/security/advisories/new>

If that form is not available, ask the maintainer through the repository's issue tracker to
enable a private reporting channel, without posting vulnerability details. Include the
affected Hedhop version, the adapter or runtime you are using, the steps needed to
reproduce the issue, and the impact you have observed. A minimal reproduction helps
more than a long report.

This is a small project. Reports are handled on a best-effort basis, and there is no
bug bounty program or guaranteed response or fix deadline. Please allow time for an
investigation and release before disclosing the issue publicly.

## Scope

Reports about request handling, RSC or SSR rendering, Server Action authorization,
CSRF or CSP helpers, cookie and session signing, the config loader, or the Node,
Vercel and Cloudflare adapters are in scope. Vulnerabilities in an application built
with Hedhop or in a third-party dependency should usually go to that project's
maintainers first, unless Hedhop's usage is what makes the issue exploitable.
