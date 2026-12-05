(() => {
  const API = (window.APP_CONFIG?.API_BASE || "").replace(/\/$/, "");
  const $ = (id) => document.getElementById(id);
  let files = [];
  let isAdmin = false;
  let knownIds = new Set();
  let pollTimer;

  const token = () => sessionStorage.getItem("fr_admin_token") || "";
  const headers = () => token() ? { Authorization: `Bearer ${token()}` } : {};
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  const fmtSize = n => n < 1024*1024 ? `${(n/1024).toFixed(0)} KB` : `${(n/1024/1024).toFixed(1)} MB`;
  const toast = msg => { $("toast").textContent = msg; $("toast").classList.add("show"); setTimeout(()=>$("toast").classList.remove("show"),2800); };

  async function api(path, options={}) {
    if (!API || API.includes("YOUR-WORKER")) throw new Error("Set API_BASE in public/config.js first.");
    const res = await fetch(`${API}${path}`, { ...options, headers: { ...headers(), ...(options.headers||{}) } });
    const type = res.headers.get("content-type") || "";
    const body = type.includes("application/json") ? await res.json() : await res.text();
    if (!res.ok) throw new Error(body?.error || body || `Request failed (${res.status})`);
    return body;
  }

  function groupFiles(list) {
    const groups = new Map();
    list.forEach(f => {
      const key = (f.group_name || f.original_name).trim().toLowerCase();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(f);
    });
    return [...groups.values()].map(items => {
      items.sort((a,b) => Number(b.version_number)-Number(a.version_number) || b.created_at.localeCompare(a.created_at));
      return { latest: items[0], older: items.slice(1) };
    }).sort((a,b) => a.latest.group_name.localeCompare(b.latest.group_name));
  }

  function fileCard(group) {
    const f = group.latest;
    const older = group.older;
    const ext = (f.original_name.split(".").pop() || "FILE").slice(0,4).toUpperCase();
    const download = `${API}/api/download/${encodeURIComponent(f.id)}`;
    return `<article class="file-card">
      <div class="file-main">
        <div class="file-icon">${esc(ext)}</div>
        <div class="file-info">
          <div class="file-title">${esc(f.original_name)} <span class="latest">LATEST · V${esc(f.version_number)}</span></div>
          <div class="file-meta">${esc(f.group_name)} · ${fmtSize(f.size_bytes)} · ${new Date(f.created_at).toLocaleString()}</div>
          <div class="remark">${esc(f.remark || "No remark added.")}</div>
        </div>
        <div class="file-actions"><a class="download-link" href="${download}">↓ Download</a>${isAdmin ? `<button class="btn btn-danger" data-delete="${esc(f.id)}">Delete</button>` : ""}</div>
      </div>
      ${older.length ? `<button class="version-toggle" data-toggle="${esc(f.id)}">⌄ Show ${older.length} previous version${older.length===1?"":"s"}</button>
      <div class="versions hidden" id="versions-${esc(f.id)}">${older.map(v => `<div class="version-row"><div><strong>${esc(v.original_name)} · V${esc(v.version_number)}</strong><div class="file-meta">${fmtSize(v.size_bytes)} · ${new Date(v.created_at).toLocaleString()}</div><div class="remark">${esc(v.remark || "No remark added.")}</div></div><a class="download-link" href="${API}/api/download/${encodeURIComponent(v.id)}">↓ Download</a>${isAdmin ? `<button class="btn btn-danger" data-delete="${esc(v.id)}">Delete</button>` : ""}</div>`).join("")}</div>` : ""}
    </article>`;
  }

  function render() {
    const q = $("searchInput").value.trim().toLowerCase();
    const filtered = files.filter(f => [f.original_name,f.group_name,f.remark].join(" ").toLowerCase().includes(q));
    const groups = groupFiles(filtered);
    $("fileCount").textContent = files.length;
    $("fileList").innerHTML = groups.length ? groups.map(fileCard).join("") : `<div class="empty">No matching files found.</div>`;
    $("adminPanel").classList.toggle("hidden", !isAdmin);
    $("loginBtn").classList.toggle("hidden", isAdmin);
    $("logoutBtn").classList.toggle("hidden", !isAdmin);
  }

  async function loadFiles(initial=false) {
    try {
      const data = await api("/api/files");
      const next = data.files || [];
      if (!initial) {
        const newOnes = next.filter(f => !knownIds.has(f.id));
        if (newOnes.length && Notification.permission === "granted") {
          const f = newOnes[0];
          const n = new Notification("New file uploaded", { body: `${f.original_name}\n${f.remark || ""}`, tag: f.id });
          n.onclick = () => { window.focus(); window.location.href = `${API}/api/download/${encodeURIComponent(f.id)}`; n.close(); };
        }
      }
      files = next;
      knownIds = new Set(files.map(f=>f.id));
      const used = files.reduce((s,f)=>s+Number(f.size_bytes||0),0);
      $("storageNotice").classList.toggle("hidden", used < 8*1024*1024*1024);
      $("storageNotice").textContent = `Storage warning: approximately ${(used/1024/1024/1024).toFixed(2)} GB is recorded in the repository. Review usage before reaching the 10 GB free allowance.`;
      render();
    } catch(e) { $("fileList").innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
  }

  $("loginBtn").onclick = () => $("loginDialog").showModal();
  $("closeLogin").onclick = () => $("loginDialog").close();
  $("loginForm").onsubmit = async e => {
    e.preventDefault();
    $("loginStatus").textContent = "Signing in…";
    try {
      const password = new FormData(e.currentTarget).get("password");
      const result = await api("/api/login", { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({password}) });
      sessionStorage.setItem("fr_admin_token", result.token);
      isAdmin = true; $("loginDialog").close(); e.currentTarget.reset(); await loadFiles(true); toast("Admin access enabled.");
    } catch(err) { $("loginStatus").textContent = err.message; }
  };
  $("logoutBtn").onclick = () => { sessionStorage.removeItem("fr_admin_token"); isAdmin=false; render(); toast("Signed out."); };
  $("uploadForm").onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const file = fd.get("file");
    if (!file || !file.size) return;
    if (file.size > 50*1024*1024) { $("uploadStatus").textContent = "File exceeds the 50 MB limit."; return; }
    $("uploadStatus").textContent = "Uploading…";
    try {
      await api("/api/upload", { method:"POST", body:fd });
      e.currentTarget.reset(); $("uploadStatus").textContent = "Upload completed."; toast("File uploaded successfully."); await loadFiles(true);
    } catch(err) { $("uploadStatus").textContent = err.message; }
  };
  $("fileList").addEventListener("click", async e => {
    const toggle = e.target.closest("[data-toggle]");
    if (toggle) { $(`versions-${toggle.dataset.toggle}`).classList.toggle("hidden"); toggle.textContent = toggle.textContent.includes("Show") ? "⌃ Hide previous versions" : "⌄ Show previous versions"; }
    const del = e.target.closest("[data-delete]");
    if (del && confirm("Delete this file version permanently?")) {
      try { await api(`/api/files/${encodeURIComponent(del.dataset.delete)}`, {method:"DELETE"}); toast("File deleted."); await loadFiles(true); }
      catch(err) { toast(err.message); }
    }
  });
  $("searchInput").oninput = render;
  $("notifyBtn").onclick = async () => {
    if (!("Notification" in window)) return toast("This browser does not support notifications.");
    const p = await Notification.requestPermission();
    toast(p === "granted" ? "Notifications enabled while the site is open." : "Notification permission was not granted.");
  };

  async function start() {
    try { const me = await api("/api/me"); isAdmin = !!me.admin; } catch { isAdmin=false; }
    await loadFiles(true);
    pollTimer = setInterval(() => loadFiles(false), 60000);
  }
  start();
})();