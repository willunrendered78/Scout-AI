import suri96 from "../assets/suri-96.png";
import suri192 from "../assets/suri-192.png";

// The supplied pearl-white Suri icon, shown as-is (never redrawn) in a dark tile.
export default function SuriAvatar({ size = 48, className = "" }) {
  return (
    <span
      className={`suri-tile inline-flex shrink-0 items-center justify-center rounded-xl border border-line-strong bg-mint-dim ${className}`}
      style={{ width: size, height: size }}
    >
      <img
        src={suri96}
        srcSet={`${suri96} 1x, ${suri192} 2x`}
        alt=""
        width={Math.round(size * 0.82)}
        height={Math.round(size * 0.82)}
        className="suri-icon rounded-full"
        draggable="false"
      />
    </span>
  );
}
