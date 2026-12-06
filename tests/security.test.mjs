import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import handler, { redactSensitive } from "../api/contact.js";

function createRes() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    end() { return this; }
  };
}

test("Frontend files contain zero confidential keys or third-party form URLs", () => {
  const frontendFiles = ["index.html", "script.js", "style.css"];
  const forbidden = [/b38348f3-e81e-49d4-bc05-b2b5193f495a/i, /38c9c162fec37d0a42146d331d6accf8/i, /api\.web3forms\.com/, /formsubmit\.co/, /service_role/, /sk-[A-Za-z0-9]{20,}/, /ghp_[A-Za-z0-9]{20,}/, /AIza[0-9A-Za-z\-_]{20,}/];
  for (const file of frontendFiles) {
    const content = fs.readFileSync(path.resolve(file), "utf8");
    for (const pattern of forbidden) {
      assert.equal(pattern.test(content), false, `Forbidden pattern ${pattern} found in ${file}`);
    }
  }
});

test("vercel.json enforces security headers and preserves /api/ routes", () => {
  const cfg = JSON.parse(fs.readFileSync(path.resolve("vercel.json"), "utf8"));
  const globalHeaders = Object.fromEntries(cfg.headers[0].headers.map((h) => [h.key, h.value]));
  assert.ok(globalHeaders["Strict-Transport-Security"]);
  assert.equal(globalHeaders["X-Content-Type-Options"], "nosniff");
  assert.equal(globalHeaders["X-Frame-Options"], "SAMEORIGIN");
  assert.equal(globalHeaders["Referrer-Policy"], "strict-origin-when-cross-origin");
  assert.ok(globalHeaders["Content-Security-Policy"].includes("frame-ancestors 'self'"));
  assert.equal(cfg.rewrites[0].source, "/((?!api/).*)");
});

test("API rejects invalid methods, untrusted/missing origins, non-JSON, and oversized payloads", async () => {
  const rMethod = await handler({ method: "GET", headers: {} }, createRes());
  assert.equal(rMethod.statusCode, 405);

  const rMissingOrigin = await handler({ method: "POST", headers: {} }, createRes());
  assert.equal(rMissingOrigin.statusCode, 403);

  const rBadOrigin = await handler({ method: "POST", headers: { origin: "https://dens-portfolio-den.vercel.app.evil.com" } }, createRes());
  assert.equal(rBadOrigin.statusCode, 403);

  const rType = await handler({ method: "POST", headers: { origin: "https://dens-portfolio-den.vercel.app", "content-type": "text/plain" } }, createRes());
  assert.equal(rType.statusCode, 415);

  const rSize = await handler({ method: "POST", headers: { origin: "https://dens-portfolio-den.vercel.app", "content-type": "application/json", "content-length": "20000" } }, createRes());
  assert.equal(rSize.statusCode, 413);
});

test("API validates schema, redacts sensitive fields, enforces rate limits, and sanitizes upstream errors", async () => {
  process.env.WEB3FORMS_ACCESS_KEY = "test-synthetic-key-only";
  const origFetch = globalThis.fetch;

  try {
    globalThis.fetch = async () => ({
      ok: false,
      json: async () => ({ success: false, message: "secret upstream trace with test-synthetic-key-only" })
    });

    const rInvalid = await handler({
      method: "POST",
      headers: { origin: "https://dens-portfolio-den.vercel.app", "content-type": "application/json", "x-forwarded-for": "203.0.113.10" },
      body: { name: "Test", email: "not-an-email", message: "Hi" }
    }, createRes());
    assert.equal(rInvalid.statusCode, 400);

    const rUpstreamErr = await handler({
      method: "POST",
      headers: { origin: "https://dens-portfolio-den.vercel.app", "content-type": "application/json", "x-forwarded-for": "203.0.113.11" },
      body: { name: "Test", email: "user@example.com", message: "Hello" }
    }, createRes());
    assert.equal(rUpstreamErr.statusCode, 502);
    assert.equal(JSON.stringify(rUpstreamErr.body).includes("test-synthetic-key-only"), false);

    // Rate limit test on a fresh IP
    let lastRes;
    for (let i = 0; i < 6; i++) {
      lastRes = await handler({
        method: "POST",
        headers: { origin: "https://dens-portfolio-den.vercel.app", "content-type": "application/json", "x-forwarded-for": "203.0.113.99" },
        body: { name: "Test", email: `u${i}@example.com`, message: `Msg ${i}` }
      }, createRes());
    }
    assert.equal(lastRes.statusCode, 429);
    assert.equal(lastRes.headers["Retry-After"], "60");

    const redacted = redactSensitive({ authorization: "Bearer abc", access_key: "123", name: "Den" });
    assert.equal(redacted.authorization, "[REDACTED]");
    assert.equal(redacted.access_key, "[REDACTED]");
    assert.equal(redacted.name, "Den");
  } finally {
    globalThis.fetch = origFetch;
    delete process.env.WEB3FORMS_ACCESS_KEY;
  }
});

