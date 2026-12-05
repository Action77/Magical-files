
(() => {
  const API = (window.APP_CONFIG?.API_BASE || "").replace(/\/$/, "");
  const GOOGLE_CLIENT_ID = window.APP_CONFIG?.GOOGLE_CLIENT_ID || "";

  const $ = id => document.getElementById(id);

  let files = [];
  let isAdmin = false;
  let knownIds = new Set();

  const token = () => sessionStorage.getItem("fr_admin_token") || "";

  const headers = () => token()
    ? { Authorization: `Bearer ${token()}` }
    : {};

  const esc = value => String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));

  const fmtSize = size => {
    const n = Number(size || 0);
    return n < 1024 * 1024
      ? `${(n / 1024).toFixed(0)} KB`
      : `${(n / 1024 / 1024).toFixed(1)} MB`;
  };

  const toast = message => {
    $("toast").textContent = message;
    $("toast").classList.add("show");
    setTimeout(() => $("toast").classList.remove("show"), 2800);
  };

  async function api(path, options = {}) {
    const response = await fetch(`${API}${path}`, {
      ...options,
      headers: {
        ...headers(),
        ...(options.headers || {})
      }
    });

    const result = await response.json();

    if (!response.ok || result?.ok === false) {
      throw new Error(result?.error || `Request failed (${response.status})`);
    }

    return result;
  }

  function getGoogleAccessToken() {
    return new Promise((resolve, reject) => {
      if (!GOOGLE_CLIENT_ID || GOOGLE_CLIENT_ID === "PASTE_YOUR_CLIENT_ID_HERE") {
        reject(new Error("Google Client ID is missing in config.js."));
        return;
      }

      if (!window.google?.accounts?.oauth2) {
        reject(new Error("Google authentication library is not loaded. Refresh the page and try again."));
        return;
      }

      const client = google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: "https://www.googleapis.com/auth/drive",
        callback: response => {
          if (response.error || !response.access_token) {
            reject(new Error(response.error_description || response.error || "Google authorization failed."));
            return;
          }

          resolve(response.access_token);
        },
        error_callback: error => {
          reject(new Error(error.message || "Google authorization window was closed."));
        }
      });

      client.requestAccessToken();
    });
  }

  async function uploadToGoogleDrive(file, accessToken, folderId) {
    const mimeType = file.type || "application/octet-stream";

    const initResponse = await fetch(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": mimeType,
          "X-Upload-Content-Length": String(file.size)
        },
        body: JSON.stringify({
          name: file.name,
          parents: [folderId]
        })
      }
    );

    if (!initResponse.ok) {
      const message = await initResponse.text();
      throw new Error(`Could not start Google Drive upload: ${message}`);
    }

    const uploadUrl = initResponse.headers.get("Location");

    if (!uploadUrl) {
      throw new Error("Google Drive did not return an upload URL.");
    }

    const uploadResponse = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": mimeType
      },
      body: file
    });

    if (!uploadResponse.ok) {
      const message = await uploadResponse.text();
      throw new Error(`Google Drive upload failed: ${message}`);
    }

    return await uploadResponse.json();
  }

  function groupFiles(list) {
    const groups = new Map();

    list.forEach(file => {
      const key = (file.group_name || file.original_name).trim().toLowerCase();

      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(file);
    });

    return [...groups.values()].map(items => {
      items.sort((a, b) =>
        Number(b.version_number) - Number(a.version_number) ||
        b.created_at.localeCompare(a.created_at)
      );

      return {
        latest: items[0],
        older: items.slice(1)
      };
    }).sort((a, b) =>
      a.latest.group_name.localeCompare(b.latest.group_name)
    );
  }

  function fileCard(group) {
    const file = group.latest;
    const older = group.older;

    const ext = (file.original_name.split(".").pop() || "FILE")
      .slice(0, 4)
      .toUpperCase();

    const download = esc(file.download_url || "#");

    return `<article class="file-card">
      <div class="file-main">
        <div class="file-icon">${esc(ext)}</div>
        <div class="file-info">
          <div class="file-title">
            ${esc(file.original_name)}
            <span class="latest">LATEST · V${esc(file.version_number)}</span>
          </div>
          <div class="file-meta">
            ${esc(file.group_name)} · ${fmtSize(file.size_bytes)} · ${new Date(file.created_at).toLocaleString()}
          </div>
          <div class="remark">${esc(file.remark || "No remark added.")}</div>
        </div>
        <div class="file-actions">
          <a class="download-link" href="${download}" target="_blank" rel="noopener">↓ Download</a>
          ${isAdmin ? `<button class="btn btn-danger" data-delete="${esc(file.id)}">Delete</button>` : ""}
        </div>
      </div>

      ${older.length ? `
        <button class="version-toggle" data-toggle="${esc(file.id)}">
          ⌄ Show ${older.length} previous version${older.length === 1 ? "" : "s"}
        </button>

        <div class="versions hidden" id="versions-${esc(file.id)}">
          ${older.map(version => `
            <div class="version-row">
              <div>
                <strong>${esc(version.original_name)} · V${esc(version.version_number)}</strong>
                <div class="file-meta">
                  ${fmtSize(version.size_bytes)} · ${new Date(version.created_at).toLocaleString()}
                </div>
                <div class="remark">${esc(version.remark || "No remark added.")}</div>
              </div>
              <a class="download-link" href="${esc(version.download_url || "#")}" target="_blank" rel="noopener">↓ Download</a>
              ${isAdmin ? `<button class="btn btn-danger" data-delete="${esc(version.id)}">Delete</button>` : ""}
            </div>
          `).join("")}
        </div>
      ` : ""}
    </article>`;
  }

  function render() {
    const query = $("searchInput").value.trim().toLowerCase();

    const filtered = files.filter(file =>
      [
        file.original_name,
        file.group_name,
        file.remark
      ].join(" ").toLowerCase().includes(query)
    );

    const groups = groupFiles(filtered);

    $("fileCount").textContent = files.length;

    $("fileList").innerHTML = groups.length
      ? groups.map(fileCard).join("")
      : `<div class="empty">No matching files found.</div>`;

    $("adminPanel").classList.toggle("hidden", !isAdmin);
    $("loginBtn").classList.toggle("hidden", isAdmin);
    $("logoutBtn").classList.toggle("hidden", !isAdmin);
  }

  async function loadFiles(initial = false) {
    try {
      const data = await api("/api/files");
      const next = data.files || [];

      if (!initial) {
        const newFiles = next.filter(file => !knownIds.has(file.id));

        if (newFiles.length && "Notification" in window &&
            Notification.permission === "granted") {
          const file = newFiles[0];

          const notification = new Notification("New file uploaded", {
            body: `${file.original_name}\n${file.remark || ""}`,
            tag: file.id
          });

          notification.onclick = () => {
            window.open(file.download_url, "_blank", "noopener");
            notification.close();
          };
        }
      }

      files = next;
      knownIds = new Set(files.map(file => file.id));

      const used = files.reduce(
        (sum, file) => sum + Number(file.size_bytes || 0),
        0
      );

      $("storageNotice").classList.toggle(
        "hidden",
        used < 8 * 1024 * 1024 * 1024
      );

      $("storageNotice").textContent =
        `Storage warning: approximately ${(used / 1024 / 1024 / 1024).toFixed(2)} GB is recorded in the repository.`;

      render();

    } catch (error) {
      $("fileList").innerHTML =
        `<div class="empty">${esc(error.message)}</div>`;
    }
  }

  $("loginBtn").onclick = () => $("loginDialog").showModal();

  $("closeLogin").onclick = () => $("loginDialog").close();

  $("loginForm").onsubmit = async event => {
    event.preventDefault();

    $("loginStatus").textContent = "Signing in…";

    try {
      const password = new FormData(event.currentTarget).get("password");

      const result = await api("/api/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ password })
      });

      sessionStorage.setItem("fr_admin_token", result.token);

      isAdmin = true;

      $("loginDialog").close();
      event.currentTarget.reset();

      await loadFiles(true);
      toast("Admin access enabled.");

    } catch (error) {
      $("loginStatus").textContent = error.message;
    }
  };

  $("logoutBtn").onclick = () => {
    sessionStorage.removeItem("fr_admin_token");
    isAdmin = false;
    render();
    toast("Signed out.");
  };

  $("uploadForm").onsubmit = async event => {
    event.preventDefault();

    if (!isAdmin || !token()) {
      $("uploadStatus").textContent = "Admin login is required.";
      return;
    }

    const form = new FormData(event.currentTarget);

    const file = form.get("file");
    const groupName = String(form.get("groupName") || "").trim();
    const versionNumber = Number(form.get("versionNumber"));
    const remark = String(form.get("remark") || "").trim();

    if (!file || !file.size) {
      $("uploadStatus").textContent = "Please choose a file.";
      return;
    }

    if (file.size > 50 * 1024 * 1024) {
      $("uploadStatus").textContent = "File exceeds the 50 MB limit.";
      return;
    }

    if (!groupName || !Number.isInteger(versionNumber) || versionNumber < 1) {
      $("uploadStatus").textContent = "Enter a valid group name and version number.";
      return;
    }

    const submitButton = event.currentTarget.querySelector('button[type="submit"]');
    submitButton.disabled = true;

    try {
      $("uploadStatus").textContent = "Waiting for Google authorization…";

      const accessToken = await getGoogleAccessToken();

      $("uploadStatus").textContent = "Preparing Google Drive upload…";

      const config = await api("/api/config");

      if (!config.driveFolderId) {
        throw new Error("Google Drive repository folder is not configured.");
      }

      $("uploadStatus").textContent = "Uploading file directly to Google Drive…";

      const uploaded = await uploadToGoogleDrive(
        file,
        accessToken,
        config.driveFolderId
      );

      if (!uploaded.id) {
        throw new Error("Google Drive did not return a file ID.");
      }

      $("uploadStatus").textContent = "Saving file information…";

      await api("/api/register-upload", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          driveFileId: uploaded.id,
          originalName: file.name,
          groupName,
          versionNumber,
          remark,
          sizeBytes: file.size,
          mimeType: file.type || "application/octet-stream"
        })
      });

      event.currentTarget.reset();

      $("uploadStatus").textContent = "Upload completed.";
      toast("File uploaded successfully.");

      await loadFiles(true);

    } catch (error) {
      $("uploadStatus").textContent = error.message;
    } finally {
      submitButton.disabled = false;
    }
  };

  $("fileList").addEventListener("click", async event => {
    const toggle = event.target.closest("[data-toggle]");

    if (toggle) {
      $(`versions-${toggle.dataset.toggle}`).classList.toggle("hidden");

      toggle.textContent = toggle.textContent.includes("Show")
        ? "⌃ Hide previous versions"
        : "⌄ Show previous versions";
    }

    const deleteButton = event.target.closest("[data-delete]");

    if (deleteButton && confirm("Delete this file version?")) {
      try {
        await api(`/api/files/${encodeURIComponent(deleteButton.dataset.delete)}`, {
          method: "DELETE"
        });

        toast("File deleted.");
        await loadFiles(true);

      } catch (error) {
        toast(error.message);
      }
    }
  });

  $("searchInput").oninput = render;

  $("notifyBtn").onclick = async () => {
    if (!("Notification" in window)) {
      return toast("This browser does not support notifications.");
    }

    const permission = await Notification.requestPermission();

    toast(
      permission === "granted"
        ? "Notifications enabled while the site is open."
        : "Notification permission was not granted."
    );
  };

  async function start() {
    try {
      const me = await api("/api/me");
      isAdmin = !!me.admin;
    } catch {
      isAdmin = false;
    }

    await loadFiles(true);

    setInterval(() => loadFiles(false), 60000);
  }

  start();
})();
