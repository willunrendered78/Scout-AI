import { IconRefresh } from "./icons";

export const cx = (...parts) => parts.filter(Boolean).join(" ");

const BTN_BASE =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45";
const BTN = {
  primary: "bg-mint text-mint-ink hover:bg-[#a9f0e1]",
  secondary: "border border-line-strong bg-panel text-ink hover:bg-raised",
  danger: "bg-rose text-black hover:bg-rose/85",
  ghost: "text-soft hover:bg-raised hover:text-ink",
};

export function Button({ variant = "secondary", className, type = "button", ...rest }) {
  return <button type={type} className={cx(BTN_BASE, BTN[variant], className)} {...rest} />;
}

// Style helper for <Link> / <a> that should look like a button.
export const buttonClass = (variant = "secondary", extra) => cx(BTN_BASE, BTN[variant], extra);

export function Card({ as: Tag = "section", className, ...rest }) {
  return <Tag className={cx("rounded-2xl border border-line bg-panel", className)} {...rest} />;
}

export function Label({ children, className, as: Tag = "span", ...rest }) {
  return (
    <Tag className={cx("font-mono text-xs uppercase tracking-[0.16em] text-muted", className)} {...rest}>
      {children}
    </Tag>
  );
}

const BADGE = {
  mint: "bg-mint-dim text-mint",
  amber: "bg-amber-wash text-amber",
  neutral: "bg-raised text-soft",
  rose: "bg-rose-wash text-rose",
};
export function Badge({ tone = "neutral", className, children, ...rest }) {
  return (
    <span
      className={cx("inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold", BADGE[tone], className)}
      {...rest}
    >
      {children}
    </span>
  );
}

export const inputClass =
  "w-full rounded-lg border border-line bg-inset px-3.5 py-3 text-[15px] text-ink placeholder:text-muted hover:border-line-strong focus-visible:border-mint";

export function Field({ label, htmlFor, hint, children }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-2 block font-mono text-xs uppercase tracking-[0.16em] text-muted">
        {label}
      </label>
      {children}
      {hint ? <p className="mt-1.5 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export function Spinner({ className }) {
  return (
    <svg className={cx("animate-spin", className)} width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function LoadingBlock({ label = "Loading…", rows = 3 }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3 p-1">
      <span className="sr-only">{label}</span>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton h-16" aria-hidden="true" />
      ))}
    </div>
  );
}

export function ErrorState({ title = "Something went wrong", error, onRetry, className }) {
  const message = typeof error === "string" ? error : error?.message;
  return (
    <div role="alert" className={cx("rounded-xl border border-rose/30 bg-rose-wash p-4", className)}>
      <p className="font-semibold text-rose">{title}</p>
      {message ? <p className="mt-1 text-sm text-soft">{message}</p> : null}
      {onRetry ? (
        <Button variant="secondary" className="mt-3" onClick={onRetry}>
          <IconRefresh width={16} height={16} /> Try again
        </Button>
      ) : null}
    </div>
  );
}

export function EmptyState({ title, children, action, className }) {
  return (
    <div className={cx("rounded-xl border border-dashed border-line-strong px-5 py-8 text-center", className)}>
      <p className="font-semibold text-ink">{title}</p>
      {children ? <p className="mx-auto mt-1.5 max-w-sm text-sm text-muted">{children}</p> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

// Polite live region for confirmations ("Saved", "Copied…").
export function StatusLine({ children, tone = "muted", className }) {
  const color = tone === "ok" ? "text-mint" : tone === "error" ? "text-rose" : "text-muted";
  return (
    <p role="status" aria-live="polite" className={cx("min-h-5 text-sm", color, className)}>
      {children}
    </p>
  );
}
