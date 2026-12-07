"use client";

import React, { useEffect } from "react";
import { cn } from "@/lib/utils";
import { X } from "lucide-react";

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "outline" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
}

export function Button({
  variant = "primary",
  size = "md",
  className,
  type = "button",
  ...props
}: ButtonProps) {
  const variants = {
    primary:
      "bg-[#6675F7] text-white hover:bg-[#5363EA] shadow-[0_8px_18px_-6px_rgba(102,117,247,0.55)] disabled:opacity-50",
    secondary:
      "bg-[#EEF0FF] text-[#4453D6] hover:bg-[#E1E5FF] disabled:opacity-50",
    outline:
      "border border-[#DCE2F0] bg-white text-[#1E293B] hover:bg-[#F5F7FC] disabled:opacity-50",
    ghost:
      "bg-transparent text-[#52607A] hover:bg-[#F3F5FD] hover:text-[#1E293B] disabled:opacity-50",
    danger:
      "bg-[#DC2626] text-white hover:bg-[#B91C1C] disabled:opacity-50",
  };
  const sizes = {
    sm: "min-h-9 px-3.5 text-xs font-semibold rounded-xl",
    md: "min-h-11 px-5 text-sm font-semibold rounded-full",
    lg: "min-h-12 px-6 text-sm font-semibold rounded-full",
  };

  return (
    <button
      type={type}
      className={cn(
        "inline-flex cursor-pointer items-center justify-center gap-2 transition-colors disabled:cursor-not-allowed",
        variants[variant],
        sizes[size],
        className
      )}
      {...props}
    />
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  maxWidth = "max-w-xl",
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F172A]/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={cn(
          "max-h-[90vh] w-full overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl",
          maxWidth
        )}
      >
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[#1E293B]">{title}</h2>
            {description && (
              <p className="mt-1 text-sm text-[#52607A]">{description}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog"
            className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-full text-[#52607A] hover:bg-[#F3F5FD] hover:text-[#1E293B]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function StatePanel({
  variant,
  title,
  message,
  action,
}: {
  variant: "loading" | "empty" | "error";
  title: string;
  message: string;
  action?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center rounded-2xl border bg-white px-6 py-12 text-center",
        variant === "error" ? "border-[#FECACA]" : "border-[#E6EBF5]"
      )}
    >
      {variant === "loading" && (
        <div className="mb-3 h-7 w-7 animate-spin rounded-full border-2 border-[#DCE2F0] border-t-[#6675F7]" />
      )}
      <h3 className="text-base font-bold text-[#1E293B]">{title}</h3>
      <p className="mt-1.5 max-w-md text-sm text-[#52607A]">{message}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
