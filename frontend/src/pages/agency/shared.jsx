import { PIPELINE_STAGES as PROSPECT_STAGES } from "../../api/model";
import { Badge, Card, Label, cx } from "../../components/ui";

export { PROSPECT_STAGES };
export const stageName = (id) => PROSPECT_STAGES.find(([s]) => s === id)?.[1] ?? id;

export function PageHeader({ eyebrow, title, children, actions }) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow ? <Label as="p">{eyebrow}</Label> : null}
        <h1 className="mt-2 text-4xl font-extrabold tracking-tight md:text-5xl">{title}</h1>
        {children ? <p className="mt-3 max-w-2xl text-soft">{children}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-3">{actions}</div> : null}
    </div>
  );
}

export function MetricCard({ label, value, hint, tone }) {
  return (
    <Card className="p-5">
      <Label as="p">{label}</Label>
      <p className={cx("mt-3 text-3xl font-extrabold tracking-tight", tone === "mint" && "text-mint")}>{value}</p>
      {hint ? <p className="mt-2 text-xs text-muted">{hint}</p> : null}
    </Card>
  );
}

const STAGE_TONE = { won: "mint", lost: "rose", proposal_sent: "amber", negotiating: "amber", discovery_call_scheduled: "amber" };
export function StagePill({ stage }) {
  return <Badge tone={STAGE_TONE[stage] ?? "neutral"}>{stageName(stage)}</Badge>;
}

const STATUS_TONE = { active: "mint", onboarding: "amber", paused: "neutral", cancelled: "rose" };
export function ClientStatusPill({ status, label }) {
  return <Badge tone={STATUS_TONE[status] ?? "neutral"}>{label}</Badge>;
}

export function StageSelect({ value, onChange, id, disabled, label = "Stage" }) {
  return (
    <select
      id={id}
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className="rounded-lg border border-line bg-inset px-3 py-2.5 text-sm text-ink hover:border-line-strong disabled:opacity-50"
    >
      {PROSPECT_STAGES.map(([stage, name]) => (
        <option key={stage} value={stage}>
          {name}
        </option>
      ))}
    </select>
  );
}
