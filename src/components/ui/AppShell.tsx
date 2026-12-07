"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { LogOut, Menu, Search, X } from "lucide-react";
import { BrandMark } from "@/components/ui/BrandMark";
import { cn } from "@/lib/utils";

export interface NavItem {
  label: string;
  href: string;
  icon: React.ReactNode;
  badge?: string | number;
}

interface AppShellProps {
  navItems: NavItem[];
  brandHref?: string;
  user?: {
    full_name: string;
    roleLabel: string;
  } | null;
  searchValue?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  topAction?: React.ReactNode;
  sidebarFooter?: React.ReactNode;
  floatingPanel?: React.ReactNode;
  framed?: boolean;
  lockViewport?: boolean;
  children: React.ReactNode;
}

export function AppShell({
  navItems,
  brandHref = "/",
  user,
  searchValue,
  onSearchChange,
  searchPlaceholder = "Cari mata kuliah atau ujian...",
  topAction,
  sidebarFooter,
  floatingPanel,
  framed = false,
  lockViewport = false,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const initials = user?.full_name
    ? user.full_name
        .split(" ")
        .filter(Boolean)
        .slice(0, 2)
        .map((s) => s[0]?.toUpperCase())
        .join("")
    : "SE";

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/");
    router.refresh();
  };

  const renderNavList = (onNavigate?: () => void) => (
    <nav aria-label="Navigasi utama" className="mt-6 flex flex-col gap-1.5">
      {navItems.map((item) => {
        const isActive =
          item.href === pathname ||
          (item.href !== "/" &&
            item.href !== "/lecturer" &&
            item.href !== "/student" &&
            pathname.startsWith(item.href));

        return (
          <Link
            key={item.href}
            href={item.href}
            onClick={onNavigate}
            className={cn(
              "flex min-h-11 items-center justify-between gap-3 rounded-full px-4 py-2.5 text-sm font-semibold transition-all",
              isActive
                ? "bg-[#6675F7] text-white shadow-[0_10px_22px_-8px_rgba(102,117,247,0.65)]"
                : "text-[#52607A] hover:bg-[#F3F5FD] hover:text-[#1E293B]"
            )}
          >
            <span className="flex items-center gap-3">
              <span className={cn(isActive ? "text-white" : "text-[#7A87A1]")}>
                {item.icon}
              </span>
              <span>{item.label}</span>
            </span>
            {item.badge !== undefined && (
              <span
                className={cn(
                  "rounded-full px-2 py-0.5 text-xs font-bold",
                  isActive
                    ? "bg-white/20 text-white"
                    : "bg-[#EEF0FF] text-[#4A57D8]"
                )}
              >
                {item.badge}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div
      className={cn(
        "relative z-10 w-full overflow-x-hidden",
        lockViewport ? "h-dvh overflow-hidden" : "min-h-screen",
        framed ? "p-3 sm:p-5 lg:p-8" : "bg-[#EEF1FA] p-2 sm:p-4 lg:p-6"
      )}
    >
      <div
        className={cn(
          "mx-auto flex max-w-[1380px] flex-col rounded-[28px] bg-white shadow-[0_24px_60px_-20px_rgba(30,41,59,0.22)] lg:flex-row",
          lockViewport
            ? "h-full overflow-hidden"
            : "min-h-[calc(100vh-2rem)] lg:min-h-[calc(100vh-3rem)]",
          framed && "ring-1 ring-white/40"
        )}
      >
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 flex-col justify-between border-r border-slate-100 px-5 py-7 lg:flex">
          <div>
            <BrandMark href={brandHref} />
            {renderNavList()}
          </div>

          {sidebarFooter && <div className="mt-6">{sidebarFooter}</div>}
        </aside>

        {/* Mobile Drawer */}
        {mobileMenuOpen && (
          <div
            className="fixed inset-0 z-50 flex bg-slate-900/40 lg:hidden"
            onClick={() => setMobileMenuOpen(false)}
          >
            <aside
              className="flex h-full w-72 max-w-[85vw] flex-col justify-between bg-white px-5 py-6 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div>
                <div className="flex items-center justify-between">
                  <BrandMark href={brandHref} />
                  <button
                    type="button"
                    onClick={() => setMobileMenuOpen(false)}
                    aria-label="Tutup menu"
                    className="flex h-11 w-11 items-center justify-center rounded-xl text-[#52607A] hover:bg-[#F3F5FD]"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
                {renderNavList(() => setMobileMenuOpen(false))}
              </div>
              {sidebarFooter && <div className="mt-6">{sidebarFooter}</div>}
            </aside>
          </div>
        )}

        {/* Right Main Column */}
        <div
          className={cn(
            "flex min-w-0 flex-1 flex-col p-4 sm:p-6",
            lockViewport && "min-h-0 overflow-hidden"
          )}
        >
          {/* Top Header */}
          <header className="mb-5 flex shrink-0 flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 lg:hidden">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Buka menu navigasi"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#F4F6FC] text-[#1E293B] hover:bg-[#EEF0FF]"
              >
                <Menu className="h-5 w-5" />
              </button>

              {onSearchChange === undefined && (
                <BrandMark href={brandHref} />
              )}
            </div>

            {onSearchChange !== undefined && (
              <label className="relative order-last flex w-full items-center sm:order-none sm:min-w-0 sm:flex-1 sm:max-w-md">
                <Search
                  className="pointer-events-none absolute left-4 h-4 w-4 text-[#7A87A1]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchValue ?? ""}
                  onChange={(e) => onSearchChange(e.target.value)}
                  placeholder={searchPlaceholder}
                  className="h-11 w-full rounded-full border border-slate-100 bg-[#F7F9FD] pl-11 pr-4 text-sm text-[#1E293B] placeholder:text-[#7A87A1] shadow-[0_4px_16px_-8px_rgba(30,41,59,0.12)] transition-colors focus:border-[#6675F7] focus:bg-white focus:outline-none"
                />
              </label>
            )}

            <div className="flex min-w-0 items-center gap-2 sm:gap-3">
              {topAction}

              {user && (
                <div className="flex items-center gap-2.5 rounded-full bg-[#F7F9FD] py-1.5 pl-1.5 pr-3">
                  <span
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-[#6675F7] text-xs font-bold text-white"
                    aria-hidden="true"
                  >
                    {initials}
                  </span>
                  <div className="hidden text-left sm:block">
                    <p className="text-xs font-bold leading-tight text-[#1E293B]">
                      {user.full_name}
                    </p>
                    <p className="text-[11px] font-medium text-[#52607A]">
                      {user.roleLabel}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleLogout}
                    title="Keluar"
                    aria-label="Keluar dari akun"
                    className="ml-1 flex h-8 w-8 items-center justify-center rounded-full text-[#52607A] transition-colors hover:bg-rose-50 hover:text-rose-600"
                  >
                    <LogOut className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>
          </header>

          {/* Inner Soft-Gray Rounded Content Canvas (matches screenshot #F5F7FC area) */}
          <main
            className={cn(
              "relative min-w-0 flex-1 rounded-3xl bg-[#F4F6FC] p-5 sm:p-7",
              lockViewport && "course-scroll min-h-0 overflow-y-auto"
            )}
          >
            {children}
          </main>
        </div>
      </div>

      {/* Floating Bottom-Right Panel (mirrors screenshot "In Progress" overlay) */}
      {floatingPanel}
    </div>
  );
}
