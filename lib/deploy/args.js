// @ts-check

import { parseArgs } from "node:util";

/**
 * @typedef {Object} DeployArgs
 * @property {string|undefined} target
 * @property {boolean} dryRun
 * @property {boolean} yes
 * @property {string[]} sites
 * @property {boolean} skipBuild
 * @property {boolean} allowDirty
 * @property {boolean} keepBuild
 * @property {boolean} failFast
 * @property {boolean} preflight
 * @property {boolean} list
 * @property {boolean} help
 */

export const USAGE = `Usage: iop-deploy <target> [options]

  -n, --dry-run         Build, then rsync --dry-run to every site (itemized changes; nothing written remotely; no purge)
  -y, --yes             Skip the typed confirmation
      --site <install>  Only this site from the target (repeatable; unknown name → error)
      --skip-build      Deploy the working tree's theme dir as-is (warns)
      --allow-dirty     Proceed with uncommitted tracked changes (still builds committed HEAD)
      --keep-build      Keep the temp build dir
      --fail-fast       Stop after the first failed site
      --no-preflight    Skip the SSH reachability check
      --list            Print config path, targets and resolved destinations; exit
  -h, --help            Show this help`;

/**
 * Parse iop-deploy argv (without the node and script entries).
 * Throws an Error with a user-facing message on bad input.
 *
 * @param {string[]} argv
 * @returns {DeployArgs}
 */
export function parseDeployArgs(argv) {
  /** @type {ReturnType<typeof parseArgs>} */
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        "dry-run": { type: "boolean", short: "n", default: false },
        yes: { type: "boolean", short: "y", default: false },
        site: { type: "string", multiple: true, default: [] },
        "skip-build": { type: "boolean", default: false },
        "allow-dirty": { type: "boolean", default: false },
        "keep-build": { type: "boolean", default: false },
        "fail-fast": { type: "boolean", default: false },
        "no-preflight": { type: "boolean", default: false },
        list: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (err) {
    throw new Error(/** @type {Error} */ (err).message);
  }

  const { values, positionals } = parsed;

  if (positionals.length > 1) {
    throw new Error(
      `Expected one target, got ${positionals.length}: ${positionals.join(" ")}`,
    );
  }

  const target = positionals[0];
  const help = Boolean(values.help);
  const list = Boolean(values.list);

  if (target === undefined && !help && !list) {
    throw new Error("Missing <target>.");
  }

  return {
    target,
    dryRun: Boolean(values["dry-run"]),
    yes: Boolean(values.yes),
    sites: /** @type {string[]} */ (values.site),
    skipBuild: Boolean(values["skip-build"]),
    allowDirty: Boolean(values["allow-dirty"]),
    keepBuild: Boolean(values["keep-build"]),
    failFast: Boolean(values["fail-fast"]),
    preflight: !values["no-preflight"],
    list,
    help,
  };
}
