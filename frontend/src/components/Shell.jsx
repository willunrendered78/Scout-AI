import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { api, demoControls, isDemo, resetDemoData } from "../api";
import { useOrganization } from "../state/Organization";
import { useWorkspace } from "../state/Workspace";
import {
  IconAudit,
  IconClients,
  IconHome,
  IconOutreach,
  IconPatrol,
  IconPipeline,
  IconProspects,
  LogoMark,
} from "./icons";
import OrgSwitcher from "./OrgSwitcher";
import SuriAvatar from "./SuriAvatar";
import { Button, Label, Spinner, cx } from "./ui";

const isActive = (pathname, { prefix, exact }) => (exact ? pathname === prefix : pathname.startsWith(prefix));

// Role-aware navigation. Agency members get the agency screens plus the original Scout
// tools; client members get the client workspace. While organizations load (or if they
// fail to load) the original Scout tools stay available exactly as before.
function useNavItems() {
  const { currentId } = useWorkspace();
  const org = useOrganization();
  const suffix = currentId ? `/${currentId}` : "";
  const scoutTools = [
    { label: "Scout Patrol", short: "Patrol", to: "/patrol", prefix: "/patrol", Icon: IconPatrol },
    { label: "Prospect Audit", short: "Audit", to: `/audit${suffix}`, prefix: "/audit", Icon: IconAudit },
    { label: "Suri Outreach", short: "Outreach", to: `/outreach${suffix}`, prefix: "/outreach", Icon: IconOutreach },
  ];
  if (org.status !== "ready" || !org.membership) return scoutTools;
  if (org.isClient) {
    return [{ label: "Client home", short: "Home", to: "/client", prefix: "/client", Icon: IconHome }];
  }
  const agency = [];
  if (org.can("staff")) agency.push({ label: "Agency Overview", short: "Overview", to: "/agency", prefix: "/agency", exact: true, Icon: IconHome });
  agency.push({ label: "Prospects", short: "Prospects", to: "/agency/prospects", prefix: "/agency/prospects", Icon: IconProspects });
  agency.push({ label: "Sales Pipeline", short: "Pipeline", to: "/agency/pipeline", prefix: "/agency/pipeline", Icon: IconPipeline });
  if (org.can("staff")) agency.push({ label: "Clients", short: "Clients", to: "/agency/clients", prefix: "/agency/clients", Icon: IconClients });
  return [...agency, ...scoutTools];
}

