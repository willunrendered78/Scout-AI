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

  describe("Find businesses", () => {
    function installGoogle(searchByText) {
      const listeners = [];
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
          InfoWindow: class { open() {} setContent(c) { window.__popup = c; } },
          LatLngBounds: class { extend() {} },
          importLibrary: async () => ({ Place: { searchByText } }),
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
        expect(window.__popup.textContent).toBe(name);
        expect(window.__popup.children).toHaveLength(0);
        expect(window.__popup.style.color).toBe("rgb(26, 26, 26)");
      }
      await userEvent.click(screen.getByRole("button", { name: /1\. Acme Plumbing/ }));
      expect(window.__popup.textContent).toBe("Acme Plumbing");
      await userEvent.click(screen.getByRole("button", { name: /2\./ }));
      expect(window.__popup.textContent).toBe("<b>Bravo</b> & Sons");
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
