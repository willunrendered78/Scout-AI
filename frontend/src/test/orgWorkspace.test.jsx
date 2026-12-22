import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { authStore } from "../api/authStore";
import { WorkspaceProvider } from "../state/Workspace";
import { signInForTest } from "./liveSession";

vi.mock("../api", async (importOriginal) => {
  const { liveAdapter } = await import("../api/liveAdapter");
  return { ...(await importOriginal()), api: liveAdapter, isDemo: false };
});
vi.mock("../components/GoogleProspectMap", () => ({ default: () => <div>Places search</div> }));

const json = (status, body = {}) => ({ ok: status < 400, status, json: async () => body });
const AGENCY = { id: 10, name: "Synthetic Agency", slug: "synthetic-agency", kind: "agency", industry: "other", status: "active", timezone: "America/New_York" };
const CLIENT = { id: 20, name: "Synthetic Client HVAC", slug: "synthetic-client", kind: "client", industry: "hvac", status: "active", timezone: "America/New_York" };
const me = (agencyRole = "owner", extra = []) => ({
  id: 7, username: "synthetic", email: "s@example.test", first_name: "", last_name: "",
  memberships: [
    { id: 1, role: agencyRole, access_type: "direct", organization: AGENCY },
    { id: 2, role: "admin", access_type: "managed_service", organization: CLIENT },
    ...extra,
  ],
});
const OVERVIEW = {
  prospects: { scope: "own", total: 12, contacted: 7, discovery_calls_scheduled: 2, proposals_outstanding: 3, converted: 3, conversion_rate: 0.25 },
  clients: { active: 3, onboarding: 1, paused: 0, cancelled: 0 },
  revenue: { projected_mrr_cents: 229700, scheduled_mrr_cents: 120000, collected_revenue_cents: null, collected_revenue_note: "Payment collection is not tracked yet." },
  definitions: {},
};
const PROSPECT = { id: 5, business_name: "Agency-Only Prospect", city: "Raleigh", state: "NC", industry: "hvac", stage: "contacted", stage_label: "Contacted", estimated_monthly_value_cents: 50000, next_follow_up_date: null, converted_client: null };
const MANAGED = { agency: { id: 10, name: "Synthetic Agency" }, active: true, ended_at: null, members: [{ id: 2, user: { id: 7, display_name: "Synthetic Person" }, role: "admin", access_type: "managed_service" }] };

function routes(overrides = {}) {
  return {
    "GET /api/me/": () => json(200, me()),
    "GET /api/orgs/10/overview/": () => json(200, OVERVIEW),
    "GET /api/orgs/10/prospects/": () => json(200, [PROSPECT]),
    "GET /api/orgs/20/managed-service/": () => json(200, MANAGED),
    "GET /api/prospects/": () => json(200, []),
    ...overrides,
  };
}
function stub(table) {
  const m = vi.fn(async (url, init = {}) => {
    const handler = table[`${init.method ?? "GET"} ${url}`];
    if (!handler) throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
    return handler(url, init);
  });
  vi.stubGlobal("fetch", m);
  return m;
}
const called = (m, key) => m.mock.calls.filter(([url, init]) => `${init?.method ?? "GET"} ${url}` === key).length;
function mount(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <WorkspaceProvider>
        <App />
      </WorkspaceProvider>
    </MemoryRouter>,
  );
}
const mainNav = () => screen.getAllByRole("navigation", { name: "Main" })[0];

beforeEach(() => signInForTest());
afterEach(() => {
  authStore.clear();
  vi.unstubAllGlobals();
});

