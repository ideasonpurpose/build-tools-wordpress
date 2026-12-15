//@ts-check

import { homedir } from "node:os";
import { expect, test } from "vitest";

import { findTargets, parseTarget, shellQuote } from "../bin/push-stage.js";

test.each([
  ["user@host", "user", "host", "22"],
  ["user@host -p 2222", "user", "host", "2222"],
  ["ssh user@1.2.3.4 -p 54321", "user", "1.2.3.4", "54321"],
])("parses login %s", (login, user, host, port) => {
  expect(parseTarget({ STAGE_1_SSH_LOGIN: login }, "1")).toEqual({
    n: "1",
    user,
    host,
    port,
    contentDir: `sites/${user}/wp-content`,
    key: "",
  });
});

test("individual values override the login", () => {
  const env = {
    SSH_KEY_PATH: "/shared",
    STAGE_2_SSH_LOGIN: "user@host -p 2222",
    STAGE_2_SSH_USER: "other",
    STAGE_2_SSH_HOST: "example.com",
    STAGE_2_SSH_PORT: "23",
    STAGE_2_SSH_WP_CONTENT_DIR: "/www/wp-content/",
    STAGE_2_SSH_KEY_PATH: "~/.ssh/key",
  };
  expect(parseTarget(env, "2")).toEqual({
    n: "2",
    user: "other",
    host: "example.com",
    port: "23",
    contentDir: "/www/wp-content",
    key: `${homedir()}/.ssh/key`,
  });
});

test("falls back to SSH_KEY_PATH", () => {
  const env = { SSH_KEY_PATH: "/shared", STAGE_1_SSH_KEY_PATH: "" };
  expect(parseTarget(env, "1").key).toBe("/shared");
});

test("finds configured stages in numeric order and skips the rest", () => {
  const env = {
    STAGE_10_SSH_LOGIN: "ten@host",
    STAGE_2_SSH_HOST: "host",
    STAGE_1_SSH_LOGIN: "",
    STAGE_3_SSH_USER: "no-host",
    SSH_LOGIN: "pull@host",
  };
  expect(findTargets(env).map(({ n }) => n)).toEqual(["2", "10"]);
  expect(findTargets({})).toEqual([]);
});

test("quotes for the remote shell", () => {
  expect(shellQuote("it's")).toBe("'it'\\''s'");
});
