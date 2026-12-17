# IOP WordPress site

Synced from `@ideasonpurpose/build-tools-wordpress` (`boilerplate/AGENTS.md`). Don't edit in host repos — `iop-project-refresh` overwrites this file.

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
- Theme asset handles from `wp-theme-init` use `get_stylesheet()` (which includes the version suffix on staging/prod), not `ThemeInit::themeName()`. Never hardcode `'<theme>-main'` in `wp_enqueue_style`, `wp_dequeue_style`, or `wp_add_inline_style`; build it from `get_stylesheet()`.
- Use US English spelling (e.g. `color`, `behavior`, `center`, `organize`) in code, comments, docs, commit messages, and GitHub issues and PRs.

## Project context: README.md and TODO.md

Project knowledge lives in three top-level markdown files in the repository root: `AGENTS.md` (this file: shared platform rules), `README.md` (project facts) and `TODO.md` (current work). They sit outside the theme folder, so they never ship in the theme build.

- At the start of work, read `README.md`, then `TODO.md` (if present). If `TODO.md` is missing and there is ongoing or multi-step work, create it; if `README.md` is missing, create it when you first record project-level facts that would otherwise be lost.
- Keeping both files current is part of every task, not a follow-up: edit them in the same change as the work that makes them stale, and don't finish with either file still describing the old state. Before finishing, re-read both against what changed; if nothing became stale, no edit is needed — don't churn them.
- `README.md` holds durable project-level facts: environments and URLs, hosting and deploy targets, data model and required plugins, where source material lives, how to build and run the project, and key decisions and constraints. Update it whenever those facts change or a decision settles. Keep transient task state, session notes, and history out of it.
- `TODO.md` holds current state passed between agents and sessions: work in progress, next steps, blockers and open questions, and steps done locally that must be repeated on other environments (staging, production). Update it as work progresses — add items as they emerge, and remove them when finished so it stays current state rather than a changelog (git history records what was done). If work stops mid-task, leave it saying exactly what is done, what remains, and the next step.
- `TODO.md` also tracks work a person must do, such as content edits on production, client approvals, or manual steps in the WordPress admin. Mark these items `(human)` at the start of the line. Agents must never remove, check off, or rewrite a `(human)` item, even when the related code work is finished or the item looks done. Only a person clears it. If your work affects one, add a note under it without changing the item.
- Keep `TODO.md` merge-friendly: one short line per item, grouped under a `##` heading per workstream or branch. Edit only your own workstream's section, add new items at the end of it, and don't reorder, reflow or reformat other sections. When a workstream merges, delete its section, but first move anything still open (such as steps to repeat on staging or production) under a `## Shared` heading. On a conflict in `TODO.md`, keep both sides' items and drop any that are finished.
- When unsure where something belongs: a settled fact or decision goes in `README.md`; unfinished or next work goes in `TODO.md`.
- Include `README.md`/`TODO.md` edits with the related work (same commit or PR) so other machines and agents see the current state. Never put credentials, SSH keys, or `.env` values in either file.
- Never put project-specific info in this file; `iop-project-refresh` overwrites it. Put it in `README.md` or `TODO.md` instead.
