"use client";

import React from "react";
import type { NavItem } from "@/components/ui/AppShell";
import {
  Activity,
  BarChart3,
  BookOpen,
  ClipboardCheck,
  FileText,
  LayoutGrid,
} from "lucide-react";

export function getLecturerNavItems(): NavItem[] {
  return [
    {
      label: "Dashboard",
      href: "/lecturer",
      icon: <LayoutGrid className="h-4 w-4" />,
    },
    {
      label: "Mata Kuliah",
      href: "/lecturer/courses",
      icon: <BookOpen className="h-4 w-4" />,
    },
    {
      label: "Ujian & Soal",
      href: "/lecturer/exams",
      icon: <FileText className="h-4 w-4" />,
    },
    {
      label: "Live Monitoring",
      href: "/lecturer/monitoring",
      icon: <Activity className="h-4 w-4" />,
    },
    {
      label: "Penilaian AI",
      href: "/lecturer/grading",
      icon: <ClipboardCheck className="h-4 w-4" />,
    },
    {
      label: "Laporan & Ekspor",
      href: "/lecturer/reports",
      icon: <BarChart3 className="h-4 w-4" />,
    },
  ];
}
