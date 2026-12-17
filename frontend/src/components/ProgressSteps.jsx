import { cx } from "./ui";
import { IconCheck } from "./icons";

// Compact Discover → Audit → Draft indicator. Each step's state comes from real data
// ("done" | "current" | "todo"); nothing here is decorative or assumed.
export default function ProgressSteps({ steps, className }) {
  return (
    <ol aria-label="Progress" className={cx("flex flex-wrap items-center gap-x-2 gap-y-2 text-sm", className)}>
      {steps.map((s, i) => (
        <li key={s.label} className="flex items-center gap-2" aria-current={s.state === "current" ? "step" : undefined}>
          {i > 0 ? <span aria-hidden="true" className={cx("h-px w-5 sm:w-8", s.state === "todo" ? "bg-line" : "bg-mint/50")} /> : null}
          <span
            className={cx(
              "inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 font-semibold",
              s.state === "done" && "border-transparent bg-mint-dim text-mint",
              s.state === "current" && "border-mint bg-canvas text-mint",
              s.state === "todo" && "border-line text-muted",
            )}
          >
            {s.state === "done" ? <IconCheck width={14} height={14} /> : <span aria-hidden="true" className={cx("h-1.5 w-1.5 rounded-full", s.state === "current" ? "bg-mint" : "bg-line-strong")} />}
            {s.label}
            <span className="sr-only">{s.state === "done" ? " (complete)" : s.state === "current" ? " (current step)" : " (not started)"}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
