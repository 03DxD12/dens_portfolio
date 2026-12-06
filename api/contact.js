const UPSTREAM_CONTACT_URL = "https://api.web3forms.com/submit";

const ALLOWED_ORIGINS = new Set([
  "https://dens-portfolio-den.vercel.app",
  "https://03dxd12.github.io",
  "http://localhost:5501",
  "http://127.0.0.1:5501",
  "http://localhost:3000",
  "http://127.0.0.1:3000"
]);

// Sliding-window rate limiter & short-lived idempotency cache (in-memory per warm instance)
const RATE_WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 5;
const IDEMPOTENCY_TTL_MS = 30_000;
const rateBuckets = new Map();
const recentSubmissions = new Map();

const SENSITIVE_KEYS = new Set(["authorization", "cookie", "set-cookie", "access_key", "token", "secret", "password"]);

export function redactSensitive(input) {
  if (!input || typeof input !== "object") return input;
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    out[k] = SENSITIVE_KEYS.has(k.toLowerCase()) ? "[REDACTED]" : v;
  }
  return out;
}

function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.length > 0) {
    return forwarded.split(",")[0].trim();
  }
  return req.headers["x-real-ip"] || req.socket?.remoteAddress || "unknown";
}

function isRateLimited(ip) {
  const now = Date.now();
  const timestamps = (rateBuckets.get(ip) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  if (timestamps.length >= MAX_REQUESTS_PER_WINDOW) {
    rateBuckets.set(ip, timestamps);
    return true;
  }
  timestamps.push(now);
  rateBuckets.set(ip, timestamps);
  return false;
}

function isDuplicateSubmission(key) {
  const now = Date.now();
  for (const [k, ts] of recentSubmissions.entries()) {
    if (now - ts >= IDEMPOTENCY_TTL_MS) recentSubmissions.delete(k);
  }
  if (recentSubmissions.has(key)) return true;
  recentSubmissions.set(key, now);
  return false;
}

function getValidatedOrigin(req) {
  const raw = req.headers.origin || req.headers.referer || "";
  if (!raw) return null;
  try {
    const parsed = new URL(raw).origin;
    return ALLOWED_ORIGINS.has(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Vary", "Origin");

  const validOrigin = getValidatedOrigin(req);
  if (validOrigin) {
    res.setHeader("Access-Control-Allow-Origin", validOrigin);
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept");
  }

  if (req.method === "OPTIONS") {
    return res.status(validOrigin ? 204 : 403).end();
  }

  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    return res.status(405).json({ success: false, message: "Method not allowed" });
  }

  if (!validOrigin) {
    return res.status(403).json({ success: false, message: "Forbidden origin" });
  }

  const contentType = String(req.headers["content-type"] || "").toLowerCase();
  if (!contentType.includes("application/json")) {
    return res.status(415).json({ success: false, message: "Unsupported media type" });
  }

  const contentLength = Number(req.headers["content-length"] || 0);
  if (contentLength > 16_384) {
    return res.status(413).json({ success: false, message: "Payload too large" });
  }

  const ip = getClientIp(req);
  if (isRateLimited(ip)) {
    res.setHeader("Retry-After", "60");
    return res.status(429).json({ success: false, message: "Too many requests. Please try again later." });
  }

  const accessKey = process.env.WEB3FORMS_ACCESS_KEY;
  if (!accessKey) {
    return res.status(500).json({ success: false, message: "Email service is not configured." });
  }

  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    return res.status(400).json({ success: false, message: "Invalid request payload" });
  }

  const { name, email, inquiry_type, message, botcheck } = req.body;

  // Silently drop bot submissions that fill the hidden honeypot
  if (botcheck) {
    return res.status(200).json({ success: true });
  }

  const cleanName = String(name || "").trim();
  const cleanEmail = String(email || "").trim();
  const cleanSubject = String(inquiry_type || "Portfolio Inquiry").trim().slice(0, 120);
  const cleanMessage = String(message || "").trim();

  if (!cleanName || !cleanEmail || !cleanMessage) {
    return res.status(400).json({ success: false, message: "Missing required fields" });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ success: false, message: "Invalid email address" });
  }

  if (cleanName.length > 120 || cleanEmail.length > 160 || cleanMessage.length > 4000) {
    return res.status(400).json({ success: false, message: "Input exceeds maximum length" });
  }

  const idempotencyKey = `${ip}:${cleanEmail.toLowerCase()}:${cleanMessage.slice(0, 80)}`;
  if (isDuplicateSubmission(idempotencyKey)) {
    return res.status(200).json({ success: true, deduplicated: true });
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 8000);

  try {
    const upstream = await fetch(UPSTREAM_CONTACT_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        access_key: accessKey,
        from_name: "Denmhar Portfolio",
        name: cleanName,
        email: cleanEmail,
        replyto: cleanEmail,
        subject: `[Portfolio Inquiry] ${cleanSubject} from ${cleanName}`,
        inquiry_type: cleanSubject,
        message: cleanMessage
      })
    });

    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok || !data.success) {
      return res.status(502).json({ success: false, message: "Unable to send message right now." });
    }

    return res.status(200).json({ success: true });
  } catch {
    return res.status(504).json({ success: false, message: "Email service timed out." });
  } finally {
    clearTimeout(timeoutId);
  }
}
