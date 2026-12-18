import { useEffect, useId, useRef, useState } from "react";
import { IconMore } from "./icons";

// "⋯" actions menu for one saved prospect row. Button + role="menu" popup:
// Enter/Space/ArrowDown opens, Escape closes and returns focus to the button, Tab/outside click closes.
export default function ProspectActionsMenu({ name, onDelete, className = "" }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef(null);
  const btn = useRef(null);
  const firstItem = useRef(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    firstItem.current?.focus();
    const away = (e) => {
      if (!wrap.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);

  function onKeyDown(e) {
    // Keep arrow keys from reaching the prospect list's own roving-focus handler.
    e.stopPropagation();
    if (e.key === "Escape" && open) {
      e.preventDefault();
      setOpen(false);
      btn.current?.focus();
    } else if (e.key === "Tab") {
      setOpen(false);
    } else if (e.key === "ArrowDown" && !open) {
      e.preventDefault();
      setOpen(true);
    }
  }

  return (
    <div ref={wrap} className={`absolute right-2 top-2 ${className}`} onKeyDown={onKeyDown}>
      <button
        ref={btn}
        type="button"
        aria-label={`Actions for ${name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-soft hover:bg-raised hover:text-ink"
      >
        <IconMore width={20} height={20} />
      </button>
      {open ? (
        <ul id={menuId} role="menu" aria-label={`Actions for ${name}`} className="absolute right-0 top-full z-20 mt-1 min-w-44 rounded-lg border border-line-strong bg-panel p-1 shadow-lg">
          <li role="none">
            <button
              ref={firstItem}
              type="button"
              role="menuitem"
              onClick={() => {
                setOpen(false);
                onDelete();
              }}
              className="flex min-h-11 w-full items-center rounded-md px-3 text-left text-sm font-semibold text-rose hover:bg-rose-wash"
            >
              Delete prospect
            </button>
          </li>
        </ul>
      ) : null}
    </div>
  );
}
