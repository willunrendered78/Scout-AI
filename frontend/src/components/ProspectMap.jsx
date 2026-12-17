import { CITY_CENTERS, MAP_H, MAP_LABELS, MAP_W, project } from "../api/geo";
import { stageLabel } from "../api/model";
import { Button } from "./ui";
import { IconArrow } from "./icons";

const clamp = (v, lo, hi) => Math.min(Math.max(v, lo), hi);

function Pin({ item, selected, onSelect }) {
  const { prospect: p, x, y } = item;
  const w = Math.max(96, p.name.length * 8.4 + 30);
  const tx = clamp(x - w / 2, 8, MAP_W - w - 8) - x;
  const ty = y < 90 ? 34 : -64; // flip the label below the pin near the top edge
  const activate = () => onSelect(p.id);

  return (
    <g
      className="pin"
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`${p.name}, ${p.city}. ${stageLabel(p.stage)}${item.approximate ? ". Approximate location" : ""}`}
      transform={`translate(${x} ${y})`}
      style={{ cursor: "pointer" }}
      onClick={activate}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          activate();
        }
      }}
    >
      <circle r="24" fill="transparent" />
      <circle className="pin-focus" r="21" fill="none" stroke="var(--color-mint)" strokeWidth="2.5" opacity="0" />
      {selected ? (
        <>
          <circle r="22" fill="#2c4c45" />
          <circle r="12.5" fill="var(--color-mint)" />
          <circle r="5.5" fill="#0d2924" />
        </>
      ) : (
        <>
          <circle r="12.5" fill="#d9dbde" />
          <circle r="5" fill="#17191c" />
        </>
      )}
      {selected ? (
        <g aria-hidden="true" transform={`translate(${tx} ${ty})`} pointerEvents="none">
          <rect width={w} height="36" rx="7" fill="#0e0f10" stroke="#2f3237" />
          <text x={w / 2} y="23.5" textAnchor="middle" fill="var(--color-mint)" fontSize="15" fontWeight="600" fontFamily="var(--font-sans)">
            {p.name}
          </text>
        </g>
      ) : null}
    </g>
  );
}

export default function ProspectMap({ items, selectedId, onSelect, onOpen, hiddenCount }) {
  const selected = items.find((i) => String(i.prospect.id) === String(selectedId))?.prospect;
  const ordered = [...items].sort(
    (a, b) => Number(String(a.prospect.id) === String(selectedId)) - Number(String(b.prospect.id) === String(selectedId)),
  );

  return (
    <div>
      <div className="relative overflow-hidden rounded-xl border border-line bg-[#16181b]">
        <svg
          viewBox={`0 0 ${MAP_W} ${MAP_H}`}
          className="block h-auto w-full"
          role="group"
          aria-label="Illustrative map of Raleigh–Durham prospects. Pins are also listed beside the map."
        >
          <g aria-hidden="true">
            <defs>
              <pattern id="grid" width="44" height="44" patternUnits="userSpaceOnUse">
                <path d="M44 0H0V44" fill="none" stroke="#202327" strokeWidth="1" />
              </pattern>
            </defs>
            <rect width={MAP_W} height={MAP_H} fill="url(#grid)" />
            <path d="M330 0H540L470 130 410 200 350 60Z" fill="#1c2a24" />
            <path d="M0 470C70 450 120 500 150 560L170 680H0Z" fill="#1b2a31" />
            <g fill="none" stroke="#3a3d43" strokeLinecap="round">
              <path d="M-10 190C150 180 280 230 390 340S570 570 630 700" strokeWidth="3" />
              <path d="M810 160C650 120 520 200 420 330S230 540 130 700" strokeWidth="3" />
              <path d="M-10 410C190 350 360 450 520 420S730 370 810 410" strokeWidth="2.5" />
              <path d="M370-10C350 120 410 210 480 280" strokeWidth="2" />
              <path d="M560 700C600 600 700 560 810 560" strokeWidth="2" />
            </g>
            {Object.entries(MAP_LABELS).map(([name, dy]) => {
              const { x, y } = project(CITY_CENTERS[name]);
              return (
                <text key={name} x={x} y={y + dy} textAnchor="middle" fill="#8d9198" fontSize="13" fontWeight="700" letterSpacing="2.6" fontFamily="var(--font-mono)">
                  {name.toUpperCase()}
                </text>
              );
            })}
          </g>
          {ordered.map((item) => (
            <Pin key={item.prospect.id} item={item} selected={String(item.prospect.id) === String(selectedId)} onSelect={onSelect} />
          ))}
        </svg>

        {selected ? (
          <div className="absolute inset-x-3 bottom-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-strong bg-canvas/90 px-4 py-3 backdrop-blur sm:right-auto sm:max-w-[26rem]">
            <div className="min-w-0">
              <p className="truncate font-semibold">{selected.name}</p>
              <p className="text-sm text-muted">
                {selected.city}, NC · {stageLabel(selected.stage)}
              </p>
            </div>
            <Button variant="primary" className="min-h-10" onClick={() => onOpen(selected.id)}>
              Open record <IconArrow width={16} height={16} />
            </Button>
          </div>
        ) : null}

        {items.length === 0 ? (
          <p className="absolute inset-0 flex items-center justify-center px-6 text-center text-sm text-muted">
            No prospects to show on the map for these filters.
          </p>
        ) : null}
      </div>
      <p className="mt-3 text-xs text-muted">
        Illustrative map: pins sit near each city&apos;s center, not at street addresses.
        {hiddenCount > 0 ? ` ${hiddenCount} prospect${hiddenCount === 1 ? "" : "s"} can't be placed (city not recognized) and appear in the list only.` : ""}
      </p>
    </div>
  );
}
