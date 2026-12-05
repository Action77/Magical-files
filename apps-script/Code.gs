/** Magical files — Apps Script backend (Web App: Execute as Me, Access: Anyone)
 * Script Properties: BACKEND_SECRET, DRIVE_FOLDER_ID, SHEET_ID, ADMIN_EMAILS,
 * CLIENT_ID (اختياري), NOTIFY_EMAILS (اختياري), SITE_URL (اختياري) */
const HEAD = ["id","group_name","version_number","original_name","remark","mime_type","size_bytes","created_at","uploaded_by"];
const prop = k => PropertiesService.getScriptProperties().getProperty(k) || "";
const out = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);

function sheet() {
  const ss = SpreadsheetApp.openById(prop("SHEET_ID"));
  let s = ss.getSheetByName("files");
  if (!s) {
    s = ss.insertSheet("files");
    s.appendRow(HEAD); s.setFrozenRows(1);
    s.getRange("C:C").setNumberFormat("@"); s.getRange("H:H").setNumberFormat("@");
  }
  return s;
}
function doGet() { return out({ ok: true, service: "Magical files" }); }
function doPost(e) {
  try {
    const r = JSON.parse(e.postData.contents);
    if (!prop("BACKEND_SECRET") || r.secret !== prop("BACKEND_SECRET")) return out({ ok: false, error: "Unauthorized" });
    return out(route(String(r.method || "GET").toUpperCase(), String(r.path || "").replace(/^\/api/, ""), r.body || {}, r.authorization || ""));
  } catch (err) { return out({ ok: false, error: String(err.message || err) }); }
}
function route(m, p, b, tok) {
  if (p === "/config" && m === "GET") return { ok: true, driveFolderId: prop("DRIVE_FOLDER_ID") };
  if (p === "/files" && m === "GET") return { ok: true, files: list() };
  const email = adminEmail(tok);
  if (p === "/me") return { ok: true, admin: !!email };
  if (!email) return { ok: false, error: "صلاحية المشرف مطلوبة." };
  if (p === "/register-upload" && m === "POST") return register(b, email);
  const d = p.match(/^\/files\/([\w-]+)$/);
  if (d && m === "DELETE") return remove(d[1]);
  return { ok: false, error: "Not found" };
}
// يتحقق من توكن Google ويقبل فقط البريد الموجود في ADMIN_EMAILS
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
    download_url: "https://drive.google.com/uc?export=download&id=" + r[0]
  }));
}
function register(b, email) {
  const id = String(b.driveFileId || "");
  if (!/^[\w-]{10,}$/.test(id)) return { ok: false, error: "معرّف الملف غير صالح." };
  const g = String(b.groupName || "").trim().slice(0, 100), v = String(b.versionNumber || "").trim();
  if (!g || !/^\d+(\.\d+)*$/.test(v)) return { ok: false, error: "اسم المجموعة أو رقم الإصدار غير صالح." };
  const f = DriveApp.getFileById(id);
  const row = [id, g, v, String(b.originalName || f.getName()).slice(0, 200), String(b.remark || "").slice(0, 1000),
    String(b.mimeType || "application/octet-stream"), Number(b.sizeBytes) || f.getSize(), new Date().toISOString(), email];
  sheet().appendRow(row);
  try { f.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) {}
  notify(row);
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
  return { ok: false, error: "الملف غير موجود." };
}
// إيميل عند كل رفع جديد
function notify(r) {
  const to = (prop("NOTIFY_EMAILS") || prop("ADMIN_EMAILS")).replace(/[\s;]+/g, ",");
  if (!to) return;
  try {
    MailApp.sendEmail({ to: to, subject: "ملف جديد: " + r[3] + " (v" + r[2] + ")",
      htmlBody: '<div dir="rtl"><p>تم رفع ملف جديد.</p><p><b>' + r[3] + "</b> — المجموعة: " + r[1] + " — الإصدار: v" + r[2] +
        "</p><p>" + (r[4] || "") + "</p>" + (prop("SITE_URL") ? '<p><a href="' + prop("SITE_URL") + '">فتح الموقع</a></p>' : "") + "</div>" });
  } catch (e) {}
}
// شغّلها مرة واحدة من المحرر لمنح الصلاحيات
function authorize() { sheet(); DriveApp.getFolderById(prop("DRIVE_FOLDER_ID")); MailApp.getRemainingDailyQuota(); UrlFetchApp.fetch("https://www.google.com"); }
