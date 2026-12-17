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

export default function GoogleProspectMap({ apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY }) {
  const ref = useRef(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    let marker;
    setError(null);
    loadGoogleMaps(apiKey)
      .then((maps) => {
        if (cancelled || !ref.current) return;
        const map = new maps.Map(ref.current, { center: RALEIGH, zoom: 11, mapTypeControl: false, streetViewControl: false });
        marker = new maps.Marker({ position: RALEIGH, map, title: PIN_LABEL, label: { text: "R", color: "#fff" } });
        const info = new maps.InfoWindow({ content: PIN_LABEL });
        info.open({ map, anchor: marker });
      })
      .catch((e) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
      marker?.setMap?.(null);
    };
  }, [apiKey]);

  if (error) {
    return (
      <div role="alert" className="rounded-xl border border-dashed border-line-strong p-6 text-sm">
        <p className="font-semibold">The map couldn&apos;t load.</p>
        <p className="mt-1 text-muted">{error}</p>
        <p className="mt-1 text-muted">Your saved prospects are still listed beside the map.</p>
      </div>
    );
  }
  return (
    <div>
      <div ref={ref} role="region" aria-label="Google map of Raleigh" className="h-[28rem] w-full overflow-hidden rounded-xl border border-line bg-[#16181b]" />
      <p className="mt-3 text-xs text-muted">Test map: one pin marks Raleigh. Saved prospects aren&apos;t plotted yet (they have no coordinates), so use the list.</p>
    </div>
  );
}
