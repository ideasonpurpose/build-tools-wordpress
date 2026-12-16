# IOP WordPress site

Synced from `@ideasonpurpose/build-tools-wordpress` (`boilerplate/AGENTS.md`). Don't edit in host repos — `iop-project-refresh` overwrites this file.

## Project context: README.md and TODO.md

- At the start of work, read `README.md`, then `TODO.md` (if present).
- `README.md` holds the project's high-level info: environments and URLs, data model and required plugins, where source material lives, key decisions and constraints. Update it when project-level facts change.
- `TODO.md` holds work in progress and current state passed between agents and sessions. Keep it updated as work progresses: add new work, remove finished items so it stays current state rather than history, and note steps that must be repeated on other environments (staging, production). Commit it so other machines and agents see it.
- Never put project-specific info in this file; `iop-project-refresh` overwrites it. Put it in `README.md` or `TODO.md` instead.

- Theme lives in `wp-content/themes/<package.json name>/`. Never edit `dist/`, `vendor/`, or WP core; edit asset sources in `src/` (PHP templates, `lib/`, `patterns/`, `theme.json` live in the theme root). `package.json` owns theme name and version.
- A dev server is usually already running on `localhost:<port>` using `ideasonpurpose.port` in `package.json` or `port` in `ideasonpurpose.config.js` (otherwise webpack picks the first free port from `8080` up). Always ask before running `pnpm run dev`, `start`, or `stop`.
- Run WP-CLI and Composer in Docker, not on the host: `pnpm run wp-cli -- wp <command>` and `pnpm run composer:install|require|update`.
- Ask before `pnpm run pull`, `pull:*`, `db:*`, anything that overwrites local data, or creating WP users.
- Releases: `pnpm version patch|minor|major`. Never hand-edit version metadata.
- Paths are case-sensitive in deploy targets; match filename case exactly.
- Block patterns: numeric filename prefix sets inserter order; format with `pnpm exec iop-format-wp-block-pattern`.
- Format `theme.json` files with `sort-wp-json` (global CLI).
- Placeholder images: `src/images/_placeholder/<name>/*.jpg`, pale gray and neutral, safe if leaked.
- SVG: single-color via CSS `mask-image`; multi-color inline via `file_get_contents(get_theme_file_path(...))`.
- Don't add new `ideasonpurpose/wp-svg-lib` usage; leave existing usage alone.
