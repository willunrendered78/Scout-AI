// Small inline icons (stroke = currentColor). Decorative: always aria-hidden.
const base = { width: 20, height: 20, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true, focusable: "false" };
const make = (d) => (props) => (
  <svg {...base} {...props}>
    {d}
  </svg>
);

export const IconPatrol = make(<><path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" /><circle cx="12" cy="10" r="2.3" /></>);
export const IconAudit = make(<><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V3h6v1M9 12l2 2 4-4M9 17h6" /></>);
export const IconOutreach = make(<><rect x="3.5" y="5.5" width="17" height="13" rx="2" /><path d="m4 7 8 6 8-6" /></>);
export const IconSearch = make(<><circle cx="11" cy="11" r="6.5" /><path d="m20 20-4.2-4.2" /></>);
export const IconPlus = make(<path d="M12 5v14M5 12h14" />);
export const IconRefresh = make(<><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></>);
export const IconCheck = make(<path d="m5 12.5 4.5 4.5L19 7.5" />);
export const IconArrow = make(<path d="M5 12h14m-5-5 5 5-5 5" />);
export const IconExternal = make(<path d="M8 16 17 7M9 7h8v8" />);
export const IconClose = make(<path d="m6 6 12 12M18 6 6 18" />);
export const IconMap = make(<><path d="m9 5-5 2v12l5-2 6 2 5-2V5l-5 2-6-2Z" /><path d="M9 5v12m6-10v12" /></>);
export const IconList = make(<path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />);
export const IconCopy = make(<><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h9" /></>);
export const IconMore = make(<path d="M5 12h.01M12 12h.01M19 12h.01" strokeWidth="3" />);
export const IconSpark = make(<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.4 2.4M15.3 15.3l2.4 2.4M17.7 6.3l-2.4 2.4M8.7 15.3l-2.4 2.4" />);

export function LogoMark({ size = 40 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <rect width="40" height="40" rx="10" fill="var(--color-mint)" />
      <circle cx="20" cy="20" r="9" fill="none" stroke="var(--color-mint-ink)" strokeWidth="2.6" />
      <path d="M13.5 26.5 26.5 13.5" stroke="var(--color-mint-ink)" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

// F0 agency/client workspace icons
export const IconHome = make(<><path d="m4 11 8-7 8 7" /><path d="M6 9.5V20h12V9.5" /></>);
export const IconProspects = make(<><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0M16 5.5a3 3 0 0 1 0 5.6M17.5 14.5A5.5 5.5 0 0 1 20.5 19" /></>);
export const IconPipeline = make(<><rect x="3.5" y="4" width="4.5" height="16" rx="1.2" /><rect x="9.75" y="4" width="4.5" height="11" rx="1.2" /><rect x="16" y="4" width="4.5" height="7" rx="1.2" /></>);
export const IconClients = make(<><rect x="4" y="7" width="16" height="13" rx="2" /><path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M4 12.5h16" /></>);
export const IconLock = make(<><rect x="5" y="10.5" width="14" height="10" rx="2" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></>);
