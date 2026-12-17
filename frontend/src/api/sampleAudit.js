import { hashString, hostOf } from "./model";

// Demo-only. These are FICTIONAL sample findings for fictional prospects; they
// are not measurements of any real website.
const LIBRARY = {
  slow_image: (v = 5.6) => ({
    id: "slow_image",
    title: "The homepage image loads slowly on mobile",
    shortTitle: "Slow homepage image",
    severity: "recommended",
    evidence: {
      summary: `Main image took ${v} seconds to display in the sample mobile test.`,
      metric: { label: "Main image display time", value: `${v} s` },
    },
    emailObservation: `The main image took ${v} seconds to display in my test.`,
    suggestedFix: "Compress and resize the main image.",
    emailFix: "Resizing and compressing it would be a simple place to start.",
    ownerQuestion: "When someone finds you on their phone, what do you most want them to do first?",
    whyItMayMatter:
      "Large images can make a page feel slow on a phone. Whether that affects this business's inquiries is a question to ask the owner.",
  }),
  tap_to_call: () => ({
    id: "tap_to_call",
    title: "Tap-to-call link is hard to find",
    shortTitle: "Hard-to-find call link",
    severity: "consider",
    evidence: {
      summary: "No call button was visible without scrolling in the sample mobile view.",
      metric: { label: "Call button above the fold", value: "Not found" },
    },
    emailObservation: "I couldn't find a call button without scrolling.",
    suggestedFix: "Add a visible call button near the top.",
    emailFix: "A tappable call button near the top would be a simple place to start.",
    ownerQuestion: "How do most new customers first reach you: calls, the contact form, or something else?",
    whyItMayMatter:
      "Visitors on a phone may look for a quick way to call. Whether they struggle to find it here is something to ask the owner.",
  }),
  small_text: () => ({
    id: "small_text",
    title: "Body text is small on mobile",
    shortTitle: "Small body text",
    severity: "consider",
    evidence: {
      summary: "Body text rendered at 12 px in the sample mobile view.",
      metric: { label: "Body text size", value: "12 px" },
    },
    emailObservation: "Body text rendered at 12 px in my mobile test.",
    suggestedFix: "Raise body text to at least 16 px.",
    emailFix: "Bumping the body text up a size would be a simple place to start.",
    ownerQuestion: "Have customers ever mentioned how the site looks or reads on their phones?",
    whyItMayMatter:
      "Small text can be harder to read on a phone. Whether visitors notice is a question to explore with the owner.",
  }),
  no_hours: () => ({
    id: "no_hours",
    title: "Service hours are not on the homepage",
    shortTitle: "No service hours shown",
    severity: "consider",
    evidence: {
      summary: "No service hours were found on the sample mobile homepage.",
      metric: { label: "Service hours on homepage", value: "Not found" },
    },
    emailObservation: "I didn't see service hours on the homepage.",
    suggestedFix: "Add service hours near the contact details.",
    emailFix: "Adding hours next to your phone number would be a simple place to start.",
    ownerQuestion: "How do you handle calls that come in after hours?",
    whyItMayMatter:
      "Hours help visitors decide when to call. Whether missing hours matter here is a question to ask the owner.",
  }),
};

const SEEDED = {
  1: { score: 48, picks: [["slow_image", 5.6], ["tap_to_call"]] },
  2: { score: 61, picks: [["small_text"], ["no_hours"], ["tap_to_call"]] },
  3: { score: 57, picks: [["tap_to_call"], ["slow_image", 4.1]] },
};

const KEYS = Object.keys(LIBRARY);

export function buildSampleAudit(prospect, { ranAt = new Date().toISOString() } = {}) {
  const seeded = SEEDED[prospect.id];
  const h = hashString(`${prospect.id}:${prospect.name}`);
  const picks =
    seeded?.picks ??
    [0, 1].map((i) => [KEYS[(h + i * 3) % KEYS.length]]).filter(([k], i, arr) => arr.findIndex(([x]) => x === k) === i);
  const score = seeded?.score ?? 40 + (h % 45);

  const sourceUrl = new URL(prospect.websiteUrl).origin + "/";
  const testedAt = ranAt;
  const findings = picks.map(([key, arg], i) => {
    const f = LIBRARY[key](arg);
    return {
      ...f,
      severity: i === 0 ? "recommended" : "consider",
      evidence: {
        ...f.evidence,
        sourceUrl,
        testedAt,
        method: "Sample mobile test (demo data)",
      },
    };
  });

  return {
    id: `audit-${prospect.id}`,
    prospectId: prospect.id,
    status: "saved",
    device: "mobile",
    ranAt,
    sourceUrl,
    host: hostOf(sourceUrl),
    score,
    scoreSummary: findings[0]?.evidence.summary ?? "No issues found in the sample test.",
    findings,
    chosenFindingId: null,
    isSample: true,
  };
}
