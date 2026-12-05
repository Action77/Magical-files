
function doPost(e) {
  try {
    const payload = JSON.parse(
      e.postData && e.postData.contents ? e.postData.contents : "{}"
    );

    const properties = PropertiesService.getScriptProperties();
    const expectedSecret = properties.getProperty("BACKEND_SECRET");

    if (!expectedSecret || payload.secret !== expectedSecret) {
      return apiJson({ ok: false, error: "Unauthorized request." });
    }

    const method = String(payload.method || "GET").toUpperCase();
    const path = normalizeApiPath(payload.path || "");
    const body = payload.body || {};
    const token = String(payload.authorization || "");

    if (method === "POST" && path === "/api/login") {
      return apiJson(apiLogin(body));
    }

    if (method === "GET" && path === "/api/me") {
      return apiJson({ admin: isAdminToken(token) });
    }

    if (method === "GET" && path === "/api/files") {
      return apiJson({ files: getRepositoryFiles() });
    }

    if (method === "POST" && path === "/api/register-upload") {
      if (!isAdminToken(token)) {
        return apiJson({ ok: false, error: "Admin access required." });
      }
      return apiJson(registerUploadedFile(body));
    }

    const deleteMatch = path.match(/^\/api\/files\/([a-zA-Z0-9_-]+)$/);

    if (method === "DELETE" && deleteMatch) {
      if (!isAdminToken(token)) {
        return apiJson({ ok: false, error: "Admin access required." });
      }
      return apiJson(deleteRepositoryFile(deleteMatch[1]));
    }

    return apiJson({ ok: false, error: "Unknown API endpoint." });

  } catch (error) {
    return apiJson({
      ok: false,
      error: error.message || "Server error."
    });
  }
}

function normalizeApiPath(path) {
  let value = String(path || "");

  const marker = value.indexOf("/api/");
  if (marker >= 0) {
    return value.substring(marker);
  }

  const functionMarker = value.indexOf("/.netlify/functions/api/");
  if (functionMarker >= 0) {
    return "/api/" + value.substring(functionMarker + 25);
  }

  return value;
}

function apiLogin(body) {
  const properties = PropertiesService.getScriptProperties();
  const password = properties.getProperty("ADMIN_PASSWORD");
  const secret = properties.getProperty("BACKEND_SECRET");

  if (!password || !secret) {
    throw new Error("Admin authentication is not configured.");
  }

  if (String(body.password || "") !== password) {
    throw new Error("Incorrect password.");
  }

  const payload = {
    role: "admin",
    exp: Math.floor(Date.now() / 1000) + 8 * 60 * 60
  };

  const data = Utilities.base64EncodeWebSafe(
    JSON.stringify(payload)
  ).replace(/=+$/g, "");

  const signature = Utilities.base64EncodeWebSafe(
    Utilities.computeHmacSha256Signature(data, secret)
  ).replace(/=+$/g, "");

  return {
    token: data + "." + signature
  };
}

function isAdminToken(token) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 2) return false;

    const secret = PropertiesService
      .getScriptProperties()
      .getProperty("BACKEND_SECRET");

    if (!secret) return false;

    const expectedSignature = Utilities.base64EncodeWebSafe(
      Utilities.computeHmacSha256Signature(parts[0], secret)
    ).replace(/=+$/g, "");

    if (parts[1] !== expectedSignature) return false;

    const decoded = Utilities.newBlob(
      Utilities.base64DecodeWebSafe(parts[0])
    ).getDataAsString();

    const payload = JSON.parse(decoded);

    return payload.role === "admin" &&
      Number(payload.exp) > Math.floor(Date.now() / 1000);

  } catch (error) {
    return false;
  }
}

function getRepositorySheet() {
  const properties = PropertiesService.getScriptProperties();
  const spreadsheetId = properties.getProperty("SPREADSHEET_ID");

  if (!spreadsheetId) {
    throw new Error("Spreadsheet ID is missing.");
  }

  const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  const sheet = spreadsheet.getSheetByName("Files");

  if (!sheet) {
    throw new Error("Files sheet was not found.");
  }

  const requiredHeaders = [
    "File_ID",
    "File_Name",
    "Drive_File_ID",
    "Group_Name",
    "Version",
    "Admin_Remark",
    "Uploaded_At",
    "Uploaded_By",
    "Size_Bytes",
    "Mime_Type"
  ];

  const currentLastColumn = Math.max(sheet.getLastColumn(), 1);
  const currentHeaders = sheet
    .getRange(1, 1, 1, currentLastColumn)
    .getValues()[0];

  requiredHeaders.forEach(header => {
    if (!currentHeaders.includes(header)) {
      const newColumn = sheet.getLastColumn() + 1;
      sheet.getRange(1, newColumn).setValue(header);
    }
  });

  return sheet;
}

function getHeaderMap(sheet) {
  const headers = sheet
    .getRange(1, 1, 1, sheet.getLastColumn())
    .getValues()[0];

  const map = {};
  headers.forEach((header, index) => {
    map[String(header)] = index;
  });

  return map;
}

