// @ts-check

import { describe, expect, test } from "vitest";

import {
  checkRemotePath,
  checkThemeDirName,
  resolveDeployConfig,
  selectTarget,
} from "../lib/deploy/config.js";

const THEME = "example-theme";
const opts = { themeDirName: THEME };

/**
 * @param {Record<string, unknown>} deploy
 */
const resolve = (deploy) => resolveDeployConfig({ deploy }, opts);

/** @param {string} install */
const defaultSite = (install) => ({
  install,
  host: `${install}.ssh.wpengine.net`,
  user: install,
  path: `/sites/${install}/wp-content/themes/${THEME}/`,
});

const BASE = {
  targets: {
    staging: { sites: ["examplestg", "examplejpstg"], confirm: false },
    production: { sites: ["exampleprd"] },
  },
};

describe("resolveDeployConfig", () => {
  test("resolves string sites with defaults", () => {
    expect(resolve(BASE)).toEqual({
      targets: {
        staging: {
          name: "staging",
          confirm: false,
          purgeCache: true,
          sites: [defaultSite("examplestg"), defaultSite("examplejpstg")],
        },
        production: {
          name: "production",
          confirm: true,
          purgeCache: true,
          sites: [defaultSite("exampleprd")],
        },
      },
      exclude: [],
      composer: ["composer"],
    });
  });

  test("ignores non-deploy keys of the full config", () => {
    const cfg = resolveDeployConfig(
      { src: "/x/src", dist: "/x/dist", deploy: BASE },
      opts,
    );
    expect(Object.keys(cfg.targets)).toEqual(["staging", "production"]);
  });

  test("object sites: defaults and explicit values", () => {
    const cfg = resolve({
      targets: {
        staging: {
          sites: [
            { install: "examplestg" },
            {
              install: "examplejpstg",
              host: "alt.example.net",
              user: "deploy_user",
              path: `/srv/www/wp-content/themes/${THEME}`,
            },
          ],
        },
      },
    });
    expect(cfg.targets.staging.sites).toEqual([
      defaultSite("examplestg"),
      {
        install: "examplejpstg",
        host: "alt.example.net",
        user: "deploy_user",
        path: `/srv/www/wp-content/themes/${THEME}/`,
      },
    ]);
  });

  test("confirm and purgeCache can be opted out", () => {
    const cfg = resolve({
      targets: { staging: { sites: ["examplestg"], purgeCache: false } },
    });
    expect(cfg.targets.staging.confirm).toBe(true);
    expect(cfg.targets.staging.purgeCache).toBe(false);
  });

  test("exclude and composer string/array", () => {
    expect(
      resolve({
        ...BASE,
        exclude: ["*.map"],
        composer: "  php  composer.phar ",
      }),
    ).toMatchObject({ exclude: ["*.map"], composer: ["php", "composer.phar"] });
    expect(
      resolve({ ...BASE, composer: ["docker", "compose", "run", "composer"] })
        .composer,
    ).toEqual(["docker", "compose", "run", "composer"]);
  });

  test("plugin type is rejected before anything else", () => {
    expect(() =>
      resolveDeployConfig({}, { themeDirName: "..", type: "plugin" }),
    ).toThrow(
      'Plugins are not supported yet: iop-deploy only deploys themes (type: "plugin" found).',
    );
  });

  test.each([".", "..", "a/b", "my theme", "$(id)", "a;b", ""])(
    "unsafe theme folder name %j",
    (name) => {
      expect(() =>
        resolveDeployConfig({ deploy: BASE }, { themeDirName: name }),
      ).toThrow(
        `Theme folder name "${name}" is not a single safe path segment`,
      );
    },
  );

  test("checkThemeDirName accepts a safe name", () => {
    expect(() => checkThemeDirName("example-theme_2.0")).not.toThrow();
  });

  test.each([
    [undefined, "deploy config is missing or is not an object"],
    ["staging", "deploy config is missing or is not an object"],
    [[], "deploy config is missing or is not an object"],
    [{}, "deploy.targets is missing or empty"],
    [{ targets: {} }, "deploy.targets is missing or empty"],
    [{ targets: [] }, "deploy.targets is missing or empty"],
  ])("deploy block %j", (deploy, message) => {
    expect(() => resolveDeployConfig({ deploy }, opts)).toThrow(message);
  });

  test("missing raw config", () => {
    // @ts-expect-error testing bad input
    expect(() => resolveDeployConfig(undefined, opts)).toThrow(
      "deploy config is missing or is not an object",
    );
  });

  test.each([
    [
      { ...BASE, exclud: [] },
      'deploy: unknown key "exclud" (allowed: targets, exclude, composer)',
    ],
    [
      { targets: { staging: { sites: ["examplestg"], confirmm: false } } },
      'deploy.targets.staging: unknown key "confirmm" (allowed: sites, confirm, purgeCache)',
    ],
    [
      {
        targets: { staging: { sites: [{ install: "examplestg", hots: "x" }] } },
      },
      'deploy.targets.staging.sites[0]: unknown key "hots" (allowed: install, host, user, path)',
    ],
  ])("unknown keys fail at every level", (deploy, message) => {
    expect(() => resolve(deploy)).toThrow(message);
  });

  test.each([
    [
      { targets: { staging: "examplestg" } },
      "deploy.targets.staging must be an object",
    ],
    [
      { targets: { staging: {} } },
      "deploy.targets.staging.sites must be a non-empty array",
    ],
    [
      { targets: { staging: { sites: [] } } },
      "deploy.targets.staging.sites must be a non-empty array",
    ],
    [
      { targets: { staging: { sites: "examplestg" } } },
      "deploy.targets.staging.sites must be a non-empty array",
    ],
    [
      { targets: { staging: { sites: [42] } } },
      'deploy.targets.staging.sites[0] must be an install name or an object with a string "install"',
    ],
    [
      { targets: { staging: { sites: [{ install: 42 }] } } },
      'deploy.targets.staging.sites[0] must be an install name or an object with a string "install"',
    ],
    [
      { targets: { staging: { sites: ["examplestg"], confirm: "no" } } },
      "deploy.targets.staging.confirm must be a boolean",
    ],
    [
      { targets: { staging: { sites: ["examplestg"], purgeCache: 0 } } },
      "deploy.targets.staging.purgeCache must be a boolean",
    ],
    [
      { ...BASE, exclude: "*.map" },
      "deploy.exclude must be an array of non-empty strings",
    ],
    [
      { ...BASE, exclude: ["*.map", 1] },
      "deploy.exclude must be an array of non-empty strings",
    ],
    [
      { ...BASE, exclude: [""] },
      "deploy.exclude must be an array of non-empty strings",
    ],
    [
      { ...BASE, composer: "   " },
      "deploy.composer must be a non-empty string or an array of non-empty strings",
    ],
    [
      { ...BASE, composer: [] },
      "deploy.composer must be a non-empty string or an array of non-empty strings",
    ],
    [
      { ...BASE, composer: ["composer", ""] },
      "deploy.composer must be a non-empty string or an array of non-empty strings",
    ],
    [
      { ...BASE, composer: 1 },
      "deploy.composer must be a non-empty string or an array of non-empty strings",
    ],
  ])("type error %#", (deploy, message) => {
    expect(() => resolve(deploy)).toThrow(message);
  });

  test("an install with a leading dash is caught by the default host/user rules", () => {
    expect(() => resolve({ targets: { staging: { sites: ["-x"] } } })).toThrow(
      'deploy.targets.staging.sites[0].host "-x.ssh.wpengine.net" must match',
    );
    expect(() =>
      resolve({
        targets: {
          staging: { sites: [{ install: "-x", host: "example.net" }] },
        },
      }),
    ).toThrow('deploy.targets.staging.sites[0].user "-x" must match');
  });

  test.each(["", "Example", "example_stg", "example stg", "$(id)"])(
    "bad install name %j",
    (install) => {
      expect(() =>
        resolve({ targets: { staging: { sites: [install] } } }),
      ).toThrow(
        `deploy.targets.staging.sites[0]: install "${install}" must match /^[a-z0-9-]+$/`,
      );
    },
  );

  test.each(["host", "user", "path"])("empty or non-string %s", (key) => {
    for (const value of ["", 7]) {
      expect(() =>
        resolve({
          targets: {
            staging: { sites: [{ install: "examplestg", [key]: value }] },
          },
        }),
      ).toThrow(
        `deploy.targets.staging.sites[0].${key} must be a non-empty string`,
      );
    }
  });

  test.each([
    "-oProxyCommand=x",
    "example.net-",
    "a b.net",
    "$(id).net",
    "a;b",
    "x.net&&id",
    "'x.net'",
  ])("bad host %j", (host) => {
    expect(() =>
      resolve({
        targets: { staging: { sites: [{ install: "examplestg", host }] } },
      }),
    ).toThrow(
      `deploy.targets.staging.sites[0].host "${host}" must match /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/`,
    );
  });

  test.each(["-oProxyCommand=x", "a b", "$(id)", "u;id", "u&&id", '"u"'])(
    "bad user %j",
    (user) => {
      expect(() =>
        resolve({
          targets: { staging: { sites: [{ install: "examplestg", user }] } },
        }),
      ).toThrow(
        `deploy.targets.staging.sites[0].user "${user}" must match /^[A-Za-z0-9._][A-Za-z0-9._-]*$/`,
      );
    },
  );

  test("duplicate install in a target", () => {
    expect(() =>
      resolve({
        targets: {
          staging: {
            sites: [
              "examplestg",
              { install: "examplestg", host: "other.example.net" },
            ],
          },
        },
      }),
    ).toThrow('deploy.targets.staging: duplicate install "examplestg"');
  });

  test("duplicate host + path in a target", () => {
    expect(() =>
      resolve({
        targets: {
          staging: {
            sites: [
              {
                install: "examplestg",
                host: "shared.example.net",
                path: `/srv/wp-content/themes/${THEME}/`,
              },
              {
                install: "examplejpstg",
                host: "shared.example.net",
                path: `/srv/wp-content/themes/${THEME}`,
              },
            ],
          },
        },
      }),
    ).toThrow(
      `deploy.targets.staging: duplicate destination "shared.example.net:/srv/wp-content/themes/${THEME}/"`,
    );
  });

  test("the same install may appear in different targets", () => {
    const cfg = resolve({
      targets: { a: { sites: ["examplestg"] }, b: { sites: ["examplestg"] } },
    });
    expect(cfg.targets.b.sites).toEqual([defaultSite("examplestg")]);
  });

  test("path guard runs on explicit paths", () => {
    expect(() =>
      resolve({
        targets: {
          staging: {
            sites: [
              {
                install: "examplestg",
                path: "/sites/examplestg/wp-content/uploads/",
              },
            ],
          },
        },
      }),
    ).toThrow(
      `site "examplestg" path "/sites/examplestg/wp-content/uploads/" must end with /wp-content/themes/${THEME}/`,
    );
  });
});

