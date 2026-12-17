import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, isDemo } from "../api";
import { categoryLabel } from "../api/model";
import { IconArrow, IconCheck, IconRefresh } from "../components/icons";
import ScoreRing from "../components/ScoreRing";
import StageBadge from "../components/StageBadge";
import SuriAvatar from "../components/SuriAvatar";
import { Badge, Button, Card, EmptyState, ErrorState, Field, Label, LoadingBlock, Spinner, StatusLine, buttonClass, cx, inputClass } from "../components/ui";
import { formatDate } from "../lib/format";
import { useResource } from "../lib/useResource";
import LiveProspectAudit from "./LiveProspectAudit";
import { usePageMeta, useWorkspace } from "../state/Workspace";

function SourceUrl({ url }) {
  if (isDemo) {
    return (
      <span className="break-all">
        {url} <span className="text-muted">(fictional demo URL)</span>
      </span>
    );
  }
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="break-all text-mint underline underline-offset-4">
      {url}
    </a>
  );
}

function FindingDetail({ finding, chosen, busy, onChoose, onClear }) {
  const e = finding.evidence;
  return (
    <div className="mt-6 space-y-4" aria-live="polite">
      <Label as="h3">Finding detail</Label>

      <div className="rounded-xl border border-line-strong bg-inset p-5">
        <p className="font-mono text-xs uppercase tracking-[0.16em] text-mint">Evidence · recorded in this audit</p>
        <p className="mt-2 text-[17px] font-semibold">{e.summary}</p>
        <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[auto_1fr]">
          {e.metric ? (
            <>
              <dt className="text-muted">Measured</dt>
              <dd>
                {e.metric.label}: <strong>{e.metric.value}</strong>
              </dd>
            </>
          ) : null}
          <dt className="text-muted">Source URL</dt>
          <dd>
            <SourceUrl url={e.sourceUrl} />
          </dd>
          <dt className="text-muted">Method</dt>
          <dd>
            {e.method} · {formatDate(e.testedAt)}
          </dd>
        </dl>
      </div>

      <div className="rounded-xl border border-dashed border-line-strong p-5">
        <p className="font-mono text-xs uppercase tracking-[0.16em] text-amber">Why it might matter · a hypothesis, not a result</p>
        <p className="mt-2 text-[15px] text-soft">{finding.whyItMayMatter}</p>
        <p className="mt-3 text-sm text-muted">
          <span className="font-semibold text-soft">Suggested fix:</span> {finding.suggestedFix}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {chosen ? (
          <>
            <Badge tone="mint">
              <IconCheck width={14} height={14} /> Chosen for outreach
            </Badge>
            <Button variant="ghost" disabled={busy} onClick={onClear}>
              Clear choice
            </Button>
          </>
        ) : (
          <Button variant="primary" disabled={busy} onClick={onChoose}>
            {busy ? <Spinner /> : null} Use this finding for outreach
          </Button>
        )}
      </div>
    </div>
  );
}

export default function ProspectAudit() {
  return isDemo ? <DemoProspectAudit /> : <LiveProspectAudit />;
}

