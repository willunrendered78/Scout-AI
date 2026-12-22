import { api } from "../../api";
import { ApiErrorState } from "../../components/OrgAccess";
import SuriAvatar from "../../components/SuriAvatar";
import { Card, Label, LoadingBlock } from "../../components/ui";
import { industryLabel } from "../../lib/format";
import { useResource } from "../../lib/useResource";
import { useOrganization } from "../../state/Organization";
import { usePageMeta } from "../../state/Workspace";
import { roleLabel } from "../../components/OrgSwitcher";
import { PageHeader } from "../agency/shared";

// Client workspace foundation (F0). Leads, appointments and revenue arrive in B3/B4; this
// page shows only real data that exists today and says plainly what is coming.
export default function ClientHome() {
  const { organization, membership } = useOrganization();
  usePageMeta({ title: organization.name, crumbs: [{ label: organization.name }, { label: "Home" }] });
  const managed = useResource(() => api.getManagedService(organization.id), [organization.id]);

  return (
    <div className="max-w-5xl">
      <PageHeader eyebrow={`${industryLabel(organization.industry)} · client workspace`} title={organization.name}>
        You're signed in as {roleLabel(membership).toLowerCase()}.
      </PageHeader>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <div className="flex items-center gap-3">
            <SuriAvatar size={44} />
            <h2 className="text-lg font-bold">Coming next</h2>
          </div>
          <p className="mt-3 text-sm text-soft">
            Leads, customers, your sales pipeline, appointments, recovered opportunities and revenue reporting will appear here as they're built. No figures are shown until they come from your real data.
          </p>
        </Card>
        <Card className="p-5">
          <Label as="p">Managed service</Label>
          {managed.status === "loading" ? <LoadingBlock rows={1} label="Loading managed service…" /> : null}
          {managed.status === "error" ? <ApiErrorState error={managed.error} onRetry={managed.reload} /> : null}
          {managed.status === "ready" ? (
            <div className="mt-2 text-sm">
              {managed.data.agency ? (
                <p>
                  {managed.data.active ? "Managed by " : "Previously managed by "}
                  <span className="font-semibold">{managed.data.agency.name}</span>.
                </p>
              ) : (
                <p>No agency manages this organization.</p>
              )}
              <p className="mt-3 text-muted">People with managed-service access:</p>
              <ul aria-label="Managed-service access" className="mt-1 space-y-1">
                {managed.data.members.length ? managed.data.members.map((m) => (
                  <li key={m.id}>{m.user.display_name} · {m.role}</li>
                )) : <li className="text-muted">Nobody</li>}
              </ul>
            </div>
          ) : null}
        </Card>
      </div>
    </div>
  );
}
