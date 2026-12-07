"use client";

import React, { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ContourWavesCanvas } from "@/components/three/ContourWavesCanvas";
import { BrandMark } from "@/components/ui/BrandMark";
import { Button } from "@/components/ui/primitives";
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Hash,
  Lock,
  Mail,
  User,
  UserCheck,
  Users,
} from "lucide-react";

interface CourseBrief {
  id: string;
  course_name: string;
  course_code: string;
  lecturer_name: string;
}

function LoginFormContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialRole =
    searchParams.get("role") === "lecturer" ? "lecturer" : "student";
  const courseId = searchParams.get("courseId") ?? "";

  const [mode, setMode] = useState<"login" | "register">("login");
  const [role, setRole] = useState<"student" | "lecturer">(initialRole);
  const [fullName, setFullName] = useState("");
  const [nimUsername, setNimUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [selectedCourse, setSelectedCourse] = useState<CourseBrief | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setRole(initialRole);
    if (initialRole === "student") {
      setMode("login");
    }
  }, [initialRole]);

  useEffect(() => {
    if (!courseId) return;
    fetch("/api/courses")
      .then((r) => r.json())
      .then((data) => {
        const found = (data.courses ?? []).find(
          (c: CourseBrief) => c.id === courseId
        );
        if (found) setSelectedCourse(found);
      })
      .catch(() => {});
  }, [courseId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      if (mode === "register" && role === "lecturer") {
        const res = await fetch("/api/auth/register", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            full_name: fullName,
            email,
            password,
            role: "lecturer",
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data.error ?? "Pendaftaran gagal. Periksa kembali data Anda.");
          setSubmitting(false);
          return;
        }
        if (data.requiresEmailConfirmation) {
          setNotice(
            data.message ??
              "Pendaftaran berhasil. Silakan verifikasi email Anda sebelum masuk."
          );
          setMode("login");
          setPassword("");
          setSubmitting(false);
          return;
        }
        router.push(data.redirectTo || "/lecturer");
        router.refresh();
        return;
      }

      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          identifier: role === "student" ? nimUsername : email,
          email: role === "lecturer" ? email : undefined,
          password,
          courseId: role === "student" && courseId ? courseId : undefined,
          expectedRole: role,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Login gagal. Periksa kembali akun Anda.");
        setSubmitting(false);
        return;
      }
      router.push(
        data.redirectTo || (role === "lecturer" ? "/lecturer" : "/student")
      );
      router.refresh();
    } catch {
      setError("Koneksi terputus. Silakan coba lagi.");
      setSubmitting(false);
    }
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-[#6877F6] p-4 sm:p-6">
      <ContourWavesCanvas />

      <div className="relative z-10 w-full max-w-md rounded-[32px] border border-white/40 bg-white/15 p-2.5">
        <div className="rounded-[24px] bg-white p-6 shadow-2xl sm:p-8">
          <div className="flex items-center justify-between">
            <BrandMark href="/" />
            <Link
              href="/"
              className="inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-[#52607A] hover:bg-[#F3F5FD] hover:text-[#1E293B]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Kembali</span>
            </Link>
          </div>

          <div className="mt-6">
            <h1 className="text-2xl font-extrabold text-[#1E293B]">
              {mode === "register" && role === "lecturer"
                ? "Daftar Akun Dosen"
                : "Masuk ke Smart Exam"}
            </h1>
            <p className="mt-1 text-sm text-[#52607A]">
              {role === "student"
                ? "Masuk menggunakan Username NIM dan Password NIM yang didaftarkan dosen (contoh: 261011700719)."
                : mode === "register"
                  ? "Buat akun Dosen untuk mulai mengelola mata kuliah dan ujian."
                  : "Autentikasi akun Dosen menggunakan email akademik dan kata sandi."}
            </p>
          </div>

          {/* Auth Mode Switcher (Lecturer only; student accounts are provisioned by lecturer) */}
          {role === "lecturer" && (
            <div className="mt-4 flex items-center gap-2 border-b border-[#EDF0F7] pb-3 text-xs font-bold">
              <button
                type="button"
                onClick={() => {
                  setMode("login");
                  setError(null);
                }}
                className={`cursor-pointer rounded-full px-4 py-2 transition-colors ${
                  mode === "login"
                    ? "bg-[#EEF0FF] text-[#4352D8]"
                    : "text-[#52607A] hover:bg-[#F4F6FC]"
                }`}
              >
                Masuk
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode("register");
                  setError(null);
                  setNotice(null);
                }}
                className={`cursor-pointer rounded-full px-4 py-2 transition-colors ${
                  mode === "register"
                    ? "bg-[#EEF0FF] text-[#4352D8]"
                    : "text-[#52607A] hover:bg-[#F4F6FC]"
                }`}
              >
                Daftar Akun
              </button>
            </div>
          )}

          {/* Role Switcher */}
          <div
            role="tablist"
            aria-label="Pilih peran akun"
            className="mt-4 grid grid-cols-2 gap-1.5 rounded-full bg-[#F4F6FC] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={role === "student"}
              onClick={() => {
                setRole("student");
                setMode("login");
                setError(null);
                setNotice(null);
              }}
              className={`flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-full text-xs font-bold transition-all ${
                role === "student"
                  ? "bg-[#6675F7] text-white shadow-sm"
                  : "text-[#52607A] hover:text-[#1E293B]"
              }`}
            >
              <Users className="h-4 w-4" />
              <span>Mahasiswa</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={role === "lecturer"}
              onClick={() => {
                setRole("lecturer");
                setError(null);
                setNotice(null);
              }}
              className={`flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-full text-xs font-bold transition-all ${
                role === "lecturer"
                  ? "bg-[#6675F7] text-white shadow-sm"
                  : "text-[#52607A] hover:text-[#1E293B]"
              }`}
            >
              <UserCheck className="h-4 w-4" />
              <span>Dosen</span>
            </button>
          </div>

          {/* Selected Course Context for Student */}
          {role === "student" && selectedCourse && (
            <div className="mt-4 flex items-center gap-3 rounded-2xl bg-[#EEF0FF] px-4 py-3">
              <BookOpen className="h-5 w-5 shrink-0 text-[#4352D8]" />
              <div className="min-w-0">
                <p className="text-xs font-bold text-[#4352D8]">
                  Mata Kuliah Terpilih
                </p>
                <p className="truncate text-sm font-bold text-[#1E293B]">
                  {selectedCourse.course_name} ({selectedCourse.course_code})
                </p>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="mt-5 space-y-4">
            {mode === "register" && role === "lecturer" && (
              <div>
                <label
                  htmlFor="register-name"
                  className="mb-1.5 block text-xs font-bold text-[#1E293B]"
                >
                  Nama Lengkap
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                  <input
                    id="register-name"
                    type="text"
                    required
                    minLength={2}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Nama lengkap & gelar dosen"
                    className="h-11 w-full rounded-xl border border-[#DCE2F0] bg-[#FAFBFD] pl-10 pr-3.5 text-sm text-[#1E293B] focus:border-[#6675F7] focus:bg-white"
                  />
                </div>
              </div>
            )}

            {role === "student" ? (
              <div>
                <label
                  htmlFor="login-nim"
                  className="mb-1.5 block text-xs font-bold text-[#1E293B]"
                >
                  Username (NIM)
                </label>
                <div className="relative">
                  <Hash className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                  <input
                    id="login-nim"
                    type="text"
                    required
                    minLength={6}
                    autoComplete="username"
                    value={nimUsername}
                    onChange={(e) => setNimUsername(e.target.value)}
                    placeholder="Contoh: 261011700719"
                    className="h-11 w-full rounded-xl border border-[#DCE2F0] bg-[#FAFBFD] pl-10 pr-3.5 text-sm text-[#1E293B] focus:border-[#6675F7] focus:bg-white"
                  />
                </div>
              </div>
            ) : (
              <div>
                <label
                  htmlFor="login-email"
                  className="mb-1.5 block text-xs font-bold text-[#1E293B]"
                >
                  Email Akademik
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                  <input
                    id="login-email"
                    type="email"
                    required
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nama.dosen@kampus.ac.id"
                    className="h-11 w-full rounded-xl border border-[#DCE2F0] bg-[#FAFBFD] pl-10 pr-3.5 text-sm text-[#1E293B] focus:border-[#6675F7] focus:bg-white"
                  />
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="login-password"
                className="mb-1.5 block text-xs font-bold text-[#1E293B]"
              >
                Kata Sandi
              </label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
                <input
                  id="login-password"
                  type="password"
                  required
                  minLength={mode === "register" && role === "lecturer" ? 6 : 4}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    role === "student"
                      ? "Masukkan NIM atau kata sandi"
                      : mode === "register"
                        ? "Minimal 6 karakter"
                        : "Masukkan kata sandi"
                  }
                  className="h-11 w-full rounded-xl border border-[#DCE2F0] bg-[#FAFBFD] pl-10 pr-3.5 text-sm text-[#1E293B] focus:border-[#6675F7] focus:bg-white"
                />
              </div>
            </div>

            {notice && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5] px-3.5 py-2.5 text-xs font-semibold text-[#047857]"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{notice}</span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C]"
              >
                {error}
              </div>
            )}

            <Button
              type="submit"
              variant="primary"
              size="lg"
              disabled={submitting}
              className="w-full"
            >
              {submitting
                ? mode === "register"
                  ? "Mendaftarkan akun..."
                  : "Memverifikasi akun..."
                : mode === "register"
                  ? role === "lecturer"
                    ? "Daftar sebagai Dosen"
                    : "Daftar sebagai Mahasiswa"
                  : role === "lecturer"
                    ? "Masuk ke Dashboard Dosen"
                    : "Masuk ke Portal Mahasiswa"}
            </Button>
          </form>
        </div>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#6877F6] text-sm font-semibold text-white">
          Memuat halaman login...
        </div>
      }
    >
      <LoginFormContent />
    </Suspense>
  );
}