function DemoProspectAudit() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { setCurrentId } = useWorkspace();

  const { status, data, error, reload, setData } = useResource(
    async () => {
      const [prospect, audit] = await Promise.all([api.getProspect(id), api.getAudit(id)]);
      return { prospect, audit };
    },
    [id],
  );
  const prospect = data?.prospect;
  const audit = data?.audit;

  usePageMeta({
    title: prospect ? `${prospect.name} audit` : "Prospect Audit",
    crumbs: [{ label: "Scout Patrol", to: "/patrol" }, { label: prospect?.name ?? "Prospect" }],
  });
  useEffect(() => {
    if (id) setCurrentId(id);
  }, [id, setCurrentId]);

  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState(null);
  const [choosing, setChoosing] = useState(false);
  const [choiceError, setChoiceError] = useState(null);
  const [inspectedId, setInspectedId] = useState(null);

  const [notes, setNotes] = useState("");
  const [notesMsg, setNotesMsg] = useState({ text: "", tone: "muted" });
  const [savingNotes, setSavingNotes] = useState(false);
  const [editSite, setEditSite] = useState(false);
  const [site, setSite] = useState("");
  const [siteMsg, setSiteMsg] = useState("");

  // Reset per-prospect UI state when the route changes; load notes once the prospect arrives.
  useEffect(() => {
    setInspectedId(null);
    setRunError(null);
    setEditSite(false);
  }, [id]);
  useEffect(() => {
    if (prospect) setNotes(prospect.notes ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prospect?.id]);

  const findings = audit?.findings ?? [];
  const activeId = inspectedId && findings.some((f) => f.id === inspectedId) ? inspectedId : audit?.chosenFindingId ?? findings[0]?.id;
  const active = findings.find((f) => f.id === activeId);
  const chosen = findings.find((f) => f.id === audit?.chosenFindingId);
  const notesDirty = prospect ? notes !== (prospect.notes ?? "") : false;

  async function runAudit() {
    setRunning(true);
    setRunError(null);
    try {
      const res = await api.runAudit(id);
      setData({ prospect: res.prospect, audit: res.audit });
    } catch (err) {
      setRunError(err);
    } finally {
      setRunning(false);
    }
  }

  async function choose(findingId) {
    setChoosing(true);
    setChoiceError(null);
    try {
      const next = await api.setChosenFinding(id, findingId);
      setData((d) => ({ ...d, audit: next }));
    } catch (err) {
      setChoiceError(err);
    } finally {
      setChoosing(false);
    }
  }

  async function saveNotes() {
    setSavingNotes(true);
    setNotesMsg({ text: "", tone: "muted" });
    try {
      const p = await api.updateProspect(id, { notes });
      setData((d) => ({ ...d, prospect: p }));
      setNotesMsg({ text: "Notes saved.", tone: "ok" });
    } catch (err) {
      setNotesMsg({ text: err.message, tone: "error" });
    } finally {
      setSavingNotes(false);
    }
  }

  async function saveSite(e) {
    e.preventDefault();
    setSiteMsg("");
    try {
      const p = await api.updateProspect(id, { websiteUrl: site });
      setData((d) => ({ ...d, prospect: p }));
      setEditSite(false);
    } catch (err) {
      setSiteMsg(err.message);
    }
  }

  if (status === "loading") {
    return <LoadingBlock label="Loading prospect…" rows={4} />;
  }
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

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-4xl font-extrabold tracking-tight md:text-5xl">{prospect.name}</h1>
          <p className="mt-3 text-[17px] text-soft">
            {prospect.city}, NC · {categoryLabel(prospect.category)}
            {isDemo ? " · Demo prospect" : ""}
          </p>
        </div>
        <Button variant="primary" onClick={runAudit} disabled={running || !prospect.websiteUrl} aria-describedby={!prospect.websiteUrl ? "no-site-hint" : undefined}>
          {running ? <Spinner /> : <IconRefresh width={18} height={18} />} {running ? "Running audit…" : audit ? "Re-run audit" : "Run audit"}
        </Button>
      </div>

      <div className="mt-8 grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Card className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-2xl font-bold tracking-tight">Mobile homepage audit</h2>
            {running ? <Badge tone="amber">Running…</Badge> : audit ? <Badge tone="mint">Audit saved</Badge> : <Badge>No audit yet</Badge>}
          </div>
          {audit ? (
            <p className="mt-2 text-sm text-soft">
              {audit.host} · {isDemo ? "Sample audit results" : `Tested ${formatDate(audit.ranAt)}`}
              {audit.ranAt && isDemo ? ` · ${formatDate(audit.ranAt)}` : ""}
            </p>
          ) : null}

          <div className="mt-5 space-y-5">
            {runError ? <ErrorState title="The audit didn't run" error={runError} onRetry={runAudit} /> : null}
            {running ? <LoadingBlock label="Running mobile homepage audit…" rows={2} /> : null}

            {!running && !audit ? (
              <EmptyState
                title="No mobile audit saved yet"
                action={
                  prospect.websiteUrl ? (
                    <Button variant="primary" onClick={runAudit}>
                      <IconRefresh width={18} height={18} /> Run first audit
                    </Button>
                  ) : null
                }
              >
                {prospect.websiteUrl ? "Run an audit to record what the mobile homepage shows." : "Add this business's website in Prospect details to run an audit."}
              </EmptyState>
            ) : null}

            {audit && !running ? (
              <>
                <div className="flex items-center gap-5 rounded-xl border border-line bg-inset p-5">
                  <ScoreRing score={audit.score} />
                  <div className="min-w-0">
                    <p className="text-xl font-bold">Mobile performance</p>
                    <p className="mt-1 text-sm text-soft">{audit.scoreSummary}</p>
                    {audit.isSample ? <p className="mt-1 text-xs text-muted">Sample data for the demo, not a real measurement.</p> : null}
                  </div>
                </div>

                <div>
                  <Label as="h3" className="mb-3 block">
                    Findings
                  </Label>
                  {findings.length === 0 ? (
                    <EmptyState title="No findings in this audit">The sample test didn&apos;t flag anything on the mobile homepage.</EmptyState>
                  ) : (
                    <ul className="space-y-3">
                      {findings.map((f) => {
                        const isActive = f.id === activeId;
                        const isChosen = f.id === audit.chosenFindingId;
                        return (
                          <li key={f.id}>
                            <button
                              type="button"
                              aria-pressed={isActive}
                              onClick={() => setInspectedId(f.id)}
                              className={cx(
                                "w-full rounded-xl border p-4 text-left transition-colors",
                                isActive ? "border-mint/55" : f.severity === "recommended" ? "border-amber/35" : "border-line hover:border-line-strong",
                                f.severity === "recommended" ? "bg-amber-wash" : "bg-panel hover:bg-raised",
                              )}
                            >
                              <span className="flex flex-wrap items-center gap-2">
                                {f.severity === "recommended" ? <Badge tone="amber">Recommended</Badge> : null}
                                {isChosen ? (
                                  <Badge tone="mint">
                                    <IconCheck width={13} height={13} /> Chosen for outreach
                                  </Badge>
                                ) : null}
                              </span>
                              <span className="mt-2 block text-lg font-bold">{f.title}</span>
                              <span className="mt-1 block text-sm text-soft">Suggested fix: {f.suggestedFix}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {choiceError ? <ErrorState className="mt-3" title="Couldn't save your choice" error={choiceError} /> : null}
                  {active ? (
                    <FindingDetail
                      finding={active}
                      chosen={active.id === audit.chosenFindingId}
                      busy={choosing}
                      onChoose={() => choose(active.id)}
                      onClear={() => choose(null)}
                    />
                  ) : null}
                </div>
              </>
            ) : null}
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="text-2xl font-bold tracking-tight">Prospect details</h2>

          <div className="mt-6">
            <Label>Website</Label>
            {editSite ? (
              <form onSubmit={saveSite} className="mt-2 space-y-2" noValidate>
                <input aria-label="Website URL" className={inputClass} type="url" inputMode="url" placeholder="https://" value={site} onChange={(e) => setSite(e.target.value)} autoFocus />
                <p role="alert" className="min-h-4 text-sm text-rose">{siteMsg}</p>
                <div className="flex gap-2">
                  <Button type="submit" variant="primary" className="min-h-10">Save website</Button>
                  <Button className="min-h-10" onClick={() => setEditSite(false)}>Cancel</Button>
                </div>
              </form>
            ) : (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
                {prospect.websiteUrl ? (
                  <span className="min-w-0 text-[15px]">
                    <SourceUrl url={prospect.websiteUrl} />
                  </span>
                ) : (
                  <span id="no-site-hint" className="text-sm text-muted">No website added yet</span>
                )}
                <Button
                  variant="ghost"
                  className="min-h-10"
                  onClick={() => {
                    setSite(prospect.websiteUrl);
                    setSiteMsg("");
                    setEditSite(true);
                  }}
                >
                  {prospect.websiteUrl ? "Edit" : "Add website"}
                </Button>
              </div>
            )}
          </div>

          <div className="mt-6">
            <Label>Stage</Label>
            <div className="mt-2">
              <StageBadge stage={prospect.stage} />
            </div>
          </div>

          <div className="mt-6">
            <Field label="Your notes" htmlFor="notes" hint="Suri uses these with the chosen finding.">
              <textarea id="notes" rows={5} className={cx(inputClass, "resize-y")} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
              <StatusLine tone={notesMsg.tone}>{notesDirty ? "Unsaved changes" : notesMsg.text}</StatusLine>
              <Button className="min-h-10" disabled={!notesDirty || savingNotes} onClick={saveNotes}>
                {savingNotes ? <Spinner /> : null} Save notes
              </Button>
            </div>
          </div>

          <div className="mt-6 border-t border-line pt-6">
            <div className="flex items-center gap-3">
              <SuriAvatar size={52} />
              <p className="text-lg font-bold">Suri</p>
            </div>
            <p className="mt-4 text-sm text-soft">Uses your notes and the saved audit to draft a personalized email.</p>
            <Button variant="primary" className="mt-4 w-full" disabled={!chosen} onClick={() => navigate(`/outreach/${id}`)}>
              Ask Suri to draft outreach <IconArrow width={18} height={18} />
            </Button>
            {!chosen ? <p className="mt-2 text-sm text-muted">Choose a finding first. Suri drafts from one verified detail.</p> : null}
          </div>
        </Card>
      </div>
    </div>
  );
}
