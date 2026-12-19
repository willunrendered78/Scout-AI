import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authStore } from "../api/authStore";
import { signInForTest } from "./liveSession";
import { liveAdapter } from "../api/liveAdapter";
import { WorkspaceProvider } from "../state/Workspace";
import LiveProspectAudit from "../pages/LiveProspectAudit";

vi.mock("../api", async () => {
  const { liveAdapter } = await import("../api/liveAdapter");
  return { api: liveAdapter, isDemo: false };
});

const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
const rows = [
  { id: 1, business_name: "Acme", city: "Raleigh", website_url: "https://acme.test", contacted: false },
  { id: 2, business_name: "NoSite", city: "Cary", website_url: "", contacted: false },
];
const AUDIT = { performance_score: 62, lcp: "4.1 s", finding_id: 7, observation: "Mobile Lighthouse performance: 62/100." };

const NONE = () => json(404, { detail: "No saved finding yet." });
function setup(path, handler, saved = NONE) {
  const fetchMock = vi.fn(async (url, init = {}) => {
    if (url === "/api/prospects/") return json(200, rows);
    if ((init.method ?? "GET") === "GET") return saved(url, init);
    return handler(url, init);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <MemoryRouter initialEntries={[path]}>
      <WorkspaceProvider>
        <Routes>
          <Route path="/audit/:id" element={<LiveProspectAudit />} />
        </Routes>
      </WorkspaceProvider>
    </MemoryRouter>,
  );
  return fetchMock;
}
function setupOutreach(path, handler, saved = NONE) {
  const fetchMock = vi.fn(async (url, init = {}) => {
    if (url === "/api/prospects/") return json(200, rows);
    if ((init.method ?? "GET") === "GET") return saved(url, init);
    return handler(url, init);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <MemoryRouter initialEntries={[path]}>
      <WorkspaceProvider>
        <Routes>
          <Route path="/outreach/:id" element={<LiveProspectAudit view="outreach" />} />
        </Routes>
      </WorkspaceProvider>
    </MemoryRouter>,
  );
  return fetchMock;
}
const posts = (m) => m.mock.calls.filter(([, i]) => i?.method === "POST");

describe("live audit", () => {
  beforeEach(() => signInForTest());
  afterEach(() => {
    authStore.clear();
    vi.unstubAllGlobals();
  });

  it("audits with no body, shows result, disables repeat clicks", async () => {
    let release;
    const m = setup("/audit/1", () => new Promise((r) => (release = () => r(json(201, AUDIT)))));
    const user = userEvent.setup();
    const btn = await screen.findByRole("button", { name: /Audit website/ });
    await user.click(btn);
    expect(screen.getByRole("button", { name: /Auditing/ })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: /Auditing/ }));
    release();
    expect(await screen.findByText("62/100")).toBeInTheDocument();
    expect(screen.getByText("Mobile Lighthouse lab result")).toBeInTheDocument();
    expect(screen.getByText("4.1 s")).toBeInTheDocument();
    const p = posts(m);
    expect(p).toHaveLength(1);
    expect(p[0][0]).toBe("/api/prospects/1/audit/");
    expect(p[0][1].body).toBeUndefined();
    expect(p[0][1].headers.Authorization).toBeUndefined();
    expect(p[0][1].headers["X-CSRFToken"]).toBe("csrf-test");
  });

  it("disables the button with no website", async () => {
    setup("/audit/2", () => json(500, {}));
    expect(await screen.findByRole("button", { name: /Audit website/ })).toBeDisabled();
  });

  it("keeps an earlier result when a re-run hits a provider error", async () => {
    let n = 0;
    setup("/audit/1", () => (n++ === 0 ? json(201, AUDIT) : json(502, { detail: "x" })));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Audit website/ }));
    await screen.findByText("62/100");
    await user.click(screen.getByRole("button", { name: /Audit website/ }));
    expect(await screen.findByText(/audit provider couldn't complete/)).toBeInTheDocument();
    expect(screen.getByText("62/100")).toBeInTheDocument();
  });

  it("clears the token on 401 and shows an expiry message", async () => {
    setup("/audit/1", () => json(401, {}));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Audit website/ }));
    expect(await screen.findByText(/Sign in again/)).toBeInTheDocument();
    expect(authStore.getState()).toBe("signedOut");
  });

  it("generates a draft only on click, sends {finding_id}, and the fields are editable", async () => {
    const m = setup("/audit/1", (url) =>
      url.endsWith("/audit/") ? json(201, AUDIT) : json(201, { id: 3, finding_id: 7, subject: "Subj", body: "Body text" }),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Audit website/ }));
    await screen.findByText("62/100");
    expect(posts(m)).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Generate draft" }));
    const subject = await screen.findByLabelText("Subject");
    const [url, init] = posts(m)[1];
    expect(url).toBe("/api/prospects/1/drafts/");
    expect(JSON.parse(init.body)).toEqual({ finding_id: 7 });
    expect(subject).toHaveValue("Subj");
    await user.type(subject, "!");
    expect(subject).toHaveValue("Subj!");
    expect(screen.getByText("Not sent")).toBeInTheDocument();
    expect(screen.queryByText(/live Claude$/i)).not.toBeInTheDocument();
    await waitFor(() => expect(posts(m)).toHaveLength(2));
  });
});

