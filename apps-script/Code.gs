/** Magical files — Apps Script backend */
const HEAD = ["id","group_name","version_number","original_name","remark","mime_type","size_bytes","created_at","uploaded_by"];
const SUB_HEAD = ["endpoint","p256dh","auth","created_at"];
const ALIAS = { DRIVE_FOLDER_ID: "REPOSITORY_FOLDER_ID", SHEET_ID: "SPREADSHEET_ID" };
const prop = k => {
  const p = PropertiesService.getScriptProperties();
  return p.getProperty(k) || (ALIAS[k] ? p.getProperty(ALIAS[k]) : "") || "";
};
const out = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
const dl = id => "https://drive.google.com/uc?export=download&id=" + id;

function tab(name, head, textCols) {
  const ss = SpreadsheetApp.openById(prop("SHEET_ID"));
  let s = ss.getSheetByName(name);
  if (!s) {
    s = ss.insertSheet(name);
    s.appendRow(head); s.setFrozenRows(1);
    (textCols || []).forEach(c => s.getRange(c + ":" + c).setNumberFormat("@"));
  }
  return s;
}
const sheet = () => tab("Repository", HEAD, ["C", "H"]);
const subSheet = () => tab("Subscribers", SUB_HEAD, ["A", "B", "C", "D"]);

function doGet() { return out({ ok: true, service: "Magical files" }); }
function doPost(e) {
  try {
    const r = JSON.parse(e.postData.contents);
    if (!prop("BACKEND_SECRET") || r.secret !== prop("BACKEND_SECRET")) return out({ ok: false, error: "Unauthorized" });
    // "internal" is never forwarded by the public Netlify proxy
    return out(route(String(r.method || "GET").toUpperCase(), String(r.path || "").replace(/^\/api/, ""), r.body || {}, r.authorization || "", r.internal === true));
  } catch (err) { return out({ ok: false, error: String(err.message || err) }); }
}
function route(m, p, b, tok, internal) {
  if (p === "/config" && m === "GET") return { ok: true, driveFolderId: prop("DRIVE_FOLDER_ID") };
  if (p === "/files" && m === "GET") return { ok: true, files: list() };
  if (p === "/subscribe" && m === "POST") return subscribe(b);
  if (p === "/unsubscribe" && m === "POST") return unsubscribe([b.endpoint]);
  if (internal && p === "/subscriptions" && m === "GET") return { ok: true, subs: subs() };
  if (internal && p === "/prune" && m === "POST") return unsubscribe(b.endpoints || []);
  const email = adminEmail(tok);
  if (p === "/me") return { ok: true, admin: !!email };
  if (!email) return { ok: false, error: "Admin access required." };
  if (p === "/register-upload" && m === "POST") return register(b, email);
  const d = p.match(/^\/files\/([\w-]+)$/);
  if (d && m === "DELETE") return remove(d[1]);
  return { ok: false, error: "Not found" };
}
function adminEmail(tok) {
  if (!tok) return "";
  const c = CacheService.getScriptCache();
  const k = "t" + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, tok));
  const hit = c.get(k); if (hit) return hit;
  try {
    const r = UrlFetchApp.fetch("https://oauth2.googleapis.com/tokeninfo?access_token=" + encodeURIComponent(tok), { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) return "";
    const t = JSON.parse(r.getContentText()), id = prop("CLIENT_ID");
    const admins = prop("ADMIN_EMAILS").toLowerCase().split(/[\s,;]+/).filter(Boolean);
    if ((!id || t.aud === id || t.azp === id) && String(t.email_verified) === "true" && admins.indexOf(String(t.email).toLowerCase()) > -1) {
      c.put(k, t.email, 300); return t.email;
    }
  } catch (e) {}
  return "";
}
function list() {
  const s = sheet(), n = s.getLastRow();
  if (n < 2) return [];
  return s.getRange(2, 1, n - 1, HEAD.length).getValues().filter(r => r[0]).map(r => ({
    id: r[0], group_name: r[1], version_number: String(r[2]), original_name: r[3], remark: r[4],
    mime_type: r[5], size_bytes: Number(r[6]),
    created_at: r[7] instanceof Date ? r[7].toISOString() : String(r[7]),
    download_url: dl(r[0])
  }));
}
function register(b, email) {
  const id = String(b.driveFileId || "");
  if (!/^[\w-]{10,}$/.test(id)) return { ok: false, error: "Invalid file ID." };
  const g = String(b.groupName || "").trim().slice(0, 100), v = String(b.versionNumber || "").trim();
  if (!g || !/^\d+(\.\d+)*$/.test(v)) return { ok: false, error: "Invalid group name or version number." };
  const f = DriveApp.getFileById(id);
  const row = [id, g, v, String(b.originalName || f.getName()).slice(0, 200), String(b.remark || "").slice(0, 1000),
    String(b.mimeType || "application/octet-stream"), Number(b.sizeBytes) || f.getSize(), new Date().toISOString(), email];
  sheet().appendRow(row);
  try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
  notifyEmail(row);
  notifyPush(row);
  return { ok: true, id: id };
}
function remove(id) {
  const s = sheet(), n = s.getLastRow();
  if (n > 1) {
    const ids = s.getRange(2, 1, n - 1, 1).getValues();
    for (let i = 0; i < ids.length; i++) if (ids[i][0] === id) {
      s.deleteRow(i + 2);
      try { DriveApp.getFileById(id).setTrashed(true); } catch (e) {}
      return { ok: true };
    }
  }
  return { ok: false, error: "File not found." };
}

