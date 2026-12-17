import { isHttpUrl } from "../api/model";

export const BOOKING_PREFIX = "If it's easier, you can pick a time here: ";

export const wordCount = (text) => (text.trim() ? text.trim().split(/\s+/).length : 0);

export function hasBookingLink(body, url) {
  return Boolean(url) && body.includes(url);
}

// Insert the link as its own paragraph, just above the sign-off.
export function applyBookingLink(body, url) {
  if (!isHttpUrl(url) || hasBookingLink(body, url)) return body;
  const parts = body.replace(/\s+$/, "").split("\n\n");
  const line = `${BOOKING_PREFIX}${url}`;
  if (parts.length < 2) return `${parts.join("\n\n")}\n\n${line}`;
  parts.splice(parts.length - 1, 0, line);
  return parts.join("\n\n");
}

export function removeBookingLink(body, url) {
  if (!url) return body;
  return body
    .split("\n\n")
    .filter((p) => !p.includes(url))
    .join("\n\n");
}

export const emailText = ({ subject, body }) => `Subject: ${subject}\n\n${body}`;
