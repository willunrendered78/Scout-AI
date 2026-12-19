// In-memory session STATE only: "checking" | "signedIn" | "signedOut".
// The JWTs live in HttpOnly cookies that JavaScript can't (and must never) read,
// log or store. Nothing here is written to localStorage/sessionStorage.
let state = "checking";
const listeners = new Set();

function set(next) {
  if (state === next) return;
  state = next;
  listeners.forEach((l) => l());
}

export const authStore = {
  getState: () => state,
  isSignedIn: () => state === "signedIn",
  setSignedIn: () => set("signedIn"),
  setSignedOut: () => set("signedOut"),
  setChecking: () => set("checking"),
  clear: () => set("signedOut"),
  subscribe(l) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
