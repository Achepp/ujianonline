import { NextResponse } from "next/server";
import { clearSelectedCourseCookie } from "@/lib/auth";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST() {
  try {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
  } catch {
    // Ensure cookie cleanup even if Supabase session is already missing
  }
  await clearSelectedCourseCookie();
  return NextResponse.json({ ok: true });
}
