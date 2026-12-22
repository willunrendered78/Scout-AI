import { useNavigate } from "react-router-dom";
import { useOrganization } from "../state/Organization";
import { Button, Label, Spinner, cx } from "./ui";

const ROLE_LABEL = { owner: "Owner", admin: "Admin", staff: "Staff", viewer: "Viewer" };
export const roleLabel = (membership) =>
  `${ROLE_LABEL[membership.role] ?? membership.role}${membership.access_type === "managed_service" ? " · managed service" : ""}`;

// Shows the current organization and lets people with several memberships switch.
// Switching navigates to the new organization's home; the shell remounts every page so
// nothing from the previous organization stays on screen.
export default function OrgSwitcher({ className }) {
  const org = useOrganization();
  const navigate = useNavigate();

  if (org.status === "idle") return null;
  if (org.status === "loading") {
    return (
      <p role="status" className={cx("flex items-center gap-2 text-sm text-muted", className)}>
        <Spinner /> Loading organizations…
      </p>
    );
  }
  if (org.status === "error") {
    return (
      <div className={cx("text-sm", className)}>
        <p className="text-rose">Couldn't load your organizations.</p>
        <Button variant="ghost" className="-ml-3" onClick={org.reload}>
          Try again
        </Button>
      </div>
    );
  }
  if (!org.membership) return <p className={cx("text-sm text-muted", className)}>No organization access</p>;

  const agencies = org.memberships.filter((m) => m.organization.kind === "agency");
  const clients = org.memberships.filter((m) => m.organization.kind === "client");
  const onChange = (event) => {
    const next = org.memberships.find((m) => String(m.organization.id) === event.target.value);
    if (!next) return;
    org.selectOrganization(next.organization.id);
    navigate(next.organization.kind === "agency" ? "/agency" : "/client");
  };

  return (
    <div className={className}>
      <Label as="p" className="mb-2">
        Organization
      </Label>
      {org.memberships.length > 1 ? (
        <select
          aria-label="Current organization"
          value={String(org.organization.id)}
          onChange={onChange}
          className="w-full rounded-lg border border-line bg-inset px-3 py-2.5 text-[15px] text-ink hover:border-line-strong"
        >
          {agencies.length ? (
            <optgroup label="Agency">
              {agencies.map((m) => (
                <option key={m.organization.id} value={m.organization.id}>
                  {m.organization.name}
                </option>
              ))}
            </optgroup>
          ) : null}
          {clients.length ? (
            <optgroup label="Clients">
              {clients.map((m) => (
                <option key={m.organization.id} value={m.organization.id}>
                  {m.organization.name}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
      ) : (
        <p className="font-semibold">{org.organization.name}</p>
      )}
      <p className="mt-1.5 text-xs text-muted" data-testid="current-role">
        {roleLabel(org.membership)}
      </p>
    </div>
  );
}
