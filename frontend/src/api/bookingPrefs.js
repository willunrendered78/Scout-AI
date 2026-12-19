import { authStore } from "./authStore";

// Session-only booking-link preference. In memory, never persisted; cleared whenever the session is no longer signed in.
let prefs = { link: "", enabled: false };

export const bookingPrefs = {
  get: () => prefs,
  set(patch) {
    if (authStore.isSignedIn()) prefs = { ...prefs, ...patch };
  },
  clear() {
    prefs = { link: "", enabled: false };
  },
};

authStore.subscribe(() => {
  if (!authStore.isSignedIn()) bookingPrefs.clear();
});
