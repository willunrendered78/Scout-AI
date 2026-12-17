export default function ScoreRing({ score, size = 100 }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const color = score >= 85 ? "var(--color-mint)" : score >= 40 ? "var(--color-amber)" : "var(--color-rose)";
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`Sample mobile performance score: ${score} out of 100`}>
      <svg viewBox="0 0 100 100" width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx="50" cy="50" r={r} fill="none" stroke="#2a2d31" strokeWidth="7" />
        <circle cx="50" cy="50" r={r} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round" strokeDasharray={`${(score / 100) * c} ${c}`} />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-3xl font-bold" style={{ color }}>
        {score}
      </span>
    </div>
  );
}
