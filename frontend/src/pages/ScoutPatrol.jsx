import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, isDemo } from "../api";
import { locateProspect } from "../api/geo";
import { CATEGORIES, categoryLabel, stageLabel } from "../api/model";
import AddProspectDialog from "../components/AddProspectDialog";
import { IconArrow, IconList, IconMap, IconPlus, IconSearch } from "../components/icons";
import GoogleProspectMap from "../components/GoogleProspectMap";
import ProspectMap from "../components/ProspectMap";
import ProspectActionsMenu from "../components/ProspectActionsMenu";
import DeleteProspectDialog from "../components/DeleteProspectDialog";
import { Button, Card, EmptyState, ErrorState, Label, LoadingBlock, StatusLine, cx, inputClass } from "../components/ui";
import { useResource } from "../lib/useResource";
import { usePageMeta, useWorkspace } from "../state/Workspace";

const CHIPS = [{ id: "all", label: "All" }, ...CATEGORIES];

export default function ScoutPatrol() {
  const navigate = useNavigate();
  const { currentId, setCurrentId } = useWorkspace();
  usePageMeta({ title: "Scout Patrol", crumbs: [{ label: "Workspace" }, { label: "Scout Patrol" }] });

  const { status, data, error, reload, setData } = useResource(() => api.listProspects(), []);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [pickedId, setPickedId] = useState(null);
  const [addOpen, setAddOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [deleting, setDeleting] = useState(null);
  const listHeading = useRef(null);
  const itemRefs = useRef({});

  const prospects = data ?? [];
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return prospects.filter((p) => {
      if (category !== "all" && p.category !== category) return false;
      if (!q) return true;
      return [p.name, p.city, categoryLabel(p.category), stageLabel(p.stage)].some((s) => s.toLowerCase().includes(q));
    });
  }, [prospects, query, category]);

  // Selection is derived: if the picked prospect is filtered out (or none picked), fall back to the first visible one.
  const selectedId = filtered.some((p) => String(p.id) === String(pickedId)) ? pickedId : filtered[0]?.id ?? null;

  // Selecting a pin scrolls its list item into view (and vice versa highlights it).
  useEffect(() => {
    itemRefs.current[selectedId]?.scrollIntoView?.({ block: "nearest" });
  }, [selectedId]);

  const located = filtered.map((p) => ({ prospect: p, ...locateProspect(p) })).filter((i) => i.x != null);
  const unplaced = filtered.length - located.length;
  const selected = filtered.find((p) => String(p.id) === String(selectedId)) ?? null;

  const open = (id) => {
    setCurrentId(id);
    navigate(`/audit/${id}`);
  };

  function onListKeyDown(e) {
    const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
    if (!keys.includes(e.key) || filtered.length === 0) return;
    e.preventDefault();
    const idx = Math.max(0, filtered.findIndex((p) => String(p.id) === String(selectedId)));
    const next = e.key === "Home" ? 0 : e.key === "End" ? filtered.length - 1 : Math.min(Math.max(idx + (e.key === "ArrowDown" ? 1 : -1), 0), filtered.length - 1);
    const id = filtered[next].id;
    setPickedId(id);
    itemRefs.current[id]?.focus();
  }

  function onCreated(p) {
    setAddOpen(false);
    setQuery("");
    setCategory("all");
    reload().then(() => setPickedId(p.id));
    setNotice(`Added ${p.name}. Open its record to add a website and run an audit.`);
  }

  // Called only after the API confirmed the delete (204): drop the row and any selection pointing at it.
  function onDeleted(p) {
    setDeleting(null);
    setData((rows) => (rows ?? []).filter((r) => String(r.id) !== String(p.id)));
    if (String(pickedId) === String(p.id)) setPickedId(null);
    if (currentId != null && String(currentId) === String(p.id)) setCurrentId(null);
    setNotice(`Deleted ${p.name}.`);
    listHeading.current?.focus();
  }

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-4xl font-extrabold tracking-tight md:text-5xl">Scout Patrol</h1>
          <p className="mt-3 text-[17px] text-soft">Choose a saved prospect to review its website audit.</p>
        </div>
        <Button variant="primary" onClick={() => setAddOpen(true)}>
          <IconPlus width={18} height={18} /> Add prospect
        </Button>
      </div>

      <StatusLine tone="ok" className="mt-3">
        {notice}
      </StatusLine>

      <div className="mt-4 grid grid-cols-[minmax(0,1fr)] items-start gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3.4fr)]">
        <Card className="p-6">
          <div className="flex items-baseline justify-between">
            <h2 ref={listHeading} tabIndex={-1} className="text-2xl font-bold tracking-tight outline-none">
              Saved prospects
            </h2>
            <span className="font-mono text-sm text-mint" aria-label={`${filtered.length} shown`}>
              {String(filtered.length).padStart(2, "0")}
            </span>
          </div>

          <div className="relative mt-5">
            <IconSearch className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" width={18} height={18} />
            <input
              type="search"
              aria-label="Search saved prospects"
              placeholder="Search saved prospects"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className={cx(inputClass, "pl-11")}
            />
          </div>

          <div role="group" aria-label="Filter by category" className="mt-3 flex flex-wrap gap-2">
            {CHIPS.map((c) => (
              <button
                key={c.id}
                type="button"
                aria-pressed={category === c.id}
                onClick={() => setCategory(c.id)}
                className={cx(
                  "min-h-10 rounded-full px-4 text-sm font-semibold transition-colors",
                  category === c.id ? "bg-mint-dim text-mint ring-1 ring-mint/40" : "bg-raised text-soft hover:text-ink",
                )}
              >
                {c.label}
              </button>
            ))}
          </div>

          <div className="mt-5">
            {status === "loading" ? <LoadingBlock label="Loading prospects…" /> : null}
            {status === "error" ? <ErrorState title="Couldn't load prospects" error={error} onRetry={reload} /> : null}
            {status === "ready" && prospects.length === 0 ? (
              <EmptyState
                title="No prospects yet"
                action={
                  <Button variant="primary" onClick={() => setAddOpen(true)}>
                    <IconPlus width={18} height={18} /> Add your first prospect
                  </Button>
                }
              >
                Add a local business to start your first audit.
              </EmptyState>
            ) : null}
            {status === "ready" && prospects.length > 0 && filtered.length === 0 ? (
              <EmptyState
                title="No prospects match"
                action={
                  <Button
                    onClick={() => {
                      setQuery("");
                      setCategory("all");
                    }}
                  >
                    Clear search and filters
                  </Button>
                }
              >
                Try a different name, city or category.
              </EmptyState>
            ) : null}

            {status === "ready" && filtered.length > 0 ? (
              <ul aria-label="Saved prospects" className="max-h-[26rem] space-y-3 overflow-y-auto pr-1" onKeyDown={onListKeyDown}>
                {filtered.map((p) => {
                  const isSel = String(p.id) === String(selectedId);
                  const attention = p.stage === "needs_audit" || p.stage === "meeting_booked";
                  return (
                    <li key={p.id} className="relative">
                      <button
                        type="button"
                        ref={(el) => {
                          if (el) itemRefs.current[p.id] = el;
                          else delete itemRefs.current[p.id];
                        }}
                        aria-pressed={isSel}
                        onClick={() => setPickedId(p.id)}
                        onDoubleClick={() => open(p.id)}
                        className={cx(
                          "w-full rounded-xl border px-4 py-3.5 text-left transition-colors",
                          !isDemo && "pr-16",
                          isSel ? "border-mint/45 bg-mint-dim/70" : "border-line bg-panel hover:border-line-strong hover:bg-raised",
                        )}
                      >
                        <span className="flex items-center gap-3">
                          <span className={cx("h-2.5 w-2.5 shrink-0 rounded-full", isSel ? "bg-mint" : "bg-muted")} aria-hidden="true" />
                          <span className="truncate text-[17px] font-bold">{p.name}</span>
                        </span>
                        <span className="mt-1.5 flex items-center justify-between gap-3 pl-[22px] text-sm">
                          <span className="text-muted">
                            {[`${p.city}, NC`, categoryLabel(p.category)].filter(Boolean).join(" · ")}
                          </span>
                          <span className={cx("shrink-0 font-semibold", attention ? "text-mint" : "text-muted")}>{stageLabel(p.stage)}</span>
                        </span>
                      </button>
                      {!isDemo ? <ProspectActionsMenu name={p.name} onDelete={() => setDeleting(p)} /> : null}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>

          <Button variant="primary" className="mt-5 w-full" disabled={!selected} onClick={() => selected && open(selected.id)}>
            {selected ? `Open ${selected.name}` : "Select a prospect"} <IconArrow width={18} height={18} />
          </Button>
          {isDemo ? <p className="mt-5 text-sm text-muted">Fictional businesses for the demo</p> : null}
        </Card>

        <Card className="p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-2xl font-bold tracking-tight">Triangle prospect map</h2>
            <span className="rounded-full bg-raised px-3.5 py-1 text-xs font-semibold text-soft">{isDemo ? "Illustrative" : "Google Maps"}</span>
          </div>
          <button
            type="button"
            aria-expanded={mapOpen}
            aria-controls="prospect-map"
            onClick={() => setMapOpen((v) => !v)}
            className="mt-4 inline-flex min-h-11 items-center gap-2 rounded-lg border border-line-strong px-4 text-sm font-semibold text-soft hover:bg-raised hover:text-ink md:hidden"
          >
            {mapOpen ? <IconList width={18} height={18} /> : <IconMap width={18} height={18} />}
            {mapOpen ? "Hide map (use the list)" : "Show map"}
          </button>
          <div id="prospect-map" className={cx("mt-4", mapOpen ? "block" : "hidden md:block")}>
            {!isDemo ? (
              <GoogleProspectMap />
            ) : status === "ready" ? (
              <ProspectMap items={located} selectedId={selectedId} onSelect={setPickedId} onOpen={open} hiddenCount={unplaced} />
            ) : status === "loading" ? (
              <div className="skeleton h-[28rem]" role="status" aria-label="Loading map" />
            ) : (
              <p className="rounded-xl border border-dashed border-line-strong p-6 text-sm text-muted">The map appears once prospects load.</p>
            )}
          </div>
          <Label className="mt-4 hidden md:block">Select a pin to highlight it in the list</Label>
        </Card>
      </div>

      {deleting ? <DeleteProspectDialog prospect={deleting} onClose={() => setDeleting(null)} onDeleted={onDeleted} /> : null}
      <AddProspectDialog open={addOpen} onClose={() => setAddOpen(false)} onCreated={onCreated} />
    </div>
  );
}
