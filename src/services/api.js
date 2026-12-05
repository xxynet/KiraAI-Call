export const CALL_PATH = "/ws/plugin/kira-ai-plugin-phone-call/call";

export function normalizeServer(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("invalidServer");
  }
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error("invalidServer");
  return url.href.replace(/\/+$/, "");
}
export function buildWsUrl(server, token) {
  const url = new URL(normalizeServer(server) + CALL_PATH);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  url.searchParams.set("token", token);
  return url.href;
}
export async function request(
  server,
  path,
  { token, method = "GET", body, signal, blob = false } = {},
) {
  const timeout = AbortSignal.timeout(10000);
  const response = await fetch(normalizeServer(server) + path, {
    method,
    credentials: "omit",
    cache: "no-store",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: {
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    const text = await response.text();
    let detail = text;
    try {
      detail = JSON.parse(text).detail || text;
    } catch {}
    const error = new Error(
      typeof detail === "string" ? detail : JSON.stringify(detail),
    );
    error.status = response.status;
    throw error;
  }
  if (response.status === 204) return null;
  return blob ? response.blob() : response.json();
}
export async function authenticate(server, accessToken, signal) {
  const config = await request(server, "/api/auth/config", { signal });
  const result = await request(server, "/api/auth/login", {
    method: "POST",
    body: { access_token: config.auth_enabled ? accessToken : "disabled" },
    signal,
  });
  if (!result.access_token) throw new Error("invalidLoginResponse");
  const persona = await request(server, "/api/personas/active", {
    token: result.access_token,
    signal,
  }).catch((error) => {
    if (error.status === 404) return null;
    throw error;
  });
  return {
    token: result.access_token,
    persona,
    authEnabled: config.auth_enabled !== false,
  };
}

export async function loadSessions(server, token, signal) {
  const data = await request(server, "/api/sessions", { token, signal });
  if (!Array.isArray(data.sessions)) throw new Error("invalidSessionsResponse");
  return data.sessions.filter(
    (session) =>
      session.kind === "im" &&
      session.internal_id &&
      typeof session.id === "string" &&
      ["dm", "gm"].includes(session.session_type),
  );
}
