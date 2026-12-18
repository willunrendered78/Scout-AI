import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import { bookingPrefs } from "../api/bookingPrefs";
import { Badge, Button, Card, EmptyState, ErrorState, Field, Label, LoadingBlock, Spinner, StatusLine, buttonClass, inputClass } from "../components/ui";
import { IconRefresh } from "../components/icons";
import ProgressSteps from "../components/ProgressSteps";
import ScoreRing from "../components/ScoreRing";
import SuriAvatar from "../components/SuriAvatar";
import { copyText } from "../lib/clipboard";
import { emailText } from "../lib/draft";
import { formatDate } from "../lib/format";
import { useResource } from "../lib/useResource";
import { usePageMeta, useWorkspace } from "../state/Workspace";

// Live-mode Prospect Audit. Per-prospect state is keyed by prospect id so a slow response
// can never land on a different prospect, and a failed re-run never clears an earlier result.
const BOOKING_LINE = (url) => `If it\u2019s easier, you can book a 30-minute call here: ${url}`;

function parseHttps(value) {
  try {
    const u = new URL(String(value).trim());
    return u.protocol === "https:" && u.hostname ? u : null;
  } catch {
    return null;
  }
}

// Source label for a draft. Only an explicit provider "claude" (without a fallback flag) is called Claude.
function draftSource(d) {
  if (!d) return "No draft yet. Nothing is sent.";
  if (d.fallback === true) return "Claude unavailable. Used a template.";
  if (d.provider === "claude") return "Drafted with Claude";
  if (d.provider === "template") return "Template draft";
  return "Draft source not reported";
}

// New-draft insertion: one paragraph above the sign-off when there is one, else at the end. Never twice.
export function withBookingLine(body, href, raw) {
  if (body.includes(href) || (raw && body.includes(raw))) return body;
  const parts = body.replace(/\s+$/, "").split("\n\n");
  const line = BOOKING_LINE(href);
  if (parts.length < 3) return `${parts.join("\n\n")}\n\n${line}`;
  parts.splice(parts.length - 1, 0, line);
  return parts.join("\n\n");
}

// "Based on this finding": the real saved observation (and when it was checked, if the API says).
function FindingCard({ audit, fresh, className }) {
  return (
    <aside aria-labelledby="finding-card-title" className={`rounded-2xl border border-mint/40 bg-mint-dim/30 p-5 ${className ?? ""}`}>
      <p id="finding-card-title" className="font-mono text-xs uppercase tracking-[0.16em] text-mint">
        Based on this finding
      </p>
      <p className="mt-3 text-[16px] font-semibold leading-snug">{audit.observation}</p>
      <p className="mt-3 text-xs text-muted">
        {fresh ? "From the audit you just ran." : "Saved finding."}
        {audit.checkedAt ? (
          <>
            {" "}Checked <time dateTime={audit.checkedAt}>{formatDate(audit.checkedAt)}</time>.
          </>
        ) : null}
      </p>
    </aside>
  );
}

