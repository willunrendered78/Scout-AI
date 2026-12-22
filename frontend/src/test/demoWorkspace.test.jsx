import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { renderApp } from "./helpers";

// Demo mode keeps working for the new agency screens, with fictional data only.
describe("demo agency workspace", () => {
  it("lands on the agency overview with figures computed from the fictional data", async () => {
    renderApp("/");
    expect(await screen.findByRole("heading", { level: 1, name: "Agency Overview" })).toBeInTheDocument();
    expect(within((await screen.findByText("Total prospects")).closest("section")).getByText("7")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Current organization" })).toHaveDisplayValue("Demo Agency (fictional)");
  });

  it("shows all eleven pipeline stages", async () => {
    renderApp("/agency/pipeline");
    const board = await screen.findByRole("list", { name: "Pipeline stages" });
    expect(within(board).getAllByRole("listitem")).toHaveLength(11);
    expect(within(board).getByRole("listitem", { name: "Discovery Call Scheduled" })).toBeInTheDocument();
  });

  it("converts a prospect into a client", async () => {
    const user = userEvent.setup();
    renderApp("/agency/prospects/4");
    expect(await screen.findByRole("heading", { level: 1, name: "Rapid Rooter (fictional)" })).toBeInTheDocument();
    await user.clear(screen.getByLabelText("Agreed monthly fee ($)"));
    await user.type(screen.getByLabelText("Agreed monthly fee ($)"), "599");
    await user.click(screen.getByRole("button", { name: "Convert to client" }));
    expect(await screen.findByRole("link", { name: "Open client record" })).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: "Open client record" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Rapid Rooter (fictional)" })).toBeInTheDocument();
    expect(screen.getAllByText("$599").length).toBeGreaterThan(0);
  });

  it("keeps Scout Patrol working in the agency", async () => {
    renderApp("/patrol");
    expect(await screen.findByRole("list", { name: "Saved prospects" })).toBeInTheDocument();
  });
});
