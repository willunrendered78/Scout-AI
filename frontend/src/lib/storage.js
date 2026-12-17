// localStorage/sessionStorage can throw (blocked, quota). Never let that break the UI.
export const safeStore = (kind = "local") => {
  const area = () => (kind === "session" ? window.sessionStorage : window.localStorage);
  return {
    get(key) {
      try {
        return area().getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      try {
        area().setItem(key, value);
      } catch {
        /* ignore */
      }
    },
    remove(key) {
      try {
        area().removeItem(key);
      } catch {
        /* ignore */
      }
    },
  };
};
