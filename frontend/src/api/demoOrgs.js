import { ApiError, PIPELINE_STAGES } from "./model";

// Demo-mode organizations: fictional agency + clients in the same snake_case shapes the
// live API returns (docs/api-reference.md). In memory only; reset with the demo data.
// Every metric is computed from this data — nothing is a hard-coded "result".

export const PROSPECT_STAGES = PIPELINE_STAGES;
const STAGE_LABEL = Object.fromEntries(PROSPECT_STAGES);
const CONTACTED = new Set(["contacted", "follow_up_required", "discovery_call_scheduled", "proposal_sent", "negotiating", "won"]);
const AGENCY_ID = 101;
const ME = { id: 1, username: "demo", email: "demo@example.test", first_name: "Demo", last_name: "User" };

function seed() {
  const org = (id, name, kind, industry, status) => ({ id, name, slug: name.toLowerCase().replace(/\W+/g, "-"), kind, industry, status, timezone: "America/New_York" });
  const orgs = {
    [AGENCY_ID]: org(AGENCY_ID, "Demo Agency (fictional)", "agency", "other", "active"),
    201: org(201, "Demo Comfort HVAC (fictional)", "client", "hvac", "active"),
    202: org(202, "Demo Flow Plumbing (fictional)", "client", "plumbing", "active"),
    203: org(203, "Demo Legal Partners (fictional)", "client", "legal", "onboarding"),
  };
  const now = "2026-12-15T15:00:00.000Z";
  const p = (id, business_name, industry, city, stage, value) => ({
    id, organization: AGENCY_ID, owner: { id: ME.id, display_name: "Demo User" }, business_name, industry,
    category: "", contact_name: "", phone: "", email: "", website_url: "", street_address: "", city, state: "NC",
    zip_code: "", google_place_id: "", latitude: null, longitude: null, stage, stage_label: STAGE_LABEL[stage],
    stage_changed_at: now, contacted: CONTACTED.has(stage), next_follow_up_date: null,
    estimated_monthly_value_cents: value, notes: "", converted_client: null, converted_at: null, created_at: now, updated_at: now,
  });
  const prospects = [
    p(1, "Peak Air Conditioning (fictional)", "hvac", "Raleigh", "new", 65000),
    p(2, "Oakwood Furnace Repair (fictional)", "hvac", "Durham", "audited", 60000),
    p(3, "Clearwater Plumbing (fictional)", "plumbing", "Raleigh", "contacted", 55000),
    p(4, "Rapid Rooter (fictional)", "plumbing", "Apex", "proposal_sent", 60000),
    p(5, "Harbor Injury Attorneys (fictional)", "legal", "Durham", "negotiating", 150000),
    p(6, "Brightside HVAC (fictional)", "hvac", "Wake Forest", "discovery_call_scheduled", 75000),
    { ...p(7, "Demo Comfort HVAC (fictional)", "hvac", "Raleigh", "won", 89900), converted_client: 201, converted_at: now },
  ];
  const clients = {
    201: { fee: 89900, onboarding_status: "completed" },
    202: { fee: 64900, onboarding_status: "completed" },
    203: { fee: null, onboarding_status: "in_progress" },
  };
  return {
    orgs, prospects, clients, nextId: 8,
    activities: Object.fromEntries(prospects.map((x) => [x.id, [{ id: x.id, kind: "created", kind_label: "Created", from_stage: "", to_stage: x.stage, note: "", metadata: {}, actor: x.owner, created_at: now }]])),
    memberships: [
      { id: 11, role: "owner", access_type: "direct", organization: orgs[AGENCY_ID] },
      { id: 12, role: "admin", access_type: "managed_service", organization: orgs[201] },
    ],
  };
}

let state = seed();
export function resetDemoOrgs() {
  state = seed();
}

