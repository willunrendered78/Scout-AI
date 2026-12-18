import { useEffect, useRef, useState } from "react";
import { Link, useHref, useParams } from "react-router-dom";
import { api, isDemo } from "../api";
import { STAGES, isHttpUrl, stageLabel } from "../api/model";
import { IconCheck, IconCopy, IconExternal, IconPlus, IconRefresh } from "../components/icons";
import SuriAvatar from "../components/SuriAvatar";
import { Badge, Button, Card, EmptyState, ErrorState, Field, Label, LoadingBlock, Spinner, StatusLine, buttonClass, cx, inputClass } from "../components/ui";
import { applyBookingLink, emailText, hasBookingLink, removeBookingLink, wordCount } from "../lib/draft";
import { copyText } from "../lib/clipboard";
import { safeStore } from "../lib/storage";
import { useResource } from "../lib/useResource";
import { usePageMeta, useWorkspace } from "../state/Workspace";

const session = safeStore("session");
const bufferKey = (id) => `scoutai.draftBuffer.${id}`;
const snap = (f) => JSON.stringify({ to: f.to, subject: f.subject, body: f.body });

export default function SuriOutreach() {
  const { id } = useParams();
  const auditHref = useHref(`/audit/${id}`);
  const { setCurrentId, bookingLink, setBookingLink } = useWorkspace();

  const { status, data, error, reload, setData } = useResource(
    async () => {
      const [prospect, audit, draft] = await Promise.all([api.getProspect(id), api.getAudit(id), api.getDraft(id)]);
      return { prospect, audit, draft };
    },
    [id],
  );
  const { prospect, audit, draft } = data ?? {};
  const chosen = audit?.findings.find((f) => f.id === audit.chosenFindingId) ?? null;

  usePageMeta({
    title: prospect ? `${prospect.name} outreach` : "Suri Outreach",
    crumbs: [{ label: "Scout Patrol", to: "/patrol" }, { label: prospect?.name ?? "Prospect", to: `/audit/${id}` }, { label: "Outreach" }],
  });
  useEffect(() => {
    if (id) setCurrentId(id);
  }, [id, setCurrentId]);

  // form === null means "no draft yet". snapshot is the last saved text (null = never saved).
  const [form, setForm] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState(null);
  // Suri's blink: one double blink on entering Outreach, one single blink per successful draft.
  const [blink, setBlink] = useState({ kind: "double", n: 1 });
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState({ text: "", tone: "muted" });
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkInput, setLinkInput] = useState("");
  const [linkError, setLinkError] = useState("");
  const [stagePending, setStagePending] = useState("");
  const [stageBusy, setStageBusy] = useState(false);
  const [stageMsg, setStageMsg] = useState({ text: "", tone: "muted" });
  const loadedFor = useRef(null);

  // Initialise the editor once per prospect: restore unsaved edits, else the saved draft, else empty.
  useEffect(() => {
    if (!data || loadedFor.current === id) return;
    loadedFor.current = id;
    let buffered = null;
    try {
      buffered = JSON.parse(session.get(bufferKey(id)) || "null");
    } catch {
      /* ignore bad buffer */
    }
    const saved = data.draft ? { to: data.draft.to, subject: data.draft.subject, body: data.draft.body } : null;
    if (buffered) {
      setForm(buffered);
      setSnapshot(saved ? snap(saved) : null);
      setMsg({ text: "Restored your unsaved edits.", tone: "muted" });
    } else {
      setForm(saved);
      setSnapshot(saved ? snap(saved) : null);
    }
    setStagePending(data.prospect.stage);
  }, [data, id]);
  useEffect(() => {
    loadedFor.current = null;
    setForm(null);
    setSnapshot(null);
    setMsg({ text: "", tone: "muted" });
  }, [id]);
  useEffect(() => {
    if (prospect) setStagePending(prospect.stage);
  }, [prospect?.stage]); // eslint-disable-line react-hooks/exhaustive-deps

  const unsaved = form != null && snapshot !== snap(form);

  // Keep unsaved edits across in-app navigation, and warn before closing the tab.
  useEffect(() => {
    if (form == null) return;
    if (unsaved) session.set(bufferKey(id), JSON.stringify(form));
    else session.remove(bufferKey(id));
  }, [form, unsaved, id]);
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  const linked = form != null && hasBookingLink(form.body, bookingLink);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function generate() {
    setGenerating(true);
    setGenError(null);
    setConfirmRegen(false);
    try {
      const d = await api.generateDraft(id, { findingId: chosen.id, bookingLink: linked ? bookingLink : "" });
      setForm((f) => ({ to: f?.to ?? "", subject: d.subject, body: d.body }));
      setMsg({ text: "New draft ready to edit. Nothing has been sent.", tone: "ok" });
      setBlink((b) => ({ kind: "single", n: b.n + 1 }));
    } catch (err) {
      setGenError(err);
    } finally {
      setGenerating(false);
    }
  }

  function onGenerateClick() {
    if (form && unsaved) setConfirmRegen(true);
    else generate();
  }

  async function copy() {
    const ok = await copyText(emailText(form));
    setMsg(
      ok
        ? { text: "Copied subject and message. Nothing was sent, and the prospect's stage is unchanged.", tone: "ok" }
        : { text: "Couldn't copy automatically. Select the text and copy it manually.", tone: "error" },
    );
  }

  async function save() {
    setSaving(true);
    try {
      const saved = await api.saveDraft(id, { ...form, findingId: chosen.id, bookingLink: linked ? bookingLink : "" });
      setSnapshot(snap(form));
      setData((d) => ({ ...d, draft: saved }));
      setMsg({ text: "Draft saved. It is marked Not sent.", tone: "ok" });
    } catch (err) {
      setMsg({ text: err.message || "Couldn't save the draft.", tone: "error" });
    } finally {
      setSaving(false);
    }
  }

  function addLink(e) {
    e.preventDefault();
    const url = linkInput.trim();
    if (!isHttpUrl(url)) return setLinkError("Enter a full link starting with https://");
    setBookingLink(url);
    setForm((f) => ({ ...f, body: applyBookingLink(removeBookingLink(f.body, bookingLink), url) }));
    setLinkOpen(false);
    setLinkError("");
    setMsg({ text: "Booking link added to the message.", tone: "ok" });
  }
  function removeLink() {
    setForm((f) => ({ ...f, body: removeBookingLink(f.body, bookingLink) }));
    setMsg({ text: "Booking link removed from the message.", tone: "muted" });
  }

  // One button: apply the chosen stage, or (when unchanged) quick-mark "Draft ready".
  const savedStage = prospect?.stage;
  const stageTarget = stagePending !== savedStage ? stagePending : "draft_ready";
  const stageDisabled = stageBusy || (stagePending === savedStage && savedStage === "draft_ready");
  const stageButtonLabel =
    stagePending !== savedStage ? `Update stage to ${stageLabel(stagePending)}` : savedStage === "draft_ready" ? "Stage is Draft ready" : "Mark as draft ready";

  async function updateStage() {
    setStageBusy(true);
    setStageMsg({ text: "", tone: "muted" });
    try {
      const p = await api.updateProspect(id, { stage: stageTarget });
      setData((d) => ({ ...d, prospect: p }));
      setStagePending(p.stage);
      setStageMsg({ text: `Stage updated to ${stageLabel(p.stage)}. No email was sent.`, tone: "ok" });
    } catch (err) {
      setStageMsg({ text: err.message || "Couldn't update the stage.", tone: "error" });
    } finally {
      setStageBusy(false);
    }
  }

  if (status === "loading") return <LoadingBlock label="Loading outreach…" rows={4} />;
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

  const header = (
    <div>
      <h1 className="text-4xl font-extrabold tracking-tight md:text-5xl">Review outreach</h1>
      <p className="mt-3 text-[17px] text-soft">Edit Suri&apos;s draft before using it. ScoutAI does not send email in this flow.</p>
    </div>
  );

  if (!chosen) {
    return (
      <div>
        {header}
        <div className="mt-8 max-w-2xl">
          <EmptyState
            title="Choose a finding first"
            action={
              <Link to={`/audit/${id}`} className={buttonClass("primary")}>
                Go to {prospect.name} audit
              </Link>
            }
          >
            Suri drafts from one finding you&apos;ve reviewed on the Prospect Audit screen. Run an audit if there isn&apos;t one yet, then choose the finding to lead with.
          </EmptyState>
        </div>
      </div>
    );
  }

  const words = form ? wordCount(form.body) : 0;

  return (
    <div>
      {header}
      <div className="mt-8 grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-2xl font-bold tracking-tight">Email draft</h2>
            <Badge tone="amber" title="ScoutAI never sends email. Copying does not mark a draft as sent.">
              Not sent
            </Badge>
          </div>

          {genError ? <ErrorState className="mt-5" title="Suri couldn't draft this email" error={genError} onRetry={generate} /> : null}

          {form == null ? (
            <div className="mt-5">
              {generating ? (
                <LoadingBlock label="Suri is drafting…" rows={3} />
              ) : (
                <EmptyState
                  title="No draft yet"
                  action={
                    <Button variant="primary" onClick={generate}>
                      <IconPlus width={18} height={18} /> Generate draft with Suri
                    </Button>
                  }
                >
                  Suri will draft a short email from the finding on the right and your saved notes.
                </EmptyState>
              )}
            </div>
          ) : (
            <div className="mt-5 space-y-5">
              <Field label="To" htmlFor="draft-to">
                <input id="draft-to" type="email" className={inputClass} placeholder="Add verified recipient" value={form.to} onChange={set("to")} autoComplete="off" />
              </Field>
              <Field label="Subject" htmlFor="draft-subject">
                <input id="draft-subject" className={inputClass} value={form.subject} onChange={set("subject")} />
              </Field>
              <Field label="Message" htmlFor="draft-body">
                <textarea id="draft-body" rows={14} className={cx(inputClass, "resize-y leading-relaxed")} value={form.body} onChange={set("body")} />
              </Field>
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted">
                <span>{words} words</span>
                <span>{unsaved ? "Unsaved changes" : "All changes saved"}</span>
              </div>
              {isDemo ? <p className="text-xs text-muted">Demo draft: built from a local template, not the live Suri service.</p> : null}

              {confirmRegen ? (
                <div role="alert" className="flex flex-wrap items-center gap-3 rounded-xl border border-amber/40 bg-amber-wash p-4 text-sm">
                  <span className="flex-1">Replace your edits with a fresh draft?</span>
                  <Button className="min-h-10" onClick={generate}>
                    Replace
                  </Button>
                  <Button variant="ghost" className="min-h-10" onClick={() => setConfirmRegen(false)}>
                    Keep my edits
                  </Button>
                </div>
              ) : null}

              {linkOpen ? (
                <form onSubmit={addLink} className="rounded-xl border border-line-strong p-4" noValidate>
                  <Field label="Booking link" htmlFor="booking-link" hint="Saved in this browser and reused for future drafts.">
                    <input id="booking-link" type="url" inputMode="url" className={inputClass} placeholder="https://" value={linkInput} onChange={(e) => setLinkInput(e.target.value)} autoFocus />
                  </Field>
                  <p role="alert" className="mt-2 min-h-4 text-sm text-rose">
                    {linkError}
                  </p>
                  <div className="mt-2 flex gap-2">
                    <Button type="submit" variant="primary" className="min-h-10">
                      Add to message
                    </Button>
                    <Button className="min-h-10" onClick={() => setLinkOpen(false)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              ) : null}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                {linked ? (
                  <span className="inline-flex items-center gap-2">
                    <Badge tone="mint">
                      <IconCheck width={14} height={14} /> Booking link included
                    </Badge>
                    <Button variant="ghost" className="min-h-10" onClick={removeLink}>
                      Remove
                    </Button>
                  </span>
                ) : (
                  <Button
                    onClick={() => {
                      setLinkInput(bookingLink);
                      setLinkError("");
                      setLinkOpen(true);
                    }}
                  >
                    <IconPlus width={16} height={16} /> Add booking link
                  </Button>
                )}
                <div className="flex flex-wrap items-center gap-3">
                  <Button variant="ghost" onClick={onGenerateClick} disabled={generating}>
                    {generating ? <Spinner /> : <IconRefresh width={16} height={16} />} {generating ? "Drafting…" : "Regenerate"}
                  </Button>
                  <Button onClick={copy} disabled={!form.subject.trim() && !form.body.trim()}>
                    <IconCopy width={16} height={16} /> Copy email
                  </Button>
                  <Button variant="primary" onClick={save} disabled={saving || !unsaved}>
                    {saving ? <Spinner /> : null} Save draft
                  </Button>
                </div>
              </div>
              <StatusLine tone={msg.tone}>{msg.text}</StatusLine>
            </div>
          )}
        </Card>

        <Card className="p-6">
          <div className="flex items-center gap-3.5">
            <SuriAvatar size={56} reactive tilted={generating} blink={blink.kind} blinkKey={blink.n} />
            <div>
              <p className="text-xl font-bold">Suri</p>
              <p className="text-sm text-muted" role="status">
                {generating ? "Reading the evidence and drafting…" : "Drafted from the saved audit"}
              </p>
            </div>
          </div>

          <div className="mt-6 border-t border-line pt-6">
            <Label>Finding used</Label>
            <div className="mt-3 rounded-xl border border-line bg-inset p-4">
              <p className="text-lg font-bold">{chosen.shortTitle}</p>
              <p className="mt-1.5 text-[15px] text-amber">{chosen.evidence.summary}</p>
              <p className="mt-3 text-xs text-muted">
                <span className="font-semibold text-soft">To explore, not a fact:</span> {chosen.whyItMayMatter}
              </p>
              <a href={auditHref} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex min-h-10 items-center gap-1.5 text-sm font-semibold text-mint underline-offset-4 hover:underline">
                View saved audit <IconExternal width={15} height={15} />
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </div>
          </div>

          <div className="mt-6 border-t border-line pt-6">
            <Field label="Prospect stage" htmlFor="stage">
              <select id="stage" className={inputClass} value={stagePending} onChange={(e) => setStagePending(e.target.value)}>
                {STAGES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </select>
            </Field>
            <Button className="mt-3 w-full" disabled={stageDisabled} onClick={updateStage}>
              {stageBusy ? <Spinner /> : null} {stageButtonLabel}
            </Button>
            <StatusLine tone={stageMsg.tone} className="mt-3">
              {stageMsg.text}
            </StatusLine>
            <p className="mt-2 text-sm text-muted">Updates the prospect record only. No email is sent. Copying doesn&apos;t change the stage; set Contacted yourself after you send it.</p>
          </div>
        </Card>
      </div>
    </div>
  );
}
