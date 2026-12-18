import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { demoControls, setDemoLatency } from "../api";
import { applyBookingLink, removeBookingLink, wordCount } from "../lib/draft";
import { renderApp } from "./helpers";

describe("booking link helpers", () => {
  const body = "Hi team,\n\nBody.\n\nWill";
  it("inserts above the sign-off, once, and removes cleanly", () => {
    const once = applyBookingLink(body, "https://cal.example/w");
    expect(once).toBe("Hi team,\n\nBody.\n\nIf it's easier, you can pick a time here: https://cal.example/w\n\nWill");
    expect(applyBookingLink(once, "https://cal.example/w")).toBe(once);
    expect(removeBookingLink(once, "https://cal.example/w")).toBe(body);
  });
  it("ignores non-http links", () => {
    expect(applyBookingLink(body, "javascript:alert(1)")).toBe(body);
  });
});

describe("Suri Outreach", () => {
  it("asks for a finding first when none is chosen", async () => {
    renderApp("/outreach/2");
    expect(await screen.findByText("Choose a finding first")).toBeInTheDocument();
  });

  it("loads a saved draft for a prospect that has one, labelled Not sent", async () => {
    renderApp("/outreach/3");
    expect(await screen.findByLabelText("Subject")).toHaveValue("A quick fix for Westbank Plumbing's mobile homepage");
    expect(screen.getByText("Not sent")).toBeInTheDocument();
    expect(screen.getByLabelText("Prospect stage")).toHaveValue("draft_ready");
  });

  it("keeps the draft under 100 words and leaves out the booking link unless supplied", async () => {
    const user = userEvent.setup();
    renderApp("/outreach/3");
    await screen.findByLabelText("Message");
    expect(wordCount(screen.getByLabelText("Message").value)).toBeLessThan(100);
    expect(screen.queryByText("Booking link included")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Add booking link/ }));
    await user.type(screen.getByLabelText("Booking link"), "not a url");
    await user.click(screen.getByRole("button", { name: "Add to message" }));
    expect(screen.getByText(/starting with https/)).toBeInTheDocument();
  });

  it("keeps your edits and shows an error when generation fails", async () => {
    const user = userEvent.setup();
    renderApp("/outreach/3");
    const subject = await screen.findByLabelText("Subject");
    await user.type(subject, " EDITED");
    demoControls.set(true);
    await user.click(screen.getByRole("button", { name: "Regenerate" }));
    await user.click(screen.getByRole("button", { name: "Replace" }));
    expect(await screen.findByText("Suri couldn't draft this email")).toBeInTheDocument();
    expect(screen.getByLabelText("Subject").value).toMatch(/EDITED$/);
  });

  it("restores unsaved edits after navigating away and back", async () => {
    const user = userEvent.setup();
    const first = renderApp("/outreach/3");
    await user.type(await screen.findByLabelText("Subject"), " KEEP");
    first.unmount();
    renderApp("/outreach/3");
    expect((await screen.findByLabelText("Subject")).value).toMatch(/KEEP$/);
    expect(screen.getByText("Restored your unsaved edits.")).toBeInTheDocument();
  });

  describe("Suri reactions", () => {
    const head = () => screen.getByTestId("suri-head");
    const blinks = () => document.querySelector("[data-blink]")?.getAttribute("data-blink") ?? null;

    it("double-blinks once on entry, upright", async () => {
      renderApp("/outreach/3");
      await screen.findByLabelText("Subject");
      expect(head()).toHaveAttribute("data-tilted", "false");
      expect(blinks()).toBe("double");
    });

    it("tilts while the draft request is pending, then rights herself and blinks once on success", async () => {
      setDemoLatency(1);
      const user = userEvent.setup();
      renderApp("/outreach/3");
      await screen.findByLabelText("Subject");
      await user.click(screen.getByRole("button", { name: "Regenerate" }));
      await waitFor(() => expect(head()).toHaveAttribute("data-tilted", "true"));
      expect(screen.getByText("Reading the evidence and drafting…")).toBeInTheDocument();
      await waitFor(() => expect(head()).toHaveAttribute("data-tilted", "false"), { timeout: 3000 });
      expect(blinks()).toBe("single");
      expect(screen.getByText("Drafted from the saved audit")).toBeInTheDocument();
    });

    it("returns to neutral on error without the success blink", async () => {
      setDemoLatency(1);
      const user = userEvent.setup();
      renderApp("/outreach/3");
      await screen.findByLabelText("Subject");
      const before = document.querySelector("[data-blink]");
      demoControls.set(true);
      await user.click(screen.getByRole("button", { name: "Regenerate" }));
      await waitFor(() => expect(head()).toHaveAttribute("data-tilted", "true"));
      expect(await screen.findByText("Suri couldn't draft this email", {}, { timeout: 3000 })).toBeInTheDocument();
      expect(head()).toHaveAttribute("data-tilted", "false");
      expect(blinks()).toBe("double"); // still the entry blink; no single blink was added
      expect(document.querySelector("[data-blink]")).toBe(before);
    });
  });
});
