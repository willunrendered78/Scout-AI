import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { authStore } from "../api/authStore";
import { bookingPrefs } from "../api/bookingPrefs";
import { liveAdapter } from "../api/liveAdapter";
import { WorkspaceProvider } from "../state/Workspace";
import { clearCookies, setCsrfCookie, signInForTest } from "./liveSession";

vi.mock("../api", async (importOriginal) => {
  const { liveAdapter } = await import("../api/liveAdapter");
  return { ...(await importOriginal()), api: liveAdapter, isDemo: false };
});
vi.mock("../components/GoogleProspectMap", () => ({ default: () => <div>Places search</div> }));

const json = (status, body = {}) => ({ ok: status < 400, status, json: async () => body });
const noContent = () => ({ ok: true, status: 204, json: () => Promise.reject(new SyntaxError("empty")) });
const ROWS = [{ id: 1, business_name: "Acme Plumbing", city: "Raleigh", website_url: "", contacted: false, notes: "" }];
const key = ([url, init]) => `${init?.method ?? "GET"} ${url}`;
const calls = (m, k) => m.mock.calls.filter((c) => key(c) === k);

function mount() {
  return render(
    <MemoryRouter initialEntries={["/patrol"]}>
      <WorkspaceProvider>
        <App />
      </WorkspaceProvider>
    </MemoryRouter>,
  );
}
const stub = (handler) => {
  const m = vi.fn(async (url, init = {}) => handler(`${init.method ?? "GET"} ${url}`, init));
  vi.stubGlobal("fetch", m);
  return m;
};
const noLegacy = (m) => {
  for (const c of m.mock.calls) {
    expect(c[0]).not.toContain("/api/auth/token");
    expect(c[1]?.headers?.Authorization).toBeUndefined();
  }
};

beforeEach(() => authStore.setChecking());
afterEach(() => {
  authStore.clear();
  vi.unstubAllGlobals();
});

describe("login", () => {
  it("fetches CSRF when missing, then POSTs only {username,password} with the header", async () => {
    clearCookies();
    const m = stub((k) => {
      if (k === "GET /api/auth/jwt/csrf/") {
        setCsrfCookie("fresh");
        return json(200);
      }
      if (k === "POST /api/auth/jwt/login/") return json(200, { detail: "Authenticated." });
      throw new Error(`unexpected ${k}`);
    });
    await liveAdapter.signIn("will", "pw");
    expect(m.mock.calls.map(key)).toEqual(["GET /api/auth/jwt/csrf/", "POST /api/auth/jwt/login/"]);
    const [, init] = m.mock.calls[1];
    expect(JSON.parse(init.body)).toEqual({ username: "will", password: "pw" });
    expect(init.headers["X-CSRFToken"]).toBe("fresh");
    expect(init.credentials).toBe("same-origin");
    expect(authStore.getState()).toBe("signedIn");
    noLegacy(m);
  });

  it("uses an existing csrftoken cookie without fetching the CSRF endpoint, and never refreshes on a bad login", async () => {
    setCsrfCookie("have");
    const m = stub(() => json(401, { detail: "no" }));
    await expect(liveAdapter.signIn("a", "b")).rejects.toMatchObject({ code: "bad_credentials" });
    expect(m).toHaveBeenCalledTimes(1);
    expect(m.mock.calls[0][1].headers["X-CSRFToken"]).toBe("have");
    expect(authStore.getState()).not.toBe("signedIn");
  });
});

