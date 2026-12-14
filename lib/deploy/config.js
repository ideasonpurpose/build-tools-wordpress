// @ts-check

/**
 * @typedef {Object} DeploySite
 * @property {string} install - WP Engine install name
 * @property {string} host
 * @property {string} user
 * @property {string} path - Absolute remote theme path, always ending in "/"
 *
 * @typedef {Object} DeployTarget
 * @property {string} name
 * @property {boolean} confirm
 * @property {boolean} purgeCache
 * @property {DeploySite[]} sites
 *
 * @typedef {Object} DeployConfig
 * @property {Record<string, DeployTarget>} targets
 * @property {string[]} exclude - User excludes (appended to the defaults)
 * @property {string[]} composer - Composer command argv
 */

export const INSTALL_RE = /^[a-z0-9-]+$/;
export const HOST_RE = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;
export const USER_RE = /^[A-Za-z0-9._][A-Za-z0-9._-]*$/;
export const SEGMENT_RE = /^[A-Za-z0-9._~+@-]+$/;

const DEPLOY_KEYS = ["targets", "exclude", "composer"];
const TARGET_KEYS = ["sites", "confirm", "purgeCache"];
const SITE_KEYS = ["install", "host", "user", "path"];

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * @param {Record<string, unknown>} obj
 * @param {string[]} allowed
 * @param {string} where
 */
function checkKeys(obj, allowed, where) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      throw new Error(
        `${where}: unknown key "${key}" (allowed: ${allowed.join(", ")})`,
      );
    }
  }
}

/**
 * The theme folder name must be one safe path segment.
 *
 * @param {string} name
 */
export function checkThemeDirName(name) {
  if (!SEGMENT_RE.test(name) || name === "." || name === "..") {
    throw new Error(
      `Theme folder name "${name}" is not a single safe path segment (${SEGMENT_RE})`,
    );
  }
}

/**
 * Path guard. Returns the normalized path (with a trailing slash) or throws.
 *
 * @param {{ install: string, path: string }} site
 * @param {string} themeDirName
 * @returns {string}
 */
export function checkRemotePath(site, themeDirName) {
  const { install, path } = site;
  const where = `site "${install}" path "${path}"`;

  if (!path.startsWith("/")) {
    throw new Error(`${where} must be absolute`);
  }
  const trimmed = path.endsWith("/") ? path.slice(1, -1) : path.slice(1);
  const segments = trimmed.split("/");

  for (const seg of segments) {
    if (seg === "") throw new Error(`${where} has an empty segment`);
    if (seg === "." || seg === "..") {
      throw new Error(`${where} may not contain "." or ".." segments`);
    }
    if (!SEGMENT_RE.test(seg)) {
      throw new Error(`${where} has an unsafe segment "${seg}"`);
    }
  }

  const tail = segments.slice(-3).join("/");
  if (tail !== `wp-content/themes/${themeDirName}`) {
    throw new Error(
      `${where} must end with /wp-content/themes/${themeDirName}/`,
    );
  }

  if (segments[0] === "sites" && segments[1] !== install) {
    throw new Error(`${where} must start with /sites/${install}/`);
  }

  return `/${segments.join("/")}/`;
}

/**
 * @param {unknown} raw
 * @param {string} where
 * @param {string} themeDirName
 * @returns {DeploySite}
 */
function resolveSite(raw, where, themeDirName) {
  /** @type {Record<string, unknown>} */
  let obj;
  if (typeof raw === "string") {
    obj = { install: raw };
  } else if (isObject(raw) && typeof raw.install === "string") {
    obj = raw;
    checkKeys(obj, SITE_KEYS, where);
  } else {
    throw new Error(
      `${where} must be an install name or an object with a string "install"`,
    );
  }

  const install = /** @type {string} */ (obj.install);
  if (!INSTALL_RE.test(install)) {
    throw new Error(`${where}: install "${install}" must match ${INSTALL_RE}`);
  }

  for (const key of ["host", "user", "path"]) {
    if (key in obj && (typeof obj[key] !== "string" || obj[key] === "")) {
      throw new Error(`${where}.${key} must be a non-empty string`);
    }
  }

  const host = /** @type {string} */ (
    obj.host ?? `${install}.ssh.wpengine.net`
  );
  const user = /** @type {string} */ (obj.user ?? install);
  const rawPath = /** @type {string} */ (
    obj.path ?? `/sites/${install}/wp-content/themes/${themeDirName}/`
  );

  if (!HOST_RE.test(host)) {
    throw new Error(`${where}.host "${host}" must match ${HOST_RE}`);
  }
  if (!USER_RE.test(user)) {
    throw new Error(`${where}.user "${user}" must match ${USER_RE}`);
  }

  const path = checkRemotePath({ install, path: rawPath }, themeDirName);
  return { install, host, user, path };
}

