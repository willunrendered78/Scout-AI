import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { safeStore } from "../lib/storage";

const local = safeStore("local");
const BOOKING_KEY = "scoutai.bookingLink";
const CURRENT_KEY = "scoutai.currentProspect";

const WorkspaceContext = createContext(null);

export function WorkspaceProvider({ children }) {
  const [currentId, setCurrentIdState] = useState(() => local.get(CURRENT_KEY));
  const [bookingLink, setBookingLinkState] = useState(() => local.get(BOOKING_KEY) || "");
  const [crumbs, setCrumbs] = useState([]);

  const setCurrentId = useCallback((id) => {
    setCurrentIdState(id == null ? null : String(id));
    if (id == null) local.remove(CURRENT_KEY);
    else local.set(CURRENT_KEY, String(id));
  }, []);

  const setBookingLink = useCallback((url) => {
    setBookingLinkState(url);
    if (url) local.set(BOOKING_KEY, url);
    else local.remove(BOOKING_KEY);
  }, []);

  const value = useMemo(
    () => ({ currentId, setCurrentId, bookingLink, setBookingLink, crumbs, setCrumbs }),
    [currentId, setCurrentId, bookingLink, setBookingLink, crumbs],
  );
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export const useWorkspace = () => {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used inside <WorkspaceProvider>");
  return ctx;
};

// Pages describe their breadcrumb; the shell renders it in the top bar.
export function usePageMeta({ title, crumbs }) {
  const { setCrumbs } = useWorkspace();
  const key = JSON.stringify(crumbs);
  useEffect(() => {
    setCrumbs(crumbs);
    return () => setCrumbs([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, setCrumbs]);
  useEffect(() => {
    document.title = title ? `${title} · ScoutAI` : "ScoutAI";
  }, [title]);
}
