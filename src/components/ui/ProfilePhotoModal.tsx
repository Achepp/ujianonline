"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, Loader2, Trash2, Upload } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { prepareAvatarFile } from "@/lib/avatar-image";
import { cn } from "@/lib/utils";

interface ProfilePhotoModalProps {
  open: boolean;
  onClose: () => void;
  userName: string;
  roleLabel: string;
  currentAvatarUrl: string | null;
  onSuccess: (nextAvatarUrl: string | null) => void;
}

export function ProfilePhotoModal({
  open,
  onClose,
  userName,
  roleLabel,
  currentAvatarUrl,
  onSuccess,
}: ProfilePhotoModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const busy = preparing || uploading || deleting;

  const clearSelection = useCallback(() => {
    setSelectedFile(null);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    if (!open) {
      clearSelection();
      setError(null);
      setNotice(null);
      setIsDragging(false);
    }
  }, [open, clearSelection]);

  const handleSelectFile = async (file: File | null | undefined) => {
    if (!file || busy) return;
    setError(null);
    setNotice(null);
    setPreparing(true);
    try {
      const prepared = await prepareAvatarFile(file);
      const nextPreviewUrl = URL.createObjectURL(prepared);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextPreviewUrl;
      });
      setSelectedFile(prepared);
    } catch (err) {
      clearSelection();
      setError(
        err instanceof Error
          ? err.message
          : "Gagal memproses file gambar. Pilih gambar JPG, PNG, atau WebP."
      );
    } finally {
      setPreparing(false);
    }
  };

  const handleUpload = async () => {
    if (!selectedFile || busy) return;
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      const formData = new FormData();
      formData.append("file", selectedFile);

      const res = await fetch("/api/profile/avatar", {
        method: "POST",
        body: formData,
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error ?? "Gagal mengunggah foto profil.");
      }

      const nextUrl =
        typeof json.avatar_url === "string" ? json.avatar_url : null;
      clearSelection();
      setNotice("Foto profil berhasil diperbarui.");
      onSuccess(nextUrl);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Koneksi gagal saat mengunggah foto profil."
      );
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async () => {
    if (!currentAvatarUrl || busy) return;
    setDeleting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/profile/avatar", {
        method: "DELETE",
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error ?? "Gagal menghapus foto profil.");
      }
      clearSelection();
      setNotice("Foto profil berhasil dihapus. Avatar kembali ke inisial.");
      onSuccess(null);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Koneksi gagal saat menghapus foto profil."
      );
    } finally {
      setDeleting(false);
    }
  };

  const displayUrl = previewUrl ?? currentAvatarUrl;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title="Foto Profil Akun"
      subtitle="Perbarui foto profil Anda. Gambar otomatis dipotong persegi agar tampil rapi."
      maxWidthClass="max-w-md"
    >
      <div className="space-y-5">
        {/* Current / Preview Avatar Header */}
        <div className="flex flex-col items-center rounded-2xl bg-[#F7F9FD] px-5 py-6 text-center">
          <div className="relative">
            <UserAvatar
              name={userName}
              avatarUrl={displayUrl}
              size="xl"
              className="ring-4 ring-white shadow-sm"
            />
            <span
              className="absolute right-0 bottom-0 flex h-8 w-8 items-center justify-center rounded-full border-2 border-white bg-[#6675F7] text-white shadow-xs"
              aria-hidden="true"
            >
              <Camera className="h-4 w-4" />
            </span>
          </div>

          <p className="mt-3 text-base font-bold text-[#1E293B]">{userName}</p>
          <p className="text-xs font-semibold text-[#52607A]">{roleLabel}</p>

          {!previewUrl && (
            <p className="mt-2 text-xs text-[#52607A]">
              {currentAvatarUrl
                ? "Foto profil aktif sedang digunakan."
                : "Saat ini menggunakan avatar inisial. Pilih gambar untuk menggantinya."}
            </p>
          )}
        </div>

        {/* File Dropzone */}
        <div>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={busy}
            aria-label="Pilih file foto profil"
            className="sr-only"
            onChange={(e) => {
              const file = e.target.files?.[0];
              void handleSelectFile(file);
            }}
          />

          <button
            type="button"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            onDragOver={(e) => {
              e.preventDefault();
              if (!busy) setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const file = e.dataTransfer.files?.[0];
              void handleSelectFile(file);
            }}
            className={cn(
              "flex min-h-28 w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed px-4 py-5 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6675F7] disabled:cursor-not-allowed disabled:opacity-60",
              isDragging
                ? "border-[#6675F7] bg-[#EEF0FF]"
                : "border-[#DCE2F0] bg-white hover:border-[#6675F7] hover:bg-[#F7F9FD]"
            )}
          >
            {preparing ? (
              <>
                <Loader2 className="h-6 w-6 animate-spin text-[#6675F7]" />
                <span className="text-sm font-semibold text-[#1E293B]">
                  Memproses gambar...
                </span>
              </>
            ) : (
              <>
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#EEF0FF] text-[#4453D6]">
                  <Upload className="h-5 w-5" />
                </span>
                <span className="text-sm font-semibold text-[#1E293B]">
                  {selectedFile
                    ? "Pilih gambar lain"
                    : "Klik atau seret foto ke area ini"}
                </span>
                <span className="text-xs text-[#52607A]">
                  Format JPG, PNG, atau WebP (maksimal 2 MB)
                </span>
              </>
            )}
          </button>
        </div>

        {/* Status / Error / Success Feedback */}
        {error && (
          <div
            role="alert"
            className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-700"
          >
            {error}
          </div>
        )}

        {notice && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-700"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          {currentAvatarUrl && !selectedFile ? (
            <button
              type="button"
              disabled={busy}
              onClick={handleDelete}
              className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full border border-rose-200 bg-rose-50 px-4 text-sm font-semibold text-rose-700 transition-colors hover:bg-rose-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {deleting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>Menghapus foto...</span>
                </>
              ) : (
                <>
                  <Trash2 className="h-4 w-4" />
                  <span>Hapus Foto</span>
                </>
              )}
            </button>
          ) : (
            <div />
          )}

          <div className="flex items-center gap-2">
            {selectedFile ? (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={clearSelection}
                  className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full border border-[#DCE2F0] bg-white px-4 text-sm font-semibold text-[#1E293B] transition-colors hover:bg-[#F5F7FC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6675F7] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleUpload}
                  className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-[#6675F7] px-5 text-sm font-semibold text-white shadow-[0_8px_18px_-6px_rgba(102,117,247,0.55)] transition-colors hover:bg-[#5363EA] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6675F7] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {uploading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Mengunggah foto...</span>
                    </>
                  ) : (
                    <span>Simpan Foto</span>
                  )}
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={busy}
                onClick={onClose}
                className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full border border-[#DCE2F0] bg-white px-5 text-sm font-semibold text-[#1E293B] transition-colors hover:bg-[#F5F7FC] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6675F7] disabled:cursor-not-allowed disabled:opacity-50"
              >
                Tutup
              </button>
            )}
          </div>
        </div>
      </div>
    </Modal>
  );
}
