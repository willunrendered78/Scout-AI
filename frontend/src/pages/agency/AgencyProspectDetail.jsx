import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../../api";
import { ApiErrorState } from "../../components/OrgAccess";
import { Button, Card, Field, Label, LoadingBlock, StatusLine, inputClass } from "../../components/ui";
import { INDUSTRIES, formatDate, formatMoney, industryLabel } from "../../lib/format";
import { useResource } from "../../lib/useResource";
import { useOrganization } from "../../state/Organization";
import { usePageMeta } from "../../state/Workspace";
import { PageHeader, StagePill, StageSelect, stageName } from "./shared";

const EDITABLE = [
  ["business_name", "Business name"], ["category", "Business category"], ["contact_name", "Contact name"],
  ["phone", "Telephone"], ["email", "Email", "email"], ["website_url", "Website", "url"],
  ["street_address", "Street address"], ["city", "City"], ["state", "State"], ["zip_code", "ZIP code"],
  ["google_place_id", "Google Place ID"], ["latitude", "Latitude", "number"], ["longitude", "Longitude", "number"],
  ["next_follow_up_date", "Next follow-up", "date"],
];

export default function AgencyProspectDetail() {
  const { id } = useParams();
  const { organization } = useOrganization();
  const prospect = useResource(() => api.getOrgProspect(organization.id, id), [organization.id, id]);
  const activity = useResource(() => api.listProspectActivities(organization.id, id), [organization.id, id]);
  const name = prospect.data?.business_name ?? "Prospect";
  usePageMeta({ title: name, crumbs: [{ label: "Prospects", to: "/agency/prospects" }, { label: name }] });

  if (prospect.status === "loading") return <LoadingBlock label="Loading prospect…" />;
  if (prospect.status === "error") return <ApiErrorState error={prospect.error} onRetry={prospect.reload} />;
  const p = prospect.data;
  const refresh = (next) => {
    if (next) prospect.setData(next);
    activity.reload();
  };

  return (
    <div className="max-w-6xl">
      <PageHeader eyebrow={`${industryLabel(p.industry)} prospect`} title={p.business_name}>
        {[p.category, [p.city, p.state].filter(Boolean).join(", ")].filter(Boolean).join(" · ")}
      </PageHeader>
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-6">
          <StageCard orgId={organization.id} prospect={p} onChanged={refresh} />
          <DetailsCard orgId={organization.id} prospect={p} onSaved={refresh} />
        </div>
        <div className="space-y-6">
          <ConvertCard orgId={organization.id} prospect={p} onConverted={refresh} />
          <ActivityCard orgId={organization.id} prospectId={p.id} activity={activity} />
        </div>
      </div>
    </div>
  );
}

function StageCard({ orgId, prospect, onChanged }) {
  const { can } = useOrganization();
  const [stage, setStage] = useState(prospect.stage);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const locked = Boolean(prospect.converted_client);
  async function save() {
    setMessage("");
    try {
      onChanged(await api.changeProspectStage(orgId, prospect.id, stage, note));
      setNote("");
      setMessage("Stage updated");
    } catch (e) {
      setMessage(e.detail || e.message);
    }
  }
  return (
    <Card className="p-5">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-bold">Pipeline stage</h2>
        <StagePill stage={prospect.stage} />
      </div>
      {locked ? (
        <p className="mt-3 text-sm text-soft">Converted to a client — this prospect stays Won and is kept for the record.</p>
      ) : can("staff") ? (
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <StageSelect value={stage} onChange={setStage} label="New stage" />
          <input aria-label="Stage note" placeholder="Optional note" value={note} onChange={(e) => setNote(e.target.value)} className={`${inputClass} max-w-xs py-2.5`} />
          <Button variant="primary" onClick={save} disabled={stage === prospect.stage}>Move stage</Button>
        </div>
      ) : null}
      <StatusLine tone={message === "Stage updated" ? "ok" : "error"} className="mt-2">{message}</StatusLine>
    </Card>
  );
}

