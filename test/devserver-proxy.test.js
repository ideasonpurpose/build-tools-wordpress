//@ts-check

import { EventEmitter } from "events";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { devserverProxy } from "../lib/devserver-proxy.js";
import { findLocalPort } from "../lib/find-local-docker-port.js";

const expectedPort = 56789;
const expectedHostName = "stella.dog";
const expectedTarget = `http://${expectedHostName}:${expectedPort}`;

vi.mock("../lib/find-local-docker-port.js");

/** @type {Promise<{port:number,hostname:string}>} */
let localPort;

beforeEach(() => {
  localPort = new Promise((resolve) => {
    resolve({
      port: expectedPort,
      hostname: expectedHostName,
    });
  });
  vi.mocked(findLocalPort).mockReturnValue(localPort);
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("Test proxy settings", async () => {
  const proxy = true;
  const actual = (await devserverProxy({ proxy })).proxy[0];
  expect(actual).toHaveProperty("target");
  expect(actual.context).toContain("**");
});

test("proxy is bare IP address", async () => {
  const proxy = "4.3.2.1";
  const actual = (await devserverProxy({ proxy })).proxy[0];
  expect(actual).toHaveProperty("target", "http://4.3.2.1");
});

test("proxy is a url", async () => {
  const proxy = "https://example.com";
  const actual = (await devserverProxy({ proxy })).proxy[0];
  expect(actual).toHaveProperty("target", proxy);
});

test("proxy is a plain string", async () => {
  const proxy = "sandwich";
  const actual = (await devserverProxy({ proxy })).proxy[0];
  expect(actual).toHaveProperty("target", expectedTarget);
  expect(findLocalPort).toHaveBeenCalledWith(proxy);
});

test("plain string proxy with no local port", async () => {
  vi.mocked(findLocalPort).mockReturnValue(Promise.resolve(null));
  const result = await devserverProxy({ proxy: "sandwich" });
  expect(result).toStrictEqual({ proxy: [] });
});

test("Proxy boolean true", async () => {
  vi.mocked(findLocalPort).mockReturnValue(localPort);
  const proxy = true;
  const actual = (await devserverProxy({ proxy })).proxy[0];
  expect(actual).toHaveProperty("target", expectedTarget);
});

test("Proxy boolean true with no local port", async () => {
  vi.mocked(findLocalPort).mockReturnValue(Promise.resolve(null));
  const result = await devserverProxy({ proxy: true });
  expect(result).toStrictEqual({ proxy: [] });
});

test("Docker not running: clear message, then stop", async () => {
  const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  const exitSpy = vi.spyOn(process, "exit").mockImplementation(() => {
    throw new Error("process.exit");
  });
  vi.mocked(findLocalPort).mockRejectedValue(
    new Error("Command failed: docker compose port wordpress 80"),
  );

  await expect(devserverProxy({ proxy: true })).rejects.toThrow("process.exit");
  await expect(devserverProxy({ proxy: "sandwich" })).rejects.toThrow(
    "process.exit",
  );
  expect(exitSpy).toHaveBeenCalledWith(1);

  const output = logSpy.mock.calls.flat().join(" ");
  expect(output).toContain("Is Docker running");
  expect(output).toContain("sandwich");
});

test("Proxy boolean false", async () => {
  const proxy = false;
  expect(await devserverProxy({ proxy })).toStrictEqual({ proxy: [] });
});

test("test the returned proxy on.error handler", async () => {
  const logSpy = vi.spyOn(console, "log");
  const actual = await devserverProxy({ proxy: true });

  const err = { code: "ECONNRESET" };

  actual.proxy[0].on.error(err, "req", "res");
  expect(logSpy).toHaveBeenLastCalledWith(
    expect.stringContaining("connection reset"),
  );

  err.code = "Unknown Error Code";
  err.stack = "STACK";

  const req = { url: "url" };
  const res = { writeHead: vi.fn(), end: vi.fn() };

  actual.proxy[0].on.error(err, req, res);

  expect(logSpy).toHaveBeenLastCalledWith(
    expect.stringContaining("Proxy error"),
    req.url,
    expect.any(Object),
    err.stack,
  );

  expect(res.writeHead).toHaveBeenCalledWith(500, {
    "Content-Type": "text/plain",
  });
  expect(res.end).toHaveBeenCalledWith(
    expect.stringContaining("Webpack DevServer Proxy Error: "),
  );
});

test("on.proxyRes Handler", async () => {
  const config = { proxy: "http://localhost:3000" };
  const result = await devserverProxy(config);
  const onProxyRes = result.proxy[0].on.proxyRes;

  const mockProxyRes = new EventEmitter();
  mockProxyRes.statusCode = 200;
  mockProxyRes.statusMessage = "OK";
  mockProxyRes.headers = {
    "content-type": "text/css",
  };
  const mockReq = {
    headers: { host: "example.com" },
    path: "/style.css",
  };

  const mockRes = {
    statusCode: 0,
    setHeader: vi.fn(),
    end: vi.fn(),
  };

  onProxyRes(mockProxyRes, mockReq, mockRes);

  const bodySrc = "body { color: red; }";
  const originalBody = Buffer.from(bodySrc);
  mockProxyRes.emit("data", originalBody);
  mockProxyRes.emit("end");

  // Assert
  expect(mockRes.statusCode).toBe(200);
  expect(mockRes.end).toHaveBeenCalledWith(bodySrc);
  expect(mockRes.setHeader).toHaveBeenCalledWith(
    "content-type",
    expect.anything(),
  );
});

test("on.proxyRes Handler rewrites sitemap xml hosts", async () => {
  const config = { proxy: "http://localhost:3000" };
  const result = await devserverProxy(config);
  const onProxyRes = result.proxy[0].on.proxyRes;

  const mockProxyRes = new EventEmitter();
  mockProxyRes.statusCode = 200;
  mockProxyRes.headers = {
    "content-type": "application/xml; charset=UTF-8",
  };
  const mockReq = {
    headers: { host: "example.com" },
    path: "/wp-sitemap.xml",
  };

  const mockRes = {
    statusCode: 0,
    setHeader: vi.fn(),
    end: vi.fn(),
  };

  onProxyRes(mockProxyRes, mockReq, mockRes);

  mockProxyRes.emit(
    "data",
    Buffer.from("<loc>http://localhost:3000/page</loc>"),
  );
  mockProxyRes.emit("end");

  expect(mockRes.end).toHaveBeenCalledWith(
    "<loc>http://example.com/page</loc>",
  );
});

test("on.proxyRes Handler passthrough", async () => {
  const config = { proxy: "http://localhost:3000" };
  const result = await devserverProxy(config);
  const onProxyRes = result.proxy[0].on.proxyRes;

  const mockProxyRes = new EventEmitter();
  mockProxyRes.statusCode = 200;
  mockProxyRes.headers = {
    "content-type": "nope/nope",
    "x-num": 42,
  };
  const mockReq = {
    headers: { host: "example.com" },
    path: "/style.css",
  };

  const mockRes = {
    statusCode: 0,
    setHeader: vi.fn(),
    end: vi.fn(),
  };

  onProxyRes(mockProxyRes, mockReq, mockRes);

  const bodySrc = "body { color: red; }";
  const originalBody = Buffer.from(bodySrc);
  mockProxyRes.emit("data", originalBody);
  mockProxyRes.emit("end");

  // Assert
  expect(mockRes.statusCode).toBe(200);
  expect(mockRes.end).toHaveBeenCalledWith(Buffer.from(bodySrc));
  expect(mockRes.setHeader).toHaveBeenCalledWith(
    "content-type",
    expect.anything(),
  );
});

test("on.proxyReqWs handler", async () => {
  const result = await devserverProxy({ proxy: "http://example.com" });
  const onProxyReqWs = result.proxy[0].on.proxyReqWs;

  const socket = new EventEmitter();
  const errSpy = vi.spyOn(console, "error");

  onProxyReqWs(null, null, socket, null, null);
  socket.emit("error", { code: "EPIPE" });
  expect(errSpy).not.toHaveBeenCalled();

  socket.emit("error", { code: "OTHER" });
  expect(errSpy).toHaveBeenCalledWith(
    expect.stringContaining("WebSocket proxy error"),
    { code: "OTHER" },
  );
});
