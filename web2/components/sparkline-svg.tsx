interface SparklineSvgProps {
  data: number[];
  width?: number;
  height?: number;
  className?: string;
  ariaLabel?: string;
}

export function SparklineSvg({
  data,
  width = 300,
  height = 76,
  className,
  ariaLabel = '7-day price trend',
}: SparklineSvgProps) {
  const values = data.filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (values.length < 2) {
    return <div className={`sparkline sparkline-empty${className ? ` ${className}` : ''}`} aria-hidden="true" />;
  }

  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const padX = 2;
  const padY = 5;
  const innerW = width - padX * 2;
  const innerH = height - padY * 2;
  const stepX = innerW / (values.length - 1);

  const points = values.map((value, index) => {
    const x = padX + index * stepX;
    const y = span > 0 ? padY + innerH - ((value - min) / span) * innerH : padY + innerH / 2;
    return [x, y] as const;
  });

  const linePath = points
    .map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`)
    .join(' ');
  const first = points[0];
  const last = points[points.length - 1];
  const areaPath = `${linePath} L${last[0].toFixed(2)},${height} L${first[0].toFixed(2)},${height} Z`;
  const trendUp = values[values.length - 1] >= values[0];

  return (
    <svg
      className={`sparkline ${trendUp ? 'sparkline-up' : 'sparkline-down'}${className ? ` ${className}` : ''}`}
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={ariaLabel}
    >
      <path className="sparkline-area" d={areaPath} />
      <path className="sparkline-line" d={linePath} />
      <circle className="sparkline-dot" cx={last[0]} cy={last[1]} r={2.6} />
    </svg>
  );
}