function DetailsCard({ orgId, prospect, onSaved }) {
  const { can } = useOrganization();
  const editable = can("staff");
  const [form, setForm] = useState(() => initialForm(prospect));
  const [message, setMessage] = useState({ tone: "muted", text: "" });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  async function save(event) {
    event.preventDefault();
    const changes = {};
    for (const [key, value] of Object.entries(form)) {
      if (key === "estimated_monthly_value") continue;
      const original = prospect[key] == null ? "" : String(prospect[key]);
      if (value !== original) changes[key] = toApi(key, value);
    }
    // Dollars in the form, integer cents in the API.
    const cents = form.estimated_monthly_value === "" ? null : Math.round(Number(form.estimated_monthly_value) * 100);
    if (cents !== prospect.estimated_monthly_value_cents) changes.estimated_monthly_value_cents = cents;
    if (!Object.keys(changes).length) return setMessage({ tone: "muted", text: "No changes to save" });
    try {
      const saved = await api.updateOrgProspect(orgId, prospect.id, changes);
      onSaved(saved);
      setForm(initialForm(saved));
      setMessage({ tone: "ok", text: "Saved" });
    } catch (e) {
      setMessage({ tone: "error", text: e.status === 400 ? "Some details aren't valid. Check the email, website, state, ZIP and coordinates." : e.message });
    }
  }
  return (
    <Card as="form" onSubmit={save} className="p-5" aria-label="Prospect details">
      <h2 className="mb-4 text-lg font-bold">Details</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        {EDITABLE.map(([key, label, type]) => (
          <Field key={key} label={label} htmlFor={`pd-${key}`}>
            <input id={`pd-${key}`} type={type ?? "text"} step={type === "number" ? "any" : undefined} value={form[key]} onChange={set(key)} disabled={!editable} className={inputClass} />
          </Field>
        ))}
        <Field label="Industry" htmlFor="pd-industry">
          <select id="pd-industry" value={form.industry} onChange={set("industry")} disabled={!editable} className={inputClass}>
            {INDUSTRIES.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
          </select>
        </Field>
        <Field label="Estimated monthly value ($)" htmlFor="pd-value">
          <input id="pd-value" type="number" min="0" step="1" value={form.estimated_monthly_value} onChange={set("estimated_monthly_value")} disabled={!editable} className={inputClass} />
        </Field>
        <div className="sm:col-span-2">
          <Field label="Notes" htmlFor="pd-notes">
            <textarea id="pd-notes" rows={4} value={form.notes} onChange={set("notes")} disabled={!editable} className={inputClass} />
          </Field>
        </div>
      </div>
      {editable ? (
        <div className="mt-4 flex items-center gap-3">
          <Button type="submit" variant="primary">Save details</Button>
          <StatusLine tone={message.tone}>{message.text}</StatusLine>
        </div>
      ) : null}
    </Card>
  );
}

function initialForm(p) {
  const form = Object.fromEntries(EDITABLE.map(([key]) => [key, p[key] == null ? "" : String(p[key])]));
  form.industry = p.industry;
  form.notes = p.notes ?? "";
  form.estimated_monthly_value = p.estimated_monthly_value_cents == null ? "" : String(p.estimated_monthly_value_cents / 100);
  return form;
}

function toApi(key, value) {
  if (["latitude", "longitude"].includes(key)) return value === "" ? null : Number(value);
  if (key === "next_follow_up_date") return value || null;
  return value;
}

function ConvertCard({ orgId, prospect, onConverted }) {
  const { can } = useOrganization();
  const [fee, setFee] = useState(prospect.estimated_monthly_value_cents ? String(prospect.estimated_monthly_value_cents / 100) : "");
  const [start, setStart] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  if (prospect.converted_client) {
    return (
      <Card className="p-5">
        <Label as="p">Client</Label>
        <p className="mt-2 text-sm text-soft">Converted on {formatDate(prospect.converted_at)}.</p>
        <Link to={`/agency/clients/${prospect.converted_client}`} className="mt-3 inline-block font-semibold text-mint hover:underline">
          Open client record
        </Link>
      </Card>
    );
  }
  if (!can("admin")) return null;
  async function convert(event) {
    event.preventDefault();
    const cents = Math.round(Number(fee) * 100);
    if (!fee || Number.isNaN(cents) || cents < 0) return setMessage("Enter the agreed monthly fee.");
    setBusy(true);
    setMessage("");
    try {
      const result = await api.convertProspect(orgId, prospect.id, { monthly_fee_cents: cents, ...(start ? { contract_start_date: start } : {}) });
      onConverted(result.prospect);
    } catch (e) {
      setMessage(e.detail || e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card as="form" onSubmit={convert} className="p-5" aria-label="Convert to client">
      <h2 className="text-lg font-bold">Convert to client</h2>
      <p className="mt-1 text-sm text-soft">
        Creates the client organization, onboarding checklist and service agreement. The prospect and its research are kept. Nothing is sent.
      </p>
      <div className="mt-4 grid gap-3">
        <Field label="Agreed monthly fee ($)" htmlFor="cv-fee"><input id="cv-fee" type="number" min="0" step="0.01" value={fee} onChange={(e) => setFee(e.target.value)} className={inputClass} /></Field>
        <Field label="Contract start" htmlFor="cv-start" hint="Defaults to today"><input id="cv-start" type="date" value={start} onChange={(e) => setStart(e.target.value)} className={inputClass} /></Field>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <Button type="submit" variant="primary" disabled={busy}>{busy ? "Converting…" : "Convert to client"}</Button>
        <StatusLine tone="error">{message}</StatusLine>
      </div>
      {prospect.estimated_monthly_value_cents ? (
        <p className="mt-2 text-xs text-muted">Estimated value on file: {formatMoney(prospect.estimated_monthly_value_cents)} / month</p>
      ) : null}
    </Card>
  );
}

function ActivityCard({ orgId, prospectId, activity }) {
  const { can } = useOrganization();
  const [note, setNote] = useState("");
  async function add(event) {
    event.preventDefault();
    if (!note.trim()) return;
    await api.addProspectNote(orgId, prospectId, note.trim());
    setNote("");
    activity.reload();
  }
  return (
    <Card className="p-5">
      <h2 className="mb-3 text-lg font-bold">Activity</h2>
      {can("staff") ? (
        <form onSubmit={add} className="mb-4 flex gap-2">
          <input aria-label="Add a note" placeholder="Add a note" value={note} onChange={(e) => setNote(e.target.value)} className={`${inputClass} py-2.5`} />
          <Button type="submit">Add</Button>
        </form>
      ) : null}
      {activity.status === "loading" ? <LoadingBlock rows={2} label="Loading activity…" /> : null}
      {activity.status === "error" ? <ApiErrorState error={activity.error} onRetry={activity.reload} /> : null}
      {activity.status === "ready" ? (
        <ol aria-label="Activity history" className="space-y-3">
          {activity.data.map((a) => (
            <li key={a.id} className="border-l-2 border-line pl-3 text-sm">
              <p className="font-semibold">
                {a.kind === "stage_changed" ? `${stageName(a.from_stage)} → ${stageName(a.to_stage)}` : a.kind_label}
              </p>
              {a.note ? <p className="text-soft">{a.note}</p> : null}
              <p className="text-xs text-muted">{[a.actor?.display_name, formatDate(a.created_at)].filter(Boolean).join(" · ")}</p>
            </li>
          ))}
        </ol>
      ) : null}
    </Card>
  );
}
