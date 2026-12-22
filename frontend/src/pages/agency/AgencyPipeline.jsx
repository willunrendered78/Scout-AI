import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../api";
import { ApiErrorState } from "../../components/OrgAccess";
import { Card, Label, LoadingBlock, StatusLine } from "../../components/ui";
import { formatMoney } from "../../lib/format";
import { useResource } from "../../lib/useResource";
import { useOrganization } from "../../state/Organization";
import { usePageMeta } from "../../state/Workspace";
import { PROSPECT_STAGES, PageHeader, StageSelect } from "./shared";

// Kanban-style board of your prospects by stage. Moving a card calls the stage endpoint,
// which records the change in the prospect's activity history.
export default function AgencyPipeline() {
  const { organization, can } = useOrganization();
  usePageMeta({ title: "Sales Pipeline", crumbs: [{ label: organization.name }, { label: "Sales Pipeline" }] });
  const prospects = useResource(() => api.listOrgProspects(organization.id), [organization.id]);
  const summary = useResource(() => api.getPipeline(organization.id), [organization.id]);
  const [message, setMessage] = useState("");

  async function move(prospect, stage) {
    setMessage("");
    try {
      const updated = await api.changeProspectStage(organization.id, prospect.id, stage);
      prospects.setData((rows) => rows.map((r) => (r.id === updated.id ? updated : r)));
      summary.reload();
      setMessage(`${updated.business_name} moved to ${updated.stage_label}`);
    } catch (e) {
      setMessage(e.detail || e.message);
    }
  }

  const failed = prospects.status === "error" ? prospects : summary.status === "error" ? summary : null;
  return (
    <div>
      <PageHeader eyebrow="Agency workspace" title="Sales Pipeline">
        Your prospects across the eleven pipeline stages. Values are estimated monthly subscription values.
      </PageHeader>
      <StatusLine tone="ok" className="mb-3">{message}</StatusLine>
      {prospects.status === "loading" || summary.status === "loading" ? <LoadingBlock label="Loading pipeline…" /> : null}
      {failed ? <ApiErrorState error={failed.error} onRetry={failed.reload} title="Couldn't load the pipeline" /> : null}
      {prospects.status === "ready" && summary.status === "ready" ? (
        <div className="flex gap-4 overflow-x-auto pb-4" role="list" aria-label="Pipeline stages">
          {PROSPECT_STAGES.map(([stage, label]) => {
            const totals = summary.data.stages.find((s) => s.stage === stage) ?? { count: 0, estimated_monthly_value_cents: 0 };
            const cards = prospects.data.filter((p) => p.stage === stage);
            return (
              <section key={stage} role="listitem" aria-label={label} className="w-64 shrink-0">
                <div className="mb-3 px-1">
                  <h2 className="font-bold">{label}</h2>
                  <Label as="p" className="mt-1">
                    {totals.count} · {formatMoney(totals.estimated_monthly_value_cents)}/mo
                  </Label>
                </div>
                <div className="space-y-3">
                  {cards.map((p) => (
                    <Card key={p.id} className="p-3">
                      <Link to={`/agency/prospects/${p.id}`} className="font-semibold hover:text-mint">{p.business_name}</Link>
                      <p className="text-xs text-muted">{p.city}</p>
                      {can("staff") && !p.converted_client ? (
                        <div className="mt-2">
                          <StageSelect value={p.stage} onChange={(next) => move(p, next)} label={`Move ${p.business_name}`} />
                        </div>
                      ) : null}
                    </Card>
                  ))}
                  {!cards.length ? <p className="rounded-xl border border-dashed border-line px-3 py-4 text-center text-xs text-muted">Empty</p> : null}
                </div>
              </section>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
