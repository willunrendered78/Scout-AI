import { ApiError, CATEGORIES, STAGES, isHttpUrl } from "./model";
import { buildSampleAudit } from "./sampleAudit";
import { composeDemoDraft } from "./draftTemplate";
import { demoOrgMethods, resetDemoOrgs } from "./demoOrgs";

// Demo adapter: fictional prospects, sample audits, template drafts.
// State persists in localStorage so a refresh keeps your edits; "Reset demo
// data" in the footer restores the seed. Nothing here talks to a server.

const STORAGE_KEY = "scoutai.demo.v1";

// ---- tiny store for demo-only controls (footer toggles) -------------------
const controls = { simulateErrors: false, latency: [300, 800] };
const listeners = new Set();
export const demoControls = {
  get: () => controls.simulateErrors,
  set(v) {
    controls.simulateErrors = Boolean(v);
    listeners.forEach((l) => l());
  },
  subscribe(l) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
// Tests set this to 0 so flows run instantly.
export function setDemoLatency(min, max = min) {
  controls.latency = [min, max];
}
const wait = (extra = 0) => {
  const [min, max] = controls.latency;
  const ms = max === 0 ? 0 : min + Math.random() * (max - min) + extra;
  return ms ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
};
function maybeFail(what) {
  if (controls.simulateErrors) {
    throw new ApiError(`Simulated demo error: couldn't ${what}. Turn off "Simulate API errors" in the footer to continue.`, {
      code: "simulated",
    });
  }
}

// ---- seed data (all fictional; .example is a reserved domain) -------------
function seed() {
  const prospects = [
    { id: 1, name: "Oakline Plumbing", city: "Raleigh", category: "plumbing", websiteUrl: "https://oakline.example", stage: "needs_audit", notes: "Lead with one practical fix.\nKeep the email under 100 words.", position: { lat: 35.7745, lng: -78.6102 } },
    { id: 2, name: "Juniper Pipeworks", city: "Cary", category: "plumbing", websiteUrl: "https://juniperpipeworks.example", stage: "audited", notes: "", position: { lat: 35.7702, lng: -78.7913 } },
    { id: 3, name: "Westbank Plumbing", city: "Durham", category: "plumbing", websiteUrl: "https://westbankplumbing.example", stage: "draft_ready", notes: "Owner-operated. Prefers short emails.", position: { lat: 36.0115, lng: -78.9302 } },
    { id: 4, name: "Triangle Comfort Heating & Air", city: "Morrisville", category: "hvac", websiteUrl: "https://trianglecomfort.example", stage: "needs_audit", notes: "", position: null },
    { id: 5, name: "Roadside Wrench Mobile Mechanics", city: "Chapel Hill", category: "mobile_mechanic", websiteUrl: "https://roadsidewrench.example", stage: "needs_audit", notes: "", position: null },
  ];
  const audits = {};
  const drafts = {};
  for (const id of [2, 3]) {
    const p = prospects.find((x) => x.id === id);
    audits[id] = buildSampleAudit(p, { ranAt: "2026-12-10T15:00:00.000Z" });
  }
  audits[3].chosenFindingId = audits[3].findings[0].id;
  drafts[3] = {
    ...composeDemoDraft({ prospect: prospects[2], finding: audits[3].findings[0], bookingLink: "" }),
    savedAt: "2026-12-11T14:30:00.000Z",
  };
  return { version: 1, prospects, audits, drafts, nextId: 6 };
}

let memoryFallback = null;
function load() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.version === 1) return parsed;
    }
  } catch {
    /* storage blocked or corrupt: fall through to seed */
  }
  return memoryFallback ?? seed();
}
let state = load();
function persist() {
  memoryFallback = state;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    /* in-memory only */
  }
}
const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const findProspect = (id) => {
  const p = state.prospects.find((x) => String(x.id) === String(id));
  if (!p) throw new ApiError("That prospect wasn't found.", { code: "not_found" });
  return p;
};

export function resetDemoData() {
  state = seed();
  persist();
  resetDemoOrgs();
}
// For tests: reload state from storage / re-seed.
export function reloadDemoState() {
  memoryFallback = null;
  state = load();
}

