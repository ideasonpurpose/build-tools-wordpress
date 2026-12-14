// @ts-check

/**
 * @typedef {import("./config.js").DeploySite} DeploySite
 */

/**
 * Single-quote a value for a POSIX remote shell.
 *
 * @param {string} value
 * @returns {string}
 */
export function shellQuote(value) {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

/**
 * The ssh argv shared by preflight, rsync (-e) and purge.
 *
 * @param {Record<string, string|undefined>} [env]
 * @returns {string[]}
 */
export function sshArgs(env = process.env) {
  const args = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15"];
  const key = env.IOP_DEPLOY_SSH_KEY;
  if (key) {
    if (/[\s'"\\]/.test(key)) {
      throw new Error(
        "IOP_DEPLOY_SSH_KEY must be a path without whitespace, quotes or backslashes",
      );
    }
    args.push("-i", key, "-o", "IdentitiesOnly=yes");
  }
  return args;
}

/**
 * Remote theme path's parent, plus the theme path without a trailing slash.
 *
 * @param {DeploySite} site
 * @param {string} themeDirName
 */
function splitThemePath(site, themeDirName) {
  const suffix = `/${themeDirName}/`;
  if (!site.path.endsWith(suffix)) {
    throw new Error(
      `site "${site.install}" path "${site.path}" does not end with ${suffix}`,
    );
  }
  const themePath = site.path.slice(0, -1);
  const parent = site.path.slice(0, -suffix.length + 1);
  return { themePath, parent };
}

/**
 * The WordPress root for a site: its theme path with
 * `wp-content/themes/<theme>/` removed.
 *
 * @param {DeploySite} site
 * @param {string} themeDirName
 * @returns {string}
 */
export function siteRoot(site, themeDirName) {
  const suffix = `wp-content/themes/${themeDirName}/`;
  if (!site.path.endsWith(`/${suffix}`)) {
    throw new Error(
      `site "${site.install}" path "${site.path}" does not end with /${suffix}`,
    );
  }
  return site.path.slice(0, -suffix.length);
}

/**
 * @param {DeploySite} site
 */
const destination = (site) => `${site.user}@${site.host}`;

/**
 * @param {{ src: string, site: DeploySite, dryRun?: boolean, excludes: readonly string[], ssh: string[] }} opts
 * @returns {string[]}
 */
export function rsyncArgs({ src, site, dryRun = false, excludes, ssh }) {
  return [
    "rsync",
    "-rlptz",
    "--checksum",
    "--delete",
    "--itemize-changes",
    ...(dryRun ? ["--dry-run"] : []),
    "-e",
    ssh.join(" "),
    ...excludes.map((e) => `--exclude=${e}`),
    "--",
    `${src.replace(/\/+$/, "")}/`,
    `${destination(site)}:${site.path}`,
  ];
}

/**
 * ssh argv that checks the theme's parent dir exists and the theme
 * path is not a symlink.
 *
 * @param {DeploySite} site
 * @param {string} themeDirName
 * @param {string[]} ssh
 * @returns {string[]}
 */
export function preflightArgs(site, themeDirName, ssh) {
  const { themePath, parent } = splitThemePath(site, themeDirName);
  return [
    ...ssh,
    "--",
    destination(site),
    `test -d ${shellQuote(parent)} && test ! -L ${shellQuote(themePath)}`,
  ];
}

/**
 * ssh argv that flushes WP Engine's page and CDN caches.
 *
 * @param {DeploySite} site
 * @param {string} themeDirName
 * @param {string[]} ssh
 * @returns {string[]}
 */
export function purgeArgs(site, themeDirName, ssh) {
  const root = siteRoot(site, themeDirName);
  const wp = "wp --skip-plugins --skip-themes";
  return [
    ...ssh,
    "--",
    destination(site),
    `cd ${shellQuote(root)} && ${wp} page-cache flush && ${wp} cdn-cache flush`,
  ];
}
