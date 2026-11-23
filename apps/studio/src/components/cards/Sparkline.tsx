/** A small line chart with a soft fill. Gaps (null) break the line. Drawn as SVG so it needs no chart library. */
export function Sparkline({ values, label, className }: { values: (number | null)[]; label: string; className?: string }) {
  const nums = values.filter((v): v is number => v !== null);
  if (nums.length < 2) return <div className={className} aria-hidden="true" />;
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = max - min || 1;
  const W = 120;
  const H = 28;
  const x = (i: number) => (i / (values.length - 1)) * W;
  const y = (v: number) => H - 3 - ((v - min) / span) * (H - 6);
  const segs: { d: string; area: string }[] = [];
  let pts: [number, number][] = [];
  const flush = () => {
    if (pts.length > 1) {
      const d = pts.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join('');
      segs.push({ d, area: `${d}L${pts.at(-1)![0].toFixed(1)},${H}L${pts[0]![0].toFixed(1)},${H}Z` });
    }
    pts = [];
  };
  values.forEach((v, i) => (v === null ? flush() : pts.push([x(i), y(v)])));
  flush();
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className={className ?? 'h-7 w-full'} role="img" aria-label={label}>
      <defs>
        <linearGradient id="pg-spark" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.35" />
          <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {segs.map((s, i) => (
        <g key={i}>
          <path d={s.area} fill="url(#pg-spark)" />
          <path d={s.d} fill="none" stroke="var(--primary)" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </g>
      ))}
    </svg>
  );
}
