import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import GoogleProspectMap from "../components/GoogleProspectMap";

describe("GoogleProspectMap", () => {
  it("shows a clear error when the API key is missing", async () => {
    render(<GoogleProspectMap apiKey="" />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't load/i);
    expect(screen.getByRole("alert")).toHaveTextContent(/VITE_GOOGLE_MAPS_API_KEY/);
  });
});
