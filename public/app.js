(() => {
  const C = window.APP_CONFIG || {}, API = (C.API_BASE || "").replace(/\/$/, ""), CID = C.GOOGLE_CLIENT_ID || "", MAX = (C.MAX_MB || 50) * 1048576;
  const $ = id => document.getElementById(id);
  let files = [], isAdmin = false, known = new Set();
  const open = new Set(), SK = "mf_tok", SEEN = "mf_seen";
  const tok = () => { try { const t = JSON.parse(sessionStorage.getItem(SK) || "null"); return t && t.exp > Date.now() ? t.v : ""; } catch { return ""; } };
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtSize = n => (n = Number(n || 0)) < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`;
  const fmtDate = s => new Date(s).toLocaleDateString("ar-SA-u-ca-gregory-nu-latn", { day: "numeric", month: "short", year: "numeric" });
  const toast = m => { const t = $("toast"); t.textContent = m; t.classList.add("show"); setTimeout(() => t.classList.remove("show"), 3000); };

  async function api(path, o = {}) {
    let r, j;
    try { r = await fetch(API + path, { ...o, headers: { ...(tok() ? { Authorization: `Bearer ${tok()}` } : {}), ...(o.headers || {}) } }); j = await r.json(); }
    catch { throw new Error("تعذّر الاتصال بالخادم."); }
    if (!r.ok || j?.ok === false) throw new Error(j?.error || `فشل الطلب (${r.status})`);
    return j;
  }
  function googleToken() {
    return new Promise((res, rej) => {
      if (!CID) return rej(new Error("معرّف Google Client ID غير مضبوط في config.js"));
      if (!window.google?.accounts?.oauth2) return rej(new Error("لم تُحمَّل مكتبة Google. حدّث الصفحة وحاول مرة أخرى."));
      google.accounts.oauth2.initTokenClient({
        client_id: CID, scope: "https://www.googleapis.com/auth/drive email",
        callback: r => {
          if (r.error || !r.access_token) return rej(new Error(r.error_description || r.error || "فشل التفويض."));
          sessionStorage.setItem(SK, JSON.stringify({ v: r.access_token, exp: Date.now() + (Number(r.expires_in || 3600) - 60) * 1000 }));
          res(r.access_token);
        },
        error_callback: e => rej(new Error(e.message || "أُغلقت نافذة Google."))
      }).requestAccessToken();
    });
  }
  async function uploadToDrive(file, token, folderId) {
    const type = file.type || "application/octet-stream";
    const init = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": type, "X-Upload-Content-Length": String(file.size) },
      body: JSON.stringify({ name: file.name, parents: [folderId] })
    });
    if (!init.ok) throw new Error("تعذّر بدء الرفع إلى Drive: " + await init.text());
    const url = init.headers.get("Location");
    if (!url) throw new Error("لم يُرجع Drive رابط الرفع.");
    const up = await fetch(url, { method: "PUT", headers: { "Content-Type": type }, body: file });
    if (!up.ok) throw new Error("فشل الرفع إلى Drive: " + await up.text());
    return up.json();
  }

  // ---- الإصدارات: استخراج المجموعة والرقم من اسم الملف ----
  function parseName(name) {
    const base = name.replace(/\.[^.]+$/, "").trim();
    const m = base.match(/^(.*?)[\s_\-.(\[]+(?:v|ver|version|إصدار)[\s_\-.]*(\d+(?:\.\d+)*)[\s)\]]*$/i);
    return m && m[1].trim() ? { group: m[1].replace(/[_\-.\s]+$/, "").trim(), version: m[2] } : { group: base, version: "" };
  }
  const cmpVer = (a, b) => {
    const x = String(a).split(".").map(Number), y = String(b).split(".").map(Number);
    for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
    return 0;
  };
  const byVer = (a, b) => cmpVer(b.version_number, a.version_number) || b.created_at.localeCompare(a.created_at);
  const keyOf = f => (f.group_name || f.original_name).trim().toLowerCase();
  function groupFiles(list) {
    const m = new Map();
    list.forEach(f => { const k = keyOf(f); (m.get(k) || m.set(k, []).get(k)).push(f); });
    return [...m].map(([key, items]) => (items.sort(byVer), { key, latest: items[0], older: items.slice(1) }))
      .sort((a, b) => b.latest.created_at.localeCompare(a.latest.created_at));
  }
  function nextVersion(group) {
    const items = files.filter(f => keyOf(f) === group.trim().toLowerCase()).sort(byVer);
    if (!items.length) return "1";
    const p = items[0].version_number.split("."); p[p.length - 1] = Number(p[p.length - 1]) + 1;
    return p.join(".");
  }

  // ---- العرض ----
  const ext = f => (f.original_name.split(".").pop() || "FILE").slice(0, 4).toUpperCase();
  function card(g) {
    const f = g.latest, n = g.older.length, isOpen = open.has(g.key), fresh = Date.now() - new Date(f.created_at) < 2592e5;
    const del = id => isAdmin ? `<button class="btn dng" data-delete="${esc(id)}">حذف</button>` : "";
    return `<article class="card"><div class="row">
      <div class="ext">${esc(ext(f))}</div>
      <div class="info"><h3>${esc(f.original_name)}</h3>
        <div class="meta"><span class="chip">الأحدث · v${esc(f.version_number)}</span>${fresh ? '<span class="chip new">جديد</span>' : ""}<span>${fmtSize(f.size_bytes)}</span><span>${fmtDate(f.created_at)}</span></div>
        <p class="rem">${esc(f.remark)}</p></div>
      <div class="side"><a class="btn pri" href="${esc(f.download_url)}" target="_blank" rel="noopener">تحميل</a>${del(f.id)}</div></div>
      ${n ? `<button class="more" data-toggle="${esc(g.key)}" aria-expanded="${isOpen}">${isOpen ? "إخفاء" : "عرض"} الإصدارات السابقة (${n})</button>` : ""}
      ${n && isOpen ? `<div class="old">${g.older.map(o => `<div class="row"><div class="info"><h3>${esc(o.original_name)}</h3>
        <div class="meta"><span>v${esc(o.version_number)}</span><span>${fmtSize(o.size_bytes)}</span><span>${fmtDate(o.created_at)}</span></div><p class="rem">${esc(o.remark)}</p></div>
        <div class="side"><a class="btn" href="${esc(o.download_url)}" target="_blank" rel="noopener">تحميل</a>${del(o.id)}</div></div>`).join("")}</div>` : ""}
    </article>`;
  }
  function render() {
    const q = $("searchInput").value.trim().toLowerCase();
    const gs = groupFiles(files.filter(f => [f.original_name, f.group_name, f.remark].join(" ").toLowerCase().includes(q)));
    $("count").textContent = `${groupFiles(files).length} ملف · ${files.length} إصدار`;
    $("fileList").innerHTML = gs.length ? gs.map(card).join("") : `<div class="empty">${files.length ? "لا توجد نتائج مطابقة." : "لا توجد ملفات بعد."}</div>`;
    $("adminPanel").classList.toggle("hidden", !isAdmin);
    $("loginBtn").classList.toggle("hidden", isAdmin);
    $("logoutBtn").classList.toggle("hidden", !isAdmin);
    const n = unseen().length; $("bellCount").textContent = n; $("bellCount").classList.toggle("hidden", !n);
  }

  // ---- الإشعارات ----
  const seen = () => Number(localStorage.getItem(SEEN) || 0);
  const unseen = () => files.filter(f => new Date(f.created_at) > seen());
  async function loadFiles(initial) {
    try {
      const next = (await api("/api/files")).files || [];
      if (!initial) {
        const fresh = next.filter(f => !known.has(f.id));
        if (fresh.length) {
          toast(`ملف جديد: ${fresh[0].original_name}`);
          if ("Notification" in window && Notification.permission === "granted") new Notification("ملف جديد", { body: `${fresh[0].original_name}\n${fresh[0].remark || ""}` });
        }
      }
      files = next; known = new Set(files.map(f => f.id));
      const used = files.reduce((s, f) => s + Number(f.size_bytes || 0), 0);
      $("storageNotice").classList.toggle("hidden", used < 8 * 1073741824);
      $("storageNotice").textContent = `تنبيه: حجم الملفات المسجّلة ≈ ${(used / 1073741824).toFixed(2)} GB، ومساحة Google Drive المجانية 15 GB.`;
      render();
    } catch (e) { if (initial) $("fileList").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }
  $("bellBtn").onclick = () => {
    const list = unseen().length ? unseen() : [...files].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5);
    $("bellList").innerHTML = list.length ? list.map(f => `<div><a href="${esc(f.download_url)}" target="_blank" rel="noopener">${esc(f.original_name)}</a><div class="mut">v${esc(f.version_number)} · ${fmtDate(f.created_at)}</div></div>`).join("") : '<p class="mut">لا توجد إشعارات.</p>';
    $("bellDialog").showModal();
    localStorage.setItem(SEEN, String(Date.now())); render();
  };
  $("bellClose").onclick = () => $("bellDialog").close();
  $("notifyBtn").onclick = async () => {
    if (!("Notification" in window)) return toast("المتصفح لا يدعم الإشعارات.");
    toast((await Notification.requestPermission()) === "granted" ? "فُعّلت الإشعارات أثناء فتح الموقع." : "لم يُمنح إذن الإشعارات.");
  };

  // ---- المشرف ----
  $("loginBtn").onclick = async () => {
    try {
      await googleToken();
      if (!(await api("/api/me")).admin) { sessionStorage.removeItem(SK); return toast("هذا الحساب ليس ضمن المشرفين."); }
      isAdmin = true; render(); toast("تم تسجيل الدخول.");
    } catch (e) { toast(e.message); }
  };
  $("logoutBtn").onclick = () => { sessionStorage.removeItem(SK); isAdmin = false; render(); toast("تم تسجيل الخروج."); };

  const form = $("uploadForm");
  form.elements.file.onchange = () => {
    const f = form.elements.file.files[0]; if (!f) return;
    const p = parseName(f.name);
    form.elements.groupName.value = p.group;
    form.elements.versionNumber.value = p.version || nextVersion(p.group);
    hint();
  };
  form.elements.groupName.oninput = hint;
  function hint() {
    const g = form.elements.groupName.value.trim();
    const items = g ? files.filter(f => keyOf(f) === g.toLowerCase()).sort(byVer) : [];
    $("groupHint").textContent = items.length ? `مجموعة موجودة، آخر إصدار فيها v${items[0].version_number}. سيصبح هذا الرفع إصدارًا جديدًا ضمنها.` : g ? "مجموعة جديدة." : "";
  }
  form.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(form), file = fd.get("file"), groupName = String(fd.get("groupName")).trim(), versionNumber = String(fd.get("versionNumber")).trim(), remark = String(fd.get("remark")).trim();
    const st = $("uploadStatus"), btn = form.querySelector('[type="submit"]');
    if (!file || !file.size) return st.textContent = "اختر ملفًا.";
    if (file.size > MAX) return st.textContent = `حجم الملف أكبر من ${C.MAX_MB || 50} MB.`;
    if (!groupName || !/^\d+(\.\d+)*$/.test(versionNumber)) return st.textContent = "أدخل اسم مجموعة ورقم إصدار صحيحًا.";
    btn.disabled = true;
    try {
      st.textContent = "بانتظار تفويض Google…";
      const t = tok() || await googleToken();
      const cfg = await api("/api/config");
      if (!cfg.driveFolderId) throw new Error("مجلد Drive غير مضبوط في الخادم.");
      st.textContent = "جارٍ رفع الملف إلى Google Drive…";
      const up = await uploadToDrive(file, t, cfg.driveFolderId);
      if (!up.id) throw new Error("لم يُرجع Drive معرّف الملف.");
      st.textContent = "جارٍ حفظ البيانات…";
      await api("/api/register-upload", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ driveFileId: up.id, originalName: file.name, groupName, versionNumber, remark, sizeBytes: file.size, mimeType: file.type || "application/octet-stream" }) });
      form.reset(); $("groupHint").textContent = "";
      st.textContent = "تم الرفع، وأُرسل إشعار بالبريد.";
      toast("تم رفع الملف."); await loadFiles(true);
    } catch (err) { st.textContent = err.message; }
    finally { btn.disabled = false; }
  };

  $("fileList").addEventListener("click", async e => {
    const t = e.target.closest("[data-toggle]");
    if (t) { const k = t.dataset.toggle; open.has(k) ? open.delete(k) : open.add(k); render(); return; }
    const d = e.target.closest("[data-delete]");
    if (d && confirm("حذف هذا الإصدار نهائيًا؟")) {
      try { await api(`/api/files/${encodeURIComponent(d.dataset.delete)}`, { method: "DELETE" }); toast("تم الحذف."); await loadFiles(true); }
      catch (err) { toast(err.message); }
    }
  });
  $("searchInput").oninput = render;

  (async () => {
    if (!seen()) localStorage.setItem(SEEN, String(Date.now()));
    if (tok()) { try { isAdmin = !!(await api("/api/me")).admin; } catch { isAdmin = false; } }
    await loadFiles(true);
    setInterval(() => loadFiles(false), 60000);
  })();
})();
