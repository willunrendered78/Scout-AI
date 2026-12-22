import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { api, isDemo } from "./api";
import { useWorkspace } from "./state/Workspace";
import LiveProspectAudit from "./pages/LiveProspectAudit";
import { authStore } from "./api/authStore";
import SignIn from "./pages/SignIn";
import Shell from "./components/Shell";
import ProspectAudit from "./pages/ProspectAudit";
import ScoutPatrol from "./pages/ScoutPatrol";
import SuriOutreach from "./pages/SuriOutreach";
import { EmptyState, ErrorState, Spinner, buttonClass } from "./components/ui";
import { Link } from "react-router-dom";
import { AgencyToolGuard, HomeRedirect, OrgGate } from "./components/OrgAccess";
import { OrganizationProvider } from "./state/Organization";
import AgencyOverview from "./pages/agency/AgencyOverview";
import AgencyProspects from "./pages/agency/AgencyProspects";
import AgencyProspectDetail from "./pages/agency/AgencyProspectDetail";
import AgencyPipeline from "./pages/agency/AgencyPipeline";
import AgencyClients from "./pages/agency/AgencyClients";
import AgencyClientDetail from "./pages/agency/AgencyClientDetail";
import ClientHome from "./pages/client/ClientHome";

const agency = (element, minRole = "viewer") => (
  <OrgGate kind="agency" minRole={minRole}>
    {element}
  </OrgGate>
);
const tool = (element) => <AgencyToolGuard>{element}</AgencyToolGuard>;

function ChooseProspect({ what }) {
  const live = !isDemo;
  return (
    <div className="max-w-2xl">
      <h1 className="text-4xl font-extrabold tracking-tight md:text-5xl">{what}</h1>
      <div className="mt-8">
        <EmptyState
          title="Choose a prospect first"
          action={
            <Link to="/patrol" className={buttonClass("primary")}>
              Go to Scout Patrol
            </Link>
          }
        >
          {live && what === "Suri Outreach"
            ? "Suri drafts from a saved audit. Open or add a prospect in Scout Patrol, audit its website, then come back here."
            : "Open a saved prospect from Scout Patrol to continue."}
        </EmptyState>
      </div>
    </div>
  );
}

function CheckingSession({ error, onRetry }) {
  return (
    <main className="flex min-h-screen items-center justify-center px-5 py-10">
      <div className="w-full max-w-md">
        {error ? (
          <ErrorState title="Couldn't check your session" error={error} onRetry={onRetry} />
        ) : (
          <p role="status" className="flex items-center justify-center gap-3 text-soft">
            <Spinner /> Checking your session…
          </p>
        )}
      </div>
    </main>
  );
}

export default function App() {
  const session = useSyncExternalStore(authStore.subscribe, authStore.getState);
  const { setCurrentId, setBookingLink } = useWorkspace();
  const [checkError, setCheckError] = useState(null);

  const check = useCallback(() => {
    setCheckError(null);
    api.restoreSession().catch((e) => setCheckError(e));
  }, []);

  useEffect(() => {
    if (!isDemo && authStore.getState() === "checking") check();
  }, [check]);

  // Whenever the session ends, drop the selected prospect and booking preference so the next account never sees them.
  useEffect(() => {
    if (!isDemo && session === "signedOut") {
      setCurrentId(null);
      setBookingLink("");
    }
  }, [session, setCurrentId, setBookingLink]);

  if (!isDemo && session === "checking") return <CheckingSession error={checkError} onRetry={check} />;
  if (!isDemo && session === "signedOut") return <SignIn />;
  return (
    <OrganizationProvider>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<HomeRedirect />} />
          {/* Agency workspace (F0) */}
          <Route path="/agency" element={agency(<AgencyOverview />, "staff")} />
          <Route path="/agency/prospects" element={agency(<AgencyProspects />)} />
          <Route path="/agency/prospects/:id" element={agency(<AgencyProspectDetail />)} />
          <Route path="/agency/pipeline" element={agency(<AgencyPipeline />)} />
          <Route path="/agency/clients" element={agency(<AgencyClients />, "staff")} />
          <Route path="/agency/clients/:clientId" element={agency(<AgencyClientDetail />, "staff")} />
          {/* Client workspace foundation (F0) */}
          <Route path="/client" element={<OrgGate kind="client"><ClientHome /></OrgGate>} />
          {/* Original Scout tools: unchanged, legacy owner-scoped API */}
          <Route path="/patrol" element={tool(<ScoutPatrol />)} />
          <Route path="/audit" element={tool(<ChooseProspect what="Prospect Audit" />)} />
          <Route path="/audit/:id" element={tool(<ProspectAudit />)} />
          <Route path="/outreach" element={tool(<ChooseProspect what="Suri Outreach" />)} />
          <Route path="/outreach/:id" element={tool(isDemo ? <SuriOutreach /> : <LiveProspectAudit view="outreach" />)} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </OrganizationProvider>
  );
}
