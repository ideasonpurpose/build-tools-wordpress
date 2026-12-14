// @ts-check

/**
 * Default rsync excludes, relative to the theme dir.
 *
 * Entries with a leading "/" are anchored to the theme root, matching
 * the root-level globs in bin/zip.js. Excluded remote files are also
 * protected from rsync --delete.
 *
 * TODO: share this list with bin/zip.js in a follow-up.
 */
export const DEFAULT_EXCLUDES = Object.freeze([
  // Any depth
  ".*",
  "node_modules/",
  "*.sql",
  // Theme root only
  "/src/",
  "/test/",
  "/tests/",
  "/_builds/",
  "/coverage*",
  "/CHANGELOG.md",
  "/composer.lock",
  "/package-lock.json",
  "/docker-compose.yml",
  "/phpunit.xml",
]);
