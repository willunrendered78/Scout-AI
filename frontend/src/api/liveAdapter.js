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
  try {
    data = await res.json();
  } catch {
    /* empty or non-JSON body */
  }
  if (!res.ok) {
    if (auth && res.status === 401) {
      authStore.clear(); // token rejected: drop it and return to sign-in
      throw new ApiError("Your session expired. Sign in again.", { code: "unauthorized" });
    }
    throw new ApiError(`The API returned an error (HTTP ${res.status}).`, { code: res.status === 400 ? "bad_request" : "http_error" });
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

  getProspect: stub("get a prospect"),
  updateProspect: stub("update a prospect's stage, notes or website"),
  getAudit: stub("get a saved audit"),
  runAudit: stub("run a mobile audit"),
  setChosenFinding: stub("save the chosen finding"),
  getDraft: stub("get a saved draft"),
  generateDraft: stub("generate a draft with Suri"),
  saveDraft: stub("save a draft"),
};
