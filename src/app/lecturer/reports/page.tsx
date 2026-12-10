"use client";

import { useEffect, useState } from "react";
import { Download, FileSpreadsheet, History } from "lucide-react";
import { AppShell } from "@/components/ui/AppShell";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { getLecturerNavItems } from "@/components/lecturer/lecturer-nav";
import { formatDateTimeID } from "@/lib/utils";

interface ReportData {
  exams: Array<{ id: string; title: string }>;
  summary: {
    total_sessions: number;
    approved_count: number;
    average_score: number | null;
    total_flagged_activities: number;
  };
  rows: Array<{
    session_id: string;
    course_code: string;
    course_name: string;
    exam_title: string;
    student_number: string;
    student_name: string;
    session_status: string;
    submitted_at: string;
    total_score: number | null;
    grading_status: string;
    activity_count: number;
    high_severity_count: number;
  }>;
  audit_logs: Array<{
    id: string;
    actor_name: string;
    action: string;
    entity_type: string;
    created_at: string;
  }>;
}

export default function LecturerReportsPage() {
  const [data, setData] = useState<ReportData | null>(null);
  const [lecturerName, setLecturerName] = useState("Dosen");
  const [lecturerAvatar, setLecturerAvatar] = useState<string | null>(null);
  const [examId, setExamId] = useState("");
  const [loading, setLoading] = useState(true);

  const loadReports = async (filterExam?: string) => {
    setLoading(true);
    try {
      const q = filterExam ? `?examId=${encodeURIComponent(filterExam)}` : "";
      const res = await fetch(`/api/lecturer/reports${q}`);
      if (res.ok) {
        setData(await res.json());
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => {
        if (j.user?.full_name) setLecturerName(j.user.full_name);
        if (j.user) setLecturerAvatar(j.user.avatar_url ?? null);
      })
      .catch(() => {});
    loadReports();
  }, []);

  const exportUrl = `/api/lecturer/reports?format=csv${
    examId ? `&examId=${encodeURIComponent(examId)}` : ""
  }`;

  return (
    <AppShell
      navItems={getLecturerNavItems()}
      brandHref="/lecturer"
      user={{
        full_name: lecturerName,
        roleLabel: "Dosen Pengampu",
        avatar_url: lecturerAvatar,
      }}
      onAvatarChange={setLecturerAvatar}
      topAction={
        <a
          href={exportUrl}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[#6675F7] px-5 text-sm font-semibold text-white shadow-[0_8px_18px_-6px_rgba(102,117,247,0.55)] hover:bg-[#5363EA]"
        >
          <Download className="h-4 w-4" />
          <span>Ekspor CSV</span>
        </a>
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-[#1E293B]">
            Laporan & Audit Log
          </h1>
          <p className="mt-1 text-sm text-[#52607A]">
            Rekapitulasi nilai ujian, catatan aktivitas, dan riwayat perubahan
            nilai dosen.
          </p>
        </div>

        {data && data.exams.length > 0 && (
          <select
            aria-label="Filter ujian untuk laporan"
            value={examId}
            onChange={(e) => {
              setExamId(e.target.value);
              loadReports(e.target.value || undefined);
            }}
            className="h-11 w-full max-w-full min-w-0 truncate rounded-full border border-slate-200 bg-white px-4 text-sm font-semibold text-[#1E293B] sm:w-auto sm:max-w-xs"
          >
            <option value="">Semua Ujian</option>
            {data.exams.map((ex) => (
              <option key={ex.id} value={ex.id}>
                {ex.title}
              </option>
            ))}
          </select>
        )}
      </div>

      {loading || !data ? (
        <div className="mt-6 rounded-2xl bg-white p-10 text-center text-sm text-[#52607A]">
          Memuat laporan hasil ujian...
        </div>
      ) : (
        <div className="mt-6 space-y-6">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-2xl bg-white p-4">
              <p className="text-xs text-[#52607A]">Total Sesi Ujian</p>
              <p className="mt-1 text-2xl font-extrabold text-[#1E293B]">
                {data.summary.total_sessions}
              </p>
            </div>
            <div className="rounded-2xl bg-white p-4">
              <p className="text-xs text-[#52607A]">Nilai Disetujui</p>
              <p className="mt-1 text-2xl font-extrabold text-emerald-700">
                {data.summary.approved_count}
              </p>
            </div>
            <div className="rounded-2xl bg-white p-4">
              <p className="text-xs text-[#52607A]">Rata-rata Nilai</p>
              <p className="mt-1 text-2xl font-extrabold text-[#4352D8]">
                {data.summary.average_score ?? "-"}
              </p>
            </div>
            <div className="rounded-2xl bg-white p-4">
              <p className="text-xs text-[#52607A]">Aktivitas Tercatat</p>
              <p className="mt-1 text-2xl font-extrabold text-amber-700">
                {data.summary.total_flagged_activities}
              </p>
            </div>
          </div>

          {/* Results Table */}
          <div className="rounded-2xl bg-white p-5">
            <h2 className="mb-4 flex items-center gap-2 text-base font-bold text-[#1E293B]">
              <FileSpreadsheet className="h-4 w-4 text-[#6675F7]" />
              <span>Rekap Hasil Ujian</span>
            </h2>
            {data.rows.length === 0 ? (
              <p className="py-8 text-center text-sm text-[#52607A]">
                Belum ada data sesi ujian untuk ditampilkan.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-xs font-bold uppercase text-[#52607A]">
                      <th className="py-3 pr-3">Mahasiswa</th>
                      <th className="py-3 px-3">Ujian</th>
                      <th className="py-3 px-3">Status</th>
                      <th className="py-3 px-3">Nilai</th>
                      <th className="py-3 pl-3">Aktivitas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.rows.map((r) => (
                      <tr key={r.session_id}>
                        <td className="py-3 pr-3">
                          <p className="font-bold text-[#1E293B]">
                            {r.student_name}
                          </p>
                          <p className="text-xs text-[#52607A]">
                            NIM {r.student_number}
                          </p>
                        </td>
                        <td className="py-3 px-3">
                          <p className="font-medium text-[#1E293B]">
                            {r.exam_title}
                          </p>
                          <p className="text-xs text-[#52607A]">
                            {r.course_code} · {r.course_name}
                          </p>
                        </td>
                        <td className="py-3 px-3">
                          <StatusBadge
                            tone={
                              r.grading_status === "approved"
                                ? "green"
                                : r.grading_status === "ai_graded"
                                  ? "indigo"
                                  : "slate"
                            }
                          >
                            {r.grading_status}
                          </StatusBadge>
                        </td>
                        <td className="py-3 px-3 font-extrabold text-[#1E293B]">
                          {r.total_score ?? "-"}
                        </td>
                        <td className="py-3 pl-3 text-xs text-[#52607A]">
                          {r.activity_count} kejadian
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Audit Logs */}
          <div className="rounded-2xl bg-white p-5">
            <h2 className="mb-4 flex items-center gap-2 text-base font-bold text-[#1E293B]">
              <History className="h-4 w-4 text-[#6675F7]" />
              <span>Audit Log Perubahan Data</span>
            </h2>
            <div className="space-y-2">
              {data.audit_logs.map((log) => (
                <div
                  key={log.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F8FAFE] px-4 py-2.5 text-xs"
                >
                  <div>
                    <span className="font-bold text-[#1E293B]">
                      {log.actor_name}
                    </span>{" "}
                    <span className="text-[#52607A]">melakukan</span>{" "}
                    <span className="font-semibold text-[#4352D8]">
                      {log.action}
                    </span>{" "}
                    <span className="text-[#52607A]">({log.entity_type})</span>
                  </div>
                  <span className="text-[#64748B]">
                    {formatDateTimeID(log.created_at)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
}
