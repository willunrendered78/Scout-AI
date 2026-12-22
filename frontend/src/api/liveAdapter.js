import { authStore } from "./authStore";
import { ApiError } from "./model";

// Live adapter. Requests go to same-origin /api/..., which the Vite dev server
// proxies to Django (see vite.config.js). Auth uses HttpOnly JWT cookies plus a CSRF header. Everything else still throws "not_connected" and never fakes data.
// Never log credentials or tokens from this file.

const notConnected = (what) =>
  new ApiError(
    `The live API isn't connected yet (${what}). Set VITE_DATA_MODE=demo, or implement this method in src/api/liveAdapter.js once the Django route exists.`,
    { code: "not_connected" },
  );

const stub = (what) => async () => {
  throw notConnected(what);
};

const CSRF_URL = "/api/auth/jwt/csrf/";
const JWT = { login: "/api/auth/jwt/login/", refresh: "/api/auth/jwt/refresh/", logout: "/api/auth/jwt/logout/" };
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

// Reads ONLY the csrftoken cookie (Django's CSRF cookie is meant to be readable).
// The HttpOnly access/refresh cookies are never touched from JavaScript.
function readCsrfCookie() {
  for (const part of document.cookie.split(";")) {
    const i = part.indexOf("=");
    if (i !== -1 && part.slice(0, i).trim() === "csrftoken") {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return "";
      }
    }
  }
  return "";
}

const networkError = (cause) =>
  new ApiError("Couldn't reach the ScoutAI API. Check that the backend is running and try again.", { code: "network", cause });

let csrfInFlight = null;
async function ensureCsrf() {
  const existing = readCsrfCookie();
  if (existing) return existing;
  csrfInFlight ??= (async () => {
    let res;
    try {
      res = await fetch(CSRF_URL, { method: "GET", headers: { Accept: "application/json" }, credentials: "same-origin" });
    } catch (cause) {
      throw networkError(cause);
    }
    if (!res.ok) {
      const err = new ApiError(`Couldn't start a secure session (HTTP ${res.status}).`, { code: "http_error" });
      err.status = res.status;
      throw err;
    }
    const token = readCsrfCookie();
    if (!token) throw new ApiError("Couldn't start a secure session. Reload the page and try again.", { code: "http_error" });
    return token;
  })().finally(() => {
    csrfInFlight = null;
  });
  return csrfInFlight;
}

