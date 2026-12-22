import { Link, Navigate, useNavigate } from "react-router-dom";
import { useOrganization } from "../state/Organization";
import { IconLock } from "./icons";
import { Button, Card, EmptyState, ErrorState, LoadingBlock, buttonClass } from "./ui";

// Access states shared by the agency and client workspaces. These only decide what the
// UI shows; the API enforces every rule again on each request.

export function PermissionDenied({ title = "You don't have access to this", children }) {
  return (
    <Card className="max-w-2xl p-6" role="alert">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 text-amber">
          <IconLock width={22} height={22} />
        </span>
        <div>
          <h2 className="text-lg font-bold">{title}</h2>
          <p className="mt-1 text-sm text-soft">
            {children ?? "Your role in this organization doesn't include this page. Ask an owner or admin if you need access."}
          </p>
        </div>
      </div>
    </Card>
  );
}

// Renders the right state for an API error: 403 → permission, 404 → not found, else retry.
export function ApiErrorState({ error, onRetry, title = "Couldn't load this" }) {
  if (error?.status === 403) return <PermissionDenied>{error.detail || undefined}</PermissionDenied>;
  if (error?.status === 404 || error?.code === "not_found") {
    return <EmptyState title="Not found">It may have been removed, or it belongs to an organization you can't access.</EmptyState>;
  }
  return <ErrorState title={title} error={error} onRetry={onRetry} />;
}

const HOME = { agency: "/agency", client: "/client" };

export function WorkspaceLoading() {
  return <LoadingBlock label="Loading your workspace…" rows={3} />;
}

// Wraps organization-aware pages: waits for /api/me/, then checks kind and role.
export function OrgGate({ kind, minRole = "viewer", children }) {
  const org = useOrganization();
  const navigate = useNavigate();
  if (org.status === "idle" || org.status === "loading") return <WorkspaceLoading />;
  if (org.status === "error") {
    return <ErrorState title="Couldn't load your organizations" error={org.error} onRetry={org.reload} />;
  }
  if (!org.membership) {
    return (
      <EmptyState title="No organization access yet">
        Your account isn't an active member of any organization. Ask an owner or admin for an invitation.
      </EmptyState>
    );
  }
  if (kind && org.organization.kind !== kind) {
    const other = org.memberships.find((m) => m.organization.kind === kind);
    return (
      <PermissionDenied title={`This page is part of the ${kind} workspace`}>
        You're currently in {org.organization.name}.{" "}
        {other ? (
          <Button
            variant="secondary"
            className="mt-3"
            onClick={() => {
              org.selectOrganization(other.organization.id);
              navigate(HOME[kind]);
            }}
          >
            Switch to {other.organization.name}
          </Button>
        ) : (
          <Link to={HOME[org.organization.kind]} className={buttonClass("secondary", "mt-3")}>
            Go to your workspace
          </Link>
        )}
      </PermissionDenied>
    );
  }
  if (!org.can(minRole)) return <PermissionDenied />;
  return children;
}

// The original Scout Patrol / Audit / Outreach screens use the legacy owner-scoped API and
// keep working while organizations load (or if /api/me/ fails). They are hidden only when
// a client organization is selected, because they are agency tools.
export function AgencyToolGuard({ children }) {
  const org = useOrganization();
  if (org.status === "ready" && org.isClient) {
    return (
      <PermissionDenied title="Scout tools are part of the agency workspace">
        Switch to your agency organization to prospect, audit and draft outreach.
      </PermissionDenied>
    );
  }
  return children;
}

export function HomeRedirect() {
  const org = useOrganization();
  if (org.status === "idle" || org.status === "loading") return <WorkspaceLoading />;
  const target = org.status === "ready" && org.organization ? HOME[org.organization.kind] : "/patrol";
  return <Navigate to={target} replace />;
}
