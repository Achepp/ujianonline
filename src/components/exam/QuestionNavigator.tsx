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
  const progressPercent =
    totalCount > 0 ? Math.round((answeredCount / totalCount) * 100) : 0;

  return (
    <aside
      id="question-navigator"
      aria-label="Navigasi soal dan progress pengerjaan"
      className="min-w-0 lg:col-span-4 lg:sticky lg:top-20 lg:self-start"
    >
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-xs">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-[#1E293B]">Navigasi Soal</h2>
          <span
            className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-bold tabular-nums ${
              totalCount > 0 && progressPercent === 100
                ? "bg-[#ECFDF5] text-[#065F46]"
                : "bg-[#EEF0FF] text-[#4352D8]"
            }`}
          >
            {progressPercent}%
          </span>
        </div>

        {/* Progress Bar Pengerjaan */}
        <div className="mt-4">
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-[#52607A]">
            <span>Progress Pengerjaan</span>
            <span className="tabular-nums text-[#1E293B]">
              {answeredCount} dari {totalCount} soal
            </span>
          </div>
          <div
            role="progressbar"
            aria-label="Progress pengerjaan soal"
            aria-valuenow={answeredCount}
            aria-valuemin={0}
            aria-valuemax={totalCount}
            aria-valuetext={`${answeredCount} dari ${totalCount} soal terjawab (${progressPercent}%)`}
            className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-[#E2E8F0]"
          >
            <div
              className="h-full rounded-full bg-[#15803D] transition-[width] duration-300 ease-out"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>

        {/* Ringkasan Terjawab & Belum Dijawab */}
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <div className="rounded-xl border border-[#15803D]/25 bg-[#ECFDF5] px-3 py-2.5">
            <p className="text-xs font-semibold text-[#065F46]">Terjawab</p>
            <p className="mt-0.5 text-lg font-extrabold text-[#065F46] tabular-nums">
              {answeredCount}
            </p>
          </div>
          <div className="rounded-xl border border-[#64748B]/30 bg-[#F1F5F9] px-3 py-2.5">
            <p className="text-xs font-semibold text-[#334155]">
              Belum Dijawab
            </p>
            <p className="mt-0.5 text-lg font-extrabold text-[#1E293B] tabular-nums">
              {unansweredCount}
            </p>
          </div>
        </div>

        {flaggedCount > 0 && (
          <div className="mt-2.5 flex items-center justify-between rounded-xl border border-[#C2410C]/30 bg-[#FFEDD5] px-3 py-2 text-xs font-semibold text-[#7C2D12]">
            <span className="inline-flex items-center gap-1.5">
              <Flag className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Ditandai untuk ditinjau</span>
            </span>
            <span className="tabular-nums font-bold">{flaggedCount} soal</span>
          </div>
        )}

        {/* Daftar Nomor Soal Dinamis */}
        {questions.length === 0 ? (
          <div className="mt-4 rounded-xl border border-slate-200 bg-[#F8FAFC] p-4 text-center text-xs text-[#52607A]">
            Belum ada soal pada ujian ini.
          </div>
        ) : (
          <div
            role="group"
            aria-label="Daftar nomor soal"
            className="course-scroll mt-4 grid max-h-[320px] grid-cols-5 gap-2 overflow-y-auto p-1 sm:grid-cols-7 md:grid-cols-10 lg:grid-cols-5"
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

              let stateClass =
                "border border-[#64748B] bg-[#F1F5F9] text-[#334155] hover:bg-[#E2E8F0]";
              if (isActive) {
                stateClass =
                  "bg-[#9333EA] text-white ring-2 ring-[#9333EA]/35 ring-offset-2 hover:bg-[#7E22CE]";
              } else if (isFlagged) {
                stateClass = "bg-[#C2410C] text-white hover:bg-[#9A3412]";
              } else if (isAnswered) {
                stateClass = "bg-[#15803D] text-white hover:bg-[#166534]";
              }

              return (
                <button
                  key={q.id}
                  type="button"
                  onClick={() => onSelect(idx)}
                  aria-current={isActive ? "step" : undefined}
                  aria-label={accessibleLabel}
                  title={accessibleLabel}
                  className={`relative flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-xl text-sm font-bold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7E22CE] ${stateClass}`}
                >
                  <span>{q.question_order}</span>
                  {isActive && isFlagged && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-1 -right-1 h-3 w-3 rounded-full bg-[#EA580C] ring-2 ring-white"
                    />
                  )}
                  {!isActive && isFlagged && (
                    <Flag
                      aria-hidden="true"
                      className="absolute top-1 right-1 h-2.5 w-2.5 opacity-90"
                    />
                  )}
                  {!isActive && !isFlagged && isAnswered && (
                    <Check
                      aria-hidden="true"
                      className="absolute top-1 right-1 h-2.5 w-2.5 opacity-90"
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Keterangan Warna Status */}
        <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-2 border-t border-slate-100 pt-4 text-xs text-[#334155]">
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-3 w-3 shrink-0 rounded-sm bg-[#15803D]"
            />
            <span>Sudah dijawab</span>
          </div>
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-3 w-3 shrink-0 rounded-sm border border-[#64748B] bg-[#F1F5F9]"
            />
            <span>Belum dijawab</span>
          </div>
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-3 w-3 shrink-0 rounded-sm bg-[#9333EA]"
            />
            <span>Sedang aktif</span>
          </div>
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="h-3 w-3 shrink-0 rounded-sm bg-[#C2410C]"
            />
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
