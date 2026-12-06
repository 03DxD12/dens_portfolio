const ALLOWED_ORIGINS = [
  "https://dens-portfolio-den.vercel.app",
  "https://03dxd12.github.io",
  "http://localhost",
  "http://127.0.0.1"
];

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ success: false, message: "Method not allowed" });
  }

  const origin = req.headers.origin || req.headers.referer || "";
  const isAllowedOrigin = ALLOWED_ORIGINS.some((allowed) => origin.startsWith(allowed));
  if (origin && !isAllowedOrigin) {
    return res.status(403).json({ success: false, message: "Forbidden origin" });
  }

  const accessKey = process.env.WEB3FORMS_ACCESS_KEY;
  if (!accessKey) {
    return res.status(500).json({ success: false, message: "Server email configuration missing" });
  }

  const { name, email, inquiry_type, message, botcheck } = req.body || {};

  // Silently drop bot submissions that fill the hidden honeypot
  if (botcheck) {
    return res.status(200).json({ success: true });
  }

  const cleanName = String(name || "").trim();
  const cleanEmail = String(email || "").trim();
  const cleanSubject = String(inquiry_type || "Portfolio Inquiry").trim();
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

  try {
    const upstream = await fetch("https://api.web3forms.com/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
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
      return res.status(502).json({ success: false, message: "Upstream delivery failed" });
    }

    return res.status(200).json({ success: true });
  } catch {
    return res.status(504).json({ success: false, message: "Email service timeout" });
  }
}

