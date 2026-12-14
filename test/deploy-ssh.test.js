// @ts-check

import { describe, expect, test } from "vitest";

import { DEFAULT_EXCLUDES } from "../lib/deploy/excludes.js";
import {
  preflightArgs,
  purgeArgs,
  rsyncArgs,
  shellQuote,
  siteRoot,
  sshArgs,
} from "../lib/deploy/ssh.js";

const THEME = "example-theme";
const SITE = {
  install: "examplestg",
  host: "examplestg.ssh.wpengine.net",
  user: "examplestg",
  path: `/sites/examplestg/wp-content/themes/${THEME}/`,
};
const SSH = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=15"];

describe("sshArgs", () => {
  test("defaults", () => {
    expect(sshArgs({})).toEqual(SSH);
    expect(sshArgs({ IOP_DEPLOY_SSH_KEY: "" })).toEqual(SSH);
  });

  test("uses process.env by default", () => {
    const saved = process.env.IOP_DEPLOY_SSH_KEY;
    delete process.env.IOP_DEPLOY_SSH_KEY;
    try {
      expect(sshArgs()).toEqual(SSH);
    } finally {
      if (saved !== undefined) process.env.IOP_DEPLOY_SSH_KEY = saved;
    }
  });

  test("IOP_DEPLOY_SSH_KEY adds -i and IdentitiesOnly", () => {
    expect(sshArgs({ IOP_DEPLOY_SSH_KEY: "/home/ci/.ssh/wpe" })).toEqual([
      ...SSH,
      "-i",
      "/home/ci/.ssh/wpe",
      "-o",
      "IdentitiesOnly=yes",
    ]);
  });

  test.each([
    "/home/ci/my key",
    "/home/ci/key\t",
    "/home/ci/'key'",
    '/home/ci/"key"',
    "/home/ci/k\\ey",
    "/home/ci/key\n",
  ])("rejects key path %j", (key) => {
    expect(() => sshArgs({ IOP_DEPLOY_SSH_KEY: key })).toThrow(
      "IOP_DEPLOY_SSH_KEY must be a path without whitespace, quotes or backslashes",
    );
  });
});

describe("rsyncArgs", () => {
  test("exact argv for a real run", () => {
    expect(
      rsyncArgs({
        src: "/tmp/iop-deploy-x/tree/wp-content/themes/example-theme",
        site: SITE,
        excludes: [".*", "/src/"],
        ssh: SSH,
      }),
    ).toEqual([
      "rsync",
      "-rlptz",
      "--checksum",
      "--delete",
      "--itemize-changes",
      "-e",
      "ssh -o BatchMode=yes -o ConnectTimeout=15",
      "--exclude=.*",
      "--exclude=/src/",
      "--",
      "/tmp/iop-deploy-x/tree/wp-content/themes/example-theme/",
      `examplestg@examplestg.ssh.wpengine.net:/sites/examplestg/wp-content/themes/${THEME}/`,
    ]);
  });

  test("exact argv for a dry run", () => {
    expect(
      rsyncArgs({
        src: "/t/",
        site: SITE,
        dryRun: true,
        excludes: [],
        ssh: SSH,
      }),
    ).toEqual([
      "rsync",
      "-rlptz",
      "--checksum",
      "--delete",
      "--itemize-changes",
      "--dry-run",
      "-e",
      "ssh -o BatchMode=yes -o ConnectTimeout=15",
      "--",
      "/t/",
      `examplestg@examplestg.ssh.wpengine.net:/sites/examplestg/wp-content/themes/${THEME}/`,
    ]);
  });

  test("source gets exactly one trailing slash", () => {
    for (const src of ["/t", "/t/", "/t//"]) {
      const argv = rsyncArgs({ src, site: SITE, excludes: [], ssh: SSH });
      expect(argv.at(-2)).toBe("/t/");
    }
  });

  test("default excludes come first, user excludes after, in order", () => {
    const argv = rsyncArgs({
      src: "/t",
      site: SITE,
      excludes: [...DEFAULT_EXCLUDES, "*.map", "/docs/"],
      ssh: SSH,
    });
    expect(argv.filter((a) => a.startsWith("--exclude="))).toEqual([
      "--exclude=.*",
      "--exclude=node_modules/",
      "--exclude=*.sql",
      "--exclude=/src/",
      "--exclude=/test/",
      "--exclude=/tests/",
      "--exclude=/_builds/",
      "--exclude=/coverage*",
      "--exclude=/CHANGELOG.md",
      "--exclude=/composer.lock",
      "--exclude=/package-lock.json",
      "--exclude=/docker-compose.yml",
      "--exclude=/phpunit.xml",
      "--exclude=*.map",
      "--exclude=/docs/",
    ]);
  });

  test("ssh with a key is passed as one -e string", () => {
    const ssh = sshArgs({ IOP_DEPLOY_SSH_KEY: "/k/wpe" });
    const argv = rsyncArgs({ src: "/t", site: SITE, excludes: [], ssh });
    expect(argv[argv.indexOf("-e") + 1]).toBe(
      "ssh -o BatchMode=yes -o ConnectTimeout=15 -i /k/wpe -o IdentitiesOnly=yes",
    );
  });
});