export default function LiveProspectAudit({ view = "audit" }) {
  const outreach = view === "outreach";
  const { id } = useParams();
  const { setCurrentId } = useWorkspace();
  const { status, data, error, reload } = useResource(async () => {
    const prospect = await api.getProspect(id);
    const saved = await api.getAudit(id); // GET only; never runs an audit on load
    return { prospect, saved };
  }, [id]);
  const prospect = data?.prospect;

  usePageMeta({
    title: outreach ? (prospect ? `${prospect.name} outreach` : "Suri Outreach") : prospect ? `${prospect.name} audit` : "Prospect Audit",
    crumbs: outreach
      ? [{ label: "Scout Patrol", to: "/patrol" }, { label: prospect?.name ?? "Prospect", to: `/audit/${id}` }, { label: "Outreach" }]
      : [{ label: "Scout Patrol", to: "/patrol" }, { label: prospect?.name ?? "Prospect" }],
  });
  useEffect(() => {
    if (id) setCurrentId(id);
  }, [id, setCurrentId]);

  const [audits, setAudits] = useState({}); // id -> audit run in this session (overrides the saved one)
  const [drafts, setDrafts] = useState({}); // id -> { findingId, subject, body } (editable)
  const [auditBusy, setAuditBusy] = useState({});
  const [draftBusy, setDraftBusy] = useState({});
  const [auditErr, setAuditErr] = useState({});
  const [draftErr, setDraftErr] = useState({});
  const [links, setLinks] = useState({}); // id -> booking link input (falls back to the session default)
  const [useDefault, setUseDefault] = useState(() => bookingPrefs.get().enabled);
  const [notes, setNotes] = useState({}); // id -> { text, tone } for booking/copy feedback
  const inFlight = useRef(new Set());
  // Suri's blink (outreach view): one double blink on entry, one single blink per successful draft.
  const [blink, setBlink] = useState({ kind: "double", n: 1 });

  const patch = (setter, key, value) => setter((m) => ({ ...m, [key]: value }));

  async function auditWebsite() {
    const pid = String(id);
    if (inFlight.current.has(`a${pid}`)) return;
    inFlight.current.add(`a${pid}`);
    patch(setAuditBusy, pid, true);
    patch(setAuditErr, pid, null);
    try {
      const res = await api.auditWebsite(pid);
      patch(setAudits, pid, res);
      setDrafts((m) => (m[pid] && m[pid].findingId !== res.findingId ? { ...m, [pid]: null } : m)); // old draft belongs to an older finding
      patch(setDraftErr, pid, null);
    } catch (err) {
      patch(setAuditErr, pid, err); // keep any earlier result
    } finally {
      inFlight.current.delete(`a${pid}`);
      patch(setAuditBusy, pid, false);
    }
  }

  function insertBookingLink() {
    const pid = String(id);
    const raw = (links[pid] ?? "").trim();
    const url = parseHttps(raw);
    if (!url) return patch(setNotes, pid, { text: "Enter a full link starting with https://", tone: "error" });
    const d = drafts[pid];
    if (!d) return;
    if (d.body.includes(raw) || d.body.includes(url.href)) return patch(setNotes, pid, { text: "That booking link is already in the message.", tone: "muted" });
    const body = `${d.body.replace(/\s+$/, "")}\n\n${BOOKING_LINE(url.href)}`;
    patch(setDrafts, pid, { ...d, body });
    patch(setNotes, pid, { text: "Booking link added to the end of the message.", tone: "ok" });
  }

  async function copyDraft() {
    const pid = String(id);
    const d = drafts[pid];
    if (!d) return;
    const ok = await copyText(emailText(d));
    patch(setNotes, pid, ok ? { text: "Copied subject and message. Nothing was sent.", tone: "ok" } : { text: "Couldn't copy automatically. Select the text and copy it manually.", tone: "error" });
  }

  async function generateDraft() {
    const pid = String(id);
    const audit = audits[pid] ?? data?.saved;
    if (!audit || inFlight.current.has(`d${pid}`)) return;
    inFlight.current.add(`d${pid}`);
    patch(setDraftBusy, pid, true);
    patch(setDraftErr, pid, null);
    try {
      const d = await api.createDraft(pid, audit.findingId);
      let body = d.body;
      let note = null;
      if (useDefault) {
        const raw = (links[pid] ?? bookingPrefs.get().link).trim();
        const url = parseHttps(raw);
        if (!url) note = { text: "Booking link not added: enter a full link starting with https://", tone: "error" };
        else if (body.includes(raw) || body.includes(url.href)) note = { text: "That booking link is already in the message.", tone: "muted" };
        else {
          body = withBookingLine(body, url.href, raw);
          note = { text: "Booking link added to the new draft.", tone: "ok" };
        }
      }
      patch(setDrafts, pid, { findingId: d.findingId, subject: d.subject, body, provider: d.provider, fallback: d.fallback });
      patch(setNotes, pid, note);
      setBlink((b) => ({ kind: "single", n: b.n + 1 }));
    } catch (err) {
      patch(setDraftErr, pid, err);
    } finally {
      inFlight.current.delete(`d${pid}`);
      patch(setDraftBusy, pid, false);
    }
  }

  if (status === "loading") return <LoadingBlock label="Loading prospect…" rows={4} />;
  if (status === "error") {
    return (
      <div className="max-w-xl space-y-4">
        <ErrorState title="Couldn't load this prospect" error={error} onRetry={reload} />
        <Link to="/patrol" className={buttonClass("secondary")}>
          Back to Scout Patrol
        </Link>
      </div>
    );
  }

  const pid = String(id);
  const audit = audits[pid] ?? data.saved; // fresh run, else the saved finding (null = none yet)
  const draft = drafts[pid];
  const running = Boolean(auditBusy[pid]);
  const drafting = Boolean(draftBusy[pid]);
  const hasSite = Boolean(prospect.websiteUrl);
  const setDraftField = (key) => (e) => setDrafts((m) => ({ ...m, [pid]: { ...m[pid], [key]: e.target.value } }));
  const fresh = Boolean(audits[pid]);
  const steps = [
    { label: "Discover", state: "done" }, // the prospect is saved and loaded
    { label: "Audit", state: audit ? "done" : "current" },
    { label: "Draft", state: draft ? "done" : audit ? "current" : "todo" },
  ];

  const bookingToggle = (
    <label className="flex items-center gap-2 text-sm text-soft">
      <input
        type="checkbox"
        checked={useDefault}
        onChange={(e) => {
          setUseDefault(e.target.checked);
          bookingPrefs.set({ enabled: e.target.checked });
        }}
      />
      Include my booking link in new drafts
    </label>
  );

  const draftSection = audit ? (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)]">
      {outreach ? (
        <div className="space-y-4 lg:order-2">
          <div className="flex items-center gap-3.5">
            <SuriAvatar size={56} reactive tilted={drafting} blink={blink.kind} blinkKey={blink.n} />
            <div>
              <p className="text-xl font-bold">Suri</p>
              <p className="text-sm text-muted" role="status">
                {drafting ? "Reading the evidence and drafting…" : "Drafted from the saved audit"}
              </p>
            </div>
          </div>
          <FindingCard audit={audit} fresh={fresh} />
        </div>
      ) : (
        <FindingCard audit={audit} fresh={fresh} className="lg:order-2" />
      )}
      <Card className="p-6 lg:order-1">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-2xl font-bold tracking-tight">Outreach draft</h2>
          <Badge tone="amber">Not sent</Badge>
        </div>
        <p className="mt-2 text-sm text-soft">
          <span data-testid="draft-source">{draftSource(draft)}</span>
          {draft ? " Nothing is sent." : null}
        </p>
        {draftErr[pid] ? <ErrorState className="mt-4" title="The draft couldn't be generated" error={draftErr[pid]} /> : null}
        {draft ? (
          <div className="mt-5 space-y-5">
            <Field label="Subject" htmlFor="live-draft-subject">
              <input id="live-draft-subject" className={inputClass} value={draft.subject} onChange={setDraftField("subject")} />
            </Field>
            <Field label="Message" htmlFor="live-draft-body">
              <textarea id="live-draft-body" rows={12} className={`${inputClass} resize-y leading-relaxed`} value={draft.body} onChange={setDraftField("body")} />
            </Field>
            <Field label="Booking link (optional)" htmlFor="live-booking-link" hint="Added only when you click Insert booking link.">
              <div className="flex flex-wrap gap-2">
                <input
                  id="live-booking-link"
                  type="url"
                  inputMode="url"
                  placeholder="https://"
                  className={`${inputClass} min-w-0 flex-1`}
                  value={links[pid] ?? bookingPrefs.get().link}
                  onChange={(e) => {
                    patch(setLinks, pid, e.target.value);
                    bookingPrefs.set({ link: e.target.value });
                  }}
                />
                <Button onClick={insertBookingLink}>Insert booking link</Button>
              </div>
            </Field>
            {bookingToggle}
            <StatusLine tone={notes[pid]?.tone ?? "muted"}>{notes[pid]?.text ?? ""}</StatusLine>
            <Button onClick={copyDraft} disabled={!draft.subject.trim() && !draft.body.trim()}>
              Copy draft
            </Button>
            <StatusLine tone="muted">Edits stay in this page. The prospect hasn&apos;t been marked contacted.</StatusLine>
          </div>
        ) : null}
        {!draft ? (
          <div className="mt-5 space-y-3">
            <Field label="Booking link (optional)" htmlFor="live-booking-link" hint="Used only if you turn on the option below.">
              <input
                id="live-booking-link"
                type="url"
                inputMode="url"
                placeholder="https://"
                className={`${inputClass} min-w-0`}
                value={links[pid] ?? bookingPrefs.get().link}
                onChange={(e) => {
                  patch(setLinks, pid, e.target.value);
                  bookingPrefs.set({ link: e.target.value });
                }}
              />
            </Field>
            {bookingToggle}
          </div>
        ) : null}
        <Button className="mt-5" variant={draft ? "secondary" : "primary"} onClick={generateDraft} disabled={drafting}>
          {drafting ? <Spinner /> : null} {drafting ? "Generating…" : draft ? "Generate a new draft" : "Generate draft"}
        </Button>
        {draft ? <Label className="ml-3">Replaces your edits</Label> : null}
      </Card>
    </div>
  ) : null;

  if (outreach) {
    return (
      <div>
        <h1 className="text-4xl font-extrabold tracking-tight md:text-5xl">Review outreach</h1>
        <p className="mt-3 text-[17px] text-soft">
          {prospect.name} · {prospect.city}. Edit the draft before using it. ScoutAI does not send email.
        </p>
        <ProgressSteps steps={steps} className="mt-5" />
        <div className="mt-8 max-w-5xl">
          {audit ? (
            draftSection
          ) : (
            <div className="max-w-2xl">
              <EmptyState
                title="Audit this website first"
                action={
                  <Link to={`/audit/${pid}`} className={buttonClass("primary")}>
                    Go to {prospect.name} audit
                  </Link>
                }
              >
                Suri drafts from a saved audit finding. There isn&apos;t one for this prospect yet.
              </EmptyState>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-4xl font-extrabold tracking-tight md:text-5xl">{prospect.name}</h1>
          <p className="mt-3 text-[17px] text-soft">{prospect.city}</p>
        </div>
        <Button variant="primary" onClick={auditWebsite} disabled={running || !hasSite} aria-describedby={!hasSite ? "no-site-hint" : undefined}>
          {running ? <Spinner /> : <IconRefresh width={18} height={18} />} {running ? "Auditing…" : "Audit website"}
        </Button>
      </div>
      <ProgressSteps steps={running ? steps.map((x) => (x.label === "Audit" ? { ...x, state: "current" } : x)) : steps} className="mt-5" />

      <div className="mt-8 max-w-5xl space-y-6">
        <Card className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-2xl font-bold tracking-tight">Mobile website audit</h2>
            {running ? <Badge tone="amber">Running…</Badge> : audit ? <Badge tone="mint">{fresh ? "Result received" : "Saved finding"}</Badge> : <Badge>No audit yet</Badge>}
          </div>
          <p className="mt-2 text-sm text-soft">
            {hasSite ? prospect.websiteUrl : <span id="no-site-hint">No website on file. Add a website URL to this prospect before auditing.</span>}
          </p>

          <div className="mt-5 space-y-5" aria-live="polite">
            {running ? (
              <div role="status" className="flex items-center gap-5 rounded-xl border border-line bg-inset p-5">
                <div className="skeleton h-[88px] w-[88px] shrink-0 !rounded-full" aria-hidden="true" />
                <div className="min-w-0 flex-1 space-y-2">
                  <p className="font-semibold">Auditing {prospect.websiteUrl}…</p>
                  <p className="text-sm text-soft">Running a mobile Lighthouse test. This can take up to a minute; you can keep this page open.</p>
                </div>
              </div>
            ) : null}
            {auditErr[pid] ? (
              <ErrorState
                title={auditErr[pid].code === "unauthorized" ? "Your session expired" : "The audit didn't complete"}
                error={auditErr[pid]}
                onRetry={auditErr[pid].code === "provider" || auditErr[pid].code === "network" ? auditWebsite : undefined}
              />
            ) : null}
            {audit ? (
              <div className={`rounded-xl border border-line bg-inset p-5 ${running ? "opacity-50" : ""}`}>
                {typeof audit.score === "number" ? (
                  <div className="flex items-center gap-5">
                    <ScoreRing key={audit.findingId} score={audit.score} size={88} animate label="Mobile performance score" />
                    <div>
                      <p className="text-4xl font-extrabold">{audit.score}/100</p>
                      <p className="mt-1 text-sm text-soft">Mobile Lighthouse lab result</p>
                    </div>
                  </div>
                ) : null}
                <dl className={`${typeof audit.score === "number" ? "mt-5" : ""} grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]`}>
                  {audit.lcp ? (
                    <>
                      <dt className="text-muted">Largest Contentful Paint</dt>
                      <dd>{audit.lcp}</dd>
                    </>
                  ) : null}
                  <dt className="text-muted">Observation</dt>
                  <dd>{audit.observation}</dd>
                  {audit.checkedAt ? (
                    <>
                      <dt className="text-muted">Checked</dt>
                      <dd>
                        <time dateTime={audit.checkedAt}>{formatDate(audit.checkedAt)}</time>
                      </dd>
                    </>
                  ) : null}
                </dl>
                {auditErr[pid] ? <p className="mt-3 text-xs text-muted">Showing your earlier successful result.</p> : null}
              </div>
            ) : null}
            {!audit && !running && !auditErr[pid] ? <p className="text-sm text-soft">No saved finding yet.</p> : null}
          </div>
        </Card>

        {draftSection}
      </div>
    </div>
  );
}
