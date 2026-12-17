import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import GoogleProspectMap from "../components/GoogleProspectMap";

describe("GoogleProspectMap", () => {
  it("shows a clear error when the API key is missing", async () => {
    render(<GoogleProspectMap apiKey="" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't load/i);
    expect(screen.getByRole("alert")).toHaveTextContent(/VITE_GOOGLE_MAPS_API_KEY/);
  });

  const fetchCalls = [];
  describe("Find businesses", () => {
    function installGoogle(searchByText, fetchImpl = async () => ({})) {
      const listeners = [];
      fetchCalls.length = 0;
      class Marker {
        constructor(o) { this.o = o; }
        addListener(_, f) { listeners.push(f); }
        setMap() {}
        getPosition() { return this.o.position; }
      }
      window.google = {
        maps: {
          Map: class { fitBounds() {} panTo() {} },
          Marker,
          InfoWindow: class { open() {} close() {} setContent(c) { window.__popup = c; } },
          LatLngBounds: class { extend() {} },
          importLibrary: async () => ({
            Place: class {
              static searchByText = searchByText;
              constructor({ id }) { this.id = id; }
              async fetchFields(o) { fetchCalls.push({ id: this.id, ...o }); Object.assign(this, await fetchImpl(this.id)); }
            },
          }),
        },
      };
      return listeners;
    }
    afterEach(() => { delete window.google; });

    it("requests only id, displayName and location, max five, and lists results", async () => {
      const searchByText = vi.fn().mockResolvedValue({
        places: [{ id: "a", displayName: "Acme Plumbing", location: { lat: 1, lng: 2 } }],
      });
      const listeners = installGoogle(searchByText);
      render(<GoogleProspectMap apiKey="k" />);
      await userEvent.click(await screen.findByRole("button", { name: "Find businesses" }));
      expect(await screen.findByText(/Acme Plumbing/)).toBeInTheDocument();
      expect(searchByText).toHaveBeenCalledWith({
        textQuery: "plumbers in Raleigh, NC",
        fields: ["id", "displayName", "location"],
        maxResultCount: 5,
      });
      expect(screen.getByRole("heading", { name: "Search results" })).toBeInTheDocument();
      expect(listeners).toHaveLength(1);
    });

    it("shows each business name as plain, dark text in the popup", async () => {
      const listeners = installGoogle(vi.fn().mockResolvedValue({
        places: [
          { id: "a", displayName: "Acme Plumbing", location: { lat: 1, lng: 2 } },
          { id: "b", displayName: "<b>Bravo</b> & Sons", location: { lat: 3, lng: 4 } },
        ],
      }));
      render(<GoogleProspectMap apiKey="k" />);
      await userEvent.click(await screen.findByRole("button", { name: "Find businesses" }));
      await screen.findByText(/Acme Plumbing/);
      const names = ["Acme Plumbing", "<b>Bravo</b> & Sons"];
      for (const [i, name] of names.entries()) {
        listeners[i]();
        expect(window.__popup.firstChild.textContent).toBe(name);
        expect(window.__popup.firstChild.children).toHaveLength(0);
        expect(window.__popup.style.color).toBe("rgb(26, 26, 26)");
        expect(window.__popup.textContent).toContain("Loading details");
      }
      await userEvent.click(screen.getByRole("button", { name: /1\. Acme Plumbing/ }));
      expect(window.__popup.firstChild.textContent).toBe("Acme Plumbing");
      await userEvent.click(screen.getByRole("button", { name: /2\./ }));
      expect(window.__popup.firstChild.textContent).toBe("<b>Bravo</b> & Sons");
    });

    const two = {
      places: [
        { id: "a", displayName: "Acme Plumbing", location: { lat: 1, lng: 2 } },
        { id: "b", displayName: "Bravo Pipes", location: { lat: 3, lng: 4 } },
      ],
    };
    const search = async () => {
      render(<GoogleProspectMap apiKey="k" />);
      await userEvent.click(await screen.findByRole("button", { name: "Find businesses" }));
      await screen.findByText(/Acme Plumbing/);
    };

    it("shows address, tel link and website link, requesting only the three detail fields", async () => {
      installGoogle(vi.fn().mockResolvedValue(two), async () => ({
        formattedAddress: "1 Main St, Raleigh, NC 27601, USA",
        nationalPhoneNumber: "(919) 555-0100",
        websiteURI: "https://www.acmeplumbing.example/about",
      }));
      await search();
      await userEvent.click(screen.getByRole("button", { name: /1\. Acme/ }));
      await vi.waitFor(() => expect(window.__popup.textContent).toContain("1 Main St"));
      expect(fetchCalls).toEqual([{ id: "a", fields: ["formattedAddress", "nationalPhoneNumber", "websiteURI"] }]);
      const [tel, site] = window.__popup.querySelectorAll("a");
      expect(tel.getAttribute("href")).toBe("tel:9195550100");
      expect(tel.textContent).toBe("(919) 555-0100");
      expect(site.href).toBe("https://www.acmeplumbing.example/about");
      expect(site.target).toBe("_blank");
      expect(site.rel).toContain("noopener");
      expect(window.__popup.firstChild.textContent).toBe("Acme Plumbing");
    });

    it("omits missing details, rejects non-http websites, and survives a failed lookup", async () => {
      installGoogle(vi.fn().mockResolvedValue(two), async (id) => {
        if (id === "b") throw new Error("nope");
        return { formattedAddress: "1 Main St", websiteURI: "javascript:alert(1)" };
      });
      await search();
      await userEvent.click(screen.getByRole("button", { name: /1\. Acme/ }));
      await vi.waitFor(() => expect(window.__popup.textContent).toContain("1 Main St"));
      expect(window.__popup.querySelectorAll("a")).toHaveLength(0);
      expect(window.__popup.textContent).not.toMatch(/\(\d{3}\)/);
      await userEvent.click(screen.getByRole("button", { name: /2\. Bravo/ }));
      await vi.waitFor(() => expect(window.__popup.textContent).toContain("Details unavailable"));
      expect(window.__popup.firstChild.textContent).toBe("Bravo Pipes");
    });

    it("a slow response for an earlier pin cannot overwrite the current popup", async () => {
      let releaseA;
      installGoogle(vi.fn().mockResolvedValue(two), (id) =>
        id === "a"
          ? new Promise((r) => { releaseA = () => r({ formattedAddress: "ACME ADDRESS" }); })
          : Promise.resolve({ formattedAddress: "BRAVO ADDRESS" }),
      );
      await search();
      await userEvent.click(screen.getByRole("button", { name: /1\. Acme/ }));
      await userEvent.click(screen.getByRole("button", { name: /2\. Bravo/ }));
      await vi.waitFor(() => expect(window.__popup.textContent).toContain("BRAVO ADDRESS"));
      releaseA();
      await new Promise((r) => setTimeout(r, 20));
      expect(window.__popup.textContent).toContain("Bravo Pipes");
      expect(window.__popup.textContent).toContain("BRAVO ADDRESS");
      expect(window.__popup.textContent).not.toContain("ACME");
    });

    it("handles no results and errors", async () => {
      installGoogle(vi.fn().mockResolvedValue({ places: [] }));
      const { unmount } = render(<GoogleProspectMap apiKey="k" />);
      await userEvent.click(await screen.findByRole("button", { name: "Find businesses" }));
      expect(await screen.findByText(/No businesses found/)).toBeInTheDocument();
      unmount();
      installGoogle(vi.fn().mockRejectedValue(new Error("boom")));
      render(<GoogleProspectMap apiKey="k" />);
      await userEvent.click(await screen.findByRole("button", { name: "Find businesses" }));
      expect(await screen.findByRole("alert")).toHaveTextContent(/boom/);
    });
  });
});