describe("remote commands", () => {
  test("siteRoot strips wp-content/themes/<theme>/", () => {
    expect(siteRoot(SITE, THEME)).toBe("/sites/examplestg/");
    expect(
      siteRoot({ ...SITE, path: `/wp-content/themes/${THEME}/` }, THEME),
    ).toBe("/");
  });

  test("siteRoot rejects a path for another theme", () => {
    expect(() => siteRoot(SITE, "other-theme")).toThrow(
      `site "examplestg" path "/sites/examplestg/wp-content/themes/${THEME}/" does not end with /wp-content/themes/other-theme/`,
    );
  });

  test("preflight argv", () => {
    expect(preflightArgs(SITE, THEME, SSH)).toEqual([
      ...SSH,
      "--",
      "examplestg@examplestg.ssh.wpengine.net",
      `test -d '/sites/examplestg/wp-content/themes/' && test ! -L '/sites/examplestg/wp-content/themes/${THEME}'`,
    ]);
  });

  test("preflight rejects a path for another theme", () => {
    expect(() => preflightArgs(SITE, "other-theme", SSH)).toThrow(
      `site "examplestg" path "/sites/examplestg/wp-content/themes/${THEME}/" does not end with /other-theme/`,
    );
  });

  test("purge argv", () => {
    expect(purgeArgs(SITE, THEME, SSH)).toEqual([
      ...SSH,
      "--",
      "examplestg@examplestg.ssh.wpengine.net",
      "cd '/sites/examplestg/' && wp --skip-plugins --skip-themes page-cache flush && wp --skip-plugins --skip-themes cdn-cache flush",
    ]);
  });

  test("remote paths are single-quoted even if validation were bypassed", () => {
    const evil = {
      ...SITE,
      path: `/sites/x$(id);a&&b 'q'/wp-content/themes/${THEME}/`,
    };
    expect(preflightArgs(evil, THEME, SSH).at(-1)).toBe(
      `test -d '/sites/x$(id);a&&b '\\''q'\\''/wp-content/themes/' && test ! -L '/sites/x$(id);a&&b '\\''q'\\''/wp-content/themes/${THEME}'`,
    );
    expect(purgeArgs(evil, THEME, SSH).at(-1)).toBe(
      "cd '/sites/x$(id);a&&b '\\''q'\\''/' && wp --skip-plugins --skip-themes page-cache flush && wp --skip-plugins --skip-themes cdn-cache flush",
    );
  });

  test("shellQuote", () => {
    expect(shellQuote("plain")).toBe("'plain'");
    expect(shellQuote("it's")).toBe("'it'\\''s'");
    expect(shellQuote("$(id); `x`")).toBe("'$(id); `x`'");
  });
});
