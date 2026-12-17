import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { api } from "../api";
import { Badge, Button, Card, ErrorState, Field, Label, LoadingBlock, Spinner, StatusLine, buttonClass, inputClass } from "../components/ui";
import { IconRefresh } from "../components/icons";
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

export default function LiveProspectAudit() {
  const { id } = useParams();
  const { setCurrentId } = useWorkspace();
  const { status, data, error, reload } = useResource(async () => {
    const prospect = await api.getProspect(id);
    const saved = await api.getAudit(id); // GET only; never runs an audit on load
    return { prospect, saved };
  }, [id]);
  const prospect = data?.prospect;

  usePageMeta({
    title: prospect ? `${prospect.name} audit` : "Prospect Audit",
    crumbs: [{ label: "Scout Patrol", to: "/patrol" }, { label: prospect?.name ?? "Prospect" }],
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
  const [links, setLinks] = useState({}); // id -> booking link input
  const [notes, setNotes] = useState({}); // id -> { text, tone } for booking/copy feedback
  const inFlight = useRef(new Set());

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
      patch(setDrafts, pid, { findingId: d.findingId, subject: d.subject, body: d.body });
      patch(setNotes, pid, null);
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

      <div className="mt-8 max-w-3xl space-y-6">
        <Card className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-2xl font-bold tracking-tight">Mobile website audit</h2>
            {running ? <Badge tone="amber">Running…</Badge> : audit ? <Badge tone="mint">{audits[pid] ? "Result received" : "Saved finding"}</Badge> : <Badge>No audit yet</Badge>}
          </div>
          <p className="mt-2 text-sm text-soft">
            {hasSite ? prospect.websiteUrl : <span id="no-site-hint">No website on file. Add a website URL to this prospect before auditing.</span>}
          </p>

          <div className="mt-5 space-y-5" aria-live="polite">
            {auditErr[pid] ? (
              <ErrorState
                title={auditErr[pid].code === "unauthorized" ? "Your session expired" : "The audit didn't complete"}
                error={auditErr[pid]}
                onRetry={auditErr[pid].code === "provider" || auditErr[pid].code === "network" ? auditWebsite : undefined}
              />
            ) : null}
            {audit ? (
              <div className="rounded-xl border border-line bg-inset p-5">
                {typeof audit.score === "number" ? <p className="text-4xl font-extrabold">{audit.score}/100</p> : null}
                {typeof audit.score === "number" ? <p className="mt-1 text-sm text-soft">Mobile Lighthouse lab result</p> : null}
                <dl className="mt-4 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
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

        {audit ? (
          <Card className="p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-2xl font-bold tracking-tight">Outreach draft</h2>
              <Badge tone="amber">Not sent</Badge>
            </div>
            <p className="mt-2 text-sm text-soft">Built from the audit finding above using the template provider. It is not live Claude output, and nothing is sent.</p>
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
                      value={links[pid] ?? ""}
                      onChange={(e) => patch(setLinks, pid, e.target.value)}
                    />
                    <Button onClick={insertBookingLink}>Insert booking link</Button>
                  </div>
                </Field>
                <StatusLine tone={notes[pid]?.tone ?? "muted"}>{notes[pid]?.text ?? ""}</StatusLine>
                <Button onClick={copyDraft} disabled={!draft.subject.trim() && !draft.body.trim()}>
                  Copy draft
                </Button>
                <StatusLine tone="muted">Edits stay in this page. The prospect hasn&apos;t been marked contacted.</StatusLine>
              </div>
            ) : null}
            <Button className="mt-5" variant={draft ? "secondary" : "primary"} onClick={generateDraft} disabled={drafting}>
              {drafting ? <Spinner /> : null} {drafting ? "Generating…" : draft ? "Generate a new draft" : "Generate draft"}
            </Button>
            {draft ? <Label className="ml-3">Replaces your edits</Label> : null}
          </Card>
        ) : null}
      </div>
    </div>
  );
}