/**
 * Validate the raw `ideasonpurpose` config's `deploy` block and resolve
 * every site. Throws an Error with a user-facing message on any problem.
 *
 * @param {Record<string, unknown>} raw - The full ideasonpurpose config
 * @param {{ themeDirName: string, type?: string }} opts
 * @returns {DeployConfig}
 */
export function resolveDeployConfig(raw, { themeDirName, type }) {
  if (type === "plugin") {
    throw new Error(
      'Plugins are not supported yet: iop-deploy only deploys themes (type: "plugin" found).',
    );
  }

  checkThemeDirName(themeDirName);

  const deploy = raw?.deploy;
  if (!isObject(deploy)) {
    throw new Error("deploy config is missing or is not an object");
  }
  checkKeys(deploy, DEPLOY_KEYS, "deploy");

  if (!isObject(deploy.targets) || !Object.keys(deploy.targets).length) {
    throw new Error("deploy.targets is missing or empty");
  }

  /** @type {string[]} */
  let exclude = [];
  if ("exclude" in deploy) {
    if (
      !Array.isArray(deploy.exclude) ||
      !deploy.exclude.every((e) => typeof e === "string" && e !== "")
    ) {
      throw new Error("deploy.exclude must be an array of non-empty strings");
    }
    exclude = [...deploy.exclude];
  }

  /** @type {string[]} */
  let composer = ["composer"];
  if ("composer" in deploy) {
    const c = deploy.composer;
    if (typeof c === "string") {
      composer = c.trim().split(/\s+/).filter(Boolean);
    } else if (
      Array.isArray(c) &&
      c.every((part) => typeof part === "string" && part !== "")
    ) {
      composer = [...c];
    } else {
      composer = [];
    }
    if (!composer.length) {
      throw new Error(
        "deploy.composer must be a non-empty string or an array of non-empty strings",
      );
    }
  }

  /** @type {Record<string, DeployTarget>} */
  const targets = {};

  for (const [name, target] of Object.entries(deploy.targets)) {
    const where = `deploy.targets.${name}`;
    if (!isObject(target)) {
      throw new Error(`${where} must be an object`);
    }
    checkKeys(target, TARGET_KEYS, where);

    for (const key of ["confirm", "purgeCache"]) {
      if (key in target && typeof target[key] !== "boolean") {
        throw new Error(`${where}.${key} must be a boolean`);
      }
    }

    if (!Array.isArray(target.sites) || !target.sites.length) {
      throw new Error(`${where}.sites must be a non-empty array`);
    }

    const sites = target.sites.map((site, i) =>
      resolveSite(site, `${where}.sites[${i}]`, themeDirName),
    );

    const installs = new Set();
    const destinations = new Set();
    for (const site of sites) {
      if (installs.has(site.install)) {
        throw new Error(`${where}: duplicate install "${site.install}"`);
      }
      installs.add(site.install);

      const dest = `${site.host}:${site.path}`;
      if (destinations.has(dest)) {
        throw new Error(`${where}: duplicate destination "${dest}"`);
      }
      destinations.add(dest);
    }

    targets[name] = {
      name,
      confirm: target.confirm !== false,
      purgeCache: target.purgeCache !== false,
      sites,
    };
  }

  return { targets, exclude, composer };
}

/**
 * Pick a target by name, optionally filtered to some installs.
 *
 * @param {DeployConfig} cfg
 * @param {string} name
 * @param {{ sites?: string[] }} [opts]
 * @returns {DeployTarget}
 */
export function selectTarget(cfg, name, { sites = [] } = {}) {
  const valid = Object.keys(cfg.targets);
  if (!Object.hasOwn(cfg.targets, name)) {
    throw new Error(
      `Unknown target "${name}". Valid targets: ${valid.join(", ")}`,
    );
  }
  const target = cfg.targets[name];
  if (!sites.length) return target;

  const installs = target.sites.map((s) => s.install);
  for (const site of sites) {
    if (!installs.includes(site)) {
      throw new Error(
        `Unknown site "${site}" for target "${name}". Valid sites: ${installs.join(", ")}`,
      );
    }
  }
  return {
    ...target,
    sites: target.sites.filter((s) => sites.includes(s.install)),
  };
}
