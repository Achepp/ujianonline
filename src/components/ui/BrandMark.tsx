import Link from "next/link";

export function BrandMark({ href = "/" }: { href?: string }) {
  return (
    <Link
      href={href}
      className="inline-flex items-center gap-2.5 rounded-xl py-1 focus-visible:outline-2"
    >
      <span
        className="relative inline-flex h-8 w-8 shrink-0 items-center justify-center"
        aria-hidden="true"
      >
        <span className="absolute left-0 top-0.5 h-6 w-6 rounded-full bg-[#B9C3FF]" />
        <span className="absolute bottom-0 right-0 h-5 w-5 rounded-full bg-[#6675F7]" />
      </span>
      <span className="text-lg font-extrabold tracking-tight text-[#5564EA]">
        Smart Exam
      </span>
    </Link>
  );
}
