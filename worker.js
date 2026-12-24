const OWNER_EMAIL = "nach.studios2026@gmail.com";
const OWNER_USERNAME = "NACH_ADMIN";
const ALLOWED_ORIGIN = "https://nachstudios2026-cell.github.io";
const encoder = new TextEncoder();

function b64(bytes) { let s = ""; for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b); return btoa(s); }
function unb64(value) { let s = String(value).replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "="; return Uint8Array.from(atob(s), c => c.charCodeAt(0)); }
async function digest(value) { return b64(await crypto.subtle.digest("SHA-256", encoder.encode(value))); }
function randomToken(bytes = 32) { const data = crypto.getRandomValues(new Uint8Array(bytes)); return b64(data).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, ""); }
function safeEqual(a, b) { const x = encoder.encode(String(a || "")); const y = encoder.encode(String(b || "")); if (x.length !== y.length) return false; let n = 0; for (let i = 0; i < x.length; i++) n |= x[i] ^ y[i]; return n === 0; }
function response(data, status = 200, headers = {}) { return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY", ...headers } }); }
function cookieValue(request, name) { const raw = request.headers.get("Cookie") || ""; const part = raw.split(";").map(v => v.trim()).find(v => v.startsWith(name + "=")); return part ? decodeURIComponent(part.slice(name.length + 1)) : ""; }
function sessionCookie(value, maxAge = 28800) { return "nach_admin_session=" + encodeURIComponent(value) + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + maxAge; }
async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: unb64(salt), iterations: 210000, hash: "SHA-256" }, key, 256);
  return b64(bits);
}
async function createSession(env, adminId) {
  const token = randomToken();
  const csrf = randomToken(24);
  const expires = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
  await env.DB.prepare("INSERT INTO sessions (id,admin_id,token_hash,csrf_hash,expires_at,last_seen_at) VALUES (?,?,?,?,?,CURRENT_TIMESTAMP)")
    .bind(crypto.randomUUID(), adminId, await digest(token), await digest(csrf), expires).run();
  return { token, csrf };
}
async function currentAdmin(request, env) {
  const token = cookieValue(request, "nach_admin_session");
  if (!token) return null;
  return env.DB.prepare("SELECT s.id AS session_id,s.csrf_hash,a.id AS admin_id,a.email FROM sessions s JOIN admins a ON a.id=s.admin_id WHERE s.token_hash=? AND s.revoked_at IS NULL AND datetime(s.expires_at)>datetime('now') AND a.disabled=0 LIMIT 1")
    .bind(await digest(token)).first();
}
async function requireCsrf(request, admin) {
  const value = request.headers.get("X-CSRF-Token") || "";
  return !!value && safeEqual(await digest(value), admin.csrf_hash);
}
async function audit(env, adminId, action, targetType, targetId, outcome, details = null) {
  await env.DB.prepare("INSERT INTO audit_logs (id,admin_id,action,target_type,target_id,outcome,details_json) VALUES (?,?,?,?,?,?,?)")
    .bind(crypto.randomUUID(), adminId, action, targetType, targetId, outcome, details ? JSON.stringify(details) : null).run();
}
async function encryptSecret(env, secret) {
  if (!env.DATA_ENCRYPTION_KEY) throw new Error("DATA_ENCRYPTION_KEY_MISSING");
  const raw = unb64(env.DATA_ENCRYPTION_KEY);
  if (raw.length !== 32) throw new Error("DATA_ENCRYPTION_KEY_INVALID");
  const key = await crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(secret));
  return { cipher: b64(encrypted), iv: b64(iv) };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    if (origin && origin !== ALLOWED_ORIGIN) return response({ error: "origin_not_allowed" }, 403);
    const cors = origin === ALLOWED_ORIGIN ? { "Access-Control-Allow-Origin": ALLOWED_ORIGIN, "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "Content-Type, X-CSRF-Token, X-Bootstrap-Token", "Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, OPTIONS", "Vary": "Origin" } : {};
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const send = (data, status = 200, headers = {}) => response(data, status, { ...cors, ...headers });
    try {
      if (url.pathname === "/health" && request.method === "GET") {
        const boot = await env.DB.prepare("SELECT value_json FROM app_settings WHERE key='bootstrap_completed'").first();
        return send({ service: "NACH CONTROL API", status: "online", database: !!env.DB, bootstrapConfigured: !!env.ADMIN_BOOTSTRAP_TOKEN, bootstrapCompleted: !!boot, encryptionConfigured: !!env.DATA_ENCRYPTION_KEY });
      }
      if (url.pathname === "/api/admin/bootstrap" && request.method === "POST") {
        if (!env.ADMIN_BOOTSTRAP_TOKEN) return send({ error: "bootstrap_secret_not_configured" }, 503);
        if (!safeEqual(request.headers.get("X-Bootstrap-Token"), env.ADMIN_BOOTSTRAP_TOKEN)) return send({ error: "unauthorized" }, 401);
        const existing = await env.DB.prepare("SELECT value_json FROM app_settings WHERE key='bootstrap_completed'").first();
        if (existing) return send({ error: "bootstrap_already_completed" }, 409);
        const body = await request.json();
        const username = String(body.username || "").trim().toUpperCase();
        const password = String(body.password || "");
        if (username !== OWNER_USERNAME || password.length < 14 || password.length > 200) return send({ error: "invalid_initial_credentials" }, 400);
        const salt = randomToken(16);
        const hash = await passwordHash(password, salt);
        const adminId = crypto.randomUUID();
        await env.DB.prepare("INSERT INTO admins (id,email,password_hash,password_salt) VALUES (?,?,?,?)").bind(adminId, OWNER_EMAIL, hash, salt).run();
        await env.DB.prepare("INSERT INTO app_settings (key,value_json) VALUES ('bootstrap_completed','true')").run();
        await audit(env, adminId, "admin.bootstrap", "admin", adminId, "success");
        const session = await createSession(env, adminId);
        return send({ ok: true, email: OWNER_EMAIL, csrfToken: session.csrf }, 201, { "Set-Cookie": sessionCookie(session.token) });
      }
      if (url.pathname === "/api/admin/login" && request.method === "POST") {
        const body = await request.json();
        const username = String(body.username || "").trim().toUpperCase();
        const email = username === OWNER_USERNAME ? OWNER_EMAIL : "";
        const password = String(body.password || "");
        const ip = request.headers.get("CF-Connecting-IP") || "unknown";
        const ipHash = await digest(ip);
        const attempts = await env.DB.prepare("SELECT COUNT(*) AS n FROM admin_login_attempts WHERE ip_hash=? AND success=0 AND created_at > datetime('now','-15 minutes')").bind(ipHash).first();
        if ((attempts?.n || 0) >= 5) return send({ error: "too_many_attempts" }, 429);
        const admin = await env.DB.prepare("SELECT id,email,password_hash,password_salt FROM admins WHERE email=? AND disabled=0 LIMIT 1").bind(email).first();
        let valid = false;
        if (admin && password.length <= 200) valid = safeEqual(await passwordHash(password, admin.password_salt), admin.password_hash);
        await env.DB.prepare("INSERT INTO admin_login_attempts (id,ip_hash,email,success) VALUES (?,?,?,?)").bind(crypto.randomUUID(), ipHash, email.slice(0, 254), valid ? 1 : 0).run();
        if (!valid) return send({ error: "invalid_credentials" }, 401);
        const session = await createSession(env, admin.id);
        await audit(env, admin.id, "admin.login", "admin", admin.id, "success");
        return send({ ok: true, email: admin.email, csrfToken: session.csrf }, 200, { "Set-Cookie": sessionCookie(session.token) });
      }
      if (url.pathname.startsWith("/api/admin/")) {
        const admin = await currentAdmin(request, env);
        if (!admin) return send({ error: "unauthorized" }, 401);
        if (request.method !== "GET" && !(await requireCsrf(request, admin))) return send({ error: "csrf_failed" }, 403);
        await env.DB.prepare("UPDATE sessions SET last_seen_at=CURRENT_TIMESTAMP WHERE id=?").bind(admin.session_id).run();
        if (url.pathname === "/api/admin/me" && request.method === "GET") {
          const csrf = randomToken(24);
          await env.DB.prepare("UPDATE sessions SET csrf_hash=? WHERE id=?").bind(await digest(csrf), admin.session_id).run();
          return send({ ok: true, email: admin.email, role: "owner", csrfToken: csrf });
        }
        if (url.pathname === "/api/admin/logout" && request.method === "POST") {
          await env.DB.prepare("UPDATE sessions SET revoked_at=CURRENT_TIMESTAMP WHERE id=?").bind(admin.session_id).run();
          await audit(env, admin.admin_id, "admin.logout", "admin", admin.admin_id, "success");
          return send({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
        }
        if (url.pathname === "/api/admin/overview" && request.method === "GET") {
          const [users, providers, events, logs] = await Promise.all([
            env.DB.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN status='active' THEN 1 ELSE 0 END) AS active, SUM(CASE WHEN status='blocked' THEN 1 ELSE 0 END) AS blocked FROM users").first(),
            env.DB.prepare("SELECT COUNT(*) AS total FROM provider_configs WHERE enabled=1 AND encrypted_secret IS NOT NULL").first(),
            env.DB.prepare("SELECT COUNT(*) AS total FROM usage_events WHERE created_at > datetime('now','-30 days')").first(),
            env.DB.prepare("SELECT id,action,target_type,target_id,outcome,created_at FROM audit_logs ORDER BY created_at DESC LIMIT 8").all()
          ]);
          return send({ users: users || {}, activeProviders: providers?.total || 0, requests30d: events?.total || 0, recentActivity: logs?.results || [] });
        }
        if (url.pathname === "/api/admin/users" && request.method === "GET") {
          const rows = await env.DB.prepare("SELECT id,email,display_name,status,created_at,blocked_at FROM users ORDER BY created_at DESC LIMIT 200").all();
          return send({ users: rows.results || [] });
        }
        const userMatch = url.pathname.match(/^\/api\/admin\/users\/([a-f0-9-]{36})$/i);
        if (userMatch && request.method === "PATCH") {
          const body = await request.json();
          const status = body.status;
          if (!["active", "blocked", "deleted"].includes(status)) return send({ error: "invalid_status" }, 400);
          await env.DB.prepare("UPDATE users SET status=?,blocked_at=CASE WHEN ?='blocked' THEN CURRENT_TIMESTAMP ELSE NULL END,updated_at=CURRENT_TIMESTAMP WHERE id=?")
            .bind(status, status, userMatch[1]).run();
          await audit(env, admin.admin_id, "user.status_changed", "user", userMatch[1], "success", { status });
          return send({ ok: true });
        }
        if (url.pathname === "/api/admin/providers" && request.method === "GET") {
          const rows = await env.DB.prepare("SELECT provider,enabled,CASE WHEN encrypted_secret IS NOT NULL THEN 1 ELSE 0 END AS has_key,updated_at FROM provider_configs ORDER BY provider").all();
          return send({ providers: rows.results || [] });
        }
        if (url.pathname === "/api/admin/providers/openrouter" && request.method === "PUT") {
          const body = await request.json();
          const apiKey = String(body.apiKey || "");
          const enabled = body.enabled === false ? 0 : 1;
          if (apiKey.length < 20 || apiKey.length > 500) return send({ error: "invalid_api_key" }, 400);
          const encrypted = await encryptSecret(env, apiKey);
          await env.DB.prepare("INSERT INTO provider_configs (id,provider,secret_binding_name,enabled,encrypted_secret,secret_iv,updated_at) VALUES (?,?,?,?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(provider) DO UPDATE SET secret_binding_name=excluded.secret_binding_name,enabled=excluded.enabled,encrypted_secret=excluded.encrypted_secret,secret_iv=excluded.secret_iv,updated_at=CURRENT_TIMESTAMP")
            .bind(crypto.randomUUID(), "openrouter", "D1_AES_GCM", enabled, encrypted.cipher, encrypted.iv).run();
          await audit(env, admin.admin_id, "provider.key_updated", "provider", "openrouter", "success");
          return send({ ok: true, provider: "openrouter", hasKey: true, enabled: !!enabled });
        }
        if (url.pathname === "/api/admin/audit" && request.method === "GET") {
          const rows = await env.DB.prepare("SELECT action,target_type,target_id,outcome,details_json,created_at FROM audit_logs ORDER BY created_at DESC LIMIT 100").all();
          return send({ logs: rows.results || [] });
        }
        return send({ error: "not_found" }, 404);
      }
      return send({ error: "not_found" }, 404);
    } catch (error) {
      const message = String(error && error.message || "");
      const safe = message === "DATA_ENCRYPTION_KEY_MISSING" || message === "DATA_ENCRYPTION_KEY_INVALID" ? message : "internal_error";
      return send({ error: safe }, 500);
    }
  }
};