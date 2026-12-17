import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { demoControls } from "../api";
import { renderApp } from "./helpers";

const mapOf = () => screen.getByRole("group", { name: /Illustrative map/ });

describe("Scout Patrol", () => {
  it("highlights the matching list item when a pin is selected, and the pin when a list item is selected", async () => {
    const user = userEvent.setup();
    renderApp("/patrol");
    const list = await screen.findByRole("list", { name: "Saved prospects" });

    // first prospect is selected by default
    expect(within(list).getByRole("button", { name: /Oakline Plumbing/ })).toHaveAttribute("aria-pressed", "true");

    await user.click(within(mapOf()).getByRole("button", { name: /Westbank Plumbing/ }));
    expect(within(list).getByRole("button", { name: /Westbank Plumbing/ })).toHaveAttribute("aria-pressed", "true");
    expect(within(list).getByRole("button", { name: /Oakline Plumbing/ })).toHaveAttribute("aria-pressed", "false");

    await user.click(within(list).getByRole("button", { name: /Juniper Pipeworks/ }));
    expect(within(mapOf()).getByRole("button", { name: /Juniper Pipeworks/ })).toHaveAttribute("aria-pressed", "true");
  });

  it("works from the keyboard (pin Enter, list arrow keys)", async () => {
    const user = userEvent.setup();
    renderApp("/patrol");
    const list = await screen.findByRole("list", { name: "Saved prospects" });

    within(mapOf()).getByRole("button", { name: /Juniper Pipeworks/ }).focus();
    await user.keyboard("{Enter}");
    expect(within(list).getByRole("button", { name: /Juniper Pipeworks/ })).toHaveAttribute("aria-pressed", "true");

    within(list).getByRole("button", { name: /Juniper Pipeworks/ }).focus();
    await user.keyboard("{ArrowDown}");
    expect(within(list).getByRole("button", { name: /Westbank Plumbing/ })).toHaveAttribute("aria-pressed", "true");
    expect(within(list).getByRole("button", { name: /Westbank Plumbing/ })).toHaveFocus();
  });

  it("opens a record from the map as well as the list", async () => {
    const user = userEvent.setup();
    renderApp("/patrol");
    await screen.findByRole("list", { name: "Saved prospects" });
    await user.click(within(mapOf()).getByRole("button", { name: /Westbank Plumbing/ }));
    await user.click(screen.getByRole("button", { name: /Open record/ }));
    expect(await screen.findByRole("heading", { level: 1, name: "Westbank Plumbing" })).toBeInTheDocument();
  });

  it("filters by category and search, with an empty state and a way out", async () => {
    const user = userEvent.setup();
    renderApp("/patrol");
    const list = await screen.findByRole("list", { name: "Saved prospects" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(5);

    await user.click(screen.getByRole("button", { name: "HVAC" }));
    expect(within(screen.getByRole("list", { name: "Saved prospects" })).getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByText(/Triangle Comfort/, { selector: "span" })).toBeInTheDocument();
    // pins follow the filter
    expect(within(mapOf()).queryByRole("button", { name: /Oakline/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mobile mechanics" }));
    await user.type(screen.getByLabelText("Search saved prospects"), "zzz");
    expect(screen.getByText("No prospects match")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear search and filters" }));
    expect(within(await screen.findByRole("list", { name: "Saved prospects" })).getAllByRole("listitem")).toHaveLength(5);
  });

  it("adds a prospect and selects it", async () => {
    const user = userEvent.setup();
    renderApp("/patrol");
    await screen.findByRole("list", { name: "Saved prospects" });
    await user.click(screen.getByRole("button", { name: /Add prospect/ }));

    const dialog = screen.getByRole("dialog", { hidden: true });
    await user.click(within(dialog).getByRole("button", { name: "Add prospect" })); // empty name
    expect(within(dialog).getByRole("alert")).toHaveTextContent("Enter the business name.");

    await user.type(within(dialog).getByLabelText("Business name"), "Cedar Fork HVAC");
    await user.selectOptions(within(dialog).getByLabelText("Category"), "hvac");
    await user.click(within(dialog).getByRole("button", { name: "Add prospect" }));

    const list = await screen.findByRole("list", { name: "Saved prospects" });
    await waitFor(() => expect(within(list).getByRole("button", { name: /Cedar Fork HVAC/ })).toHaveAttribute("aria-pressed", "true"));
    expect(screen.getByText(/Added Cedar Fork HVAC/)).toBeInTheDocument();
  });

  it("shows an error state and recovers on retry", async () => {
    const user = userEvent.setup();
    demoControls.set(true);
    renderApp("/patrol");
    expect(await screen.findByText("Couldn't load prospects")).toBeInTheDocument();
    demoControls.set(false);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("list", { name: "Saved prospects" })).toBeInTheDocument();
  });
});
