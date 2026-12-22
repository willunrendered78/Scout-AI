import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { api, isDemo } from "../api";
import { authStore } from "../api/authStore";
import { safeStore } from "../lib/storage";
import { useWorkspace } from "./Workspace";

// Organization context (F0).
//
// * Loads the signed-in user and their ACTIVE memberships from GET /api/me/.
// * Tracks the current organization. The choice is remembered per user (only the id,
//   never any organization data).
// * Switching organizations bumps `orgKey`; the shell remounts every page with that key,
//   which discards all component state and cached responses from the previous
//   organization, and the selected prospect is cleared.
// * The server is the authority: every request is checked against the membership, so a
//   role shown here only decides what the UI offers, never what is allowed.

const local = safeStore("local");
const storageKey = (userId) => `scoutai.currentOrg.${userId}`;

export const ROLE_RANK = { viewer: 10, staff: 20, admin: 30, owner: 40 };
export const hasRole = (membership, minimum) => (ROLE_RANK[membership?.role] ?? 0) >= ROLE_RANK[minimum];

const OrganizationContext = createContext(null);

function pickDefault(memberships, storedId) {
  const stored = memberships.find((m) => String(m.organization.id) === String(storedId));
  if (stored) return stored.organization.id;
  const agency = memberships.find((m) => m.organization.kind === "agency");
  return (agency ?? memberships[0])?.organization.id ?? null;
}

export function OrganizationProvider({ children }) {
  const session = useSyncExternalStore(authStore.subscribe, authStore.getState);
  const active = isDemo || session === "signedIn";
  const { setCurrentId } = useWorkspace();
  const [state, setState] = useState({ status: "idle", me: null, error: null });
  const [currentOrgId, setCurrentOrgId] = useState(null);
  const loadToken = useRef(0);

  const load = useCallback(async () => {
    const token = ++loadToken.current;
    setState({ status: "loading", me: null, error: null });
    try {
      const me = await api.getMe();
      if (token !== loadToken.current) return;
      const memberships = Array.isArray(me?.memberships) ? me.memberships : [];
      setCurrentOrgId(pickDefault(memberships, local.get(storageKey(me.id))));
      setState({ status: "ready", me: { ...me, memberships }, error: null });
    } catch (error) {
      if (token !== loadToken.current) return;
      setState({ status: "error", me: null, error });
    }
  }, []);

  // Load on sign-in; forget everything on sign-out so the next account starts clean.
  useEffect(() => {
    if (active) {
      load();
    } else {
      loadToken.current++;
      setState({ status: "idle", me: null, error: null });
      setCurrentOrgId(null);
    }
  }, [active, load]);

  const selectOrganization = useCallback(
    (orgId) => {
      if (String(orgId) === String(currentOrgId)) return;
      setCurrentId(null); // the selected prospect belongs to the previous organization
      setCurrentOrgId(orgId);
      if (state.me) local.set(storageKey(state.me.id), String(orgId));
    },
    [currentOrgId, setCurrentId, state.me],
  );

  const value = useMemo(() => {
    const memberships = state.me?.memberships ?? [];
    const membership = memberships.find((m) => String(m.organization.id) === String(currentOrgId)) ?? null;
    return {
      status: state.status,
      error: state.error,
      me: state.me,
      memberships,
      membership,
      organization: membership?.organization ?? null,
      orgKey: membership ? `${state.me.id}:${membership.organization.id}` : "none",
      isAgency: membership?.organization.kind === "agency",
      isClient: membership?.organization.kind === "client",
      can: (minimumRole) => hasRole(membership, minimumRole),
      selectOrganization,
      reload: load,
    };
  }, [state, currentOrgId, selectOrganization, load]);

  return <OrganizationContext.Provider value={value}>{children}</OrganizationContext.Provider>;
}

export function useOrganization() {
  const ctx = useContext(OrganizationContext);
  if (!ctx) throw new Error("useOrganization must be used inside <OrganizationProvider>");
  return ctx;
}

// For components rendered outside the provider in isolated tests (e.g. ScoutPatrol).
export function useOptionalOrganization() {
  return useContext(OrganizationContext);
}
