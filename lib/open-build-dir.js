// @ts-check

import open from "open";

/**
 * Reveal the build directory in the system file manager.
 * Skipped in CI, where there is no desktop to open it on.
 *
 * @param {string} dir
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {Promise<boolean>} true if open() was called
 */
export async function openBuildDir(dir, env = process.env) {
  if (env.CI) return false;
  await open(dir);
  return true;
}
