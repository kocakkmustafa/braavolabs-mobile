import { createRequire } from "node:module";
import { createServer, get, type Server } from "node:http";
import { expect, describe, it } from "vitest";

const require = createRequire(import.meta.url);
const shellQuote = require("shell-quote");
const sourceMap = require("source-map-js");
const selectorParser = require("postcss-selector-parser");
const compression = require("compression");
const zlib = require("node:zlib");

// Exercise installed dependency APIs: these tools run in Node, outside the
// native application. A passing test does not establish device reachability.
describe("dependency security boundaries", () => {
  it.each(["\n", "\r", "\u2028", "\u2029"])(
    "rejects a line terminator after a shell comment (%j)",
    (separator) => {
      expect(() =>
        shellQuote.quote(["echo", { comment: "note" }, `a${separator}printf harmless;#`]),
      ).toThrow(TypeError);
    },
  );

  it("rejects the parse/comment/append route too", () => {
    expect(() =>
      shellQuote.quote(
        shellQuote.parse("curl http://example.invalid/#fragment").concat("a\nprintf harmless;#"),
      ),
    ).toThrow(TypeError);
  });

  it("preserves ordinary argv and newlines before a comment", () => {
    const argv = ["printf", "%s", "space here", "apostrophe's", "/tmp/path with space", "a\nb"];
    expect(shellQuote.parse(shellQuote.quote(argv))).toEqual(argv);
    expect(shellQuote.quote(["echo", "a\nb", { comment: "note" }])).toBe("echo 'a\nb' #note");
  });

  const leaf = { version: 3, sources: ["original.js"], sourcesContent: ["x"], names: [], mappings: "AAAA" };
  const indexed = (line: unknown, map: object = leaf) => ({
    version: 3,
    sections: [{ offset: { line, column: 0 }, map }],
  });

  it("rejects amplification through both huge and accumulated nested source-map offsets", () => {
    expect(() => new sourceMap.SourceMapConsumer(indexed(10_000_001))).toThrow(/must not exceed/);
    expect(() =>
      new sourceMap.SourceMapConsumer(indexed(5_000_000, indexed(5_000_000, indexed(5_000_000)))),
    ).toThrow(/including offsets of nested sections/);
  });

  it.each([-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, "1", null])(
    "rejects an invalid source-map offset representation (%j)",
    (line) => {
      expect(() => new sourceMap.SourceMapConsumer(indexed(line))).toThrow();
    },
  );

  it("preserves an ordinary indexed source map", () => {
    const consumer = new sourceMap.SourceMapConsumer(indexed(2));
    expect(consumer.originalPositionFor({ line: 3, column: 1 }).source).toBe("original.js");
    expect(sourceMap.SourceNode.fromStringWithSourceMap("\n\nx", consumer).toString()).toBe("\n\nx");
  });

  it.each([".a", "#a", "#{a}"])(
    "keeps flat selector work proportional to input (%s)",
    (atom) => {
      // Relative control follows the upstream regression: the separated atoms
      // do more parsing work. Taking the fastest sample reduces scheduler noise.
      const fastest = (input: string) => {
        let best = Infinity;
        for (let sample = 0; sample < 3; sample++) {
          const start = performance.now();
          selectorParser().astSync(input);
          best = Math.min(best, performance.now() - start);
        }
        return best;
      };
      const hostile = fastest(atom.repeat(20_000));
      const control = fastest(`${atom} `.repeat(20_000));
      expect(hostile / Math.max(control, 1)).toBeLessThan(2);
    },
  );

  it("preserves escaped selectors, functional pseudos, and distinct leading classes", () => {
    const css = 'svg|a.foo\\:bar:is(.a, #b)[data-x="a b"] > .c';
    expect(selectorParser().processSync(css)).toBe(css);
    expect(selectorParser().astSync(".a.b").first.nodes.map((node: { type: string; value: string }) => [node.type, node.value]))
      .toEqual([["class", "a"], ["class", "b"]]);
  });

  it.each([".a", "#a", "#{a}"])("keeps digit-prefixed flat selectors linear (%s)", (atom) => {
    const fastest = (input: string) => {
      let best = Infinity;
      for (let sample = 0; sample < 3; sample++) {
        const start = performance.now();
        selectorParser().astSync(input);
        best = Math.min(best, performance.now() - start);
      }
      return best;
    };
    const suffix = atom.repeat(20_000);
    const hostile = fastest("1".repeat(20_000) + suffix);
    const control = fastest("x".repeat(20_000) + suffix);
    expect(hostile / Math.max(control, 1)).toBeLessThan(2);
  });

  it.each(["12.5%", "0.5%", "100%", "001.5%"])("preserves keyframe percentage %s", (selector) => {
    expect(selectorParser().processSync(selector)).toBe(selector);
  });

  it.each(["gzip", "deflate", "br"])("preserves complete %s responses", async (encoding) => {
    const text = "ordinary UTF-8 response ✓";
    const middleware = compression({ threshold: 0 });
    const server = createServer((request, response) => middleware(request, response, () => {
      response.setHeader("Content-Type", "text/plain; charset=utf-8");
      response.end(text);
    }));
    try {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing localhost test port");
      const body = await new Promise<Buffer>((resolve, reject) => {
        get({ host: "127.0.0.1", port: address.port, headers: { "Accept-Encoding": encoding } }, (response) => {
          const chunks: Buffer[] = [];
          response.on("data", (chunk) => chunks.push(chunk));
          response.on("error", reject);
          response.on("end", () => {
            try {
              expect(response.headers["content-encoding"]).toBe(encoding);
              resolve(Buffer.concat(chunks));
            } catch (error) { reject(error); }
          });
        }).on("error", reject);
      });
      const decode = encoding === "gzip" ? zlib.gunzipSync : encoding === "deflate" ? zlib.inflateSync : zlib.brotliDecompressSync;
      expect(decode(body).toString("utf8")).toBe(text);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it.each([
    ["createGzip", "gzip", false],
    ["createDeflate", "deflate", false],
    ["createBrotliCompress", "br", false],
    ["createGzip", "gzip", true],
  ] as const)("releases %s (%s) resources on early close (before headers: %s)", async (factory, encoding, late) => {
    const original = Object.getOwnPropertyDescriptor(zlib, factory)!;
    let stream: any;
    let cleaned = false;
    let server: Server | undefined;
    let interval: ReturnType<typeof setInterval> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    Object.defineProperty(zlib, factory, {
      configurable: true,
      value: (...args: unknown[]) => {
        stream = original.value(...args);
        for (const method of ["destroy", "close"]) {
          const cleanup = stream[method];
          if (typeof cleanup === "function") {
            stream[method] = function (...parameters: unknown[]) {
              cleaned = true;
              return cleanup.apply(this, parameters);
            };
          }
        }
        return stream;
      },
    });
    try {
      let onClosed!: () => void;
      const closed = new Promise<void>((resolve) => { onClosed = resolve; });
      const middleware = compression({ threshold: 0 });
      server = createServer((request, response) => middleware(request, response, () => {
        response.setHeader("Content-Type", "text/plain");
        response.once("close", () => {
          clearInterval(interval);
          if (late) { response.write(Buffer.alloc(1024)); response.end(); }
          setImmediate(onClosed);
        });
        if (late) response.destroy();
        else {
          response.write(Buffer.alloc(65_536));
          interval = setInterval(() => response.write(Buffer.alloc(65_536)), 5);
        }
      }));
      await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("Missing localhost test port");
      const client = get({ host: "127.0.0.1", port: address.port, headers: { "Accept-Encoding": encoding } }, (response) => {
        response.once("data", () => response.destroy());
      });
      client.on("error", () => {});
      await Promise.race([closed, new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error("Response close timed out")), 2000);
      })]);
      expect(stream).toBeDefined();
      expect(cleaned).toBe(true);
    } finally {
      clearTimeout(timeout);
      clearInterval(interval);
      Object.defineProperty(zlib, factory, original);
      if (stream && !stream.destroyed) stream.destroy();
      if (server) {
        server.closeAllConnections();
        await new Promise<void>((resolve) => server!.close(() => resolve()));
      }
    }
  });
});
