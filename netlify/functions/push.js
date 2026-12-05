const webpush = require("web-push");

exports.handler = async (event) => {
  const reply = (statusCode, body) => ({ statusCode, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (event.httpMethod !== "POST") return reply(405, { ok: false });
  const { BACKEND_URL, BACKEND_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT } = process.env;
  if (!BACKEND_URL || !BACKEND_SECRET || !VAPID_PUBLIC_KEY || !VAPID_PRIVATE_KEY) return reply(500, { ok: false, error: "Push configuration is missing." });
  let b; try { b = JSON.parse(event.body || "{}"); } catch { return reply(400, { ok: false }); }
  if (b.secret !== BACKEND_SECRET || !b.file) return reply(403, { ok: false });

  webpush.setVapidDetails(VAPID_SUBJECT || "mailto:admin@example.com", VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY);
  const call = async (path, method, body) => {
    const r = await fetch(BACKEND_URL, { method: "POST", headers: { "Content-Type": "application/json" }, redirect: "follow",
      body: JSON.stringify({ secret: BACKEND_SECRET, internal: true, method, path, body: body || {} }) });
    return r.json();
  };

  const f = b.file;
  const payload = JSON.stringify({
    title: String(f.name || "New file").slice(0, 120),
    body: `Version ${f.version}` + (f.remark ? `\n${String(f.remark).slice(0, 200)}` : ""),
    url: f.url, tag: f.id
  });
  const { subs = [] } = await call("/api/subscriptions", "GET");
  const dead = []; let sent = 0;
  await Promise.all(subs.map(async s => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400, urgency: "high" });
      sent++;
    } catch (e) { if (e.statusCode === 404 || e.statusCode === 410) dead.push(s.endpoint); }
  }));
  if (dead.length) await call("/api/prune", "POST", { endpoints: dead });
  return reply(200, { ok: true, sent, removed: dead.length });
};
