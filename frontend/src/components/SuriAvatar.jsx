import suri96 from "../assets/suri-96.png";
import suri192 from "../assets/suri-192.png";

// The supplied pearl-white Suri icon, shown as-is (never redrawn) in a dark tile.
// Optional reactive mode (used by Outreach only): `reactive` stops the idle float, `tilted` leans her,
// and `blink` ("double" | "single") plays an eyelid-only blink each time `blinkKey` changes.
export default function SuriAvatar({ size = 48, className = "", reactive = false, tilted = false, blink = null, blinkKey = 0, bare = false }) {
  if (bare) {
    // Logo use: just Suri, no tile behind her, filling the same size x size footprint.
    return (
      <img
        src={suri96}
        srcSet={`${suri96} 1x, ${suri192} 2x`}
        alt=""
        width={size}
        height={size}
        className={`suri-icon-still shrink-0 rounded-full ${className}`}
        draggable="false"
      />
    );
  }
  const img = (
    <img
      src={suri96}
      srcSet={`${suri96} 1x, ${suri192} 2x`}
      alt=""
      width={Math.round(size * 0.82)}
      height={Math.round(size * 0.82)}
      className={`suri-icon rounded-full ${reactive ? "suri-icon-still" : ""}`}
      draggable="false"
    />
  );
  return (
    <span
      className={`suri-tile ${reactive ? "suri-tile-still" : ""} inline-flex shrink-0 items-center justify-center rounded-xl border border-line-strong bg-mint-dim ${className}`}
      style={{ width: size, height: size }}
    >
      {reactive ? (
        <span className="suri-head" data-tilted={tilted ? "true" : "false"} data-testid="suri-head">
          {img}
          {blink ? (
            <span key={blinkKey} className={`suri-lids suri-lids-${blink}`} data-blink={blink} aria-hidden="true">
              <i className="suri-lid suri-lid-l" />
              <i className="suri-lid suri-lid-r" />
            </span>
          ) : null}
        </span>
      ) : (
        img
      )}
    </span>
  );
}
