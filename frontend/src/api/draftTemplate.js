import { applyBookingLink } from "../lib/draft";

// Demo-only stand-in for Suri. It fills a fixed template from the chosen
// finding; it is NOT the live drafting service.
export function composeDemoDraft({ prospect, finding, bookingLink }) {
  const body = [
    `Hi ${prospect.name} team,`,
    `I took a look at your homepage on mobile. ${finding.emailObservation} ${finding.emailFix}`,
    `${finding.ownerQuestion} I'm talking with a few local owners about how new inquiries come in, and I'd value a 30-minute conversation if you're open to it.`,
    "Will",
  ].join("\n\n");

  return {
    to: "",
    subject: `A quick fix for ${prospect.name}'s mobile homepage`,
    body: bookingLink ? applyBookingLink(body, bookingLink) : body,
    findingId: finding.id,
    bookingLink: bookingLink || "",
    source: "demo-template",
    generatedAt: new Date().toISOString(),
    status: "not_sent",
  };
}