describe("organization context", () => {
  it("shows an authenticated loading state until /api/me/ answers", async () => {
    let release;
    stub(routes({ "GET /api/me/": () => new Promise((r) => (release = () => r(json(200, me())))) }));
    mount("/agency");
    expect(await screen.findByText("Loading your workspace…")).toBeInTheDocument();
    release();
    expect(await screen.findByRole("heading", { level: 1, name: "Agency Overview" })).toBeInTheDocument();
  });

  it("starts in the agency and remembers the chosen organization per user", async () => {
    stub(routes());
    const first = mount("/");
    expect(await screen.findByRole("heading", { level: 1, name: "Agency Overview" })).toBeInTheDocument();
    first.unmount();

    localStorage.setItem("scoutai.currentOrg.7", "20");
    mount("/");
    expect(await screen.findByRole("heading", { level: 1, name: "Synthetic Client HVAC" })).toBeInTheDocument();
  });

  it("switching organizations clears the previous organization's data and refetches", async () => {
    const user = userEvent.setup();
    localStorage.setItem("scoutai.currentProspect", "5");
    const m = stub(routes());
    mount("/agency/prospects");
    expect(await screen.findByRole("link", { name: "Agency-Only Prospect" })).toBeInTheDocument();

    await user.selectOptions(screen.getByRole("combobox", { name: "Current organization" }), "20");
    expect(await screen.findByRole("heading", { level: 1, name: "Synthetic Client HVAC" })).toBeInTheDocument();
    expect(screen.queryByText("Agency-Only Prospect")).not.toBeInTheDocument();
    expect(localStorage.getItem("scoutai.currentProspect")).toBeNull(); // selection belonged to the agency
    expect(localStorage.getItem("scoutai.currentOrg.7")).toBe("20");
    expect(await screen.findByText(/Managed by/)).toBeInTheDocument();
    const agencyCallsWhileInClient = m.mock.calls.filter(([url]) => url.startsWith("/api/orgs/10/")).length;

    await user.selectOptions(screen.getByRole("combobox", { name: "Current organization" }), "10");
    expect(await screen.findByRole("heading", { level: 1, name: "Agency Overview" })).toBeInTheDocument();
    expect(screen.queryByText(/Managed by/)).not.toBeInTheDocument();
    await waitFor(() => expect(called(m, "GET /api/orgs/10/overview/")).toBe(1));
    expect(m.mock.calls.filter(([url]) => url.startsWith("/api/orgs/10/")).length).toBeGreaterThan(agencyCallsWhileInClient);
  });

  it("signing out forgets the organizations so the next account starts clean", async () => {
    stub(routes({ "POST /api/auth/jwt/logout/": () => ({ ok: true, status: 204, json: () => Promise.reject(new Error("empty")) }) }));
    const user = userEvent.setup();
    mount("/agency");
    expect(await screen.findByRole("heading", { level: 1, name: "Agency Overview" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByRole("heading", { name: /sign in/i })).toBeInTheDocument();
    expect(screen.queryByText("Synthetic Agency")).not.toBeInTheDocument();
  });
});

describe("role-aware navigation and permissions", () => {
  it("agency owners see agency screens plus the Scout tools", async () => {
    stub(routes());
    mount("/agency");
    await screen.findByRole("heading", { level: 1, name: "Agency Overview" });
    const nav = within(mainNav());
    for (const name of ["Agency Overview", "Prospects", "Sales Pipeline", "Clients", "Scout Patrol", "Prospect Audit", "Suri Outreach"]) {
      expect(nav.getByRole("link", { name: new RegExp(name) })).toBeInTheDocument();
    }
  });

  it("agency viewers don't get the overview or clients, and are refused if they go there", async () => {
    stub(routes({ "GET /api/me/": () => json(200, me("viewer")) }));
    mount("/agency/clients");
    expect(await screen.findByText("You don't have access to this")).toBeInTheDocument();
    const nav = within(mainNav());
    expect(nav.queryByRole("link", { name: /Clients/ })).not.toBeInTheDocument();
    expect(nav.queryByRole("link", { name: /Agency Overview/ })).not.toBeInTheDocument();
    expect(nav.getByRole("link", { name: /Prospects/ })).toBeInTheDocument();
  });

  it("client workspaces show only client navigation and hide agency tools", async () => {
    localStorage.setItem("scoutai.currentOrg.7", "20");
    stub(routes());
    mount("/patrol");
    expect(await screen.findByText("Scout tools are part of the agency workspace")).toBeInTheDocument();
    const nav = within(mainNav());
    expect(nav.getByRole("link", { name: /Client home/ })).toBeInTheDocument();
    expect(nav.queryByRole("link", { name: /Scout Patrol/ })).not.toBeInTheDocument();
  });

  it("an API 403 becomes a permission-denied state, not an error", async () => {
    stub(routes({ "GET /api/orgs/10/prospects/": () => json(403, { detail: "Your role in this organization does not allow this action." }) }));
    mount("/agency/prospects");
    expect(await screen.findByText("You don't have access to this")).toBeInTheDocument();
    expect(screen.getByText(/does not allow this action/)).toBeInTheDocument();
  });

  it("the original Scout tools still work if /api/me/ fails", async () => {
    stub(routes({ "GET /api/me/": () => json(500, {}), "GET /api/prospects/": () => json(200, [{ id: 1, business_name: "Legacy Plumbing", city: "Cary", website_url: "", contacted: false, notes: "" }]) }));
    mount("/patrol");
    const list = await screen.findByRole("list", { name: "Saved prospects" });
    expect(await within(list).findByRole("button", { name: /^Legacy Plumbing/ })).toBeInTheDocument();
    expect(await screen.findByText("Couldn't load your organizations.")).toBeInTheDocument();
  });
});

describe("verified agency metrics", () => {
  it("shows exactly the API's figures and labels projected revenue honestly", async () => {
    stub(routes());
    mount("/agency");
    await screen.findByText("Total prospects");
    const card = (label) => screen.getByText(label).closest("section");
    expect(within(card("Total prospects")).getByText("12")).toBeInTheDocument();
    expect(within(card("Prospects contacted")).getByText("7")).toBeInTheDocument();
    expect(within(card("Discovery calls scheduled")).getByText("2")).toBeInTheDocument();
    expect(within(card("Proposals outstanding")).getByText("3")).toBeInTheDocument();
    expect(within(card("Prospect-to-client conversion")).getByText("25%")).toBeInTheDocument();
    expect(within(card("Active clients")).getByText("3")).toBeInTheDocument();
    expect(within(card("Clients onboarding")).getByText("1")).toBeInTheDocument();
    expect(within(card("Projected monthly recurring revenue")).getByText("$2,297")).toBeInTheDocument();
    expect(screen.getByText(/Not collected payments/)).toBeInTheDocument();
    expect(screen.getByText(/Collected revenue: Payment collection is not tracked yet/)).toBeInTheDocument();
  });

  it("shows dashes and a restricted note instead of inventing numbers", async () => {
    const empty = { ...OVERVIEW, prospects: { ...OVERVIEW.prospects, total: 0, contacted: 0, converted: 0, conversion_rate: null }, revenue: null };
    stub(routes({ "GET /api/me/": () => json(200, me("staff")), "GET /api/orgs/10/overview/": () => json(200, empty) }));
    mount("/agency");
    await screen.findByRole("heading", { level: 1, name: "Agency Overview" });
    expect(within((await screen.findByText("Prospect-to-client conversion")).closest("section")).getByText("—")).toBeInTheDocument();
    expect(screen.getByText("Revenue figures are visible to agency owners and admins.")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/\$\d/);
  });
});

describe("prospect detail", () => {
  it("moves a prospect through the pipeline and refreshes its history", async () => {
    const user = userEvent.setup();
    const detail = { ...PROSPECT, owner: { id: 7, display_name: "Synthetic Person" }, category: "", contact_name: "", phone: "", email: "", website_url: "", street_address: "", zip_code: "", google_place_id: "", latitude: null, longitude: null, notes: "", converted_at: null };
    let history = [{ id: 1, kind: "created", kind_label: "Created", from_stage: "", to_stage: "new", note: "", actor: null, created_at: "2026-12-20T10:00:00Z" }];
    const m = stub(routes({
      "GET /api/orgs/10/prospects/5/": () => json(200, detail),
      "GET /api/orgs/10/prospects/5/activities/": () => json(200, history),
      "POST /api/orgs/10/prospects/5/stage/": (_, init) => {
        const { stage } = JSON.parse(init.body);
        history = [{ id: 2, kind: "stage_changed", kind_label: "Stage changed", from_stage: "contacted", to_stage: stage, note: "", actor: null, created_at: "2026-12-21T10:00:00Z" }, ...history];
        return json(200, { ...detail, stage, stage_label: "Proposal Sent" });
      },
    }));
    mount("/agency/prospects/5");
    expect(await screen.findByRole("heading", { level: 1, name: "Agency-Only Prospect" })).toBeInTheDocument();
    await user.selectOptions(screen.getByRole("combobox", { name: "New stage" }), "proposal_sent");
    await user.click(screen.getByRole("button", { name: "Move stage" }));
    expect(await screen.findByText("Contacted → Proposal Sent")).toBeInTheDocument();
    const post = m.mock.calls.find(([url, init]) => url === "/api/orgs/10/prospects/5/stage/" && init.method === "POST");
    expect(JSON.parse(post[1].body)).toEqual({ stage: "proposal_sent", note: "" });
    expect(post[1].headers["X-CSRFToken"]).toBe("csrf-test");
  });
});
