// Chekash Web · Cliente ESM ligero para Supabase Auth, RPC y Edge Functions (sin CDN ni build step).
// Regla de clave publishable: siempre envía "apikey"; solo envía "Authorization: Bearer" con un JWT real de usuario.
import { PREMIUM_REDIRECT_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./config.js";

const STORAGE_KEY = "chekash_web_session_v1";
const REFRESH_LEEWAY_MS = 60_000;

let refreshPromise = null;

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function readStoredSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s || typeof s.access_token !== "string" || typeof s.refresh_token !== "string") return null;
    return s;
  } catch {
    return null;
  }
}

function writeStoredSession(session) {
  try {
    if (!session) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, JSON.stringify(session));
  } catch {
    // localStorage no disponible
  }
}

function normalizeSession(payload) {
  if (!payload || typeof payload.access_token !== "string" || typeof payload.refresh_token !== "string") {
    return null;
  }
  const expiresIn = Number(payload.expires_in) || 3600;
  const expiresAt = Number(payload.expires_at) || nowSec() + expiresIn;
  const user = payload.user && typeof payload.user === "object" ? payload.user : null;
  return {
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
    expires_at: expiresAt,
    user,
  };
}

function baseHeaders(bearerToken = null, extra = {}) {
  const headers = {
    apikey: SUPABASE_PUBLISHABLE_KEY,
    "Content-Type": "application/json",
    ...extra,
  };
  if (bearerToken) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }
  return headers;
}

async function parseJsonSafe(res) {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

export function getAuthErrorMessage(data, fallback = "No pudimos completar la solicitud.") {
  const raw = String(data?.msg || data?.error_description || data?.message || data?.error || "").trim();
  const lower = raw.toLowerCase();
  if (lower.includes("invalid login credentials")) return "Correo o clave incorrectos.";
  if (lower.includes("email not confirmed")) return "Aún no has confirmado tu correo. Revisa tu bandeja de entrada o Spam.";
  if (lower.includes("user already registered") || lower.includes("already been registered")) {
    return "Ese correo ya tiene una cuenta. Inicia sesión o recupera tu clave.";
  }
  if (lower.includes("token has expired") || lower.includes("invalid otp") || lower.includes("otp_expired")) {
    return "El código es incorrecto o ya venció. Pide uno nuevo.";
  }
  if (lower.includes("password should be at least")) return "La clave debe tener al menos 6 caracteres.";
  if (lower.includes("rate limit") || lower.includes("over_email_send_rate_limit")) {
    return "Hiciste demasiados intentos seguidos. Espera un minuto e inténtalo de nuevo.";
  }
  if (lower.includes("forbidden")) return "Esta cuenta no tiene permisos de administrador.";
  return raw || fallback;
}

/** Captura tokens devueltos por enlaces de confirmación en el hash (#access_token=...). */
export async function captureSessionFromUrlHash() {
  const hash = window.location.hash || "";
  if (!hash.includes("access_token=")) return null;
  const params = new URLSearchParams(hash.slice(1));
  const accessToken = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  const expiresIn = Number(params.get("expires_in")) || 3600;
  const type = params.get("type") || "";
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  if (!accessToken || !refreshToken) return null;

  const user = await fetchUser(accessToken);
  const session = normalizeSession({
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: expiresIn,
    user,
  });
  if (session) writeStoredSession(session);
  return { session, type };
}

export function getStoredSession() {
  return readStoredSession();
}

export function clearSession() {
  writeStoredSession(null);
}

export async function fetchUser(accessToken) {
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      method: "GET",
      headers: {
        apikey: SUPABASE_PUBLISHABLE_KEY,
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (!res.ok) return null;
    return await parseJsonSafe(res);
  } catch {
    return null;
  }
}

export async function refreshSession(force = false) {
  const current = readStoredSession();
  if (!current) return null;
  const msLeft = current.expires_at * 1000 - Date.now();
  if (!force && msLeft > REFRESH_LEEWAY_MS) {
    return current;
  }
  if (refreshPromise) return refreshPromise;

  refreshPromise = (async () => {
    try {
      const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST",
        headers: baseHeaders(),
        body: JSON.stringify({ refresh_token: current.refresh_token }),
      });
      if (!res.ok) {
        if (res.status === 400 || res.status === 401 || res.status === 403) {
          writeStoredSession(null);
          return null;
        }
        return current;
      }
      const data = await parseJsonSafe(res);
      const next = normalizeSession(data);
      if (!next) {
        writeStoredSession(null);
        return null;
      }
      writeStoredSession(next);
      return next;
    } catch {
      return current;
    } finally {
      refreshPromise = null;
    }
  })();

  return refreshPromise;
}

export async function getValidAccessToken(forceRefresh = false) {
  const s = await refreshSession(forceRefresh);
  return s?.access_token || null;
}

