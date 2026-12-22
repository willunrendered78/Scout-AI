import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { ApiErrorState } from "../../components/OrgAccess";
import { Card, EmptyState, LoadingBlock, inputClass } from "../../components/ui";
import { CLIENT_STATUSES, clientStatusLabel, formatMoney, industryLabel, onboardingLabel } from "../../lib/format";
import { useResource } from "../../lib/useResource";
import { useOrganization } from "../../state/Organization";
import { usePageMeta } from "../../state/Workspace";
import { ClientStatusPill, PageHeader } from "./shared";

export default function AgencyClients() {
  const { organization, can } = useOrganization();
  usePageMeta({ title: "Clients", crumbs: [{ label: organization.name }, { label: "Clients" }] });
  const [statusFilter, setStatusFilter] = useState("");
  const { status, data, error, reload } = useResource(
    () => api.listClients(organization.id, { status: statusFilter }),
    [organization.id, statusFilter],
  );
  const showFees = can("admin");

  return (
    <div className="max-w-6xl">
      <PageHeader eyebrow="Agency workspace" title="Clients">
        Businesses you run ScoutAI for. {showFees ? "Fees are projected from active service agreements." : "Fees and internal notes are visible to owners and admins."}
      </PageHeader>
      <div className="mb-5 max-w-xs">
        <select aria-label="Filter by client status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={inputClass}>
          <option value="">All statuses</option>
          {CLIENT_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </div>
      {status === "loading" ? <LoadingBlock label="Loading clients…" /> : null}
      {status === "error" ? <ApiErrorState error={error} onRetry={reload} title="Couldn't load clients" /> : null}
      {status === "ready" && !data.length ? <EmptyState title="No clients yet">Convert a won prospect to create your first client.</EmptyState> : null}
      {status === "ready" && data.length ? (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-left text-sm">
            <thead className="border-b border-line text-muted">
              <tr>
                <th className="px-4 py-3 font-semibold">Client</th>
                <th className="px-4 py-3 font-semibold">Industry</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold">Onboarding</th>
                <th className="px-4 py-3 font-semibold">Account manager</th>
                {showFees ? <th className="px-4 py-3 font-semibold">Monthly fee</th> : null}
              </tr>
            </thead>
            <tbody>
              {data.map((c) => (
                <tr key={c.id} className="border-b border-line last:border-0 hover:bg-raised">
                  <td className="px-4 py-3">
                    <Link to={`/agency/clients/${c.id}`} className="font-semibold hover:text-mint">{c.name}</Link>
                  </td>
                  <td className="px-4 py-3">{industryLabel(c.industry)}</td>
                  <td className="px-4 py-3"><ClientStatusPill status={c.status} label={clientStatusLabel(c.status)} /></td>
                  <td className="px-4 py-3">{onboardingLabel(c.onboarding_status)}</td>
                  <td className="px-4 py-3">{c.account_manager?.display_name ?? "—"}</td>
                  {showFees ? <td className="px-4 py-3">{formatMoney(c.current_monthly_fee_cents)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </div>
  );
}
