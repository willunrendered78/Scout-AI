import { useSyncExternalStore } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { isDemo } from "./api";
import LiveProspectAudit from "./pages/LiveProspectAudit";
import { authStore } from "./api/authStore";
import SignIn from "./pages/SignIn";
import Shell from "./components/Shell";
import ProspectAudit from "./pages/ProspectAudit";
import ScoutPatrol from "./pages/ScoutPatrol";
import SuriOutreach from "./pages/SuriOutreach";
import { EmptyState, buttonClass } from "./components/ui";
import { Link } from "react-router-dom";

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

export default function App() {
  const token = useSyncExternalStore(authStore.subscribe, authStore.getToken);
  if (!isDemo && !token) return <SignIn />;
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Navigate to="/patrol" replace />} />
        <Route path="/patrol" element={<ScoutPatrol />} />
        <Route path="/audit" element={<ChooseProspect what="Prospect Audit" />} />
        <Route path="/audit/:id" element={<ProspectAudit />} />
        <Route path="/outreach" element={<ChooseProspect what="Suri Outreach" />} />
        <Route path="/outreach/:id" element={isDemo ? <SuriOutreach /> : <LiveProspectAudit view="outreach" />} />
        <Route path="*" element={<Navigate to="/patrol" replace />} />
      </Route>
    </Routes>
  );
}
