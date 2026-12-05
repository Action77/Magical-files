const json = (data, status=200, headers={}) => new Response(JSON.stringify(data), {
  status, headers: { "Content-Type":"application/json; charset=utf-8", ...headers }
});
const b64 = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const unb64 = s => Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/")), c=>c.charCodeAt(0));
const enc = new TextEncoder();

async function sign(payload, secret) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
  const data = b64(enc.encode(JSON.stringify(payload)));
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(data));
  return `${data}.${b64(sig)}`;
}
async function verify(token, secret) {
  try {
    const [data, signature] = token.split(".");
    const key = await crypto.subtle.importKey("raw", enc.encode(secret), {name:"HMAC",hash:"SHA-256"}, false, ["verify"]);
    const ok = await crypto.subtle.verify("HMAC", key, unb64(signature), enc.encode(data));
    if (!ok) return false;
    const p = JSON.parse(new TextDecoder().decode(unb64(data)));
    return p.role === "admin" && p.exp > Math.floor(Date.now()/1000);
  } catch { return false; }
}
function cors(request, env) {
  const origin = request.headers.get("Origin") || "";
  const allowed = env.ALLOWED_ORIGIN || "";
  const valid = origin === allowed;
  return {
    "Access-Control-Allow-Origin": valid ? origin : allowed,
    "Access-Control-Allow-Methods":"GET,POST,DELETE,OPTIONS",
    "Access-Control-Allow-Headers":"Content-Type,Authorization",
    "Access-Control-Max-Age":"86400",
    "Vary":"Origin"
  };
}
async function admin(request, env) {
  const h = request.headers.get("Authorization") || "";
  const token = h.startsWith("Bearer ") ? h.slice(7) : "";
  return !!(token && await verify(token, env.AUTH_SECRET));
}
function safeName(name) {
  return String(name || "download").replace(/[\\/\r\n"]/g, "_").slice(0,180);
}
export default {
  async fetch(request, env) {
    const headers = cors(request, env);
    if (request.method === "OPTIONS") return new Response(null,{status:204,headers});
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path === "/api/login" && request.method === "POST") {
        const body = await request.json();
        if (!env.ADMIN_PASSWORD || !env.AUTH_SECRET) return json({error:"Admin authentication is not configured."},500,headers);
        if (body.password !== env.ADMIN_PASSWORD) return json({error:"Incorrect password."},401,headers);
        const token = await sign({role:"admin",exp:Math.floor(Date.now()/1000)+8*60*60},env.AUTH_SECRET);
        return json({token},200,headers);
      }
      if (path === "/api/me" && request.method === "GET") return json({admin:await admin(request,env)},200,headers);
      if (path === "/api/files" && request.method === "GET") {
        const {results} = await env.DB.prepare("SELECT id, group_name, version_number, original_name, remark, mime_type, size_bytes, created_at FROM files ORDER BY group_name COLLATE NOCASE, version_number DESC, created_at DESC").all();
        return json({files:results || []},200,headers);
      }
      if (path === "/api/upload" && request.method === "POST") {
        if (!await admin(request,env)) return json({error:"Admin access required."},403,headers);
        const form = await request.formData();
        const file = form.get("file");
        const group = String(form.get("groupName") || "").trim();
        const version = Number(form.get("versionNumber"));
        const remark = String(form.get("remark") || "").trim().slice(0,1000);
        const max = Number(env.MAX_FILE_BYTES || 52428800);
        if (!(file instanceof File) || !file.size) return json({error:"Choose a file."},400,headers);
        if (file.size > max) return json({error:"Maximum file size is 50 MB."},413,headers);
        if (!group || group.length > 100 || !Number.isInteger(version) || version < 1) return json({error:"Enter a group name and a valid version number."},400,headers);
        const id = crypto.randomUUID();
        const key = `${id}/${safeName(file.name)}`;
        await env.FILES.put(key, file.stream(), {httpMetadata:{contentType:file.type || "application/octet-stream"}});
        try {
          await env.DB.prepare("INSERT INTO files (id,group_name,version_number,original_name,remark,r2_key,mime_type,size_bytes,created_at) VALUES (?,?,?,?,?,?,?,?,?)")
            .bind(id,group,version,safeName(file.name),remark,key,file.type || "application/octet-stream",file.size,new Date().toISOString()).run();
        } catch (e) { await env.FILES.delete(key); throw e; }
        return json({ok:true,id},201,headers);
      }
      const downloadMatch = path.match(/^\/api\/download\/([a-f0-9-]+)$/i);
      if (downloadMatch && request.method === "GET") {
        const row = await env.DB.prepare("SELECT r2_key,original_name,mime_type FROM files WHERE id=?").bind(downloadMatch[1]).first();
        if (!row) return json({error:"File not found."},404,headers);
        const object = await env.FILES.get(row.r2_key);
        if (!object) return json({error:"Stored file not found."},404,headers);
        const h = new Headers(headers);
        h.set("Content-Type",row.mime_type || "application/octet-stream");
        h.set("Content-Disposition",`attachment; filename*=UTF-8''${encodeURIComponent(row.original_name)}`);
        h.set("Cache-Control","private, no-store");
        return new Response(object.body,{headers:h});
      }
      const deleteMatch = path.match(/^\/api\/files\/([a-f0-9-]+)$/i);
      if (deleteMatch && request.method === "DELETE") {
        if (!await admin(request,env)) return json({error:"Admin access required."},403,headers);
        const row = await env.DB.prepare("SELECT r2_key FROM files WHERE id=?").bind(deleteMatch[1]).first();
        if (!row) return json({error:"File not found."},404,headers);
        await env.FILES.delete(row.r2_key);
        await env.DB.prepare("DELETE FROM files WHERE id=?").bind(deleteMatch[1]).run();
        return json({ok:true},200,headers);
      }
      return json({error:"Not found."},404,headers);
    } catch (e) {
      return json({error:e?.message || "Server error."},500,headers);
    }
  }
};
