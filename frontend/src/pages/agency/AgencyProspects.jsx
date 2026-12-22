import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { ApiErrorState } from "../../components/OrgAccess";
import { IconPlus } from "../../components/icons";
import { Button, Card, EmptyState, Field, LoadingBlock, StatusLine, inputClass } from "../../components/ui";
import { INDUSTRIES, formatMoney, industryLabel } from "../../lib/format";
import { useResource } from "../../lib/useResource";
import { useOrganization } from "../../state/Organization";
import { usePageMeta } from "../../state/Workspace";
import { PROSPECT_STAGES, PageHeader, StagePill } from "./shared";

export default function AgencyProspects() {
  const { organization, can } = useOrganization();
  usePageMeta({ title: "Prospects", crumbs: [{ label: organization.name }, { label: "Prospects" }] });
  const [filters, setFilters] = useState({ stage: "", industry: "", search: "" });
  const [adding, setAdding] = useState(false);
  const key = JSON.stringify(filters);
  const { status, data, error, reload } = useResource(() => api.listOrgProspects(organization.id, filters), [organization.id, key]);
  const set = (k) => (e) => setFilters((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="max-w-6xl">
      <PageHeader
        eyebrow="Agency workspace"
        title="Prospects"
        actions={
          can("staff") ? (
            <Button variant="primary" onClick={() => setAdding((v) => !v)} aria-expanded={adding}>
              <IconPlus width={18} height={18} /> Add prospect
            </Button>
          ) : null
        }
      >
        Businesses you're researching and selling to. Only you can see your prospects.
      </PageHeader>

      {adding ? <AddProspectForm orgId={organization.id} onDone={() => { setAdding(false); reload(); }} /> : null}

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <input aria-label="Search prospects" placeholder="Search name or city" value={filters.search} onChange={set("search")} className={inputClass} />
        <select aria-label="Filter by stage" value={filters.stage} onChange={set("stage")} className={inputClass}>
          <option value="">All stages</option>
          {PROSPECT_STAGES.map(([id, label]) => (
            <option key={id} value={id}>{label}</option>
          ))}
        </select>
        <select aria-label="Filter by industry" value={filters.industry} onChange={set("industry")} className={inputClass}>
          <option value="">All industries</option>
          {INDUSTRIES.map((i) => (
            <option key={i.id} value={i.id}>{i.label}</option>
          ))}
        </select>
      </div>

      {status === "loading" ? <LoadingBlock label="Loading prospects…" /> : null}
      {status === "error" ? <ApiErrorState error={error} onRetry={reload} title="Couldn't load prospects" /> : null}
      {status === "ready" && data.length === 0 ? (
        <EmptyState title="No prospects match">Add a prospect, or use Scout Patrol to find businesses on the map.</EmptyState>
      ) : null}
      {status === "ready" && data.length ? (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-line text-muted">
              <tr>
                <th className="px-4 py-3 font-semibold">Business</th>
                <th className="px-4 py-3 font-semibold">Industry</th>
                <th className="px-4 py-3 font-semibold">Stage</th>
                <th className="px-4 py-3 font-semibold">Est. monthly value</th>
                <th className="px-4 py-3 font-semibold">Next follow-up</th>
              </tr>
            </thead>
            <tbody>
              {data.map((p) => (
                <tr key={p.id} className="border-b border-line last:border-0 hover:bg-raised">
                  <td className="px-4 py-3">
                    <Link to={`/agency/prospects/${p.id}`} className="font-semibold text-ink hover:text-mint">
                      {p.business_name}
                    </Link>
                    <p className="text-muted">{[p.city, p.state].filter(Boolean).join(", ")}</p>
                  </td>
                  <td className="px-4 py-3">{industryLabel(p.industry)}</td>
                  <td className="px-4 py-3"><StagePill stage={p.stage} /></td>
                  <td className="px-4 py-3">{formatMoney(p.estimated_monthly_value_cents)}</td>
                  <td className="px-4 py-3">{p.next_follow_up_date || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </div>
  );
}

function AddProspectForm({ orgId, onDone }) {
  const [form, setForm] = useState({ business_name: "", city: "", state: "", industry: "hvac", website_url: "", phone: "" });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  async function submit(event) {
    event.preventDefault();
    setSaving(true);
    setMessage("");
    try {
      const body = Object.fromEntries(Object.entries(form).filter(([, v]) => v.trim() !== ""));
      await api.createOrgProspect(orgId, body);
      onDone();
    } catch (e) {
      setMessage(e.status === 400 ? "Check the details: name and city are required, state is two letters, website must start with http." : e.message);
      setSaving(false);
    }
  }
  return (
    <Card as="form" onSubmit={submit} className="mb-6 grid gap-4 p-5 sm:grid-cols-2" aria-label="Add prospect">
      <Field label="Business name" htmlFor="np-name"><input id="np-name" required value={form.business_name} onChange={set("business_name")} className={inputClass} /></Field>
      <Field label="Industry" htmlFor="np-industry">
        <select id="np-industry" value={form.industry} onChange={set("industry")} className={inputClass}>
          {INDUSTRIES.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
        </select>
      </Field>
      <Field label="City" htmlFor="np-city"><input id="np-city" required value={form.city} onChange={set("city")} className={inputClass} /></Field>
      <Field label="State" htmlFor="np-state"><input id="np-state" maxLength={2} value={form.state} onChange={set("state")} className={inputClass} placeholder="NC" /></Field>
      <Field label="Website" htmlFor="np-site"><input id="np-site" type="url" value={form.website_url} onChange={set("website_url")} className={inputClass} placeholder="https://" /></Field>
      <Field label="Telephone" htmlFor="np-phone"><input id="np-phone" value={form.phone} onChange={set("phone")} className={inputClass} /></Field>
      <div className="flex items-center gap-3 sm:col-span-2">
        <Button type="submit" variant="primary" disabled={saving}>{saving ? "Saving…" : "Save prospect"}</Button>
        <StatusLine tone="error">{message}</StatusLine>
      </div>
    </Card>
  );
}