// ---- adapter interface ----------------------------------------------------
export const demoAdapter = {
  mode: "demo",
  label: "Demo mode",
  // Organization screens (agency + client workspaces) — fictional, in memory.
  ...demoOrgMethods,

  async listProspects() {
    await wait();
    maybeFail("load prospects");
    return clone(state.prospects);
  },

  async getProspect(id) {
    await wait();
    maybeFail("load this prospect");
    return clone(findProspect(id));
  },

  async createProspect({ name, city, category, websiteUrl }) {
    await wait();
    maybeFail("add this prospect");
    if (!name?.trim()) throw new ApiError("Business name is required.", { code: "invalid" });
    if (!city?.trim()) throw new ApiError("City is required.", { code: "invalid" });
    if (!CATEGORIES.some((c) => c.id === category)) throw new ApiError("Choose a category.", { code: "invalid" });
    if (websiteUrl?.trim() && !isHttpUrl(websiteUrl)) {
      throw new ApiError("Website must start with http:// or https://", { code: "invalid" });
    }
    const p = {
      id: state.nextId++,
      name: name.trim(),
      city: city.trim(),
      category,
      websiteUrl: websiteUrl?.trim() || "",
      stage: "needs_audit",
      notes: "",
      position: null,
    };
    state.prospects.unshift(p);
    persist();
    return clone(p);
  },

  async updateProspect(id, patch) {
    await wait();
    maybeFail("save changes");
    const p = findProspect(id);
    if ("stage" in patch) {
      if (!STAGES.some((s) => s.id === patch.stage)) throw new ApiError("Unknown stage.", { code: "invalid" });
      p.stage = patch.stage;
    }
    if ("notes" in patch) p.notes = String(patch.notes ?? "");
    if ("websiteUrl" in patch) {
      const url = String(patch.websiteUrl ?? "").trim();
      if (url && !isHttpUrl(url)) throw new ApiError("Website must start with http:// or https://", { code: "invalid" });
      p.websiteUrl = url;
    }
    persist();
    return clone(p);
  },

  async getAudit(prospectId) {
    await wait();
    maybeFail("load the audit");
    findProspect(prospectId);
    return clone(state.audits[prospectId] ?? null);
  },

  // Returns { audit, prospect }: a finished audit can move needs_audit -> audited.
  async runAudit(prospectId) {
    await wait(700);
    maybeFail("run the audit");
    const p = findProspect(prospectId);
    if (!p.websiteUrl) throw new ApiError("Add a website URL before running an audit.", { code: "invalid" });
    const prev = state.audits[prospectId];
    const audit = buildSampleAudit(p);
    if (prev && audit.findings.some((f) => f.id === prev.chosenFindingId)) audit.chosenFindingId = prev.chosenFindingId;
    state.audits[prospectId] = audit;
    if (p.stage === "needs_audit") p.stage = "audited";
    persist();
    return clone({ audit, prospect: p });
  },

  async setChosenFinding(prospectId, findingId) {
    await wait();
    maybeFail("save your choice");
    findProspect(prospectId);
    const audit = state.audits[prospectId];
    if (!audit) throw new ApiError("Run an audit first.", { code: "invalid" });
    if (findingId && !audit.findings.some((f) => f.id === findingId)) {
      throw new ApiError("That finding isn't in the saved audit.", { code: "invalid" });
    }
    audit.chosenFindingId = findingId || null;
    persist();
    return clone(audit);
  },

  async getDraft(prospectId) {
    await wait();
    maybeFail("load the draft");
    findProspect(prospectId);
    return clone(state.drafts[prospectId] ?? null);
  },

  // Returns an UNSAVED suggestion. Nothing is persisted until saveDraft().
  async generateDraft(prospectId, { findingId, bookingLink }) {
    await wait(900);
    maybeFail("generate a draft");
    const prospect = findProspect(prospectId);
    const finding = state.audits[prospectId]?.findings.find((f) => f.id === findingId);
    if (!finding) throw new ApiError("Choose a finding before generating a draft.", { code: "invalid" });
    return composeDemoDraft({ prospect, finding, bookingLink });
  },

  async saveDraft(prospectId, draft) {
    await wait();
    maybeFail("save the draft");
    findProspect(prospectId);
    const saved = {
      to: draft.to ?? "",
      subject: draft.subject ?? "",
      body: draft.body ?? "",
      findingId: draft.findingId ?? null,
      bookingLink: draft.bookingLink ?? "",
      status: "not_sent", // ScoutAI never sends email
      savedAt: new Date().toISOString(),
    };
    state.drafts[prospectId] = saved;
    persist();
    return clone(saved);
  },
};
