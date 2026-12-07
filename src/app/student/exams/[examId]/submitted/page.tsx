"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { CheckCircle2, RotateCcw } from "lucide-react";
import { BrandMark } from "@/components/ui/BrandMark";
import { formatDateTimeID } from "@/lib/utils";

export default function ExamSubmittedPage() {
  const params = useParams<{ examId: string }>();
  const [info, setInfo] = useState<{
    examTitle: string;
    courseName: string;
    submittedAt: string | null;
    sessionStatus: string | null;
    examStatus: string | null;
  } | null>(null);

  useEffect(() => {
    fetch(`/api/student/exams/${params.examId}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        if (json?.exam) {
          setInfo({
            examTitle: json.exam.title,
            courseName: `${json.exam.course_code} · ${json.exam.course_name}`,
            submittedAt: json.session?.submitted_at ?? null,
            sessionStatus: json.session?.status ?? null,
            examStatus: json.exam.status ?? null,
          });
        }
      })
      .catch(() => {});
  }, [params.examId]);

  const isReopened = Boolean(
    info?.sessionStatus &&
      info.sessionStatus !== "submitted" &&
      info.sessionStatus !== "time_expired" &&
      (info.examStatus === "published" || info.examStatus === "ongoing")
  );

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#EEF1FA] px-4 py-10">
      <div className="w-full max-w-lg rounded-[28px] bg-white p-8 text-center shadow-[0_24px_60px_-20px_rgba(30,41,59,0.2)]">
        <div className="flex justify-center">
          <BrandMark href="/student" />
        </div>

        <div
          className={`mx-auto mt-6 flex h-16 w-16 items-center justify-center rounded-full ${
            isReopened
              ? "bg-amber-50 text-amber-600"
              : "bg-emerald-50 text-emerald-600"
          }`}
        >
          {isReopened ? (
            <RotateCcw className="h-9 w-9" />
          ) : (
            <CheckCircle2 className="h-9 w-9" />
          )}
        </div>

        <h1 className="mt-5 text-2xl font-extrabold text-[#1E293B]">
          {isReopened ? "Sesi Ujian Dibuka Ulang" : "Ujian Berhasil Dikumpulkan"}
        </h1>

        {info && (
          <div className="mt-3 space-y-1">
            <p className="text-xs font-bold uppercase tracking-wide text-[#5363EA]">
              {info.courseName}
            </p>
            <p className="text-sm font-bold text-[#1E293B]">{info.examTitle}</p>
            {isReopened ? (
              <p className="pt-1 text-xs leading-relaxed text-[#52607A]">
                Dosen pengampu telah membuka kembali sesi ujian Anda. Anda dapat
                melanjutkan pengerjaan soal selama sisa waktu masih tersedia.
              </p>
            ) : (
              info.submittedAt && (
                <p className="text-xs text-[#52607A]">
                  Waktu pengumpulan: {formatDateTimeID(info.submittedAt)}
                </p>
              )
            )}
          </div>
        )}

        <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:justify-center">
          {isReopened && (
            <Link
              href={`/student/exams/${params.examId}`}
              className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#6675F7] px-6 text-sm font-semibold text-white hover:bg-[#5363EA]"
            >
              Lanjutkan Ujian
            </Link>
          )}
          <Link
            href="/student"
            className={`inline-flex min-h-11 items-center justify-center rounded-full px-6 text-sm font-semibold ${
              isReopened
                ? "border border-slate-200 bg-white text-[#1E293B] hover:bg-slate-50"
                : "bg-[#6675F7] text-white hover:bg-[#5363EA]"
            }`}
          >
            Kembali ke Dashboard Mahasiswa
          </Link>
        </div>
      </div>
    </div>
  );
}
