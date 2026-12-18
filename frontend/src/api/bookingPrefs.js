import { authStore } from "./authStore";

// Session-only booking-link preference. In memory, never persisted; cleared when the token goes away.
let prefs = { link: "", enabled: false };

export const bookingPrefs = {
  get: () => prefs,
  set(patch) {
    if (authStore.getToken()) prefs = { ...prefs, ...patch };
  },
  clear() {
    prefs = { link: "", enabled: false };
  },
};

authStore.subscribe(() => {
  if (!authStore.getToken()) bookingPrefs.clear();
});
