import { useEffect, useRef, useState } from "react";

const RALEIGH = { lat: 35.7796, lng: -78.6382 };
const PIN_LABEL = "Raleigh test pin";
const CALLBACK = "__scoutGoogleMapsReady";
const TIMEOUT_MS = 15000;

let loader = null;

// Loads the Maps JavaScript API once per page. Rejects with a readable Error.
export function loadGoogleMaps(key) {
  if (!key) return Promise.reject(new Error("The Google Maps API key is missing. Set VITE_GOOGLE_MAPS_API_KEY in frontend/.env.local and restart the dev server."));
  if (window.google?.maps?.Map) return Promise.resolve(window.google.maps);
  if (loader) return loader;
  loader = new Promise((resolve, reject) => {
    const fail = (msg) => {
      loader = null;
      document.getElementById("google-maps-js")?.remove();
      reject(new Error(msg));
    };
    const timer = setTimeout(() => fail("Google Maps took too long to load."), TIMEOUT_MS);
    window[CALLBACK] = () => {
      clearTimeout(timer);
      resolve(window.google.maps);
    };
    // Google calls this for bad keys, referrer restrictions or billing problems.
    window.gm_authFailure = () => {
      clearTimeout(timer);
      fail("Google Maps rejected the API key (check the key, its allowed referrers and that billing is enabled).");
    };
    const s = document.createElement("script");
    s.id = "google-maps-js";
    s.async = true;
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&callback=${CALLBACK}`;
    s.onerror = () => {
      clearTimeout(timer);
      fail("Couldn't reach Google Maps. Check your connection and try again.");
    };
    document.head.appendChild(s);
  });
  return loader;
}

// InfoWindow keeps Google's white background, so the content sets its own dark text.
// Built with textContent so a business name is never parsed as HTML.
export function popupContent(text) {
  const el = document.createElement("div");
  el.textContent = text;
  el.style.color = "#1a1a1a";
  el.style.fontWeight = "600";
  return el;
}

export const SEARCH_QUERY = "plumbers in Raleigh, NC";

export default function GoogleProspectMap({ apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY }) {
  const ref = useRef(null);
  const mapsRef = useRef(null);
  const mapRef = useRef(null);
  const markersRef = useRef([]);
  const infoRef = useRef(null);
  const [error, setError] = useState(null);
  const [search, setSearch] = useState({ status: "idle", places: [], message: "" });
  const [activeId, setActiveId] = useState(null);

  useEffect(() => {
    let cancelled = false;
    let marker;
    setError(null);
    loadGoogleMaps(apiKey)
      .then((maps) => {
        if (cancelled || !ref.current) return;
        mapsRef.current = maps;
        const map = new maps.Map(ref.current, { center: RALEIGH, zoom: 11, mapTypeControl: false, streetViewControl: false });
        mapRef.current = map;
        marker = new maps.Marker({ position: RALEIGH, map, title: PIN_LABEL, label: { text: "R", color: "#fff" } });
        const info = new maps.InfoWindow({ content: popupContent(PIN_LABEL) });
        infoRef.current = info;
        info.open({ map, anchor: marker });
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
      marker?.setMap?.(null);
      markersRef.current.forEach((m) => m.setMap?.(null));
      markersRef.current = [];
    };
  }, [apiKey]);

  function focusPlace(id) {
    setActiveId(id);
    const entry = markersRef.current.find((m) => m.placeId === id);
    const place = search.places.find((p) => p.id === id);
    if (!entry || !place || !infoRef.current) return;
    infoRef.current.setContent(popupContent(place.name));
    infoRef.current.open({ map: mapRef.current, anchor: entry });
    mapRef.current?.panTo?.(entry.getPosition?.() ?? place.position);
  }

  async function findBusinesses() {
    setSearch({ status: "loading", places: [], message: "" });
    setActiveId(null);
    markersRef.current.forEach((m) => m.setMap?.(null));
    markersRef.current = [];
    try {
      const maps = mapsRef.current ?? (await loadGoogleMaps(apiKey));
      const { Place } = await maps.importLibrary("places");
      const { places } = await Place.searchByText({
        textQuery: SEARCH_QUERY,
        fields: ["id", "displayName", "location"],
        maxResultCount: 5,
      });
      const found = (places ?? [])
        .filter((p) => p.location)
        .map((p) => ({ id: p.id, name: p.displayName ?? "Unnamed business", position: p.location }));
      if (found.length === 0) {
        setSearch({ status: "empty", places: [], message: "" });
        return;
      }
      const map = mapRef.current;
      const bounds = new maps.LatLngBounds();
      markersRef.current = found.map((p, i) => {
        const m = new maps.Marker({ position: p.position, map, title: p.name, label: { text: String(i + 1), color: "#fff" } });
        m.placeId = p.id;
        m.addListener("click", () => {
          setActiveId(p.id);
          infoRef.current?.setContent(popupContent(p.name));
          infoRef.current?.open({ map, anchor: m });
        });
        bounds.extend(p.position);
        return m;
      });
      map?.fitBounds?.(bounds);
      setSearch({ status: "ready", places: found, message: "" });
    } catch (e) {
      setSearch({ status: "error", places: [], message: e?.message || "The search failed." });
    }
  }

  if (error) {
    return (
      <div role="alert" className="rounded-xl border border-dashed border-line-strong p-6 text-sm">
        <p className="font-semibold">The map couldn&apos;t load.</p>
        <p className="mt-1 text-muted">{error}</p>
        <p className="mt-1 text-muted">Your saved prospects are still listed beside the map.</p>
      </div>
    );
  }
  const loading = search.status === "loading";
  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={findBusinesses}
          disabled={loading}
          className="min-h-11 rounded-lg bg-mint px-4 text-sm font-semibold text-black disabled:opacity-60"
        >
          {loading ? "Searching…" : "Find businesses"}
        </button>
        <span className="text-xs text-muted">Searches Google for plumbers in Raleigh, NC. Nothing is saved.</span>
      </div>
      <div ref={ref} role="region" aria-label="Google map of Raleigh" className="h-[28rem] w-full overflow-hidden rounded-xl border border-line bg-[#16181b]" />
      <p className="mt-3 text-xs text-muted">Search results come from Google Maps. The Google logo and attribution on the map stay visible. Saved prospects aren&apos;t plotted yet (they have no coordinates), so use the list.</p>

      <section aria-label="Search results" className="mt-4">
        <h3 className="text-lg font-bold">Search results</h3>
        {search.status === "idle" ? <p className="mt-1 text-sm text-muted">Select Find businesses to search.</p> : null}
        {loading ? <p role="status" className="mt-1 text-sm text-muted">Searching Google Maps…</p> : null}
        {search.status === "empty" ? <p role="status" className="mt-1 text-sm text-muted">No businesses found for this search.</p> : null}
        {search.status === "error" ? (
          <p role="alert" className="mt-1 text-sm text-muted">
            Search failed: {search.message}
          </p>
        ) : null}
        {search.status === "ready" ? (
          <ul className="mt-2 space-y-2">
            {search.places.map((p, i) => (
              <li key={p.id}>
                <button
                  type="button"
                  aria-pressed={activeId === p.id}
                  onClick={() => focusPlace(p.id)}
                  className={`w-full rounded-lg border px-3 py-2 text-left text-sm font-semibold ${activeId === p.id ? "border-mint/45 bg-mint-dim/70" : "border-line bg-panel hover:bg-raised"}`}
                >
                  {i + 1}. {p.name}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    </div>
  );
}
