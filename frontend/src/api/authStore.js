// In-memory session token. Deliberately NOT written to localStorage/sessionStorage
// (a refresh signs you out for now). Never log this value.
let token = null;
const listeners = new Set();

export const authStore = {
  getToken: () => token,
  setToken(next) {
    token = next || null;
    listeners.forEach((l) => l());
  },
  clear() {
    token = null;
    listeners.forEach((l) => l());
  },
  subscribe(l) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};
