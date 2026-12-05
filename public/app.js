(() => {
  const C = window.APP_CONFIG || {}, API = (C.API_BASE || "").replace(/\/$/, ""), CID = C.GOOGLE_CLIENT_ID || "", VAPID = C.VAPID_PUBLIC_KEY || "", MAX = (C.MAX_MB || 50) * 1048576;
  const $ = id => document.getElementById(id);
  let files = [], isAdmin = false, known = new Set();
  const open = new Set(), SK = "mf_tok", SEEN = "mf_seen";
  const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
  const pushOK = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const tok = () => { try { const t = JSON.parse(sessionStorage.getItem(SK) || "null"); return t && t.exp > Date.now() ? t.v : ""; } catch { return ""; } };
  const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const fmtSize = n => (n = Number(n || 0)) < 1048576 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1048576).toFixed(1)} MB`;
  const fmtDate = s => new Date(s).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  const toast = m => { const t = $("toast"); t.textContent = m; t.classList.add("show"); setTimeout(() => t.classList.remove("show"), 3200); };

  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});

  async function api(path, o = {}) {
    let r, j;
    try { r = await fetch(API + path, { ...o, headers: { ...(tok() ? { Authorization: `Bearer ${tok()}` } : {}), ...(o.headers || {}) } }); j = await r.json(); }
    catch { throw new Error("Could not reach the server."); }
    if (!r.ok || j?.ok === false) throw new Error(j?.error || `Request failed (${r.status})`);
    return j;
  }
  const post = (path, body) => api(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  function googleToken() {
    return new Promise((res, rej) => {
      if (!CID) return rej(new Error("Google Client ID is missing in config.js."));
      if (!window.google?.accounts?.oauth2) return rej(new Error("Google sign-in did not load. Refresh and try again."));
      google.accounts.oauth2.initTokenClient({
        client_id: CID, scope: "https://www.googleapis.com/auth/drive email",
        callback: r => {
          if (r.error || !r.access_token) return rej(new Error(r.error_description || r.error || "Google authorization failed."));
          sessionStorage.setItem(SK, JSON.stringify({ v: r.access_token, exp: Date.now() + (Number(r.expires_in || 3600) - 60) * 1000 }));
          res(r.access_token);
        },
        error_callback: e => rej(new Error(e.message || "The Google window was closed."))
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
    if (!init.ok) throw new Error("Could not start the Drive upload: " + await init.text());
    const url = init.headers.get("Location");
    if (!url) throw new Error("Drive did not return an upload URL.");
    const up = await fetch(url, { method: "PUT", headers: { "Content-Type": type }, body: file });
    if (!up.ok) throw new Error("Drive upload failed: " + await up.text());
    return up.json();
  }

  // ---- versions: group and version come from the file name ----
  // "JP Update-7.4 Frm 04 Dec 25" -> group "JP Update", version "7.4", extra "Frm 04 Dec 25"
  function parseName(name) {
    const base = name.replace(/\.[^.]+$/, "").trim();
    const m = base.match(/^(.*?)[\s_\-.(\[]+(?:(?:v|ver|version)[\s_\-.]*(\d+(?:\.\d+)*)|(\d{1,3}(?:\.\d+)*))(?=$|[\s_\-)\]])(.*)$/i);
    if (!m || !m[1].trim()) return { group: base, version: "", extra: "" };
    return { group: m[1].replace(/[_\-.\s]+$/, "").trim(), version: m[2] || m[3], extra: m[4].replace(/^[\s_\-.)\]]+|[\s_\-.(\[]+$/g, "").trim() };
  }
  const cleanName = (group, ver, orig) => `${group} V${ver}${(orig.match(/\.[^.]+$/) || [""])[0]}`;
  // older uploads whose group was the whole file name: split them into group / version / remark
  function heal(f) {
    const base = String(f.original_name || "").replace(/\.[^.]+$/, "").trim();
    if (!f.group_name || f.group_name.trim() !== base) return f;
    const p = parseName(base);
    if (!p.version) return f;
    return { ...f, group_name: p.group, version_number: p.version, original_name: cleanName(p.group, p.version, f.original_name),
      remark: [p.extra, f.remark].filter(Boolean).join(" · ") };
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

  // ---- list ----
  const ext = f => (f.original_name.split(".").pop() || "FILE").slice(0, 4).toUpperCase();
  function card(g) {
    const f = g.latest, n = g.older.length, isOpen = open.has(g.key), fresh = Date.now() - new Date(f.created_at) < 2592e5;
    const del = id => isAdmin ? `<button class="btn dng" data-delete="${esc(id)}">Delete</button>` : "";
    return `<article class="card"><div class="row">
      <div class="ext">${esc(ext(f))}</div>
      <div class="info"><h3>${esc(f.original_name)}</h3>
        <div class="meta"><span class="chip">Latest · v${esc(f.version_number)}</span>${fresh ? '<span class="chip new">New</span>' : ""}<span>${fmtSize(f.size_bytes)}</span><span>${fmtDate(f.created_at)}</span></div>
        <p class="rem">${esc(f.remark)}</p></div>
      <div class="side"><a class="btn pri" href="${esc(f.download_url)}" target="_blank" rel="noopener">Download</a>${del(f.id)}</div></div>
      ${n ? `<button class="more" data-toggle="${esc(g.key)}" aria-expanded="${isOpen}">${isOpen ? "Hide" : "Show"} previous versions (${n})</button>` : ""}
      ${n && isOpen ? `<div class="old">${g.older.map(o => `<div class="row"><div class="info"><h3>${esc(o.original_name)}</h3>
        <div class="meta"><span>v${esc(o.version_number)}</span><span>${fmtSize(o.size_bytes)}</span><span>${fmtDate(o.created_at)}</span></div><p class="rem">${esc(o.remark)}</p></div>
        <div class="side"><a class="btn" href="${esc(o.download_url)}" target="_blank" rel="noopener">Download</a>${del(o.id)}</div></div>`).join("")}</div>` : ""}
    </article>`;
  }
  function render() {
    const q = $("searchInput").value.trim().toLowerCase();
    const gs = groupFiles(files.filter(f => [f.original_name, f.group_name, f.remark].join(" ").toLowerCase().includes(q)));
    $("count").textContent = `${groupFiles(files).length} files · ${files.length} versions`;
    $("fileList").innerHTML = gs.length ? gs.map(card).join("") : `<div class="empty">${files.length ? "No matching files." : "No files yet."}</div>`;
    $("adminPanel").classList.toggle("hidden", !isAdmin);
    $("loginBtn").classList.toggle("hidden", isAdmin);
    $("logoutBtn").classList.toggle("hidden", !isAdmin);
    const n = unseen().length; $("bellCount").textContent = n; $("bellCount").classList.toggle("hidden", !n);
  }

  // ---- notifications ----
  const seen = () => Number(localStorage.getItem(SEEN) || 0);
  const unseen = () => files.filter(f => new Date(f.created_at) > seen());
  async function loadFiles(initial) {
    try {
      const next = ((await api("/api/files")).files || []).map(heal);
      if (!initial) { const fresh = next.filter(f => !known.has(f.id)); if (fresh.length) toast(`New file: ${fresh[0].original_name} (v${fresh[0].version_number})`); }
      files = next; known = new Set(files.map(f => f.id));
      const used = files.reduce((s, f) => s + Number(f.size_bytes || 0), 0);
      $("storageNotice").classList.toggle("hidden", used < 8 * 1073741824);
      $("storageNotice").textContent = `Heads up: about ${(used / 1073741824).toFixed(2)} GB of files are recorded. Free Google Drive storage is 15 GB.`;
      render();
    } catch (e) { if (initial) $("fileList").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }
  const getSub = async () => { if (!pushOK) return null; const reg = await navigator.serviceWorker.getRegistration(); return reg ? reg.pushManager.getSubscription() : null; };
  const urlB64 = s => { const r = atob((s + "=".repeat((4 - s.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from([...r].map(c => c.charCodeAt(0))); };
  async function pushUI() {
    const btn = $("pushBtn"), note = $("pushNote");
    if (isIOS && !standalone) { note.textContent = "On iPhone: tap Share, then Add to Home Screen. Open Magical Files from your Home Screen and turn notifications on here."; btn.classList.add("hidden"); return; }
    if (!pushOK) { note.textContent = "This browser does not support push notifications."; btn.classList.add("hidden"); return; }
    btn.classList.remove("hidden");
    const on = !!(await getSub()) && Notification.permission === "granted";
    btn.textContent = on ? "Turn off notifications" : "Turn on notifications";
    btn.classList.toggle("pri", !on);
    note.textContent = on ? "You will get a notification for every new upload, even when the site is closed." : Notification.permission === "denied" ? "Notifications are blocked. Allow them for this site in your browser or phone settings." : "";
  }
  $("pushBtn").onclick = async () => {
    try {
      if (await getSub()) { const s = await getSub(); await post("/api/unsubscribe", { endpoint: s.endpoint }).catch(() => {}); await s.unsubscribe(); toast("Notifications are off."); }
      else {
        if (!VAPID) throw new Error("Push notifications are not configured yet.");
        if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications were not allowed.");
        const reg = await navigator.serviceWorker.register("sw.js"); await navigator.serviceWorker.ready;
        const sub = (await reg.pushManager.getSubscription()) || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(VAPID) });
        await post("/api/subscribe", sub.toJSON());
        toast("Notifications are on.");
      }
    } catch (e) { toast(e.message); }
    pushUI();
  };
  $("bellBtn").onclick = () => {
    const list = unseen().length ? unseen() : [...files].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 5);
    $("bellList").innerHTML = list.length ? list.map(f => `<div><a href="${esc(f.download_url)}" target="_blank" rel="noopener">${esc(f.original_name)}</a><div>Version ${esc(f.version_number)}</div><div class="mut">${esc(f.remark)}</div></div>`).join("") : '<p class="mut">No notifications yet.</p>';
    $("bellDialog").showModal(); pushUI();
    localStorage.setItem(SEEN, String(Date.now())); render();
  };
  $("bellClose").onclick = () => $("bellDialog").close();

  // ---- admin ----
  $("loginBtn").onclick = async () => {
    try {
      await googleToken();
      if (!(await api("/api/me")).admin) { sessionStorage.removeItem(SK); return toast("This account is not an admin."); }
      isAdmin = true; render(); toast("Signed in.");
    } catch (e) { toast(e.message); }
  };
  $("logoutBtn").onclick = () => { sessionStorage.removeItem(SK); isAdmin = false; render(); toast("Signed out."); };

  const form = $("uploadForm"), fld = ["groupName", "versionNumber", "remark"];
  const isMulti = () => form.elements.file.files.length > 1;
  form.elements.file.onchange = () => {
    const list = [...form.elements.file.files], multi = list.length > 1;
    fld.forEach(n => { const el = form.elements[n]; el.disabled = multi; if (n !== "remark") el.required = !multi; if (multi) el.value = ""; });
    $("groupHint").style.whiteSpace = "pre-line";
    if (!list.length) return hint();
    if (multi) {
      $("groupHint").textContent = `${list.length} files. Group, version and remark are read from each file name:\n` + list.map(f => {
        const p = parseName(f.name);
        return `• ${f.name} → ${p.group} V${p.version || "next"}${p.extra ? " · " + p.extra : ""}`;
      }).join("\n");
      return;
    }
    const f = list[0], p = parseName(f.name);
    form.elements.groupName.value = p.group;
    form.elements.versionNumber.value = p.version || nextVersion(p.group);
    const rm = form.elements.remark; if (!rm.value.trim() || rm.dataset.auto === "1") { rm.value = p.extra; rm.dataset.auto = p.extra ? "1" : ""; }
    hint();
  };
  form.elements.groupName.oninput = hint;
  function hint() {
    if (isMulti()) return;
    const g = form.elements.groupName.value.trim();
    const items = g ? files.filter(f => keyOf(f) === g.toLowerCase()).sort(byVer) : [];
    $("groupHint").textContent = items.length ? `Existing group. Its latest version is v${items[0].version_number}; this upload becomes a new version.` : g ? "New group." : "";
  }
  form.onsubmit = async e => {
    e.preventDefault();
    const list = [...form.elements.file.files], multi = list.length > 1;
    const st = $("uploadStatus"), btn = form.querySelector('[type="submit"]');
    if (!list.length) return st.textContent = "Choose a file.";
    const big = list.find(f => !f.size || f.size > MAX);
    if (big) return st.textContent = big.size ? `${big.name} is larger than ${C.MAX_MB || 50} MB.` : `${big.name} is empty.`;
    if (!multi && (!form.elements.groupName.value.trim() || !/^\d+(\.\d+)*$/.test(form.elements.versionNumber.value.trim()))) return st.textContent = "Enter a group name and a valid version number.";
    const manual = multi ? null : { groupName: form.elements.groupName.value.trim(), versionNumber: form.elements.versionNumber.value.trim(), remark: form.elements.remark.value.trim() };
    btn.disabled = true;
    const failed = []; let done = 0;
    try {
      st.textContent = "Waiting for Google authorization…";
      const t = tok() || await googleToken();
      const cfg = await api("/api/config");
      if (!cfg.driveFolderId) throw new Error("The Drive folder is not configured on the server.");
      for (const [i, f0] of list.entries()) {
        const label = multi ? `(${i + 1}/${list.length}) ` : "";
        try {
          const p = parseName(f0.name);
          const groupName = manual ? manual.groupName : p.group;
          const versionNumber = manual ? manual.versionNumber : (p.version || nextVersion(groupName));
          const remark = manual ? manual.remark : p.extra;
          const file = new File([f0], cleanName(groupName, versionNumber, f0.name), { type: f0.type });
          st.textContent = `${label}Uploading ${file.name} to Google Drive…`;
          const up = await uploadToDrive(file, t, cfg.driveFolderId);
          if (!up.id) throw new Error("Drive did not return a file ID.");
          st.textContent = `${label}Saving file details and sending notifications…`;
          await post("/api/register-upload", { driveFileId: up.id, originalName: file.name, groupName, versionNumber, remark, sizeBytes: file.size, mimeType: file.type || "application/octet-stream" });
          done++; await loadFiles(true);
        } catch (err) { failed.push(`${f0.name}: ${err.message}`); }
      }
      if (done) { form.reset(); fld.forEach(n => { form.elements[n].disabled = false; }); form.elements.groupName.required = form.elements.versionNumber.required = true; $("groupHint").textContent = ""; }
      st.textContent = failed.length ? `Uploaded ${done} of ${list.length}. Failed:\n${failed.join("\n")}` : (multi ? `Uploaded ${done} files. Subscribers have been notified.` : "Uploaded. Subscribers have been notified.");
      toast(done ? (multi ? `${done} files uploaded.` : "File uploaded.") : "Upload failed.");
    } catch (err) { st.textContent = err.message; }
    finally { btn.disabled = false; }
  };

  $("fileList").addEventListener("click", async e => {
    const t = e.target.closest("[data-toggle]");
    if (t) { const k = t.dataset.toggle; open.has(k) ? open.delete(k) : open.add(k); render(); return; }
    const d = e.target.closest("[data-delete]");
    if (d && confirm("Delete this version permanently?")) {
      try { await api(`/api/files/${encodeURIComponent(d.dataset.delete)}`, { method: "DELETE" }); toast("Deleted."); await loadFiles(true); }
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