describe("booking link", () => {
  beforeEach(() => signInForTest());
  afterEach(() => {
    authStore.clear();
    vi.unstubAllGlobals();
  });

  async function withDraft() {
    const m = setup("/audit/1", (url) =>
      url.endsWith("/audit/") ? json(201, AUDIT) : json(201, { id: 3, finding_id: 7, subject: "Subj", body: "Body text" }),
    );
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Audit website/ }));
    await user.click(await screen.findByRole("button", { name: "Generate draft" }));
    await screen.findByLabelText("Message");
    return { m, user };
  }

  it("appends the link once, keeps edits, copies updated body, and makes no extra requests", async () => {
    const { m, user } = await withDraft();
    const writeText = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    await user.type(screen.getByLabelText("Message"), " mine");
    expect(screen.getByLabelText("Message")).toHaveValue("Body text mine"); // nothing auto-inserted
    await user.type(screen.getByLabelText(/Booking link/), "https://cal.example/me");
    await user.click(screen.getByRole("button", { name: "Insert booking link" }));
    const expected = "Body text mine\n\nIf it\u2019s easier, you can book a 30-minute call here: https://cal.example/me";
    expect(screen.getByLabelText("Message")).toHaveValue(expected);
    await user.click(screen.getByRole("button", { name: "Insert booking link" }));
    expect(screen.getByLabelText("Message")).toHaveValue(expected);
    expect(screen.getByText(/already in the message/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Copy draft" }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0][0]).toContain(expected);
    expect(posts(m)).toHaveLength(2); // audit + draft only
  });

  it.each(["", "http://cal.example/me", "not a url", "javascript:alert(1)"])("rejects %j", async (bad) => {
    const { user } = await withDraft();
    const field = screen.getByLabelText(/Booking link/);
    if (bad) await user.type(field, bad);
    await user.click(screen.getByRole("button", { name: "Insert booking link" }));
    expect(screen.getByLabelText("Message")).toHaveValue("Body text");
    expect(screen.getByText(/starting with https/)).toBeInTheDocument();
  });
});

