import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { CITY_NAMES } from "../api/geo";
import { CATEGORIES, isHttpUrl } from "../api/model";
import { Button, Field, Spinner, inputClass } from "./ui";

const EMPTY = { name: "", city: "Raleigh", category: "plumbing", websiteUrl: "" };

export default function AddProspectDialog({ open, onClose, onCreated }) {
  const ref = useRef(null);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setForm(EMPTY);
      setError("");
      d.showModal();
    }
    if (!open && d.open) d.close();
  }, [open]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  async function submit(e) {
    e.preventDefault();
    if (inFlight.current) return;
    if (!form.name.trim()) return setError("Enter the business name.");
    if (!form.city.trim()) return setError("Enter the city.");
    if (form.websiteUrl.trim() && !isHttpUrl(form.websiteUrl)) return setError("Website must start with http:// or https://");
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      const created = await api.createProspect(form);
      onCreated(created);
    } catch (err) {
      setError(err.message || "Couldn't add this prospect.");
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={ref}
      aria-labelledby="add-prospect-title"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className="m-auto w-[min(34rem,calc(100vw-2rem))] rounded-2xl border border-line-strong bg-panel p-0 text-ink backdrop:bg-black/70"
    >
      <form onSubmit={submit} className="space-y-5 p-6" noValidate>
        <div>
          <h2 id="add-prospect-title" className="text-2xl font-bold tracking-tight">
            Add prospect
          </h2>
          <p className="mt-1 text-sm text-muted">Record a business you want to learn from. You can add the website now or later.</p>
        </div>

        <Field label="Business name" htmlFor="ap-name">
          <input id="ap-name" className={inputClass} value={form.name} onChange={set("name")} autoComplete="off" autoFocus required />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="City" htmlFor="ap-city">
            <input id="ap-city" className={inputClass} value={form.city} onChange={set("city")} list="ap-cities" autoComplete="off" required />
            <datalist id="ap-cities">
              {CITY_NAMES.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </Field>
          <Field label="Category" htmlFor="ap-category">
            <select id="ap-category" className={inputClass} value={form.category} onChange={set("category")}>
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Website (optional)" htmlFor="ap-site" hint="Needed to run a mobile homepage audit.">
          <input id="ap-site" className={inputClass} type="url" inputMode="url" placeholder="https://" value={form.websiteUrl} onChange={set("websiteUrl")} autoComplete="off" />
        </Field>

        <div role="alert" className="min-h-5 text-sm text-rose">
          {error}
        </div>

        <div className="flex flex-wrap justify-end gap-3">
          <Button onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary" disabled={busy}>
            {busy ? <Spinner /> : null} {busy ? "Adding…" : "Add prospect"}
          </Button>
        </div>
      </form>
    </dialog>
  );
}
