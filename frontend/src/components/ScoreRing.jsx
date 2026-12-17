// `animate` plays a one-time reveal (the ring sweeps in). Reduced motion is handled globally in
// index.css: animations are disabled, so the ring simply renders at its final value.
export default function ScoreRing({ score, size = 100, animate = false, label = "Sample mobile performance score" }) {
  const r = 42;
  const color = score >= 85 ? "var(--color-mint)" : score >= 40 ? "var(--color-amber)" : "var(--color-rose)";
  const filled = Math.max(0, Math.min(100, score));
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`${label}: ${score} out of 100`}>
      <svg viewBox="0 0 100 100" width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={r} fill="none" stroke="#2a2d31" strokeWidth="7" />
        <circle
          cx="50"
          cy="50"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="7"
          strokeLinecap="round"
          pathLength="100"
          strokeDasharray="100"
          strokeDashoffset={100 - filled}
          className={animate ? "ring-reveal" : undefined}
          style={animate ? { "--ring-from": 100 } : undefined}
        />
      </svg>
      <span className={`absolute inset-0 flex items-center justify-center text-3xl font-bold ${animate ? "ring-fade" : ""}`} style={{ color }}>
        {score}
      </span>
    </div>
  );
}
