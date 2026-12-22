import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../../api";
import { ApiErrorState } from "../../components/OrgAccess";
import { Button, Card, Field, Label, LoadingBlock, StatusLine, inputClass } from "../../components/ui";
import { CLIENT_STATUSES, ONBOARDING_STATUSES, clientStatusLabel, formatDate, formatMoney, industryLabel, onboardingLabel } from "../../lib/format";
import { useResource } from "../../lib/useResource";
import { useOrganization } from "../../state/Organization";
import { usePageMeta } from "../../state/Workspace";
import { ClientStatusPill, PageHeader } from "./shared";

export default function AgencyClientDetail() {
  const { clientId } = useParams();
  const { organization, can } = useOrganization();
  const client = useResource(() => api.getClient(organization.id, clientId), [organization.id, clientId]);
  const name = client.data?.name ?? "Client";
  usePageMeta({ title: name, crumbs: [{ label: "Clients", to: "/agency/clients" }, { label: name }] });

  if (client.status === "loading") return <LoadingBlock label="Loading client…" />;
  if (client.status === "error") return <ApiErrorState error={client.error} onRetry={client.reload} />;
  const c = client.data;
  const full = Boolean(c.profile); // owners/admins get the full record; staff get the summary

  return (
    <div className="max-w-6xl">
      <PageHeader eyebrow={`${industryLabel(c.industry)} client`} title={c.name}>
        <span className="inline-flex flex-wrap items-center gap-2">
          <ClientStatusPill status={c.status} label={clientStatusLabel(c.status)} />
          <span>Onboarding: {onboardingLabel(c.onboarding_status)}</span>
          {c.source_prospect_id ? (
            <Link to={`/agency/prospects/${c.source_prospect_id}`} className="text-mint hover:underline">Original prospect</Link>
          ) : null}
        </span>
      </PageHeader>
      {!full ? (
        <Card className="max-w-2xl p-5">
          <p className="text-sm text-soft">
            Account manager: {c.account_manager?.display_name ?? "—"}. Contact details, fees and internal notes are visible to agency owners and admins.
          </p>
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <ClientForm orgId={organization.id} client={c} onSaved={client.setData} editable={can("admin")} />
          <div className="space-y-6">
            <Card className="p-5">
              <Label as="p">Projected monthly fee</Label>
              <p className="mt-2 text-3xl font-extrabold">{formatMoney(c.current_monthly_fee_cents)}</p>
              <p className="mt-1 text-xs text-muted">From active service agreements. Payments are not tracked yet.</p>
              <h3 className="mt-5 font-bold">Service agreements</h3>
              <ul className="mt-2 space-y-2 text-sm">
                {c.agreements.length ? c.agreements.map((a) => (
                  <li key={a.id} className="flex justify-between gap-3 border-b border-line pb-2 last:border-0">
                    <span>{a.name} · {a.status}<span className="block text-xs text-muted">from {a.start_date}{a.end_date ? ` to ${a.end_date}` : ""}</span></span>
                    <span className="font-semibold">{formatMoney(a.monthly_fee_cents)}/mo</span>
                  </li>
                )) : <li className="text-muted">No agreements yet.</li>}
              </ul>
              {c.converted_at ? <p className="mt-4 text-xs text-muted">Converted from a prospect on {formatDate(c.converted_at)}.</p> : null}
            </Card>
            <Checklist items={c.profile.onboarding_checklist} />
          </div>
        </div>
      )}
    </div>
  );
}

function Checklist({ items }) {
  return (
    <Card className="p-5">
      <h3 className="font-bold">Onboarding checklist</h3>
      {items.length ? (
        <ul className="mt-3 space-y-2 text-sm">
          {items.map((item) => (
            <li key={item.key} className="flex items-center gap-2">
              <span aria-hidden="true" className={item.done ? "text-mint" : "text-muted"}>{item.done ? "✓" : "○"}</span>
              <span className={item.done ? "text-soft line-through" : ""}>{item.label}</span>
              <span className="sr-only">{item.done ? "done" : "not done"}</span>
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-sm text-muted">No checklist items.</p>}
    </Card>
  );
}

const PROFILE_FIELDS = [
  ["primary_contact_name", "Primary contact"], ["primary_contact_phone", "Telephone"],
  ["primary_contact_email", "Email", "email"], ["website_url", "Website", "url"],
  ["contract_start_date", "Contract start", "date"],
];

function ClientForm({ orgId, client, onSaved, editable }) {
  const [form, setForm] = useState(() => ({
    name: client.name, status: client.status, onboarding_status: client.profile.onboarding_status,
    internal_notes: client.profile.internal_notes,
    ...Object.fromEntries(PROFILE_FIELDS.map(([k]) => [k, client.profile[k] ?? ""])),
  }));
  const [message, setMessage] = useState({ tone: "muted", text: "" });
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  async function save(event) {
    event.preventDefault();
    const current = { name: client.name, status: client.status, ...client.profile };
    const changes = Object.fromEntries(
      Object.entries(form).filter(([k, v]) => (current[k] ?? "") !== v).map(([k, v]) => [k, k === "contract_start_date" && !v ? null : v]),
    );
    if (!Object.keys(changes).length) return setMessage({ tone: "muted", text: "No changes to save" });
    try {
      onSaved(await api.updateClient(orgId, client.id, changes));
      setMessage({ tone: "ok", text: "Saved" });
    } catch (e) {
      setMessage({ tone: "error", text: e.status === 400 ? "Some details aren't valid." : e.message });
    }
  }
  return (
    <Card as="form" onSubmit={save} className="p-5" aria-label="Client details">
      <h2 className="mb-4 text-lg font-bold">Client details</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Client name" htmlFor="cl-name"><input id="cl-name" value={form.name} onChange={set("name")} disabled={!editable} className={inputClass} /></Field>
        <Field label="Client status" htmlFor="cl-status" hint={form.status === "cancelled" && client.status !== "cancelled" ? "Cancelling ends active service agreements." : undefined}>
          <select id="cl-status" value={form.status} onChange={set("status")} disabled={!editable} className={inputClass}>
            {CLIENT_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </Field>
        <Field label="Onboarding status" htmlFor="cl-onb">
          <select id="cl-onb" value={form.onboarding_status} onChange={set("onboarding_status")} disabled={!editable} className={inputClass}>
            {ONBOARDING_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
        </Field>
        {PROFILE_FIELDS.map(([key, label, type]) => (
          <Field key={key} label={label} htmlFor={`cl-${key}`}>
            <input id={`cl-${key}`} type={type ?? "text"} value={form[key]} onChange={set(key)} disabled={!editable} className={inputClass} />
          </Field>
        ))}
        <div className="sm:col-span-2">
          <Field label="Internal notes (agency only)" htmlFor="cl-notes">
            <textarea id="cl-notes" rows={4} value={form.internal_notes} onChange={set("internal_notes")} disabled={!editable} className={inputClass} />
          </Field>
        </div>
      </div>
      {editable ? (
        <div className="mt-4 flex items-center gap-3">
          <Button type="submit" variant="primary">Save client</Button>
          <StatusLine tone={message.tone}>{message.text}</StatusLine>
        </div>
      ) : null}
    </Card>
  );
}
