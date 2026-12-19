import { authStore } from "../api/authStore";

export const setCsrfCookie = (v = "csrf-test") => {
  document.cookie = `csrftoken=${v}; path=/`;
};
export const clearCookies = () => {
  document.cookie = "csrftoken=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT";
};
// Pretend a cookie session is established (the real JWTs are HttpOnly and never visible to JS).
export function signInForTest() {
  setCsrfCookie();
  authStore.setSignedIn();
}
