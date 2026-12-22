import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { liveAdapter } from "../api/liveAdapter";
import { authStore } from "../api/authStore";
import { signInForTest } from "./liveSession";

// The backend returns a plain list from /api/prospects/ unless ?page= or ?page_size=
// is sent (core.pagination.OptionalPageNumberPagination). The adapter must accept both.
describe("liveAdapter.listProspects response shapes", () => {
  beforeEach(() => signInForTest());
  afterEach(() => {
    authStore.clear();
    vi.unstubAllGlobals();
  });

  const row = { id: 1, business_name: "Synthetic HVAC", city: "Raleigh", website_url: "", contacted: false, notes: "" };

  it("accepts the default plain list and sends no pagination params", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => [row] });
    vi.stubGlobal("fetch", fetchMock);
    const rows = await liveAdapter.listProspects();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/prospects/");
    expect(rows.map((p) => p.name)).toEqual(["Synthetic HVAC"]);
  });

  it("accepts the opt-in paginated envelope", async () => {
    const body = { count: 1, next: null, previous: null, results: [row] };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => body }));
    const rows = await liveAdapter.listProspects();
    expect(rows.map((p) => p.id)).toEqual([1]);
  });

  it("rejects an unexpected shape", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 200, json: async () => ({ count: 0 }) }));
    await expect(liveAdapter.listProspects()).rejects.toThrow(/unexpected shape/);
  });
});
