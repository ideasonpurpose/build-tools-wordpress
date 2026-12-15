#!/usr/bin/env node
// @ts-check

// Sync the built theme to each STAGE_<n>_SSH_* site in .env, then activate it. Staging only.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";

// Mirrors the ignore list in bin/zip.js, plus .git. A leading slash means top-level only.
const EXCLUDES = [
  ".git",
  "node_modules",
  "*.sql",
  "/_builds",
  "/CHANGELOG.md",
  "/composer.lock",
  "/coverage*",
  "/docker-compose.yml",
  "/package-lock.json",
  "/phpunit.xml",
  "/src",
  "/test",
  "/tests",
];

/**
 * Parsing matches pull.sh in docker-wordpress-dev. Individual values override LOGIN.
 * @param {NodeJS.ProcessEnv} env
 * @param {string} n
 */
export function parseTarget(env, n) {
  const get = (/** @type {string} */ key) => env[`STAGE_${n}_SSH_${key}`];
  const login = (get("LOGIN") ?? "").match(
    /([^ @]+)@([^ ]+)( +-p +([0-9]+))?$/,
  );
  const user = get("USER") || login?.[1] || "";
  return {
    n,
    user,
    host: get("HOST") || login?.[2] || "",
    port: get("PORT") || login?.[4] || "22",
    contentDir: (
      get("WP_CONTENT_DIR") || `sites/${user}/wp-content`
    ).replace(/\/+$/, ""),
    key: (get("KEY_PATH") || env.SSH_KEY_PATH || "").replace(
      /^~(?=\/|$)/,
      homedir(),
    ),
  };
}

/**
 * Find every stage with a LOGIN or HOST, in numeric order.
 * @param {NodeJS.ProcessEnv} env
 */
export function findTargets(env) {
  const stages = Object.keys(env).flatMap(
    (key) => key.match(/^STAGE_(\d+)_/)?.[1] ?? [],
  );
  return [...new Set(stages)]
    .sort((a, b) => Number(a) - Number(b))
    .filter((n) => env[`STAGE_${n}_SSH_LOGIN`] || env[`STAGE_${n}_SSH_HOST`])
    .map((n) => parseTarget(env, n));
}

/** @param {string} str */
export const shellQuote = (str) => `'${str.replaceAll("'", `'\\''`)}'`;

/**
 * @param {string} cmd
 * @param {string[]} args
 */
function run(cmd, args) {
  // stdout is hidden, errors show
  const { error, status } = spawnSync(cmd, args, {
    stdio: ["inherit", "ignore", "inherit"],
  });
  if (error) console.error(error.message);
  return status === 0;
}

/**
 * @param {ReturnType<typeof parseTarget>} target
 * @param {string} slug
 * @param {string} themeDir
 */
function push({ n, user, host, port, contentDir, key }, slug, themeDir) {
  if (!user || !host) {
    console.error(`❌ Stage ${n}: missing SSH user or host`);
    return false;
  }
  const remote = `${user}@${host}`;
  const keyOpts = key ? ["-o", "IdentitiesOnly=yes"] : [];
  const rsyncKey = key ? ["-i", `"${key}"`] : [];
  const sshKey = key ? ["-i", key] : [];
  const wpRoot = posix.dirname(contentDir);

  const ok =
    run("rsync", [
      "-a",
      "-z",
      "--delete",
      ...EXCLUDES.map((pattern) => `--exclude=${pattern}`),
      "-e",
      ["ssh", "-p", port, ...rsyncKey, ...keyOpts].join(" "),
      `${themeDir}/`,
      `${remote}:${contentDir}/themes/${slug}/`,
    ]) &&
    run("ssh", [
      "-p",
      port,
      ...sshKey,
      ...keyOpts,
      remote,
      `cd ${shellQuote(wpRoot)} && wp theme activate ${shellQuote(slug)}`,
    ]);

  if (ok) console.log(`✅ Stage ${n}: pushed ${slug} to ${remote}`);
  else console.error(`❌ Stage ${n}: push to ${remote} failed`);
  return ok;
}

function main() {
  // Variables already in the environment win over .env
  if (existsSync(".env")) process.loadEnvFile(".env");

  const slug = JSON.parse(readFileSync("package.json", "utf8")).name ?? "";
  if (!slug || slug.includes("/") || slug.startsWith(".")) {
    console.error(`❌ Invalid theme name in package.json: "${slug}"`);
    return 1;
  }
  const themeDir = `wp-content/themes/${slug}`;
  if (!existsSync(themeDir)) {
    console.error(`❌ Theme directory not found: ${themeDir}`);
    return 1;
  }

  const targets = findTargets(process.env);
  if (!targets.length) {
    console.error("❌ No staging sites configured. Set STAGE_1_SSH_LOGIN in .env");
    return 1;
  }
  // Push to every target, even if one fails
  const results = targets.map((target) => push(target, slug, themeDir));
  return results.every(Boolean) ? 0 : 1;
}

// Only run when called directly. realpath because package managers symlink bins.
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  process.exitCode = main();
}