describe("checkRemotePath", () => {
  const site = (path) => ({ install: "examplestg", path });
  const where = (path) => `site "examplestg" path "${path}"`;

  test.each([
    [
      `/sites/examplestg/wp-content/themes/${THEME}/`,
      `/sites/examplestg/wp-content/themes/${THEME}/`,
    ],
    [
      `/sites/examplestg/wp-content/themes/${THEME}`,
      `/sites/examplestg/wp-content/themes/${THEME}/`,
    ],
    [
      `/home/u_1/site~2/wp-content/themes/${THEME}/`,
      `/home/u_1/site~2/wp-content/themes/${THEME}/`,
    ],
    [`/wp-content/themes/${THEME}/`, `/wp-content/themes/${THEME}/`],
  ])("valid %s", (path, expected) => {
    expect(checkRemotePath(site(path), THEME)).toBe(expected);
  });

  test.each([
    [`sites/examplestg/wp-content/themes/${THEME}/`, "must be absolute"],
    ["/", "has an empty segment"],
    [`/sites//examplestg/wp-content/themes/${THEME}/`, "has an empty segment"],
    [`/sites/examplestg/wp-content/themes/${THEME}//`, "has an empty segment"],
    [
      `/sites/examplestg/../wp-content/themes/${THEME}/`,
      'may not contain "." or ".." segments',
    ],
    [
      `/sites/examplestg/./wp-content/themes/${THEME}/`,
      'may not contain "." or ".." segments',
    ],
    [
      `/sites/examplestg/wp-content/themes/${THEME}/..`,
      'may not contain "." or ".." segments',
    ],
    [`/sites/a b/wp-content/themes/${THEME}/`, 'has an unsafe segment "a b"'],
    [
      `/sites/$(id)/wp-content/themes/${THEME}/`,
      'has an unsafe segment "$(id)"',
    ],
    [`/sites/a;b/wp-content/themes/${THEME}/`, 'has an unsafe segment "a;b"'],
    [`/sites/a&&b/wp-content/themes/${THEME}/`, 'has an unsafe segment "a&&b"'],
    [`/sites/'a'/wp-content/themes/${THEME}/`, `has an unsafe segment "'a'"`],
    [`/sites/a\\b/wp-content/themes/${THEME}/`, 'has an unsafe segment "a\\b"'],
    [
      "/sites/examplestg/wp-content/plugins/example-theme/",
      `must end with /wp-content/themes/${THEME}/`,
    ],
    [
      "/sites/examplestg/wp-content/themes/other-theme/",
      `must end with /wp-content/themes/${THEME}/`,
    ],
    [
      "/sites/examplestg/wp-content/themes/",
      `must end with /wp-content/themes/${THEME}/`,
    ],
    [
      `/sites/exampleprd/wp-content/themes/${THEME}/`,
      "must start with /sites/examplestg/",
    ],
    [
      `/sites/wp-content/themes/${THEME}/`,
      "must start with /sites/examplestg/",
    ],
  ])("rejects %s", (path, message) => {
    expect(() => checkRemotePath(site(path), THEME)).toThrow(
      `${where(path)} ${message}`,
    );
  });
});

