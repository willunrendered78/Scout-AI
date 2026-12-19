import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { liveAdapter } from "../api/liveAdapter";
import { authStore } from "../api/authStore";
import { signInForTest } from "./liveSession";

describe("liveAdapter.createProspect", () => {
  beforeEach(() => signInForTest());
  afterEach(() => {
    authStore.clear();
    vi.unstubAllGlobals();
  });

  it("POSTs only the allowed fields with the CSRF header", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 201,
      json: async () => ({ id: 9, business_name: "Acme", city: "Raleigh", website_url: "", contacted: false, notes: "" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const p = await liveAdapter.createProspect({ name: " Acme ", city: "Raleigh", category: "plumbing", websiteUrl: "", position: [1, 2], owner: 3 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/prospects/");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBeUndefined();
    expect(init.headers["X-CSRFToken"]).toBe("csrf-test");
    expect(init.credentials).toBe("same-origin");
    expect(JSON.parse(init.body)).toEqual({ business_name: "Acme", city: "Raleigh" });
    expect(p).toMatchObject({ id: 9, name: "Acme" });
  });

  it("includes website_url and notes when provided", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201, json: async () => ({ id: 1, business_name: "A", city: "B" }) });
    vi.stubGlobal("fetch", fetchMock);
    await liveAdapter.createProspect({ name: "A", city: "B", websiteUrl: "https://a.com", notes: "hi" });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ business_name: "A", city: "B", website_url: "https://a.com", notes: "hi" });
  });

  it("surfaces a 400 as an error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 400, json: async () => ({}) }));
    await expect(liveAdapter.createProspect({ name: "A", city: "B" })).rejects.toMatchObject({ code: "bad_request" });
  });
});
