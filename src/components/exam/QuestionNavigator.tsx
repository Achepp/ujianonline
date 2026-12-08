"use client";

import { memo } from "react";
import { Check, Flag } from "lucide-react";

export interface NavigatorQuestion {
  id: string;
  question_order: number;
}

export interface QuestionNavigatorProps {
  questions: NavigatorQuestion[];
  answeredSet: Set<string>;
  flaggedSet: Set<string>;
  activeIndex: number;
  onSelect: (index: number) => void;
}

export const QuestionNavigator = memo(function QuestionNavigator({
  questions,
  answeredSet,
  flaggedSet,
  activeIndex,
  onSelect,
}: QuestionNavigatorProps) {
  const totalCount = questions.length;
  const answeredCount = questions.reduce(
    (count, q) => (answeredSet.has(q.id) ? count + 1 : count),
    0
  );
  const unansweredCount = Math.max(0, totalCount - answeredCount);
  const flaggedCount = questions.reduce(
    (count, q) => (flaggedSet.has(q.id) ? count + 1 : count),
    0
  );

  const rawPercent = totalCount > 0 ? (answeredCount / totalCount) * 100 : 0;
  const roundedPercent = Math.round(rawPercent * 10) / 10;
  const formattedPercent = Number.isInteger(roundedPercent)
    ? `${roundedPercent}%`
    : `${roundedPercent.toFixed(1)}%`;

  return (
    <aside
      id="question-navigator"
      aria-label="Navigasi soal dan progress pengerjaan"
      className="min-w-0 lg:col-span-4 lg:sticky lg:top-20 lg:self-start"
    >
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        {/* Top Progress Summary Card */}
        <div className="rounded-2xl bg-[#EDF2FA] px-5 py-6 text-center">
          <p className="text-4xl font-extrabold tracking-tight text-[#111827] tabular-nums">
            {formattedPercent}
          </p>
          <p className="mt-1.5 text-xs font-medium text-[#475569]">
            {answeredCount} dari {totalCount} soal terjawab
          </p>

          <div
            role="progressbar"
            aria-label="Progress pengerjaan soal"
            aria-valuenow={answeredCount}
            aria-valuemin={0}
            aria-valuemax={totalCount}
            aria-valuetext={`${answeredCount} dari ${totalCount} soal terjawab (${formattedPercent})`}
            className="mt-4 h-2 w-full overflow-hidden rounded-full bg-[#DCE4F5]"
          >
            <div
              className="h-full rounded-full bg-[#15803D] transition-[width] duration-300 ease-out"
              style={{ width: `${Math.min(100, Math.max(0, rawPercent))}%` }}
            />
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs font-semibold tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-[#166534]">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-[#15803D]"
              />
              <span>Terjawab: {answeredCount}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-[#475569]">
              <span
                aria-hidden="true"
                className="h-2 w-2 rounded-full bg-[#64748B]"
              />
              <span>Belum: {unansweredCount}</span>
            </span>
            {flaggedCount > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[#9A3412]">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 rounded-full bg-[#C2410C]"
                />
                <span>Ditinjau: {flaggedCount}</span>
              </span>
            )}
          </div>
        </div>

        {/* Vertical Question List */}
        {questions.length === 0 ? (
          <div className="mt-5 rounded-xl border border-slate-200 bg-[#F8FAFC] p-4 text-center text-xs text-[#52607A]">
            Belum ada soal pada ujian ini.
          </div>
        ) : (
          <div
            role="group"
            aria-label="Daftar nomor soal"
            className="course-scroll mt-5 max-h-[380px] space-y-2.5 overflow-y-auto p-1"
          >
            {questions.map((q, idx) => {
              const isActive = idx === activeIndex;
              const isAnswered = answeredSet.has(q.id);
              const isFlagged = flaggedSet.has(q.id);

              const stateParts = [`Soal ${q.question_order}`];
              if (isActive) stateParts.push("sedang aktif");
              stateParts.push(isAnswered ? "sudah dijawab" : "belum dijawab");
              if (isFlagged) stateParts.push("ditandai untuk ditinjau");
              const accessibleLabel = stateParts.join(", ");

              let rowClass =
                "border border-transparent bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]";
              if (isActive) {
                rowClass =
                  "border-2 border-[#7C3AED] bg-[#F5F3FF] text-[#4C1D95]";
              } else if (isFlagged) {
                rowClass =
                  "border border-[#FDBA74] bg-[#FFF7ED] text-[#7C2D12] hover:bg-[#FFEDD5]";
              } else if (isAnswered) {
                rowClass =
                  "border border-transparent bg-[#EDF2FA] text-[#1E293B] hover:bg-[#E2EAF7]";
              }

              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => onSelect(idx)}
                  aria-current={isActive ? "step" : undefined}
                  aria-label={accessibleLabel}
                  title={accessibleLabel}
                  className={`flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C3AED] ${rowClass}`}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    {isActive ? (
                      isFlagged ? (
                        <span
                          aria-hidden="true"
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#C2410C] text-white"
                        >
                          <Flag className="h-3.5 w-3.5" />
                        </span>
                      ) : isAnswered ? (
                        <span
                          aria-hidden="true"
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#15803D] text-white"
                        >
                          <Check className="h-3.5 w-3.5 stroke-[2.75]" />
                        </span>
                      ) : (
                        <span
                          aria-hidden="true"
                          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-[#7C3AED] bg-white"
                        >
                          <span className="h-2 w-2 rounded-full bg-[#7C3AED]" />
                        </span>
                      )
                    ) : isFlagged ? (
                      <span
                        aria-hidden="true"
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#C2410C] text-white"
                      >
                        <Flag className="h-3.5 w-3.5" />
                      </span>
                    ) : isAnswered ? (
                      <span
                        aria-hidden="true"
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#15803D] text-white"
                      >
                        <Check className="h-3.5 w-3.5 stroke-[2.75]" />
                      </span>
                    ) : (
                      <span
                        aria-hidden="true"
                        className="h-6 w-6 shrink-0 rounded-full border-2 border-[#94A3B8] bg-white"
                      />
                    )}

                    <span className="text-sm font-semibold">
                      Soal {q.question_order}
                    </span>
                  </span>

                  {isActive ? (
                    <span className="shrink-0 text-[11px] font-bold text-[#5B21B6]">
                      Aktif
                    </span>
                  ) : isFlagged ? (
                    <span className="shrink-0 text-[11px] font-bold text-[#9A3412]">
                      Ditinjau
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        )}

        {/* Keterangan Status */}
        <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-slate-100 pt-4 text-xs text-[#334155]">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-[#15803D] text-white"
            >
              <Check className="h-2.5 w-2.5 stroke-[3]" />
            </span>
            <span>Sudah dijawab</span>
          </div>
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-3.5 w-3.5 shrink-0 rounded-full border-2 border-[#94A3B8] bg-white"
            />
            <span>Belum dijawab</span>
          </div>
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-3.5 w-3.5 shrink-0 rounded-full border-2 border-[#7C3AED] bg-[#F5F3FF]"
            />
            <span>Sedang aktif</span>
          </div>
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full bg-[#C2410C] text-white"
            >
              <Flag className="h-2 w-2" />
            </span>
            <span>Ditandai ditinjau</span>
          </div>
        </div>

        <div className="mt-4 border-t border-slate-100 pt-4 text-xs text-[#52607A]">
          <p className="font-semibold text-[#1E293B]">Pengawasan Aktif</p>
          <p className="mt-1 leading-relaxed">
            Copy-paste, perpindahan tab, dan status layar penuh dicatat
            otomatis selama sesi berlangsung.
          </p>
        </div>
      </div>
    </aside>
  );
});