export async function signUp(email, password) {
  const qs = `?redirect_to=${encodeURIComponent(PREMIUM_REDIRECT_URL)}`;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/signup${qs}`, {
    method: "POST",
    headers: baseHeaders(),
    body: JSON.stringify({
      email: email.trim().toLowerCase(),
      password,
      gotrue_meta_security: {},
      data: {},
    }),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(getAuthErrorMessage(data, "No pudimos crear la cuenta."));
  }
  const session = normalizeSession(data);
  if (session) {
    writeStoredSession(session);
    return { session, user: session.user, needsConfirmation: !session.user?.email_confirmed_at };
  }
  // Cuando "Confirm email" está activo, GoTrue devuelve el objeto user sin access_token.
  const user = data?.user || (data?.id ? data : null);
  return { session: null, user, needsConfirmation: true };
}

export async function signIn(email, password) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: baseHeaders(),
    body: JSON.stringify({
      email: email.trim().toLowerCase(),
      password,
    }),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(getAuthErrorMessage(data, "No pudimos iniciar sesión."));
  }
  const session = normalizeSession(data);
  if (!session) throw new Error("Respuesta de sesión inválida.");
  writeStoredSession(session);
  return session;
}

export async function resendSignup(email) {
  const qs = `?redirect_to=${encodeURIComponent(PREMIUM_REDIRECT_URL)}`;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/resend${qs}`, {
    method: "POST",
    headers: baseHeaders(),
    body: JSON.stringify({
      type: "signup",
      email: email.trim().toLowerCase(),
      gotrue_meta_security: {},
    }),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(getAuthErrorMessage(data, "No pudimos reenviar el correo."));
  }
  return true;
}

export async function verifyOtp(email, token, type = "signup") {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/verify`, {
    method: "POST",
    headers: baseHeaders(),
    body: JSON.stringify({
      email: email.trim().toLowerCase(),
      token: token.trim(),
      type,
    }),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(getAuthErrorMessage(data, "No pudimos verificar el código."));
  }
  const session = normalizeSession(data);
  if (session) writeStoredSession(session);
  return { session, user: session?.user || data?.user || null };
}

export async function requestPasswordReset(email) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/recover`, {
    method: "POST",
    headers: baseHeaders(),
    body: JSON.stringify({
      email: email.trim().toLowerCase(),
    }),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(getAuthErrorMessage(data, "No pudimos enviar el código de recuperación."));
  }
  return true;
}

export async function updatePassword(newPassword, bearerToken = null) {
  const token = bearerToken || (await getValidAccessToken());
  if (!token) throw new Error("Tu sesión expiró. Vuelve a iniciar sesión.");
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    method: "PUT",
    headers: baseHeaders(token),
    body: JSON.stringify({ password: newPassword }),
  });
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    throw new Error(getAuthErrorMessage(data, "No pudimos cambiar tu clave."));
  }
  const current = readStoredSession();
  if (current) {
    writeStoredSession({ ...current, user: data?.user || data || current.user });
  }
  return data;
}

export async function signOut() {
  const current = readStoredSession();
  writeStoredSession(null);
  if (!current?.access_token) return;
  try {
    await fetch(`${SUPABASE_URL}/auth/v1/logout?scope=local`, {
      method: "POST",
      headers: baseHeaders(current.access_token),
    });
  } catch {
    // best-effort
  }
}

export async function rpc(name, args = {}, retryOn401 = true) {
  const token = await getValidAccessToken();
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${encodeURIComponent(name)}`, {
    method: "POST",
    headers: baseHeaders(token),
    body: JSON.stringify(args),
  });
  if (res.status === 401 && retryOn401 && token) {
    const refreshed = await getValidAccessToken(true);
    if (refreshed) return rpc(name, args, false);
  }
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    const err = new Error(getAuthErrorMessage(data, `Error en ${name}`));
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export async function edgeGet(fnName, retryOn401 = true) {
  const token = await getValidAccessToken();
  const res = await fetch(`${SUPABASE_URL}/functions/v1/${encodeURIComponent(fnName)}`, {
    method: "GET",
    headers: baseHeaders(token),
  });
  if (res.status === 401 && retryOn401 && token) {
    const refreshed = await getValidAccessToken(true);
    if (refreshed) return edgeGet(fnName, false);
  }
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || "Error del servidor");
    err.status = res.status;
    err.code = data?.error;
    err.data = data;
    throw err;
  }
  return data;
}

export async function edgePost(fnName, body = {}, retryOn401 = true) {
  const token = await getValidAccessToken();
  const res = await fetch(`${SUPABASE_URL}/functions/v1/${encodeURIComponent(fnName)}`, {
    method: "POST",
    headers: baseHeaders(token),
    body: JSON.stringify(body),
  });
  if (res.status === 401 && retryOn401 && token) {
    const refreshed = await getValidAccessToken(true);
    if (refreshed) return edgePost(fnName, body, false);
  }
  const data = await parseJsonSafe(res);
  if (!res.ok) {
    const err = new Error(data?.message || data?.error || "Error del servidor");
    err.status = res.status;
    err.code = data?.error;
    err.data = data;
    throw err;
  }
  return data;
}
