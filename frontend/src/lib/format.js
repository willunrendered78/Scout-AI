export const formatDate = (iso) =>
  iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";

// Money arrives from the API in integer cents. Format only; never calculate revenue here.
export const formatMoney = (cents) =>
  cents == null ? "—" : (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: cents % 100 ? 2 : 0 });

export const formatPercent = (ratio) => (ratio == null ? "—" : `${(ratio * 100).toFixed(ratio * 100 % 1 ? 1 : 0)}%`);

export const INDUSTRIES = [
  { id: "hvac", label: "HVAC" },
  { id: "plumbing", label: "Plumbing" },
  { id: "legal", label: "Legal" },
  { id: "other", label: "Other" },
];
export const industryLabel = (id) => INDUSTRIES.find((i) => i.id === id)?.label ?? id ?? "";

export const CLIENT_STATUSES = [
  { id: "onboarding", label: "Onboarding" },
  { id: "active", label: "Active" },
  { id: "paused", label: "Paused" },
  { id: "cancelled", label: "Cancelled" },
];
export const clientStatusLabel = (id) => CLIENT_STATUSES.find((s) => s.id === id)?.label ?? id ?? "";
export const ONBOARDING_STATUSES = [
  { id: "not_started", label: "Not started" },
  { id: "in_progress", label: "In progress" },
  { id: "completed", label: "Completed" },
];
export const onboardingLabel = (id) => ONBOARDING_STATUSES.find((s) => s.id === id)?.label ?? id ?? "";