describe("session restoration", () => {
  it("checks GET /api/prospects/ on load and shows the workspace", async () => {
    const m = stub((k) => (k === "GET /api/prospects/" ? json(200, ROWS) : json(500)));
    mount();
    expect(screen.getByText(/Checking your session/)).toBeInTheDocument();
    expect(await screen.findByText("Acme Plumbing")).toBeInTheDocument();
    expect(calls(m, "GET /api/prospects/")[0]).toBeTruthy();
    expect(m.mock.calls[0][1].credentials).toBe("same-origin");
    noLegacy(m);
  });

  it("shows sign-in when there's no session (401, refresh rejected)", async () => {
    clearCookies(); // fresh visitor: no csrftoken yet, so the CSRF endpoint is hit before the refresh POST
    const m = stub((k) => {
      if (k === "GET /api/auth/jwt/csrf/") {
        setCsrfCookie("fresh");
        return json(200);
      }
      return json(401);
    });
    mount();
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(calls(m, "POST /api/auth/jwt/refresh/")).toHaveLength(1);
    expect(calls(m, "GET /api/auth/jwt/csrf/")).toHaveLength(1);
    expect(authStore.getState()).toBe("signedOut");
  });

  it("treats a network error as retryable, not as an expired session", async () => {
    let up = false;
    stub((k) => {
      if (!up) throw new TypeError("offline");
      return k === "GET /api/prospects/" ? json(200, ROWS) : json(500);
    });
    mount();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(/Couldn't reach/);
    expect(screen.queryByRole("heading", { name: "Sign in" })).not.toBeInTheDocument();
    up = true;
    await userEvent.setup().click(screen.getByRole("button", { name: /Try again/ }));
    expect(await screen.findByText("Acme Plumbing")).toBeInTheDocument();
  });
});

describe("refresh and retry", () => {
  it("shares one refresh across concurrent 401s and retries each request once", async () => {
    signInForTest();
    let refreshed = false;
    let release;
    const gate = new Promise((r) => (release = r));
    const m = stub(async (k) => {
      if (k === "POST /api/auth/jwt/refresh/") {
        await gate;
        refreshed = true;
        return json(200);
      }
      if (k === "GET /api/prospects/") return refreshed ? json(200, ROWS) : json(401);
      throw new Error(`unexpected ${k}`);
    });
    const a = liveAdapter.listProspects();
    const b = liveAdapter.listProspects();
    await waitFor(() => expect(calls(m, "GET /api/prospects/")).toHaveLength(2));
    release();
    await expect(Promise.all([a, b])).resolves.toHaveLength(2);
    expect(calls(m, "POST /api/auth/jwt/refresh/")).toHaveLength(1);
    expect(calls(m, "GET /api/prospects/")).toHaveLength(4); // 2 originals + 1 retry each
    expect(m.mock.calls.find((c) => key(c) === "POST /api/auth/jwt/refresh/")[1].headers["X-CSRFToken"]).toBe("csrf-test");
    expect(authStore.getState()).toBe("signedIn");
    noLegacy(m);
  });

  it("does not loop: a second 401 after a good refresh signs out", async () => {
    signInForTest();
    const m = stub((k) => (k === "POST /api/auth/jwt/refresh/" ? json(200) : json(401)));
    await expect(liveAdapter.listProspects()).rejects.toMatchObject({ code: "unauthorized" });
    expect(calls(m, "POST /api/auth/jwt/refresh/")).toHaveLength(1);
    expect(calls(m, "GET /api/prospects/")).toHaveLength(2);
    expect(authStore.getState()).toBe("signedOut");
  });

  it("clears the session and the selection when refresh is rejected", async () => {
    setCsrfCookie();
    localStorage.setItem("scoutai.currentProspect", "1");
    localStorage.setItem("scoutai.bookingLink", "https://cal.test/x");
    let expiredNow = false;
    stub((k) => {
      if (k === "POST /api/auth/jwt/refresh/") return json(401);
      if (k === "GET /api/prospects/") return expiredNow ? json(401) : json(200, ROWS);
      return json(500);
    });
    mount();
    await screen.findByText("Acme Plumbing");
    expiredNow = true;
    await expect(liveAdapter.listProspects()).rejects.toMatchObject({ code: "unauthorized" });
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    expect(localStorage.getItem("scoutai.currentProspect")).toBeNull();
    expect(localStorage.getItem("scoutai.bookingLink")).toBeNull();
  });

  it.each([403, 429])("does not refresh on %i", async (status) => {
    signInForTest();
    const m = stub(() => json(status));
    await expect(liveAdapter.listProspects()).rejects.toMatchObject({ status });
    expect(calls(m, "POST /api/auth/jwt/refresh/")).toHaveLength(0);
    expect(authStore.getState()).toBe("signedIn");
  });

  it("keeps the session when the refresh call hits a network error", async () => {
    signInForTest();
    stub((k) => {
      if (k === "POST /api/auth/jwt/refresh/") throw new TypeError("offline");
      return json(401);
    });
    await expect(liveAdapter.listProspects()).rejects.toMatchObject({ code: "network" });
    expect(authStore.getState()).toBe("signedIn");
  });
});

describe("sign out", () => {
  it("awaits the 204, then clears session, booking prefs and selection", async () => {
    localStorage.setItem("scoutai.currentProspect", "1");
    localStorage.setItem("scoutai.bookingLink", "https://cal.test/x");
    setCsrfCookie("out");
    let release;
    const m = stub((k) => {
      if (k === "GET /api/prospects/") return json(200, ROWS);
      if (k === "POST /api/auth/jwt/logout/") return new Promise((r) => (release = () => r(noContent())));
      throw new Error(`unexpected ${k}`);
    });
    mount();
    await screen.findByText("Acme Plumbing");
    bookingPrefs.set({ link: "https://cal.test/x", enabled: true });
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(screen.getByRole("button", { name: /Signing out/ })).toBeDisabled();
    expect(authStore.getState()).toBe("signedIn"); // not reported until the server answers
    release();
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
    const logout = m.mock.calls.find((c) => key(c) === "POST /api/auth/jwt/logout/");
    expect(logout[1].headers["X-CSRFToken"]).toBe("out");
    expect(logout[1].body).toBeUndefined();
    expect(calls(m, "POST /api/auth/jwt/refresh/")).toHaveLength(0);
    expect(bookingPrefs.get()).toEqual({ link: "", enabled: false });
    expect(localStorage.getItem("scoutai.currentProspect")).toBeNull();
    expect(localStorage.getItem("scoutai.bookingLink")).toBeNull();
  });

  it("shows a retryable error and stays signed in when logout fails", async () => {
    let fail = true;
    stub((k) => {
      if (k === "GET /api/prospects/") return json(200, ROWS);
      if (k === "POST /api/auth/jwt/logout/") {
        if (fail) throw new TypeError("offline");
        return noContent();
      }
      throw new Error(`unexpected ${k}`);
    });
    setCsrfCookie();
    mount();
    await screen.findByText("Acme Plumbing");
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Sign out" }));
    expect(await screen.findByText(/Couldn't sign out/)).toBeInTheDocument();
    expect(authStore.getState()).toBe("signedIn");
    expect(screen.getByText("Acme Plumbing")).toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: /Try sign out again/ }));
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });
});
