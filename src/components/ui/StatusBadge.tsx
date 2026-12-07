import { cn } from "@/lib/utils";

type Tone = "indigo" | "green" | "amber" | "red" | "slate";

const toneStyles: Record<Tone, string> = {
  indigo: "bg-[#EEF0FF] text-[#4352D8]",
  green: "bg-[#ECFDF5] text-[#047857]",
  amber: "bg-[#FFFBEB] text-[#B45309]",
  red: "bg-[#FEF2F2] text-[#B91C1C]",
  slate: "bg-[#F1F5F9] text-[#475569]",
};

export function StatusBadge({
  tone,
  children,
  className,
}: {
  tone: Tone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold whitespace-nowrap",
        toneStyles[tone],
        className
      )}
    >
      {children}
    </span>
  );
}
