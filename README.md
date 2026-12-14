# @ideasonpurpose/build-tools-wordpress

#### Version 2.14.2

[![NPM Version](https://img.shields.io/npm/v/%40ideasonpurpose%2Fbuild-tools-wordpress?logo=npm)](https://www.npmjs.com/package/@ideasonpurpose/build-tools-wordpress)
[![GitHub Actions Workflow Status](https://img.shields.io/github/actions/workflow/status/ideasonpurpose/build-tools-wordpress/npm-publish.yml?logo=github&logoColor=white)](https://github.com/ideasonpurpose/build-tools-wordpress/actions/workflows/npm-publish.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

Build scripts and shared dependencies for WordPress development. Used in production at [Ideas On Purpose](https://www.ideasonpurpose.com).

Also known as **BTW** (**B**uild **T**ools **W**ordPress), which is fine to use as shorthand in docs, commits and conversation.

This package centralizes Webpack configuration, asset pipelines, and helper CLIs so host projects stay fast and thin: a small `package.json`, a one-line `webpack.config.js`, and an optional config file.

Use with IOP's lightning-fast [Docker-based WordPress development image](https://github.com/ideasonpurpose/docker-wordpress-dev).

## Requirements

- **Node.js** 22.15+ (required by webpack-dev-server 6; ESM only)

## Install

```sh
pnpm add -D @ideasonpurpose/build-tools-wordpress
```

Typical host scripts (see [`boilerplate/package.json`](./boilerplate/package.json)):

```json
{
  "type": "module",
  "scripts": {
    "prebuild": "pnpm run clean",
    "build": "NODE_ENV=production iop-webpack",
    "postbuild": "pnpm run zip",
    "dev": "iop-webpack serve",
    "zip": "iop-build-zip-archive"
  },
  "devDependencies": {
    "@ideasonpurpose/build-tools-wordpress": "^2.14.2"
  },
  "prettier": "@ideasonpurpose/prettier-config",
  "stylelint": {
    "extends": "@ideasonpurpose/stylelint-config"
  }
}
```

Prettier and Stylelint configs are re-exported from this package’s dependencies so hosts can extend them without separate installs.

With pnpm’s isolated `node_modules`, transitive dependencies are not linked to the project root, so the VS Code Stylelint extension cannot resolve Stylelint (and Stylelint’s Prettier plugin cannot resolve `@prettier/plugin-php`). Hosts must public-hoist them in `pnpm-workspace.yaml`:

```yaml
publicHoistPattern:
  - "*stylelint*"
  - "*prettier*"
  - "version-everything"
```

`iop-project-refresh` adds these automatically.

## Quick start

### 1. Point Webpack at this package

```js
// webpack.config.js
export { webpackConfig as default } from "@ideasonpurpose/build-tools-wordpress";
```

### 2. Source files

The project should have these files:

```text
wp-content/themes/<package-name>/
  src/
    js/main.js
    js/admin.js
    js/editor.js
    styles/      # formerly 'sass'
```

### 3. Run

```sh
npm run dev

```

### 4. Build

## Configuration

Optional config is loaded with [cosmiconfig](https://github.com/cosmiconfig/cosmiconfig) under the name `ideasonpurpose` — typically `ideasonpurpose.config.js` next to `package.json`. Values merge over [defaults](./lib/buildConfig.js).

### Defaults

| Option         | Default                                               | Notes                                                                            |
| -------------- | ----------------------------------------------------- | -------------------------------------------------------------------------------- |
| `src`          | `./wp-content/themes/<name>/src`                      | `<name>` from host `package.json`                                                |
| `dist`         | `./wp-content/themes/<name>/dist`                     |                                                                                  |
| `entry`        | `["./js/main.js", "./js/admin.js", "./js/editor.js"]` | Relative to `src`. String, array, or object                                      |
| `publicPath`   | `/wp-content/themes/<name>/dist/`                     |                                                                                  |
| `esTarget`     | `"es2025"`                                            | Passed to esbuild-loader / minimizer                                             |
| `devtool`      | `"source-map"`                                        |                                                                                  |
| `proxy`        | `"wordpress"`                                         | Dev-server proxy target (Docker service name, URL, IP, or `true` to auto-detect) |
| `manifestFile` | `"./dependency-manifest.json"`                        | Written into `dist`                                                              |
| `port`         | `"auto"`                                              | Dev-server port. A number (e.g. `30040`) fixes it; errors if already in use      |
| `type`         | _(unset / theme)_                                     | Set `"plugin"` to change archive naming                                          |

Paths resolve relative to the config file (or `package.json` if no config file is found).

### Dev server port

`port` defaults to `"auto"`. To pin it, set a number. A port-only override belongs in `package.json`:

```json
"ideasonpurpose": {
  "port": 30040
}
```

Cosmiconfig loads the first config it finds and ignores the rest. `package.json` is checked before `ideasonpurpose.config.js`, so an `ideasonpurpose` key hides the config file. If the project already has `ideasonpurpose.config.js`, put `port` in that file instead.

### Entry shapes

```js
// Array → basenames become entry keys (overlapping basenames merge)
entry: ["./js/main.js", "./js/admin.js"];

// String → single entry
entry: "./js/main.js";

// Object → passed through
entry: { app: "./js/main.js", admin: "./js/admin.js" };
```

### Themes vs plugins

Releases are versioned so each build is a clear rollback snapshot. For **themes**, zip archives use a versioned folder name (`my-theme-1.2.3`). That fails for **plugins**, where multiple versions can be active if directory names differ.

Set `type: "plugin"` to omit the version from the archive directory name:

```js
// ideasonpurpose.config.js
export default {
  type: "plugin",
  src: `./wp-content/plugins/my-plugin/src`,
  dist: `./wp-content/plugins/my-plugin/dist`,
  publicPath: `/wp-content/plugins/my-plugin/dist/`,
  entry: ["./js/main.js"],
};
```

## What the build does

| Area       | Implementation                                                                                                                                                                                          |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bundler    | Webpack 5                                                                                                                                                                                               |
| JS/TS/JSX  | [esbuild-loader](https://github.com/privatenumber/esbuild-loader)                                                                                                                                       |
| CSS        | Sass ([sass-embedded](https://sass-lang.com/dart-sass/), modern compiler API), PostCSS (autoprefixer; cssnano in production)                                                                            |
| Images     | `asset` modules + [Sharp](https://sharp.pixelplumbing.com/) via image-minimizer-webpack-plugin                                                                                                          |
| SVG        | Asset / data-URI or React components via [@svgr/webpack](https://react-svgr.com/) (see below)                                                                                                           |
| Copy       | Static files from `src` (blocks, fonts, etc. handled specially)                                                                                                                                         |
| WordPress  | [`@wordpress/dependency-extraction-webpack-plugin`](https://developer.wordpress.org/block-editor/reference-guides/packages/packages-dependency-extraction-webpack-plugin/) + custom dependency manifest |
| Dev server | Hot reload, live reload on PHP/HTML/SVG/JSON, reverse proxy to local WP                                                                                                                                 |
| Production | Content hashes, minification, optional bundle analyzer report, zip via `iop-build-zip-archive`                                                                                                          |

Sass `loadPaths` include `src/sass`, `src/styles`, and the project `node_modules`, so packages can be imported by name:

```scss
@use "some-npm-package/styles";
```

### Dev server

- Proxies the site to a local WordPress container (default Docker service name `wordpress`) when `proxy` is enabled
- Watches theme PHP/HTML/SVG/JSON for full reload
- `GET /webpack/reload` triggers a client refresh (useful from PHP or external tools)

### Zip archives

`iop-build-zip-archive` packs the theme/plugin parent of `src` into `_builds/<name>[-version].zip`. Version suffix is skipped when `type` is `"plugin"`.

## SVG processing

Webpack treats SVGs differently by context:

- **In SCSS** (`url('file.svg')`): inlined as a data URI if under 4KB, otherwise emitted as a file.
- **In JS/TSX**:
  - `import svg from 'file.svg?url'` — asset URL / data URI (4KB threshold)
  - `import Icon from 'file.svg?react'` — React component via SVGR
  - bare `import Icon from 'file.svg'` from `.jsx`/`.tsx` — React component (default)

React SVG components use `dimensions: false` (no fixed `width`/`height`; `viewBox` kept) so they scale with CSS.

Data URIs use URL-encoding (`data:image/svg+xml,<encoded>`), not base64.

### SVGO and VS Code

[SVGO](https://github.com/svg/svgo) and our preferred [`config/svgo.config.mjs`](./config/svgo.config.mjs) ship with the package, plus a stdin formatter for the editor.

Install [SVG Language Mode ID](https://marketplace.visualstudio.com/items?itemName=ideasonpurpose.svg-language-mode-id) and [Custom Local Formatters](https://marketplace.visualstudio.com/items?itemName=jkillian.custom-local-formatters), then in `settings.json`:

```json
{
  "[svg]": {
    "editor.defaultFormatter": "jkillian.custom-local-formatters",
    "editor.formatOnSave": false
  },
  "customLocalFormatters.formatters": [
    {
      "command": "iop-vscode-svgo",
      "languages": ["svg"]
    }
  ]
}
```

The formatter loads a project `svgo.config` if present, otherwise falls back to this package’s config.

Notes:

- VS Code treats SVG as XML by default; the language-mode extension is required for the `[svg]` scope.
- Formatting fails if `editor.formatOnSaveMode` is `"modifications"` (range formatting does not send a full document).

**IOP SVGO defaults** ([`config/svgo.config.mjs`](./config/svgo.config.mjs)):

- Pretty-print with 4-space indent
- Preserve ID names (`cleanupIds: false`)
- Custom: copy width/height from `viewBox` onto `<svg>` when missing
- Custom: remove top-level `fill="none"`
- `removeUselessStrokeAndFill` with `removeNone: true`

## WP-CLI

The WordPress base image includes [wp-cli](https://wordpress.org/cli/) and all commands can be run on the image using the `wp-cli` npm script. Commands with flags need to include a double-hyphen, but we just include them for everything. These all work as expected:

```sh
# list users
npm run wp-cli -- wp user list

# Update to pre-release
npm run wp-cli -- wp core update --version=7.1-RC4

# Add a user for e2e testing
wp user create test test@example.com --role=administrator --user_pass=test123
```

## CLI tools

| Command                       | Purpose                                                                                                                                                                                 |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `iop-build-zip-archive`       | Zip theme/plugin into `_builds/`                                                                                                                                                        |
| `iop-deploy`                  | Build a clean copy of the theme and rsync it to WP Engine installs. See [Deploying](#deploying)                                                                                         |
| `iop-build-port-reporter`     | Print discovered local WordPress URL/port (Docker)                                                                                                                                      |
| `iop-project-refresh`         | Sync host tooling from package boilerplate (`package.json` scripts, `docker-compose.yml`, `.gitignore`, dirs, optional templates). Flags: `--dry-run`, `--force` (allow dirty git tree) |
| `iop-html-php-prettier`       | Experimental mixed HTML/PHP formatter                                                                                                                                                   |
| `iop-format-wp-block-pattern` | Experimental WordPress block-pattern PHP formatter                                                                                                                                      |
| `iop-vscode-svgo`             | SVGO over stdin for editor formatters                                                                                                                                                   |

### `iop-html-php-prettier`

Double-formats mixed HTML and PHP (WordPress templates): PHP is tokenized, the file is formatted as HTML with Prettier, tokens are restored, then PHP is formatted with [@prettier/plugin-php](https://github.com/prettier/plugin-php).

A faster rewrite is in progress: **[Format Mixed PHP and HTML](https://github.com/ideasonpurpose/format-mixed-php-html)**.

```sh
npx iop-html-php-prettier path/to/file.php
```

Also accepts STDIN → STDOUT for Custom Local Formatters:

```json
"customLocalFormatters.formatters": [
  {
    "command": "npx iop-html-php-prettier",
    "languages": ["php"]
  }
]
```

### `iop-format-wp-block-pattern`

Formats WordPress block pattern PHP: readable block markup, expanded JSON in `<!-- wp:... -->` comments, and whitespace tuned for the block editor.

```sh
npx iop-format-wp-block-pattern path/to/pattern.php
```

### `iop-project-refresh`

Updates an existing project’s tooling from this package’s `boilerplate/` and `tooling/` trees. Safe defaults: refuses a dirty git working tree unless `--force`; use `--dry-run` to preview.

```sh
npx iop-project-refresh
npx iop-project-refresh --dry-run
npx iop-project-refresh --force
```

## Deploying

`iop-deploy <target>` builds a clean copy of the theme and copies it with rsync to one or more WP Engine installs over the SSH Gateway. It runs on your machine, so it uses no GitHub Actions minutes. Run it from the project root (the directory with `package.json`).

What it does:

1. Checks the config, the local tools and that the tracked git tree is clean.
2. Checks over SSH that every install is reachable and has a `wp-content/themes/` folder.
3. Builds committed `HEAD` in a temp dir: `git archive`, `pnpm install --frozen-lockfile`, `composer install --no-dev`, `pnpm run build`. Your checkout is never touched.
4. Checks the built theme has `style.css` with a `Theme Name:` header, a non-empty `dist` and, when `composer.json` requires packages, `vendor/autoload.php`.
5. Asks you to type the target name (unless the target sets `confirm: false`).
6. Runs `rsync --delete` to each site in turn, then flushes the WP Engine page and CDN caches.

What it never touches: the database, uploads, plugins or any other theme. `--delete` only acts inside `wp-content/themes/<theme folder>/`, and every remote path is checked for that before anything runs. Deploying never activates a theme.

Only themes are supported. Projects with `type: "plugin"` get an error.

### Config

Add a `deploy` block to the `ideasonpurpose` config (`ideasonpurpose.config.js` or the `ideasonpurpose` key in `package.json`). It holds no secrets.

```js
// ideasonpurpose.config.js
export default {
  // ...existing build options...
  deploy: {
    targets: {
      staging: {
        sites: ["examplestg", "examplejpstg"], // WP Engine install names
        confirm: false, // default true
      },
      production: {
        sites: ["exampleprd"], // confirm and purgeCache default to true
      },
    },
    exclude: ["*.map"], // optional, added to the default excludes
    composer: "composer", // optional: a string (split on spaces) or an argv array
  },
};
```

A site is an install name or `{ install, host?, user?, path? }`. The defaults are `host: "<install>.ssh.wpengine.net"`, `user: "<install>"` and `path: "/sites/<install>/wp-content/themes/<theme folder>/"`. Set `purgeCache: false` on a target to skip the cache flush.

Validation is strict: an unknown key (such as a typo like `confirmm`), a wrong type, a duplicate site or an unsafe host, user or path stops the command before anything runs.

### Usage

```sh
npx iop-deploy --list                 # config file, targets and resolved destinations
npx iop-deploy staging --list
npx iop-deploy staging --dry-run      # build, then show what rsync would change
npx iop-deploy staging                # real deploy
npx iop-deploy production             # asks you to type "production"
```

| Flag               | Effect                                                                               |
| ------------------ | ------------------------------------------------------------------------------------ |
| `-n`, `--dry-run`  | Build, then `rsync --dry-run` to every site. Nothing is written, no cache flush.     |
| `-y`, `--yes`      | Skip the typed confirmation (required when stdin is not a terminal)                  |
| `--site <install>` | Only this site from the target. Repeatable                                           |
| `--skip-build`     | Deploy the working tree's theme dir as-is. Dev `vendor/` or a stale `dist/` may ship |
| `--allow-dirty`    | Continue with uncommitted tracked changes. Still builds committed `HEAD`             |
| `--keep-build`     | Keep the temp build dir                                                              |
| `--fail-fast`      | Stop after the first failed site (default: carry on with the rest)                   |
| `--no-preflight`   | Skip the SSH reachability check                                                      |
| `--list`           | Print the config path, targets and destinations, then exit                           |

The command exits 0 only when every site is `ok` (or `dry-run`). A failed cache flush shows as `deployed, cache NOT purged` and counts as a failure. After any failure the temp build is kept and its path is printed, with a hint to rerun only the failed sites with `--site <install>`.

### Requirements and SSH keys

Locally you need `git`, `tar`, `node`, `pnpm`, `rsync`, `ssh`, and PHP with Composer on the host. If you don't have Composer on the host, `deploy.composer` can point at another command, e.g. `["docker", "compose", "run", "--rm", "composer"]` (this runs after the temp `pnpm install`; it is untested). Don't commit that override if you also use the Actions template below, because the runner would then need Docker instead of PHP.

SSH setup:

- Make an ed25519 key. CI needs one with no passphrase; locally a key loaded in your SSH agent is fine.
- Add the public key in the WP Engine User Portal. A key can reach every install its portal user can access, so the portal access, not the target list, is the real limit on where you can deploy.
- Add a block to `~/.ssh/config`. `IdentitiesOnly yes` avoids "Too many authentication failures" when your agent holds many keys:

  ```
  Host *.ssh.wpengine.net
    IdentityFile ~/.ssh/wpengine_ed25519
    IdentitiesOnly yes
  ```

- `iop-deploy` runs ssh with `BatchMode=yes`, so an unknown host key fails the preflight. Accept each install's host key once with `ssh examplestg@examplestg.ssh.wpengine.net exit`. Or add `StrictHostKeyChecking accept-new` to the block above, which trusts a host the first time it is seen.
- To use a specific key without editing `~/.ssh/config`, set `IOP_DEPLOY_SSH_KEY=/path/to/key`. The path may not contain spaces or quotes.

### Excluded files

Paths are relative to the theme dir. These are never uploaded:

- At any depth: `.*`, `node_modules/`, `*.sql`
- At the theme root only: `src/`, `test/`, `tests/`, `_builds/`, `coverage*`, `CHANGELOG.md`, `composer.lock`, `package-lock.json`, `docker-compose.yml`, `phpunit.xml`

`deploy.exclude` adds to this list. rsync also protects excluded files on the server from `--delete`, so a remote file that matches an exclude is never removed.

### Backups, rollback and limits

- Take a WP Engine backup before a production deploy.
- To roll back, check out the previous tag and deploy it: `git switch --detach v1.2.3`, then `npx iop-deploy production`.
- If some sites failed, rerun just those with `--site <install>`.
- The build comes from `git archive`, so it leaves out `export-ignore` paths, submodule contents and untracked files such as `.env`.

### Optional GitHub Actions workflow

[`tooling/github/deploy-theme.yml`](tooling/github/deploy-theme.yml) runs the same command from GitHub Actions. It is never installed automatically; copy it into `.github/workflows/` to use it. It only runs when someone starts it by hand (`workflow_dispatch`), so it costs no Actions minutes otherwise. Its `dry_run` input defaults to `true`.

Before the first run:

- Add the private key as the repository secret `WPE_SSH_KEY`.
- Create a GitHub Environment for each target name (e.g. `staging`, `production`) and add required reviewers to `production`. The workflow uses the target name as its environment, and GitHub creates a missing environment automatically, without any protection.

The workflow trusts WP Engine host keys on first use (`StrictHostKeyChecking accept-new`) on its short-lived runner.

## Local development (this package)

Bin scripts break conventional `npm link`. In a consumer project, depend on a local path instead:

```json
"devDependencies": {
  "@ideasonpurpose/build-tools-wordpress": "file:../../build-tools-wordpress"
}
```

Reinstall on change:

```sh
cd dev-project-working-dir
npx chokidar-cli "../../build-tools-wordpress/**/*" -c "npm install"
```

## Publishing

Version-tagged releases publish to npm via GitHub Actions (OIDC trusted publishing). See [CHANGELOG.md](./CHANGELOG.md).

If the workflow needs a classic token instead, set repository secret `NPM_TOKEN` from an npm publish-capable account.

<!-- START IOP CREDIT BLURB 2026-07-->

## &nbsp;

#### Brought to you by IOP

| <a href="https://www.ideasonpurpose.com"><img src="https://raw.githubusercontent.com/ideasonpurpose/ideasonpurpose/master/iop-logo-white-on-black-88px.png" width="44" height="44" align="top" alt="IOP Logo"></a> <br>&nbsp;&nbsp;&nbsp;&nbsp;&nbsp; | This project is actively developed and used in production at <a href="https://www.ideasonpurpose.com">Ideas On Purpose</a>. <br>&nbsp; |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |

<!-- END IOP CREDIT BLURB -->