describe("saved audit", () => {
  beforeEach(() => signInForTest());
  afterEach(() => {
    authStore.clear();
    vi.unstubAllGlobals();
  });
  const SAVED = { finding_id: 9, observation: "Saved: slow mobile load.", source_url: "https://acme.test", checked_at: "2026-03-05T12:00:00Z" };

  it("loads via authenticated GET, shows observation and date, enables Generate draft with the real finding_id, no POST on load", async () => {
    const m = setup("/audit/1", () => json(201, { id: 3, finding_id: 9, subject: "S", body: "B" }), () => json(200, SAVED));
    expect(await screen.findAllByText("Saved: slow mobile load.")).toHaveLength(2); // audit card + "Based on this finding"
    expect(screen.getAllByText("Mar 5, 2026")).toHaveLength(2);
    expect(screen.queryByRole("img", { name: /score/i })).not.toBeInTheDocument(); // no score inferred from the observation
    expect(screen.queryByText(/\/100/)).not.toBeInTheDocument();
    expect(screen.queryByText("Largest Contentful Paint")).not.toBeInTheDocument();
    const get = m.mock.calls.find(([u]) => u === "/api/prospects/1/audit/");
    expect(get[1].headers.Authorization).toBeUndefined();
    expect(posts(m)).toHaveLength(0);
    await userEvent.setup().click(screen.getByRole("button", { name: "Generate draft" }));
    await screen.findByLabelText("Subject");
    expect(JSON.parse(posts(m)[0][1].body)).toEqual({ finding_id: 9 });
  });

  it("shows the finding card, real progress, and never a ring for a saved audit", async () => {
    setup("/audit/1", () => json(201, { id: 3, finding_id: 9, subject: "S", body: "B" }), () => json(200, SAVED));
    const card = await screen.findByRole("complementary", { name: "Based on this finding" });
    expect(card).toHaveTextContent("Saved: slow mobile load.");
    const steps = screen.getByRole("list", { name: "Progress" });
    expect(steps).toHaveTextContent("Discover (complete)");
    expect(steps).toHaveTextContent("Audit (complete)");
    expect(steps).toHaveTextContent("Draft (current step)");
  });

  it("shows a score ring only when the API returns a score, with a loading state while running", async () => {
    let release;
    setup("/audit/1", () => new Promise((r) => (release = () => r(json(201, AUDIT)))));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Audit website/ }));
    expect(screen.getByText(/Running a mobile Lighthouse test/)).toBeInTheDocument();
    release();
    expect(await screen.findByRole("img", { name: "Mobile performance score: 62 out of 100" })).toBeInTheDocument();
  });

  it("outreach view reuses the editor from the saved finding, no audit POST", async () => {
    const m = setupOutreach("/outreach/1", () => json(201, { id: 3, finding_id: 9, subject: "S", body: "Hello" }), () => json(200, SAVED));
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Generate draft" }));
    expect(await screen.findByLabelText("Message")).toHaveValue("Hello");
    expect(screen.getByText("Not sent")).toBeInTheDocument();
    expect(posts(m).map(([u]) => u)).toEqual(["/api/prospects/1/drafts/"]);
  });

  it("outreach view guides to the audit when no finding is saved", async () => {
    setupOutreach("/outreach/1", () => json(500, {}));
    expect(await screen.findByText("Audit this website first")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Go to Acme audit/ })).toHaveAttribute("href", "/audit/1");
  });

  it("treats 'No saved finding yet.' as an empty state, not an error", async () => {
    setup("/audit/1", () => json(500, {}));
    expect(await screen.findByText("No saved finding yet.")).toBeInTheDocument();
    expect(screen.queryByText(/Couldn't load/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Generate draft" })).not.toBeInTheDocument();
  });

  it("keeps a real missing prospect as an error", async () => {
    setup("/audit/1", () => json(500, {}), () => json(404, { detail: "Not found." }));
    expect(await screen.findByText(/Couldn't load this prospect/)).toBeInTheDocument();
  });
  describe("live outreach Suri reactions", () => {
    const head = () => screen.getByTestId("suri-head");
    const blinkKind = () => document.querySelector("[data-blink]")?.getAttribute("data-blink") ?? null;

    it("double-blinks once on entry, upright, beside the evidence card", async () => {
      setupOutreach("/outreach/1", () => json(500, {}), () => json(200, SAVED));
      await screen.findByRole("button", { name: "Generate draft" });
      expect(head()).toHaveAttribute("data-tilted", "false");
      expect(blinkKind()).toBe("double");
      expect(screen.getByText("Based on this finding")).toBeInTheDocument();
    });

    it("tilts while the real draft request is pending, then blinks once on success", async () => {
      let release;
      const m = setupOutreach("/outreach/1", () => new Promise((r) => (release = () => r(json(201, { id: 3, finding_id: 9, subject: "S", body: "Hello" })))), () => json(200, SAVED));
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Generate draft" }));
      await waitFor(() => expect(head()).toHaveAttribute("data-tilted", "true"));
      expect(screen.getByText("Reading the evidence and drafting…")).toBeInTheDocument();
      expect(posts(m)).toHaveLength(1);
      release();
      expect(await screen.findByLabelText("Message")).toHaveValue("Hello");
      expect(head()).toHaveAttribute("data-tilted", "false");
      expect(blinkKind()).toBe("single");
    });

    it("returns to neutral on error with no success blink", async () => {
      setupOutreach("/outreach/1", () => json(500, { detail: "boom" }), () => json(200, SAVED));
      const user = userEvent.setup();
      await screen.findByRole("button", { name: "Generate draft" });
      const before = document.querySelector("[data-blink]");
      await user.click(screen.getByRole("button", { name: "Generate draft" }));
      expect(await screen.findByText("The draft couldn't be generated")).toBeInTheDocument();
      expect(head()).toHaveAttribute("data-tilted", "false");
      expect(blinkKind()).toBe("double");
      expect(document.querySelector("[data-blink]")).toBe(before);
    });

    it("does not render the reactive Suri on the audit route", async () => {
      setup("/audit/1", () => json(500, {}), () => json(200, SAVED));
      await screen.findByRole("button", { name: "Generate draft" });
      expect(screen.queryByTestId("suri-head")).not.toBeInTheDocument();
    });
  });
});

describe("draft source label", () => {
  beforeEach(() => signInForTest());
  afterEach(() => {
    authStore.clear();
    vi.unstubAllGlobals();
  });
  const SAVED9 = { finding_id: 9, observation: "Saved: slow mobile load.", source_url: "https://acme.test", checked_at: "2026-03-05T12:00:00Z" };
  const CASES = [
    ["claude", false, "Drafted with Claude"],
    ["template", false, "Template draft"],
    ["template", true, "Claude unavailable. Used a template."],
  ];

  it("is neutral before any draft exists", async () => {
    setupOutreach("/outreach/1", () => json(201, {}), () => json(200, SAVED9));
    expect(await screen.findByTestId("draft-source")).toHaveTextContent("No draft yet.");
    expect(screen.queryByText(/Claude/)).not.toBeInTheDocument();
  });

  for (const [provider, fallback, label] of CASES) {
    it(`outreach shows "${label}" and keeps it after edits and a booking link`, async () => {
      setupOutreach("/outreach/1", () => json(201, { id: 3, finding_id: 9, subject: "S", body: "Hello", provider, fallback }), () => json(200, SAVED9));
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: "Generate draft" }));
      await screen.findByLabelText("Message");
      expect(screen.getByTestId("draft-source")).toHaveTextContent(label);
      await user.type(screen.getByLabelText("Message"), " more");
      await user.type(screen.getByLabelText(/Booking link/), "https://cal.test/x");
      await user.click(screen.getByRole("button", { name: "Insert booking link" }));
      expect(screen.getByLabelText("Message").value).toContain("https://cal.test/x");
      expect(screen.getByTestId("draft-source")).toHaveTextContent(label);
      expect(screen.getByText("Not sent")).toBeInTheDocument();
    });
  }

  it("audit view shows the label too, and never says Claude without provider claude", async () => {
    setup("/audit/1", () => json(201, { id: 3, finding_id: 9, subject: "S", body: "B", fallback: false }), () => json(200, SAVED9));
    await userEvent.setup().click(await screen.findByRole("button", { name: "Generate draft" }));
    await screen.findByLabelText("Message");
    expect(screen.getByTestId("draft-source")).toHaveTextContent("Draft source not reported");
    expect(screen.queryByText(/Claude/)).not.toBeInTheDocument();
  });

  it("audit view shows the Claude label", async () => {
    setup("/audit/1", () => json(201, { id: 3, finding_id: 9, subject: "S", body: "B", provider: "claude", fallback: false }), () => json(200, SAVED9));
    await userEvent.setup().click(await screen.findByRole("button", { name: "Generate draft" }));
    await screen.findByLabelText("Message");
    expect(screen.getByTestId("draft-source")).toHaveTextContent("Drafted with Claude");
  });
});