const copy = (v) => JSON.parse(JSON.stringify(v));
const notFound = () => Object.assign(new ApiError("That wasn't found.", { code: "not_found" }), { status: 404 });
function membership(orgId) {
  const m = state.memberships.find((x) => String(x.organization.id) === String(orgId));
  if (!m) throw notFound();
  return m;
}
function agency(orgId) {
  const m = membership(orgId);
  if (m.organization.kind !== "agency") throw notFound();
  return m;
}
const prospectOf = (orgId, id) => {
  agency(orgId);
  const found = state.prospects.find((x) => String(x.id) === String(id));
  if (!found) throw notFound();
  return found;
};
const activity = (id, entry) => {
  const list = (state.activities[id] ??= []);
  list.unshift({ id: Date.now() + list.length, metadata: {}, from_stage: "", to_stage: "", note: "", actor: { id: ME.id, display_name: "Demo User" }, created_at: new Date().toISOString(), ...entry });
};
const clientRow = (c) => ({
  id: c.id, name: c.name, slug: c.slug, industry: c.industry, status: c.status, timezone: c.timezone,
  onboarding_status: state.clients[c.id]?.onboarding_status ?? "not_started",
  account_manager: { membership_id: 11, display_name: "Demo User" }, managed_service_active: true,
  source_prospect_id: state.prospects.find((p) => p.converted_client === c.id)?.id ?? null,
  created_at: "2026-11-01T15:00:00.000Z",
  current_monthly_fee_cents: ["active", "onboarding"].includes(c.status) ? state.clients[c.id]?.fee ?? null : null,
});

