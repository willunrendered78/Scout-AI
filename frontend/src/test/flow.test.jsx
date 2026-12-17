import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { api } from "../api";
import { renderApp } from "./helpers";

describe("core flow: prospect → finding → draft → stage", () => {
  it("lets you select a prospect, view a mobile finding, generate/edit/copy a draft, then update the stage manually", async () => {
    const user = userEvent.setup();
    renderApp("/patrol");

    // 1. Scout Patrol: select a prospect and open its record
    const list = await screen.findByRole("list", { name: "Saved prospects" });
    await user.click(within(list).getByRole("button", { name: /Oakline Plumbing/ }));
    await user.click(screen.getByRole("button", { name: "Open Oakline Plumbing" }));

    // 2. Prospect Audit: run the (sample) audit, inspect the evidence, choose the finding
    expect(await screen.findByRole("heading", { level: 1, name: "Oakline Plumbing" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Run audit" }));
    expect(await screen.findByText("Audit saved")).toBeInTheDocument();

    const finding = screen.getByRole("button", { name: /The homepage image loads slowly on mobile/ });
    await user.click(finding);
    expect(screen.getByText(/Evidence · recorded in this audit/)).toBeInTheDocument();
    expect(screen.getByText(/a hypothesis, not a result/)).toBeInTheDocument();
    expect(screen.getByText(/https:\/\/oakline\.example\//)).toBeInTheDocument();
    expect(screen.getAllByText(/Main image took 5\.6 seconds/).length).toBeGreaterThan(0);
    // never claims lost leads or revenue
    expect(document.body.textContent).not.toMatch(/lost (leads|revenue|customers)|losing (leads|money|customers)/i);

    expect(screen.getByRole("button", { name: /Ask Suri to draft outreach/ })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Use this finding for outreach" }));
    expect((await screen.findAllByText("Chosen for outreach")).length).toBeGreaterThan(0);
    await user.click(screen.getByRole("button", { name: /Ask Suri to draft outreach/ }));

    // 3. Suri Outreach: generate, edit, add booking link, copy
    expect(await screen.findByRole("heading", { level: 1, name: "Review outreach" })).toBeInTheDocument();
    expect(screen.getByText("Slow homepage image")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Generate draft with Suri/ }));

    const subject = await screen.findByLabelText("Subject");
    expect(subject).toHaveValue("A quick fix for Oakline Plumbing's mobile homepage");
    const body = screen.getByLabelText("Message");
    expect(body.value).toMatch(/5\.6 seconds/);
    expect(body.value).toMatch(/30-minute/);
    expect(body.value).not.toMatch(/booking|pick a time/i); // no link until you add one

    await user.clear(subject);
    await user.type(subject, "Oakline: one quick idea");
    await user.type(body, " (edited by Will)");
    await user.type(screen.getByLabelText("To"), "owner@oakline.example");

    await user.click(screen.getByRole("button", { name: /Add booking link/ }));
    await user.type(screen.getByLabelText("Booking link"), "https://cal.example/will");
    await user.click(screen.getByRole("button", { name: "Add to message" }));
    expect(body.value).toContain("https://cal.example/will");
    expect(screen.getByText("Booking link included")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Copy email/ }));
    const copied = await navigator.clipboard.readText();
    expect(copied.startsWith("Subject: Oakline: one quick idea\n\n")).toBe(true);
    expect(copied).toContain("(edited by Will)");
    expect(copied).toContain("https://cal.example/will");
    expect(await screen.findByText(/Nothing was sent, and the prospect's stage is unchanged/)).toBeInTheDocument();

    // Copying must NOT mark anything as sent or move the stage
    expect(screen.getByText("Not sent")).toBeInTheDocument();
    expect(screen.getByLabelText("Prospect stage")).toHaveValue("audited");
    expect((await api.getProspect(1)).stage).toBe("audited");

    // Save keeps it Not sent and still leaves the stage alone
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText(/Draft saved\. It is marked Not sent/)).toBeInTheDocument();
    expect((await api.getDraft(1)).status).toBe("not_sent");
    expect((await api.getProspect(1)).stage).toBe("audited");

    // 4. Manual stage update
    await user.click(screen.getByRole("button", { name: "Mark as draft ready" }));
    expect(await screen.findByText(/Stage updated to Draft ready/)).toBeInTheDocument();
    expect(screen.getByLabelText("Prospect stage")).toHaveValue("draft_ready");
    expect((await api.getProspect(1)).stage).toBe("draft_ready");

    // ...and any stage can be set by hand
    await user.selectOptions(screen.getByLabelText("Prospect stage"), "contacted");
    await user.click(screen.getByRole("button", { name: "Update stage to Contacted" }));
    await waitFor(async () => expect((await api.getProspect(1)).stage).toBe("contacted"));
  });
});
