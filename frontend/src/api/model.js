// Frontend domain model shared by every adapter.
//
// Fields the Django backend has CONFIRMED today (backend/prospects/models.py):
//   Prospect: id, business_name, city, contacted, owner
// Everything else below (category, websiteUrl, stage, notes, audits, drafts)
// is what the screens need and is NOT confirmed. The demo adapter supplies it;
// the live adapter must map it once the API exists. See frontend/README.md.

export const STAGES = [
  { id: "needs_audit", label: "Needs audit" },
  { id: "audited", label: "Audited" },
  { id: "draft_ready", label: "Draft ready" },
  { id: "contacted", label: "Contacted" },
  { id: "meeting_booked", label: "Meeting booked" },
];

// Agency sales pipeline (B2). Mirrors backend prospects.models.ProspectStage, in order.
export const PIPELINE_STAGES = [
  ["new", "New Prospect"],
  ["researched", "Researched"],
  ["audited", "Audited"],
  ["outreach_drafted", "Outreach Drafted"],
  ["contacted", "Contacted"],
  ["follow_up_required", "Follow-Up Required"],
  ["discovery_call_scheduled", "Discovery Call Scheduled"],
  ["proposal_sent", "Proposal Sent"],
  ["negotiating", "Negotiating"],
  ["won", "Won"],
  ["lost", "Lost"],
];

export const CATEGORIES = [
  { id: "plumbing", label: "Plumbing" },
  { id: "hvac", label: "HVAC" },
  { id: "mobile_mechanic", label: "Mobile mechanics" },
];

export const stageLabel = (id) => STAGES.find((s) => s.id === id)?.label ?? id;
export const categoryLabel = (id) => CATEGORIES.find((c) => c.id === id)?.label ?? id;

export class ApiError extends Error {
  constructor(message, { code = "error", cause } = {}) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    if (cause) this.cause = cause;
  }
}

export function isHttpUrl(value) {
  try {
    const u = new URL(String(value).trim());
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

export function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return url || "";
  }
}

export function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