describe("default booking link", () => {
  beforeEach(() => signInForTest());
  afterEach(() => {
    authStore.clear();
    vi.unstubAllGlobals();
  });
  const SAVED9 = { finding_id: 9, observation: "Saved: slow mobile load.", source_url: "https://acme.test", checked_at: "2026-03-05T12:00:00Z" };
  const BODY = "Hi Acme,\n\nI noticed your site loads slowly.\n\nThanks,\nWill";
  const URL1 = "https://cal.test/will";
  const draftReply = (body = BODY, provider = "template") => () => json(201, { id: 3, finding_id: 9, subject: "S", body, provider, fallback: false });
  const count = (text, needle) => text.split(needle).length - 1;

  async function generate(user, { link, toggle }) {
    if (link !== undefined) await user.type(await screen.findByLabelText(/Booking link/), link);
    if (toggle) await user.click(screen.getByLabelText("Include my booking link in new drafts"));
    await user.click(await screen.findByRole("button", { name: "Generate draft" }));
    return screen.findByLabelText("Message");
  }

  it("enabled: inserts once above the sign-off with no extra request, keeping the provider label", async () => {
    const m = setupOutreach("/outreach/1", draftReply(BODY, "claude"), () => json(200, SAVED9));
    const user = userEvent.setup();
    const msg = await generate(user, { link: URL1, toggle: true });
    expect(count(msg.value, URL1)).toBe(1);
    expect(msg.value.indexOf(URL1)).toBeLessThan(msg.value.indexOf("Thanks,"));
    expect(msg.value).toContain("30-minute");
    expect(posts(m)).toHaveLength(1);
    expect(screen.getByTestId("draft-source")).toHaveTextContent("Drafted with Claude");
    expect(screen.getByText("Not sent")).toBeInTheDocument();
  });

  it("disabled: leaves the draft alone, and changing the toggle later does not touch it", async () => {
    setupOutreach("/outreach/1", draftReply(), () => json(200, SAVED9));
    const user = userEvent.setup();
    const msg = await generate(user, { link: URL1 });
    expect(msg.value).toBe(BODY);
    await user.click(screen.getByLabelText("Include my booking link in new drafts"));
    expect(screen.getByLabelText("Message")).toHaveValue(BODY);
  });

  it("invalid link: not inserted, explains why", async () => {
    setupOutreach("/outreach/1", draftReply(), () => json(200, SAVED9));
    const user = userEvent.setup();
    const msg = await generate(user, { link: "http://insecure.test", toggle: true });
    expect(msg.value).toBe(BODY);
    expect(screen.getByText(/Booking link not added/)).toBeInTheDocument();
  });

  it("already present: not duplicated", async () => {
    setupOutreach("/outreach/1", draftReply(`${BODY}\n\nBook: ${URL1}`), () => json(200, SAVED9));
    const user = userEvent.setup();
    const msg = await generate(user, { link: URL1, toggle: true });
    expect(count(msg.value, URL1)).toBe(1);
  });

  it("keeps the link and toggle across routes in the session and clears them on sign-out", async () => {
    setupOutreach("/outreach/1", draftReply(), () => json(200, SAVED9));
    const user = userEvent.setup();
    await generate(user, { link: URL1, toggle: true });
    cleanup();
    setup("/audit/1", draftReply(), () => json(200, SAVED9));
    expect(await screen.findByLabelText(/Booking link/)).toHaveValue(URL1);
    expect(screen.getByLabelText("Include my booking link in new drafts")).toBeChecked();
    cleanup();
    authStore.clear();
    signInForTest();
    setup("/audit/1", draftReply(), () => json(200, SAVED9));
    expect(await screen.findByLabelText(/Booking link/)).toHaveValue("");
    expect(screen.getByLabelText("Include my booking link in new drafts")).not.toBeChecked();
  });
});
