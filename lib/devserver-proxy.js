import { isIP } from "node:net";
import chalk from "chalk";

import { findLocalPort } from "./find-local-docker-port.js";

/**
 * Look up the local port of a Docker Compose service. If Docker or the
 * service isn't running, print a clear message and stop the dev server
 * instead of crashing with a stack trace.
 *
 * @param {string} [serviceName]
 */
async function lookupDockerPort(serviceName = "wordpress") {
  try {
    return await findLocalPort(serviceName);
  } catch (err) {
    console.log(
      chalk.red("✖"),
      chalk.bold("Proxy:"),
      `Could not find the Docker service ${chalk.cyan(serviceName)}.`,
      "Is Docker running and the project started?",
      "\n ",
      chalk.yellow("Start Docker, then run the dev server again."),
      chalk.gray(`\n  (${String(err?.message ?? err).trim()})`),
    );
    process.exit(1);
  }
}

/**
 * If config.proxy is explicitly not false, return a {proxy} object
 * otherwise return an empty object.
 *
 * @returns {Promise<{ proxy: Object[] }>}
 */
export async function devserverProxy(config) {
  let target = config.proxy;

  if (config.proxy === true) {
    const localPort = await lookupDockerPort();
    target = undefined;
    if (localPort && localPort.hostname && localPort.port) {
      target = new URL(`http://${localPort.hostname}:${localPort.port}`);
      console.log(
        chalk.cyan("↔"),
        chalk.bold("Proxy:"),
        chalk.blue.underline(target.origin),
      );
    }
  } else if (isIP(config.proxy)) {
    /**
     * Bare IP addresses
     * net.isIP() returns 4, 6 or 0(IPv4, IPv6 or not-an-IP address)
     */
    target = new URL(`http://${config.proxy}`);
  } else if (typeof config.proxy === "string") {
    /**
     * It's a string, first see if it can be made into a URL, then try it as
     * a docker container name, then fail.
     */
    try {
      target = new URL(config.proxy);
    } catch (err) {
      const localPort = await lookupDockerPort(config.proxy);
      target = undefined;
      if (localPort && localPort.hostname && localPort.port) {
        target = new URL(`http://${localPort.hostname}:${localPort.port}`);
        console.log(
          chalk.cyan("↔"),
          chalk.bold("Proxy:"),
          chalk.cyan(config.proxy),
          "→",
          chalk.blue.underline(target.origin),
        );
      }
    }
  }

  if (!target) {
    return { proxy: [] };
  }

  const proxy = [
    {
      context: [
        "**",
        "!/ws",
        "!/__webpack_dev_server__",
        "!/webpack-dev-server",
      ],
      target: target.origin,
      secure: false,
      autoRewrite: true,
      selfHandleResponse: true, // necessary to avoid res.end being called automatically
      changeOrigin: true, // needed for virtual hosted sites
      cookieDomainRewrite: "", // was `${config.host}:8080` ??
      headers: { "Accept-Encoding": "identity" },
      ws: true,
      // prevent WDS from injecting its logger (stops per-request [HPM] GET spam)
      logger: { info: () => {}, warn: () => {}, error: () => {} },

      // http-proxy-middleware v3+ event API (webpack-dev-server v6)
      on: {
        error: (err, req, res) => {
          if (err.code === "ECONNRESET") {
            console.log(chalk.yellow("Proxy: connection reset, ignoring"));
          } else {
            console.log(chalk.red("Proxy error:"), req.url, err, err.stack);
            res.writeHead(500, { "Content-Type": "text/plain" });
            res.end("Webpack DevServer Proxy Error: " + err);
          }
        },

        proxyReqWs: (proxyReq, req, socket, options, head) => {
          socket.on("error", (err) => {
            if (err.code !== "EPIPE") {
              console.error(chalk.red("WebSocket proxy error:"), err);
            }
          });
        },

        proxyRes: (proxyRes, req, res) => {
          /**
           * Update urls in files with these content-types
           */
          const contentTypes = [
            "application/atom+xml",
            "application/javascript",
            "application/json",
            "application/rdf+xml",
            "application/rss+xml",
            "application/xml",
            "multipart/form-data",
            "text/css",
            "text/html",
            "text/plain",
            "text/xml",
          ];

          let originalBody = [];

          proxyRes.on("data", (data) => originalBody.push(data));

          proxyRes.on("end", () => {
            res.statusCode = proxyRes.statusCode;
            if (proxyRes.statusMessage) {
              res.statusMessage = proxyRes.statusMessage;
            }

            Object.keys(proxyRes.headers).forEach((key) => {
              let header = proxyRes.headers[key];
              if (typeof header == "string") {
                header = header.replace(
                  new RegExp(target.host, "gi"),
                  req.headers.host,
                );
              }
              res.setHeader(String(key).trim(), header);
            });

            originalBody = Buffer.concat(originalBody);
            let newBody;

            // const type = proxyRes.headers["content-type"]?.split(";")[0].trim() ?? null;
            const type = proxyRes.headers["content-type"]?.split(";")[0].trim();

            const wpRegexp =
              /^\/wp-(?:admin|includes|content\/plugins).*(?:css|js|map)$/;
            const originRegExp = new RegExp(
              `(http:\\\\/\\\\/|http://)${target.host}`,
              "gi",
            );

            if (contentTypes.includes(type) && !wpRegexp.test(req.path)) {
              newBody = originalBody
                .toString("utf8")
                .replace(originRegExp, `$1${req.headers.host}`);
              res.setHeader("Content-Length", Buffer.byteLength(newBody));
            } else {
              newBody = originalBody;
            }

            res.end(newBody);
          });
        },
      },
    },
  ];

  return { proxy };
}
