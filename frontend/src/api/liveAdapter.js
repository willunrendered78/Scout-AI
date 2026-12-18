import { authStore } from "./authStore";
import { ApiError } from "./model";

// Live adapter. Requests go to same-origin /api/..., which the Vite dev server
// proxies to Django (see vite.config.js). Wired so far: sign-in and the prospect
// list and creating a prospect. Everything else still throws "not_connected" and never fakes data.
// Never log credentials or tokens from this file.

const notConnected = (what) =>
  new ApiError(
    `The live API isn't connected yet (${what}). Set VITE_DATA_MODE=demo, or implement this method in src/api/liveAdapter.js once the Django route exists.`,
    { code: "not_connected" },
  );

const stub = (what) => async () => {
  throw notConnected(what);
};

async function request(path, { method = "GET", body, auth = true } = {}) {
  const headers = { Accept: "application/json" };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (auth) {
    const token = authStore.getToken();
    if (!token) throw new ApiError("You're signed out. Sign in again.", { code: "unauthorized" });
    headers.Authorization = `Token ${token}`;
  }
  let res;
  try {
    res = await fetch(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (cause) {
    throw new ApiError("Couldn't reach the ScoutAI API. Check that the backend is running and try again.", { code: "network", cause });
  }
  let data = null;
  if (res.status !== 204) {
    try {
      data = await res.json();
    } catch {
      /* empty or non-JSON body */
    }
  }
  if (!res.ok) {
    if (auth && res.status === 401) {
      authStore.clear(); // token rejected: drop it and return to sign-in
      throw new ApiError("Your session expired. Sign in again.", { code: "unauthorized" });
    }
    const err = new ApiError(`The API returned an error (HTTP ${res.status}).`, { code: res.status === 400 ? "bad_request" : "http_error" });
    err.status = res.status;
    err.detail = typeof data?.detail === "string" ? data.detail : "";
    throw err;
  }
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

export const liveAdapter = {
  mode: "live",
  label: "Live API",

  async signIn(username, password) {
    try {
      const data = await request("/api/auth/token/", { method: "POST", body: { username, password }, auth: false });
      if (!data?.token) throw new ApiError("Sign-in failed. Unexpected response from the API.");
      authStore.setToken(data.token);
    } catch (e) {
      if (e.code === "bad_request") throw new ApiError("Incorrect username or password.", { code: "bad_credentials" });
      throw e;
    }
  },

  signOut() {
    authStore.clear();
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

  updateProspect: stub("update a prospect's stage, notes or website"),
  runAudit: stub("run a mobile audit"),
  setChosenFinding: stub("save the chosen finding"),
  getDraft: stub("get a saved draft"),
  generateDraft: stub("generate a draft with Suri"),
  saveDraft: stub("save a draft"),
};