export const demoOrgMethods = {
  async getMe() {
    return copy({ ...ME, memberships: state.memberships });
  },
  async getOrganization(orgId) {
    return copy({ ...membership(orgId).organization, managed_by: null });
  },
  async listMembers(orgId) {
    membership(orgId);
    return [{ id: 11, user: { id: ME.id, display_name: "Demo User", username: "demo", email: ME.email }, role: "owner", access_type: "direct" }];
  },
  async getOverview(orgId) {
    agency(orgId);
    const mine = state.prospects;
    const converted = mine.filter((p) => p.converted_client).length;
    const clients = Object.values(state.orgs).filter((o) => o.kind === "client");
    const mrr = clients.reduce((sum, c) => sum + (["active", "onboarding"].includes(c.status) ? state.clients[c.id]?.fee ?? 0 : 0), 0);
    return {
      prospects: {
        scope: "own", total: mine.length, contacted: mine.filter((p) => p.contacted).length,
        discovery_calls_scheduled: mine.filter((p) => p.stage === "discovery_call_scheduled").length,
        proposals_outstanding: mine.filter((p) => ["proposal_sent", "negotiating"].includes(p.stage)).length,
        converted, conversion_rate: mine.length ? Math.round((converted / mine.length) * 10000) / 10000 : null,
      },
      clients: {
        active: clients.filter((c) => c.status === "active").length, onboarding: clients.filter((c) => c.status === "onboarding").length,
        paused: clients.filter((c) => c.status === "paused").length, cancelled: clients.filter((c) => c.status === "cancelled").length,
      },
      revenue: { projected_mrr_cents: mrr, scheduled_mrr_cents: 0, collected_revenue_cents: null, collected_revenue_note: "Payment collection is not tracked yet." },
      definitions: {},
    };
  },
  async getPipeline(orgId) {
    agency(orgId);
    return {
      scope: "own",
      stages: PROSPECT_STAGES.map(([stage, label]) => {
        const rows = state.prospects.filter((p) => p.stage === stage);
        return { stage, label, count: rows.length, estimated_monthly_value_cents: rows.reduce((s, p) => s + (p.estimated_monthly_value_cents ?? 0), 0) };
      }),
    };
  },
  async listOrgProspects(orgId, filters = {}) {
    agency(orgId);
    const search = (filters.search ?? "").toLowerCase();
    return copy(state.prospects.filter((p) =>
      (!filters.stage || p.stage === filters.stage) && (!filters.industry || p.industry === filters.industry) &&
      (!search || `${p.business_name} ${p.city}`.toLowerCase().includes(search))));
  },
  async getOrgProspect(orgId, id) {
    return copy(prospectOf(orgId, id));
  },
  async createOrgProspect(orgId, body) {
    agency(orgId);
    if (!body.business_name?.trim() || !body.city?.trim()) throw Object.assign(new ApiError("Name and city are required.", { code: "bad_request" }), { status: 400 });
    const now = new Date().toISOString();
    const created = { ...state.prospects[0], ...body, id: state.nextId++, stage: body.stage || "new", contacted: false, converted_client: null, converted_at: null, created_at: now, updated_at: now };
    created.stage_label = STAGE_LABEL[created.stage];
    state.prospects.unshift(created);
    activity(created.id, { kind: "created", kind_label: "Created", to_stage: created.stage });
    return copy(created);
  },
  async updateOrgProspect(orgId, id, body) {
    const p = prospectOf(orgId, id);
    Object.assign(p, body, { updated_at: new Date().toISOString() });
    activity(p.id, { kind: "updated", kind_label: "Updated", metadata: { fields: Object.keys(body).sort() } });
    return copy(p);
  },
  async changeProspectStage(orgId, id, stage, note = "") {
    const p = prospectOf(orgId, id);
    if (p.converted_client && stage !== "won") throw Object.assign(new ApiError("A converted prospect stays Won.", { code: "conflict" }), { status: 409 });
    if (p.stage !== stage) {
      activity(p.id, { kind: "stage_changed", kind_label: "Stage changed", from_stage: p.stage, to_stage: stage, note });
      Object.assign(p, { stage, stage_label: STAGE_LABEL[stage], contacted: p.contacted || CONTACTED.has(stage) });
    }
    return copy(p);
  },
  async listProspectActivities(orgId, id) {
    prospectOf(orgId, id);
    return copy(state.activities[id] ?? []);
  },
  async addProspectNote(orgId, id, note) {
    prospectOf(orgId, id);
    activity(id, { kind: "note", kind_label: "Note", note });
    return copy(state.activities[id][0]);
  },
  async convertProspect(orgId, id, body) {
    const p = prospectOf(orgId, id);
    if (p.converted_client) throw Object.assign(new ApiError("This prospect has already been converted to a client.", { code: "conflict" }), { status: 409 });
    const clientId = 300 + p.id;
    state.orgs[clientId] = { id: clientId, name: p.business_name, slug: `client-${clientId}`, kind: "client", industry: body.industry || p.industry, status: "onboarding", timezone: "America/New_York" };
    state.clients[clientId] = { fee: body.monthly_fee_cents, onboarding_status: "not_started" };
    Object.assign(p, { converted_client: clientId, converted_at: new Date().toISOString(), stage: "won", stage_label: "Won", contacted: true });
    activity(p.id, { kind: "converted", kind_label: "Converted to client", metadata: { client_id: clientId } });
    return { client_id: clientId, prospect: copy(p) };
  },
  async listClients(orgId, filters = {}) {
    agency(orgId);
    return copy(Object.values(state.orgs).filter((o) => o.kind === "client" && (!filters.status || o.status === filters.status)).map(clientRow));
  },
  async getClient(orgId, clientId) {
    agency(orgId);
    const c = state.orgs[clientId];
    if (!c || c.kind !== "client") throw notFound();
    const fee = state.clients[clientId]?.fee;
    return copy({
      ...clientRow(c),
      profile: {
        primary_contact_name: "", primary_contact_email: "", primary_contact_phone: "", website_url: "",
        contract_start_date: null, onboarding_status: state.clients[clientId]?.onboarding_status ?? "not_started",
        onboarding_checklist: [], internal_notes: "Fictional demo client.",
      },
      agreements: fee ? [{ id: clientId, name: "Managed service", monthly_fee_cents: fee, setup_fee_cents: 0, status: "active", start_date: "2026-11-01", end_date: null, notes: "" }] : [],
      converted_at: null, managed_service_ended_at: null,
    });
  },
  async updateClient(orgId, clientId, body) {
    agency(orgId);
    const c = state.orgs[clientId];
    if (!c) throw notFound();
    for (const k of ["name", "industry", "status"]) if (body[k] !== undefined) c[k] = body[k];
    if (body.onboarding_status) state.clients[clientId].onboarding_status = body.onboarding_status;
    return this.getClient(orgId, clientId);
  },
  async getManagedService(orgId) {
    const m = membership(orgId);
    if (m.organization.kind !== "client") throw notFound();
    return { agency: { id: AGENCY_ID, name: state.orgs[AGENCY_ID].name }, active: true, ended_at: null,
             members: [{ id: 12, user: { id: ME.id, display_name: "Demo User" }, role: "admin", access_type: "managed_service" }] };
  },
};