describe("selectTarget", () => {
  const cfg = resolve(BASE);

  test("returns the whole target", () => {
    expect(selectTarget(cfg, "staging")).toBe(cfg.targets.staging);
    expect(selectTarget(cfg, "staging", { sites: [] })).toBe(
      cfg.targets.staging,
    );
  });

  test("unknown target lists the valid ones", () => {
    expect(() => selectTarget(cfg, "prod")).toThrow(
      'Unknown target "prod". Valid targets: staging, production',
    );
    expect(() => selectTarget(cfg, "__proto__")).toThrow(
      'Unknown target "__proto__". Valid targets: staging, production',
    );
  });

  test("--site filter keeps config order", () => {
    expect(
      selectTarget(cfg, "staging", { sites: ["examplejpstg", "examplestg"] }),
    ).toEqual({
      ...cfg.targets.staging,
      sites: [defaultSite("examplestg"), defaultSite("examplejpstg")],
    });
    expect(
      selectTarget(cfg, "staging", { sites: ["examplejpstg"] }).sites,
    ).toEqual([defaultSite("examplejpstg")]);
  });

  test("unknown --site lists the valid ones", () => {
    expect(() =>
      selectTarget(cfg, "staging", { sites: ["exampleprd"] }),
    ).toThrow(
      'Unknown site "exampleprd" for target "staging". Valid sites: examplestg, examplejpstg',
    );
  });
});
