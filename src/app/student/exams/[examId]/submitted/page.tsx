"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { BrandMark } from "@/components/ui/BrandMark";
import { formatDateTimeID } from "@/lib/utils";

export default function ExamSubmittedPage() {
  const params = useParams<{ examId: string }>();
  const [info, setInfo] = useState<{
    examTitle: string;
    courseName: string;
    submittedAt: string | null;
  } | null>(null);

  useEffect(() => {
    fetch(`/api/student/exams/${params.examId}`)
      .then((r) => r.json())
      .then((json) => {
        if (json?.exam) {
          setInfo({
            examTitle: json.exam.title,
            courseName: `${json.exam.course_code} · ${json.exam.course_name}`,
            submittedAt: json.session?.submitted_at ?? null,
          });
        }
      })
      .catch(() => {});
  }, [params.examId]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#EEF1FA] px-4 py-10">
      <div className="w-full max-w-lg rounded-[28px] bg-white p-8 text-center shadow-[0_24px_60px_-20px_rgba(30,41,59,0.2)]">
        <div className="flex justify-center">
          <BrandMark href="/student" />
        </div>

        <div className="mx-auto mt-6 flex h-16 w-16 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
          <CheckCircle2 className="h-9 w-9" />
        </div>

        <h1 className="mt-5 text-2xl font-extrabold text-[#1E293B]">
          Ujian Berhasil Dikumpulkan
        </h1>

        {info && (
          <div className="mt-3 space-y-1">
            <p className="text-xs font-bold uppercase tracking-wide text-[#5363EA]">
              {info.courseName}
            </p>
            <p className="text-sm font-bold text-[#1E293B]">{info.examTitle}</p>
            {info.submittedAt && (
              <p className="text-xs text-[#52607A]">
                Waktu pengumpulan: {formatDateTimeID(info.submittedAt)}
              </p>
            )}
          </div>
        )}

        <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:justify-center">
          <Link
            href="/student"
            className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#6675F7] px-6 text-sm font-semibold text-white hover:bg-[#5363EA]"
          >
            Kembali ke Dashboard Mahasiswa
          </Link>
        </div>
      </div>
    </div>
  );
}
