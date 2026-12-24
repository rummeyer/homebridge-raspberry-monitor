# Contributing

## Getting set up

```bash
npm install
npm test          # builds, then runs the suite
npm run coverage  # what the tests do not reach
```

Nothing in the suite needs a Raspberry Pi: the files of a Raspberry Pi 5 are
in `test/helpers.ts`, with a made-up serial number, and are written to a
temporary folder the script reads instead of `/proc` and `/sys`. SSH is tested
against a server in the test's own process, `vcgencmd` is a stand-in,
the HomeKit side runs against HAP-NodeJS itself, and the dashboard against a
real HTTP server on a free port. The settings page and the dashboard's page
run in jsdom, which knows no layout: look at them in a browser as well.

## Releasing

Publishing runs from GitHub Actions using [npm trusted
publishing](https://docs.npmjs.com/trusted-publishers), so no npm token is
stored in the repository and there is none to rotate.

**One-time setup on npmjs.com**, under the package's *Settings → Trusted
publisher*:

| Field | Value |
|---|---|
| Publisher | GitHub Actions |
| Organization or user | `rummeyer` |
| Repository | `homebridge-raspberry-monitor` |
| Workflow filename | `publish.yml` |

That page only exists once the package does, so the very first version has to
go up another way — `npm publish` from a logged-in checkout. Every release
after it runs from Actions.

**To release:**

1. Bump `version` in `package.json` and add a `CHANGELOG.md` entry.
2. Commit, then tag: `git tag v1.0.0 && git push --follow-tags`.
3. Create a GitHub release for that tag.

The workflow checks the tag against `package.json` before publishing — a
mistagged release would otherwise put the wrong version under the right name,
and that cannot be undone.