function getRepositoryFiles() {
  const sheet = getRepositorySheet();
  const lastRow = sheet.getLastRow();

  if (lastRow < 2) return [];

  const values = sheet
    .getRange(2, 1, lastRow - 1, sheet.getLastColumn())
    .getValues();

  const headers = getHeaderMap(sheet);

  return values
    .filter(row => row[headers.File_ID] && row[headers.Drive_File_ID])
    .map(row => {
      const driveId = String(row[headers.Drive_File_ID]);
      const fileName = String(row[headers.File_Name] || "download");

      return {
        id: String(row[headers.File_ID]),
        original_name: fileName,
        group_name: String(row[headers.Group_Name] || fileName),
        version_number: Number(row[headers.Version] || 1),
        remark: String(row[headers.Admin_Remark] || ""),
        created_at: toIsoDate(row[headers.Uploaded_At]),
        size_bytes: Number(row[headers.Size_Bytes] || 0),
        mime_type: String(row[headers.Mime_Type] || "application/octet-stream"),
        download_url: "https://drive.google.com/uc?export=download&id=" +
          encodeURIComponent(driveId)
      };
    });
}

function toIsoDate(value) {
  if (value instanceof Date) return value.toISOString();

  const date = new Date(value);
  return isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function registerUploadedFile(body) {
  const driveFileId = String(body.driveFileId || "").trim();
  const originalName = String(body.originalName || "").trim();
  const groupName = String(body.groupName || "").trim();
  const versionNumber = Number(body.versionNumber);
  const remark = String(body.remark || "").trim().slice(0, 1000);
  const sizeBytes = Number(body.sizeBytes || 0);
  const mimeType = String(body.mimeType || "application/octet-stream");

  if (!driveFileId || !originalName || !groupName ||
      !Number.isInteger(versionNumber) || versionNumber < 1) {
    throw new Error("Invalid file information.");
  }

  if (groupName.length > 100 || originalName.length > 180) {
    throw new Error("File name or group name is too long.");
  }

  const file = DriveApp.getFileById(driveFileId);
  const properties = PropertiesService.getScriptProperties();
  const folderId = properties.getProperty("REPOSITORY_FOLDER_ID");

  if (!folderId) throw new Error("Repository folder ID is missing.");

  if (file.getParents().hasNext() &&
      file.getParents().next().getId() !== folderId) {
    throw new Error("The uploaded file is not in the repository folder.");
  }

  file.setSharing(
    DriveApp.Access.ANYONE_WITH_LINK,
    DriveApp.Permission.VIEW
  );

  const sheet = getRepositorySheet();
  const headers = getHeaderMap(sheet);
  const row = new Array(sheet.getLastColumn()).fill("");

  const id = Utilities.getUuid();
  const now = new Date();

  row[headers.File_ID] = id;
  row[headers.File_Name] = originalName;
  row[headers.Drive_File_ID] = driveFileId;
  row[headers.Group_Name] = groupName;
  row[headers.Version] = versionNumber;
  row[headers.Admin_Remark] = remark;
  row[headers.Uploaded_At] = now;
  row[headers.Uploaded_By] = "Admin";
  row[headers.Size_Bytes] = sizeBytes;
  row[headers.Mime_Type] = mimeType;

  sheet.appendRow(row);

  return { ok: true, id: id };
}

function deleteRepositoryFile(fileId) {
  const sheet = getRepositorySheet();
  const headers = getHeaderMap(sheet);
  const lastRow = sheet.getLastRow();

  if (lastRow < 2) {
    throw new Error("File not found.");
  }

  const values = sheet
    .getRange(2, 1, lastRow - 1, sheet.getLastColumn())
    .getValues();

  for (let i = 0; i < values.length; i++) {
    if (String(values[i][headers.File_ID]) === String(fileId)) {
      const driveFileId = String(values[i][headers.Drive_File_ID]);

      DriveApp.getFileById(driveFileId).setTrashed(true);
      sheet.deleteRow(i + 2);

      return { ok: true };
    }
  }

  throw new Error("File not found.");
}

function apiJson(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

function testBackendConnection() {
  const properties = PropertiesService.getScriptProperties();

  const secret = properties.getProperty("BACKEND_SECRET");
  const adminPassword = properties.getProperty("ADMIN_PASSWORD");
  const folderId = properties.getProperty("REPOSITORY_FOLDER_ID");
  const spreadsheetId = properties.getProperty("SPREADSHEET_ID");

  if (!secret || !adminPassword || !folderId || !spreadsheetId) {
    throw new Error("Required settings are missing.");
  }

  const folder = DriveApp.getFolderById(folderId);
  const spreadsheet = SpreadsheetApp.openById(spreadsheetId);
  const sheet = spreadsheet.getSheetByName("Files");

  if (!sheet) {
    throw new Error("Files sheet is missing.");
  }

  Logger.log("Backend connection: Ready");
  Logger.log("Drive: " + folder.getName());
  Logger.log("Database: " + spreadsheet.getName());
  Logger.log("Security settings: Configured");
}
