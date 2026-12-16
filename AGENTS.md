# @ideasonpurpose/build-tools-wordpress

Build tools, webpack config, and Docker tooling for IOP WordPress sites.
`boilerplate/` is the source copied into host projects by `iop-project-refresh`
(see `bin/refresh.js`) — edit boilerplate files here, never in a host repo.

## Versions stay up to date — part of every update

Keeping versions current is not a separate chore; it is included in **every**
change to this repo (features, fixes, refactors, dependency work, and releases):

- Before finishing any update, check **all** version pins listed below
  against the latest stable release and bump any that are behind, in the same
  change. Do not defer stale pins to a later task.
- Any new version pin introduced must use the latest stable at the time it is
  added. Never introduce a pin that is already behind latest.
- Never silently leave a stale pin. If the latest release cannot be adopted
  (e.g. a verified incompatibility), say so explicitly in the commit message or
  change summary with evidence instead of quietly keeping the old version.

Version pins live in:

- `boilerplate/package.json` — `dependencies`, `devDependencies`,
  `devEngines.packageManager` (pnpm)
- `boilerplate/composer.json` — `require`, `config.platform.php`
- `boilerplate/.github/workflows/release-with-build.yml` — `runs-on`,
  `uses:` action versions, `node-version`, `php-version`
- `.github/workflows/npm-publish.yml`, `.github/workflows/release-from-version-tag.yml` — this package's own runner, action and Node versions
- `tooling/docker-compose.yml` — service image tags, except the WordPress image (below)
- The WordPress image in `tooling/docker-compose.yml` is set by `preversion` (`bin/update-wp-image.js`) from docker-wordpress-dev's `wp-version.json`. Don't hand-edit it.

Check each against its source of truth:

- npm: `npm view <package> version`
- Packagist: `https://repo.packagist.org/p2/<vendor>/<package>.json`
  (VCS-only packages, e.g. `wp-theme-i18n`: `gh api repos/<owner>/<repo>/tags`)
- GitHub Actions: `gh api repos/<owner>/<repo>/releases/latest`
- PHP: the highest version WP Engine offers, not php.net's latest stable (see the PHP exception below)
- Node: `https://nodejs.org/dist/index.json` (latest LTS)
- Runners: GitHub-hosted runners docs (latest GA `ubuntu-*` image)

Conventions:

- Caret ranges use the latest release as the floor (`^x.y.z` where `x.y.z` is
  current latest), matching the existing style in both `package.json` files.
- GitHub Actions use floating major tags (`@v7`, `@v6`, `@v2`); bump the major
  when a newer major exists.
- Runtime majors (Node, Ubuntu runner) track the latest stable/LTS/GA. PHP does not; see the PHP exception below.
- Keep pairs in sync: `wp-theme-addons` in both `package.json` and
  `composer.json`; PHP in `composer.json` platform and the workflow's
  `php-version`.

### PHP exception — follow WP Engine

PHP is locked to the highest version WP Engine offers. WP Engine lags behind
PHP releases, so this is often behind php.net's latest stable. As of
December 2026, WP Engine's highest version is 8.4.

- Do not bump `config.platform.php` in `boilerplate/composer.json` or
  `php-version` in `boilerplate/.github/workflows/release-with-build.yml`
  past the highest version WP Engine offers, even when the versions rule
  above would otherwise call for the latest stable.
- Keep those two PHP pins on the same version.
- When WP Engine offers a newer PHP, raise both pins to that version.
- `@ideasonpurpose/build-tools-wordpress` in `boilerplate/package.json` and
  this package's own `version` are synced by `version-everything`
  (`npm version …`); don't hand-edit one without the other.
- `boilerplate/package.json`'s own `"version"` is a scaffold placeholder for
  host themes — leave it; host release tooling owns it after refresh.

After bumping versions, validate before finishing: both JSON files parse,
`composer validate` passes, the workflow YAML parses, and `npx vitest run`
passes.

## Working in this repo

- This file is for work on this package. `boilerplate/AGENTS.md` is copied into host projects by `iop-project-refresh`; host-facing guidance goes there.
- This package is public. Keep `.env` values, SSH keys, client names, domains and install names out of code, docs, tests, fixtures, issues and commits. `boilerplate/.env.sample` keeps blank placeholders, including `STAGE_<n>_SSH_*`.
- This package is maintained with npm (`package-lock.json`); host projects use pnpm. Install here with `npm ci`. Don't add `pnpm-lock.yaml` or a top-level `packageManager` field.
- Bin scripts break `npm link`. To test this package in a host project, use a `file:` dependency (see README "Local development").
- `iop-push-stage` and `iop-stage-watch` write to staging: they rsync with `--delete` to every configured `STAGE_<n>` target, then run `wp theme activate`, with no confirmation. Staging only, never production. Don't run them unless asked. Targets belong in the host's gitignored `.env`, never in git or `ideasonpurpose.config.js`.
- Keep tooling simple: few files, minimal features, system tools over new dependencies.
- Don't commit, push, or open a PR unless asked.

## Host projects and iop-project-refresh

- `iop-project-refresh` overwrites host `docker-compose.yml`, `.github/workflows/release-with-build.yml`, `webpack.config.js`, `biome.json`, `svgo.config.mjs`, `.env.sample`, `AGENTS.md` and `CLAUDE.md`, and rewrites `.gitignore` from a gist. It merges `scripts`, `dependencies`, `devDependencies`, `prettier`, `stylelint` and `devEngines.packageManager` into host `package.json`. It copies `composer.json` only if the host has none. It refuses a dirty tree of tracked files unless `--force`; `--dry-run` previews.
- Before proposing a new host script name, check it against pnpm's and npm's built-in commands; a built-in wins over a same-named script (`stage` collided with pnpm's `stage`). Prefer colon-namespaced names like `push:stage`, `push:stage:watch`.
- Host pnpm enforcement is `devEngines.packageManager` with `onFail: "warn"`. Keep it a warning.

## General

- Tests: `npx vitest run` (Vitest, in `test/`), or `npm test -- --run`.
- Don't edit `dist/`, `node_modules/`, or coverage output.
- Keep changes consistent with surrounding code style and naming.
