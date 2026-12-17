import { level } from "@/lib/format";

// Keep complete utility names so Tailwind generates every step of level().
const meterWidths = [
  "w-0",
  "w-1/10",
  "w-2/10",
  "w-3/10",
  "w-4/10",
  "w-5/10",
  "w-6/10",
  "w-7/10",
  "w-8/10",
  "w-9/10",
  "w-full",
];
const sparkHeights = [
  "h-0",
  "h-1/10",
  "h-2/10",
  "h-3/10",
  "h-4/10",
  "h-5/10",
  "h-6/10",
  "h-7/10",
  "h-8/10",
  "h-9/10",
  "h-full",
];

export function Meter({
  value,
  max,
  className,
  title,
}: {
  value: number;
  max: number;
  className?: string;
  title?: string;
}) {
  return (
    <span
      className={className ? `meter ${className}` : "meter"}
      aria-hidden
      title={title}
    >
      <i className={meterWidths[level(value, max)]} />
    </span>
  );
}

export function Sparkline({
  values,
  label,
  className,
  slotTitle,
}: {
  values: (number | null)[];
  label: string;
  className?: string;
  slotTitle?: (index: number) => string;
}) {
  const present = values.filter((v): v is number => v !== null);
  if (present.length === 0) return null;
  const max = Math.max(...present, 0);

  return (
    <span
      className={className ? `spark ${className}` : "spark"}
      role="img"
      aria-label={label}
    >
      {values.map((value, index) => (
        <span className="spark-slot" key={index} title={slotTitle?.(index)}>
          <i className={sparkHeights[level(value ?? 0, max)]} />
        </span>
      ))}
    </span>
  );
}
