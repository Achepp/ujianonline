"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { BrandMark } from "@/components/ui/BrandMark";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Button, StatePanel } from "@/components/ui/primitives";
import { formatDateTimeID } from "@/lib/utils";
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  FileText,
  Maximize2,
  Play,
  ShieldAlert,
} from "lucide-react";

interface ExamInstructionResponse {
  exam: {
    id: string;
    title: string;
    description: string;
    instructions: string;
    duration_minutes: number;
    start_time: string;
    end_time: string;
    status: string;
    question_count: number;
    course_name: string;
    course_code: string;
    monitoring_config: {
      detectCopyPaste: boolean;
      detectTabSwitch: boolean;
      requireFullscreen: boolean;
    };
  };
  session: {
    id: string;
    status: string;
    submitted_at: string | null;
  } | null;
}

export default function ExamInstructionPage() {
  const params = useParams<{ examId: string }>();
  const router = useRouter();
  const [data, setData] = useState<ExamInstructionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/student/exams/${params.examId}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? "Ujian tidak dapat diakses.");
        if (
          json.session?.status === "submitted" ||
          json.session?.status === "time_expired"
        ) {
          router.replace(`/student/exams/${params.examId}/submitted`);
          return;
        }
        setData(json);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Gagal memuat instruksi.");
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [params.examId, router]);

  const handleStartExam = async () => {
    setStarting(true);
    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen().catch(() => {});
      }
      router.push(`/student/exams/${params.examId}/workspace`);
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F4F6FC] px-4 py-6 sm:px-6 lg:py-10">
      <div className="mx-auto max-w-3xl">
        <div className="mb-6 flex items-center justify-between">
          <BrandMark href="/student" />
          <Link
            href="/student"
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-white px-4 text-xs font-semibold text-[#52607A] shadow-xs hover:text-[#1E293B]"
          >
            <ArrowLeft className="h-4 w-4" />
            <span>Kembali ke Dashboard</span>
          </Link>
        </div>

        {loading ? (
          <StatePanel
            variant="loading"
            title="Memuat instruksi ujian"
            message="Memverifikasi akses mata kuliah dan detail sesi ujian."
          />
        ) : error || !data ? (
          <StatePanel
            variant="error"
            title="Ujian tidak tersedia"
            message={error ?? "Data ujian tidak ditemukan."}
            action={
              <Link href="/student">
                <Button variant="primary">Kembali</Button>
              </Link>
            }
          />
        ) : (
          <div className="rounded-[26px] border border-[#E6EBF5] bg-white p-6 shadow-sm sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StatusBadge tone="indigo">
                {data.exam.course_code} · {data.exam.course_name}
              </StatusBadge>
              <StatusBadge tone="green">Siap Dikerjakan</StatusBadge>
            </div>

            <h1 className="mt-4 text-2xl font-extrabold text-[#1E293B]">
              {data.exam.title}
            </h1>
            <p className="mt-1.5 text-sm text-[#52607A]">
              {data.exam.description}
            </p>

            {/* Key Exam Info */}
            <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-2xl bg-[#F4F6FC] p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#52607A]">
                  <Clock className="h-4 w-4 text-[#5363EA]" />
                  <span>Durasi Ujian</span>
                </div>
                <p className="mt-1.5 text-lg font-extrabold text-[#1E293B]">
                  {data.exam.duration_minutes} Menit
                </p>
              </div>
              <div className="rounded-2xl bg-[#F4F6FC] p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#52607A]">
                  <FileText className="h-4 w-4 text-[#5363EA]" />
                  <span>Total Soal</span>
                </div>
                <p className="mt-1.5 text-lg font-extrabold text-[#1E293B]">
                  {data.exam.question_count} Esai
                </p>
              </div>
              <div className="rounded-2xl bg-[#F4F6FC] p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#52607A]">
                  <Maximize2 className="h-4 w-4 text-[#5363EA]" />
                  <span>Batas Akhir</span>
                </div>
                <p className="mt-1.5 text-sm font-bold text-[#1E293B]">
                  {formatDateTimeID(data.exam.end_time)}
                </p>
              </div>
            </div>

            {/* Instructions */}
            <div className="mt-6 rounded-2xl border border-[#EDF0F7] p-5">
              <h2 className="text-sm font-bold text-[#1E293B]">
                Petunjuk Pengerjaan
              </h2>
              <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-[#475569]">
                {data.exam.instructions}
              </p>
            </div>

            {/* Monitoring & Privacy Notice (PRD 8.4) */}
            <div className="mt-5 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] p-4">
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" />
                <div className="text-xs leading-relaxed text-[#78350F]">
                  <p className="font-bold text-[#92400E]">
                    Pemberitahuan Pencatatan Aktivitas Browser
                  </p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4">
                    <li>
                      Aktivitas copy, paste, cut, klik kanan, dan drag-and-drop
                      teks selama ujian akan dicatat.
                    </li>
                    <li>
                      Perpindahan tab, berpindah aplikasi, atau keluar dari mode
                      layar penuh (fullscreen) akan dikirimkan ke dashboard dosen.
                    </li>
                    <li>
                      Timer dihitung berdasarkan waktu server. Ketika waktu habis,
                      jawaban yang tersimpan dikumpulkan otomatis.
                    </li>
                  </ul>
                </div>
              </div>
            </div>

            {/* Consent Checkbox */}
            <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-[#E6EBF5] p-3.5 text-sm text-[#1E293B]">
              <input
                type="checkbox"
                checked={agreed}
                onChange={(e) => setAgreed(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-[#6675F7]"
              />
              <span>
                Saya telah membaca seluruh instruksi ujian dan memahami bahwa
                aktivitas browser selama ujian dicatat oleh sistem.
              </span>
            </label>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-[#52607A]">
                <AlertTriangle className="h-4 w-4 text-[#D97706]" />
                <span>Timer dimulai segera setelah tombol ditekan.</span>
              </div>
              <Button
                variant="primary"
                size="lg"
                disabled={!agreed || starting}
                onClick={handleStartExam}
              >
                <Play className="h-4 w-4" />
                <span>{starting ? "Memulai sesi..." : "Mulai Ujian"}</span>
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
