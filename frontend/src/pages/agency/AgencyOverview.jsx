import { Link } from "react-router-dom";
import { api } from "../../api";
import { ApiErrorState } from "../../components/OrgAccess";
import { Card, Label, LoadingBlock, buttonClass } from "../../components/ui";
import { formatMoney, formatPercent } from "../../lib/format";
import { useResource } from "../../lib/useResource";
import { useOrganization } from "../../state/Organization";
import { usePageMeta } from "../../state/Workspace";
import { MetricCard, PageHeader } from "./shared";

// Every number comes from GET /api/orgs/<agency>/overview/, which computes it from stored
// records. Nothing is estimated or invented in the browser; missing values show "—".
export default function AgencyOverview() {
  const { organization } = useOrganization();
  usePageMeta({ title: "Agency Overview", crumbs: [{ label: organization.name }, { label: "Overview" }] });
  const { status, data, error, reload } = useResource(() => api.getOverview(organization.id), [organization.id]);

  return (
    <div className="max-w-6xl">
      <PageHeader
        eyebrow="Agency workspace"
        title="Agency Overview"
        actions={
          <>
            <Link to="/agency/prospects" className={buttonClass("secondary")}>
              Prospects
            </Link>
            <Link to="/agency/pipeline" className={buttonClass("primary")}>
              Sales pipeline
            </Link>
          </>
        }
      >
        Live figures from your saved prospects, clients and service agreements.
      </PageHeader>

      {status === "loading" ? <LoadingBlock label="Loading overview…" rows={2} /> : null}
      {status === "error" ? <ApiErrorState error={error} onRetry={reload} title="Couldn't load the overview" /> : null}
      {status === "ready" ? <OverviewBody data={data} /> : null}
    </div>
  );
}

function OverviewBody({ data }) {
  const p = data.prospects;
  const c = data.clients;
  const r = data.revenue;
  return (
    <div className="space-y-8">
      <section aria-labelledby="sales-heading">
        <h2 id="sales-heading" className="mb-3 text-xl font-bold">
          Your sales pipeline
        </h2>
        <p className="mb-4 text-sm text-muted">Prospects are private to their owner, so these figures cover your own prospects.</p>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <MetricCard label="Total prospects" value={p.total} />
          <MetricCard label="Prospects contacted" value={p.contacted} hint="Reached Contacted or later at any point" />
          <MetricCard label="Discovery calls scheduled" value={p.discovery_calls_scheduled} />
          <MetricCard label="Proposals outstanding" value={p.proposals_outstanding} hint="Proposal Sent or Negotiating" />
          <MetricCard
            label="Prospect-to-client conversion"
            value={formatPercent(p.conversion_rate)}
            hint={p.conversion_rate == null ? "No prospects yet" : `${p.converted} of ${p.total} converted`}
          />
        </div>
      </section>

      <section aria-labelledby="clients-heading">
        <h2 id="clients-heading" className="mb-4 text-xl font-bold">
          Clients
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <MetricCard label="Active clients" value={c.active} tone="mint" />
          <MetricCard label="Clients onboarding" value={c.onboarding} />
          {r ? (
            <MetricCard
              label="Projected monthly recurring revenue"
              value={formatMoney(r.projected_mrr_cents)}
              hint={`From active service agreements. Not collected payments.${
                r.scheduled_mrr_cents ? ` ${formatMoney(r.scheduled_mrr_cents)} more starts later.` : ""
              }`}
            />
          ) : (
            <Card className="p-5">
              <Label as="p">Revenue</Label>
              <p className="mt-3 text-sm text-soft">Revenue figures are visible to agency owners and admins.</p>
            </Card>
          )}
        </div>
        {r ? (
          <p className="mt-3 text-sm text-muted">
            Collected revenue: {r.collected_revenue_cents == null ? (r.collected_revenue_note || "not tracked yet.") : formatMoney(r.collected_revenue_cents)}
          </p>
        ) : null}
      </section>
    </div>
  );
}