// One network round trip. No auth recovery here.
async function send(path, { method = "GET", body } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (!SAFE_METHODS.has(method)) headers["X-CSRFToken"] = await ensureCsrf();
  let res;
  try {
    res = await fetch(path, { method, headers, credentials: "same-origin", body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (cause) {
    throw networkError(cause);
  }
  let data = null;
  if (res.status !== 204) {
    try {
      data = await res.json();
    } catch {
      /* empty or non-JSON body */
    }
  }
  return { res, data };
}

function httpError(res, data) {
  const err = new ApiError(`The API returned an error (HTTP ${res.status}).`, { code: res.status === 400 ? "bad_request" : "http_error" });
  err.status = res.status;
  err.detail = typeof data?.detail === "string" ? data.detail : "";
  return err;
}

const expired = () => new ApiError("Your session expired. Sign in again.", { code: "unauthorized" });

// A single shared refresh: concurrent 401s wait on the same request.
let refreshInFlight = null;
function refreshSession() {
  refreshInFlight ??= (async () => {
    const { res, data } = await send(JWT.refresh, { method: "POST" });
    if (res.ok) return;
    if (res.status === 401) {
      authStore.setSignedOut(); // refresh rejected: the session is over
      throw expired();
    }
    throw httpError(res, data); // 403/429/5xx: keep the session, surface the error
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

// Protected request: on 401, refresh once (shared) and retry once.
async function request(path, opts = {}) {
  let { res, data } = await send(path, opts);
  if (res.status === 401) {
    await refreshSession();
    ({ res, data } = await send(path, opts));
    if (res.status === 401) {
      authStore.setSignedOut();
      throw expired();
    }
  }
  if (!res.ok) throw httpError(res, data);
  return data;
}

// API row -> UI model. The API has no category, stage or coordinates yet, so
// category is left blank and stage is derived from `contacted` only.
const toProspect = (p) => ({
  id: p.id,
  name: p.business_name,
  city: p.city ?? "",
  category: "",
  websiteUrl: p.website_url ?? "",
  stage: p.contacted ? "contacted" : "needs_audit",
  notes: p.notes ?? "",
  position: null,
});

const orgPath = (orgId, rest = "") => `/api/orgs/${encodeURIComponent(orgId)}/${rest}`;
// Lists are plain arrays by default; accept the opt-in paginated envelope too.
function rowsOf(data) {
  const rows = Array.isArray(data) ? data : data?.results;
  if (!Array.isArray(rows)) throw new ApiError("The API returned a list in an unexpected shape.", { code: "bad_response" });
  return rows;
}

export const liveAdapter = {
  mode: "live",
  label: "Live API",

  async signIn(username, password) {
    const { res, data } = await send(JWT.login, { method: "POST", body: { username, password } });
    if (res.status === 400 || res.status === 401) throw new ApiError("Incorrect username or password.", { code: "bad_credentials" });
    if (!res.ok) throw httpError(res, data);
    authStore.setSignedIn();
  },

  // Page-load check. Resolves with the signed-in/out outcome; network and other errors reject so the UI can offer a retry.
  async restoreSession() {
    try {
      await request("/api/prospects/");
      authStore.setSignedIn();
    } catch (e) {
      if (e.code === "unauthorized") {
        authStore.setSignedOut();
        return;
      }
      throw e;
    }
  },

  // Resolves only after the server confirms with 204; otherwise rejects and the session is kept so it can be retried.
  async signOut() {
    const { res, data } = await send(JWT.logout, { method: "POST" });
    if (res.status !== 204) throw res.ok ? new ApiError("Sign-out wasn't confirmed by the server. Try again.", { code: "http_error" }) : httpError(res, data);
    authStore.setSignedOut();
  },

  async listProspects() {
    const data = await request("/api/prospects/");
    const rows = Array.isArray(data) ? data : data?.results;
    if (!Array.isArray(rows)) throw new ApiError("The API returned prospects in an unexpected shape.");
    return rows.map(toProspect);
  },

  async createProspect({ name, city, websiteUrl, notes }) {
    // Only these fields are sent; owner is set server-side, and the API has no category or coordinates.
    const body = { business_name: name.trim(), city: city.trim() };
    if (websiteUrl?.trim()) body.website_url = websiteUrl.trim();
    if (notes?.trim()) body.notes = notes.trim();
    try {
      return toProspect(await request("/api/prospects/", { method: "POST", body }));
    } catch (e) {
      if (e.code === "bad_request") throw new ApiError("The API rejected these details. Check the name, city and website, then try again.", { code: "bad_request" });
      throw e;
    }
  },

  // DELETE /api/prospects/{id}/ -> 204 with no body (cascades to the prospect's audits and drafts server-side).
  async deleteProspect(id) {
    try {
      await request(`/api/prospects/${encodeURIComponent(id)}/`, { method: "DELETE" });
    } catch (e) {
      if (e.status === 404) throw new ApiError("That prospect no longer exists in your list. Refresh the list.", { code: "not_found" });
      throw e;
    }
  },

  // There is no detail route yet, so find the prospect in the owner-scoped list.
  async getProspect(id) {
    const found = (await this.listProspects()).find((p) => String(p.id) === String(id));
    if (!found) throw new ApiError("That prospect wasn't found in your list.", { code: "not_found" });
    return found;
  },

  // GET /api/prospects/{id}/audit/ -> latest saved finding, or null when none is saved yet.
  // The API's 404 says "No saved finding yet." for that case; any other 404 is a missing prospect.
  async getAudit(id) {
    try {
      const d = await request(`/api/prospects/${encodeURIComponent(id)}/audit/`);
      if (!d || d.finding_id == null || typeof d.observation !== "string") {
        throw new ApiError("The saved audit came back in an unexpected shape.", { code: "bad_response" });
      }
      return { prospectId: String(id), findingId: d.finding_id, observation: d.observation, sourceUrl: d.source_url ?? "", checkedAt: d.checked_at ?? "" };
    } catch (e) {
      if (e.status === 404) {
        if (/no saved finding/i.test(e.detail ?? "")) return null;
        throw new ApiError("That prospect wasn't found in your list.", { code: "not_found" });
      }
      throw e;
    }
  },

  // POST /api/prospects/{id}/audit/ with no body. Result is not persisted client-side here.
  async auditWebsite(id) {
    try {
      const d = await request(`/api/prospects/${encodeURIComponent(id)}/audit/`, { method: "POST" });
      if (!d || typeof d.performance_score !== "number" || d.finding_id == null) {
        throw new ApiError("The audit returned an unexpected response.", { code: "bad_response" });
      }
      return { prospectId: String(id), score: d.performance_score, lcp: d.lcp ?? "", findingId: d.finding_id, observation: d.observation ?? "" };
    } catch (e) {
      if (e.status === 400) throw new ApiError("Add a website URL for this prospect before auditing it.", { code: "no_website" });
      if (e.status === 404) throw new ApiError("That prospect wasn't found in your list.", { code: "not_found" });
      if (e.status === 502 || e.status === 503) throw new ApiError("The audit provider couldn't complete the audit. Try again later.", { code: "provider" });
      throw e;
    }
  },

  // POST /api/prospects/{id}/drafts/ with {finding_id}. Returns provider ("claude" | "template") and fallback; nothing is sent.
  async createDraft(id, findingId) {
    try {
      const d = await request(`/api/prospects/${encodeURIComponent(id)}/drafts/`, { method: "POST", body: { finding_id: findingId } });
      if (!d || typeof d.subject !== "string" || typeof d.body !== "string") {
        throw new ApiError("The draft came back in an unexpected shape.", { code: "bad_response" });
      }
      return { prospectId: String(id), findingId: d.finding_id ?? findingId, subject: d.subject, body: d.body, provider: typeof d.provider === "string" ? d.provider : null, fallback: d.fallback === true };
    } catch (e) {
      if (e.status === 400 || e.status === 404) throw new ApiError("That finding doesn't belong to this prospect. Run the audit again.", { code: "bad_request" });
      throw e;
    }
  },

  // ---- B2 / F0: organizations ------------------------------------------------
  // These return the API's own snake_case shapes (see docs/api-reference.md); the demo
  // adapter returns the same shapes. Errors carry .status so screens can show a
  // permission-denied state for 403 and a not-found state for 404.

  getMe: () => request("/api/me/"),
  getOrganization: (orgId) => request(orgPath(orgId)),
  listMembers: async (orgId) => rowsOf(await request(orgPath(orgId, "members/"))),

  getOverview: (orgId) => request(orgPath(orgId, "overview/")),
  getPipeline: (orgId) => request(orgPath(orgId, "pipeline/")),
  async listOrgProspects(orgId, filters = {}) {
    const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
    return rowsOf(await request(orgPath(orgId, `prospects/${query ? `?${query}` : ""}`)));
  },
  getOrgProspect: (orgId, id) => request(orgPath(orgId, `prospects/${encodeURIComponent(id)}/`)),
  createOrgProspect: (orgId, body) => request(orgPath(orgId, "prospects/"), { method: "POST", body }),
  updateOrgProspect: (orgId, id, body) => request(orgPath(orgId, `prospects/${encodeURIComponent(id)}/`), { method: "PATCH", body }),
  changeProspectStage: (orgId, id, stage, note = "") =>
    request(orgPath(orgId, `prospects/${encodeURIComponent(id)}/stage/`), { method: "POST", body: { stage, note } }),
  listProspectActivities: (orgId, id) => request(orgPath(orgId, `prospects/${encodeURIComponent(id)}/activities/`)),
  addProspectNote: (orgId, id, note) =>
    request(orgPath(orgId, `prospects/${encodeURIComponent(id)}/activities/`), { method: "POST", body: { note } }),
  convertProspect: (orgId, id, body) =>
    request(orgPath(orgId, `prospects/${encodeURIComponent(id)}/convert/`), { method: "POST", body }),

  listClients: async (orgId, filters = {}) => {
    const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
    return rowsOf(await request(orgPath(orgId, `clients/${query ? `?${query}` : ""}`)));
  },
  getClient: (orgId, clientId) => request(orgPath(orgId, `clients/${encodeURIComponent(clientId)}/`)),
  updateClient: (orgId, clientId, body) =>
    request(orgPath(orgId, `clients/${encodeURIComponent(clientId)}/`), { method: "PATCH", body }),
  getManagedService: (orgId) => request(orgPath(orgId, "managed-service/")),

  updateProspect: stub("update a prospect's stage, notes or website"),
  runAudit: stub("run a mobile audit"),
  setChosenFinding: stub("save the chosen finding"),
  getDraft: stub("get a saved draft"),
  generateDraft: stub("generate a draft with Suri"),
  saveDraft: stub("save a draft"),
};