// ---- push subscriptions ----
function subs() {
  const s = subSheet(), n = s.getLastRow();
  if (n < 2) return [];
  return s.getRange(2, 1, n - 1, 3).getValues().filter(r => r[0]).map(r => ({ endpoint: r[0], p256dh: r[1], auth: r[2] }));
}
function subscribe(b) {
  const ep = String((b && b.endpoint) || ""), k = (b && b.keys) || {};
  if (!/^https:\/\//.test(ep) || ep.length > 700 || !k.p256dh || !k.auth) return { ok: false, error: "Invalid subscription." };
  const s = subSheet(), n = s.getLastRow();
  if (n > 1 && s.getRange(2, 1, n - 1, 1).getValues().some(r => r[0] === ep)) return { ok: true };
  if (n > 1000) return { ok: false, error: "Subscription limit reached." };
  s.appendRow([ep, String(k.p256dh), String(k.auth), new Date().toISOString()]);
  return { ok: true };
}
function unsubscribe(eps) {
  const s = subSheet(), n = s.getLastRow(), set = {};
  eps.forEach(e => { if (e) set[e] = 1; });
  if (n > 1) {
    const v = s.getRange(2, 1, n - 1, 1).getValues();
    for (let i = v.length - 1; i >= 0; i--) if (set[v[i][0]]) s.deleteRow(i + 2);
  }
  return { ok: true };
}
// calls the Netlify function that sends the Web Push messages
function notifyPush(r) {
  const site = prop("SITE_URL").replace(/\/$/, "");
  if (!site) return;
  try {
    UrlFetchApp.fetch(site + "/.netlify/functions/push", { method: "post", contentType: "application/json", muteHttpExceptions: true,
      payload: JSON.stringify({ secret: prop("BACKEND_SECRET"), file: { id: r[0], name: r[3], version: r[2], remark: r[4], url: dl(r[0]) } }) });
  } catch (e) {}
}
function notifyEmail(r) {
  const to = (prop("NOTIFY_EMAILS") || prop("ADMIN_EMAILS")).replace(/[\s;]+/g, ",");
  if (!to) return;
  try {
    MailApp.sendEmail({ to: to, subject: r[3] + " — version " + r[2],
      htmlBody: "<p><b>" + r[3] + "</b><br>Version " + r[2] + "</p><p>" + (r[4] || "") + '</p><p><a href="' + dl(r[0]) + '">Download</a></p>' });
  } catch (e) {}
}
function authorize() { sheet(); subSheet(); DriveApp.getFolderById(prop("DRIVE_FOLDER_ID")); MailApp.getRemainingDailyQuota(); UrlFetchApp.fetch("https://www.google.com"); }