function Sidebar() {
  const items = useNavItems();
  const { pathname } = useLocation();
  return (
    <aside className="sticky top-0 hidden h-screen w-[280px] shrink-0 flex-col border-r border-line bg-canvas px-5 py-7 lg:flex">
      <Link to="/" className="mb-9 flex items-center gap-3.5 px-1">
        <SuriAvatar size={46} bare />
        <span className="text-[28px] font-extrabold tracking-tight">ScoutAI</span>
      </Link>
      <Label className="mb-3 px-2">Workspace</Label>
      <nav aria-label="Main">
        <ul className="space-y-1.5">
          {items.map((item) => {
            const { label, to, prefix, Icon } = item;
            const active = isActive(pathname, item);
            return (
              <li key={prefix}>
                <Link
                  to={to}
                  aria-current={active ? "page" : undefined}
                  className={cx(
                    "flex min-h-12 items-center gap-3.5 rounded-xl px-3.5 text-[17px] transition-colors",
                    active ? "bg-raised font-bold text-ink" : "text-soft hover:bg-panel hover:text-ink",
                  )}
                >
                  <Icon width={24} height={24} />
                  <span className="flex-1">{label}</span>
                  {active ? <span className="h-2 w-2 rounded-full bg-mint" aria-hidden="true" /> : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="mt-auto border-t border-line pt-5">
        <div className="flex items-center gap-3 px-1">
          <SuriAvatar size={52} />
          <span className="text-lg font-bold">Suri</span>
        </div>
        <Label className="mt-6 block px-1 tracking-[0.2em]">Private workspace</Label>
      </div>
    </aside>
  );
}

function MobileNav() {
  const items = useNavItems();
  const { pathname } = useLocation();
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 flex overflow-x-auto border-t border-line bg-canvas/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
    >
      {items.map((item) => {
        const { short, to, prefix, Icon } = item;
        const active = isActive(pathname, item);
        return (
          <Link
            key={prefix}
            to={to}
            aria-current={active ? "page" : undefined}
            className={cx(
              "flex min-h-16 min-w-[76px] flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold",
              active ? "text-mint" : "text-muted hover:text-ink",
            )}
          >
            <Icon width={22} height={22} />
            {short}
          </Link>
        );
      })}
    </nav>
  );
}

function TopBar() {
  const { crumbs } = useWorkspace();
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState(false);
  async function onSignOut() {
    setSigningOut(true);
    setSignOutError(false);
    try {
      await api.signOut(); // resolves only after the server's 204; App then clears the selection and booking link
    } catch {
      setSignOutError(true);
      setSigningOut(false);
    }
  }
  return (
    <header className="flex min-h-[80px] items-center justify-between gap-4 border-b border-line px-5 md:px-10">
      <div className="flex min-w-0 items-center gap-3">
        <Link to="/" className="flex items-center gap-2.5 lg:hidden" aria-label="ScoutAI home">
          <LogoMark size={34} />
          <span className="text-xl font-extrabold tracking-tight">ScoutAI</span>
        </Link>
        <nav aria-label="Breadcrumb" className="hidden min-w-0 md:block lg:block">
          <ol className="flex items-center gap-2 truncate text-[15px] text-soft">
            {crumbs.map((c, i) => (
              <li key={`${c.label}-${i}`} className="flex min-w-0 items-center gap-2">
                {i > 0 ? <span aria-hidden="true" className="text-muted">/</span> : null}
                {c.to ? (
                  <Link to={c.to} className="truncate hover:text-ink">
                    {c.label}
                  </Link>
                ) : (
                  <span className="truncate" aria-current="page">
                    {c.label}
                  </span>
                )}
              </li>
            ))}
          </ol>
        </nav>
      </div>
      {isDemo ? (
        <span
          className="shrink-0 rounded-full bg-amber-wash px-4 py-2 font-mono text-xs font-bold uppercase tracking-[0.14em] text-amber"
          title="Fictional prospects and sample audits. Nothing is saved to a server."
        >
          Demo mode<span className="hidden sm:inline"> · fictional data</span>
        </span>
      ) : (
        <div className="flex shrink-0 items-center gap-3">
          <span className="rounded-full bg-raised px-4 py-2 font-mono text-xs font-bold uppercase tracking-[0.14em] text-soft">
            Live API
          </span>
          {signOutError ? (
            <span role="alert" className="max-w-[16rem] text-sm text-rose">
              Couldn't sign out. Check your connection and try again.
            </span>
          ) : null}
          <Button variant="ghost" disabled={signingOut} onClick={onSignOut}>
            {signingOut ? <Spinner /> : null} {signingOut ? "Signing out…" : signOutError ? "Try sign out again" : "Sign out"}
          </Button>
        </div>
      )}
    </header>
  );
}

function Footer() {
  const simulate = useSyncExternalStore(demoControls.subscribe, demoControls.get);
  const { setCurrentId } = useWorkspace();
  return (
    <footer className="mt-auto flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-line px-5 py-5 md:px-10">
      <Label className="tracking-[0.18em]">
        {isDemo ? "ScoutAI · demo data only · nothing is ever sent" : "ScoutAI · nothing is ever sent"}
      </Label>
      {isDemo ? (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-soft">
          <label className="flex min-h-11 cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={simulate}
              onChange={(e) => demoControls.set(e.target.checked)}
              className="h-4 w-4 accent-[var(--color-mint)]"
            />
            Simulate API errors
          </label>
          <button
            type="button"
            className="min-h-11 rounded-lg px-2 text-soft underline decoration-line-strong underline-offset-4 hover:text-ink"
            onClick={() => {
              if (window.confirm("Reset demo data? Your demo prospects, notes and drafts will be replaced with the starting set.")) {
                resetDemoData();
                setCurrentId(null);
                window.location.assign(`${import.meta.env.BASE_URL}patrol`);
              }
            }}
          >
            Reset demo data
          </button>
        </div>
      ) : null}
    </footer>
  );
}

export default function Shell() {
  const { orgKey } = useOrganization();
  const mainRef = useRef(null);
  const { pathname } = useLocation();
  const first = useRef(true);

  // Move focus to the page on route change so keyboard/screen-reader users land in the new content.
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    mainRef.current?.focus({ preventScroll: true });
    window.scrollTo?.({ top: 0 });
  }, [pathname]);

  return (
    <div className="min-h-screen lg:flex">
      <a
        href="#main"
        className="sr-only z-50 rounded-lg bg-mint px-4 py-2 font-semibold text-mint-ink focus:not-sr-only focus:fixed focus:left-4 focus:top-4"
      >
        Skip to content
      </a>
      <Sidebar />
      <div className="flex min-h-screen min-w-0 flex-1 flex-col pb-20 lg:pb-0">
        <TopBar />
        <main id="main" ref={mainRef} tabIndex={-1} className="flex-1 px-5 py-8 outline-none md:px-10">
          <OrgSwitcher className="mb-6 max-w-sm" />
          {/* Keyed by organization: switching remounts every page, discarding all state
              and cached responses from the previous organization. */}
          <Outlet key={orgKey} />
        </main>
        <Footer />
      </div>
      <MobileNav />
    </div>
  );
}
