import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authStore } from "../api/authStore";
import { signInForTest } from "./liveSession";
import { liveAdapter } from "../api/liveAdapter";
import ScoutPatrol from "../pages/ScoutPatrol";
import { WorkspaceProvider } from "../state/Workspace";

vi.mock("../api", async () => {
  const { liveAdapter } = await import("../api/liveAdapter");
  return { api: liveAdapter, isDemo: false };
});
vi.mock("../components/GoogleProspectMap", () => ({ default: () => <div data-testid="places-map">Places search</div> }));

const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
const noContent = () => ({ ok: true, status: 204, json: () => Promise.reject(new SyntaxError("Unexpected end of JSON input")) });
const ROWS = [
  { id: 1, business_name: "Acme Plumbing", city: "Raleigh", website_url: "", contacted: false, notes: "" },
  { id: 2, business_name: "Birch HVAC", city: "Cary", website_url: "", contacted: false, notes: "" },
];

function setup(deleteHandler) {
  const fetchMock = vi.fn(async (url, init = {}) => {
    if (url === "/api/prospects/" && (init.method ?? "GET") === "GET") return json(200, ROWS);
    if (init.method === "DELETE") return deleteHandler(url, init);
    throw new Error(`unexpected ${init.method ?? "GET"} ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <MemoryRouter initialEntries={["/patrol"]}>
      <WorkspaceProvider>
        <ScoutPatrol />
      </WorkspaceProvider>
    </MemoryRouter>,
  );
  return fetchMock;
}
const deleteCalls = (f) => f.mock.calls.filter(([, init]) => init?.method === "DELETE");
const openDialog = async (user, name) => {
  await user.click(await screen.findByRole("button", { name: `Actions for ${name}` }));
  await user.click(screen.getByRole("menuitem", { name: "Delete prospect" }));
  return screen.getByRole("dialog", { name: new RegExp(`Delete ${name}`) });
};

describe("delete a saved prospect (live mode)", () => {
  beforeEach(() => signInForTest());
  afterEach(() => {
    authStore.clear();
    vi.unstubAllGlobals();
  });

  it("adds an accessible actions menu to each saved row only", async () => {
    const user = userEvent.setup();
    setup(() => noContent());
    const list = await screen.findByRole("list", { name: "Saved prospects" });
    expect(within(list).getAllByRole("button", { name: /^Actions for / })).toHaveLength(2);
    const trigger = within(list).getByRole("button", { name: "Actions for Acme Plumbing" });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menuitem", { name: "Delete prospect" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    // unsaved Google Places results (the map pane) get no actions menu
    expect(within(screen.getByTestId("places-map")).queryByRole("button")).not.toBeInTheDocument();
  });

  it("names the business, explains the cascade, and focuses Cancel by default", async () => {
    const user = userEvent.setup();
    setup(() => noContent());
    const dialog = await openDialog(user, "Acme Plumbing");
    expect(within(dialog).getByText(/permanently deletes/i)).toHaveTextContent(/Acme Plumbing.*saved website audits and outreach drafts/);
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus();
    expect(within(dialog).getByRole("button", { name: "Delete prospect" })).toBeInTheDocument();
  });

  it("Cancel closes the dialog without calling the API or removing the row", async () => {
    const user = userEvent.setup();
    const fetchMock = setup(() => noContent());
    const dialog = await openDialog(user, "Acme Plumbing");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(deleteCalls(fetchMock)).toHaveLength(0);
    expect(screen.getByRole("button", { name: /^Acme Plumbing/ })).toBeInTheDocument();
  });

  it("on 204 removes the row, clears its selection, and sends one authenticated DELETE", async () => {
    const user = userEvent.setup();
    const fetchMock = setup(() => noContent());
    const list = await screen.findByRole("list", { name: "Saved prospects" });
    await user.click(within(list).getByRole("button", { name: /^Birch HVAC/ }));
    expect(within(list).getByRole("button", { name: /^Birch HVAC/ })).toHaveAttribute("aria-pressed", "true");

    const dialog = await openDialog(user, "Birch HVAC");
    await user.click(within(dialog).getByRole("button", { name: "Delete prospect" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const calls = deleteCalls(fetchMock);
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe("/api/prospects/2/");
    expect(calls[0][1].headers.Authorization).toBeUndefined();
    expect(calls[0][1].headers["X-CSRFToken"]).toBe("csrf-test");
    const after = screen.getByRole("list", { name: "Saved prospects" });
    expect(within(after).queryByText("Birch HVAC")).not.toBeInTheDocument();
    // selection fell back to the remaining row, not the deleted one
    expect(within(after).getByRole("button", { name: /^Acme Plumbing/ })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Deleted Birch HVAC.")).toBeInTheDocument();
  });

  it("prevents double submission while the delete is pending", async () => {
    const user = userEvent.setup();
    let release;
    const fetchMock = setup(() => new Promise((r) => (release = () => r(noContent()))));
    const dialog = await openDialog(user, "Acme Plumbing");
    const del = within(dialog).getByRole("button", { name: "Delete prospect" });
    await user.click(del);
    const busy = await within(dialog).findByRole("button", { name: /Deleting/ });
    expect(busy).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeDisabled();
    await user.click(busy);
    expect(deleteCalls(fetchMock)).toHaveLength(1);
    release();
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  });

  it("on failure keeps the row, shows a retryable error, and a retry can succeed", async () => {
    const user = userEvent.setup();
    let attempt = 0;
    const fetchMock = setup(() => (++attempt === 1 ? json(500, {}) : noContent()));
    const dialog = await openDialog(user, "Acme Plumbing");
    await user.click(within(dialog).getByRole("button", { name: "Delete prospect" }));

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/HTTP 500.*not deleted/);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^Acme Plumbing/ })).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(deleteCalls(fetchMock)).toHaveLength(2);
    expect(screen.queryByRole("button", { name: /^Acme Plumbing/ })).not.toBeInTheDocument();
  });

  it("a 404 keeps the row and says the prospect no longer exists", async () => {
    const user = userEvent.setup();
    setup(() => json(404, { detail: "Not found." }));
    const dialog = await openDialog(user, "Acme Plumbing");
    await user.click(within(dialog).getByRole("button", { name: "Delete prospect" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(/no longer exists/);
    expect(screen.getByRole("button", { name: /^Acme Plumbing/ })).toBeInTheDocument();
  });
});

describe("liveAdapter.deleteProspect", () => {
  beforeEach(() => signInForTest());
  afterEach(() => {
    authStore.clear();
    vi.unstubAllGlobals();
  });

  it("handles a 204 without parsing JSON", async () => {
    const res = { ok: true, status: 204, json: vi.fn() };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(res));
    await expect(liveAdapter.deleteProspect(5)).resolves.toBeUndefined();
    expect(res.json).not.toHaveBeenCalled();
  });

  it("a 401 clears the session and rejects", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json(401, {})));
    await expect(liveAdapter.deleteProspect(5)).rejects.toMatchObject({ code: "unauthorized" });
    expect(authStore.getState()).toBe("signedOut");
  });
});
