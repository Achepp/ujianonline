import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (!pathname.startsWith("/student") && !pathname.startsWith("/lecturer")) {
    return NextResponse.next();
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set(
      "role",
      pathname.startsWith("/lecturer") ? "lecturer" : "student"
    );
    return NextResponse.redirect(loginUrl);
  }

  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const supabase = createServerClient(supabaseUrl, supabaseKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(
        cookiesToSet: Array<{
          name: string;
          value: string;
          options?: Record<string, unknown>;
        }>
      ) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        response = NextResponse.next({
          request: {
            headers: request.headers,
          },
        });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  const { data: claimsData } = await supabase.auth.getClaims();
  const claims = claimsData?.claims;
  let userId = typeof claims?.sub === "string" ? claims.sub : null;
  let metaRole = (claims?.user_metadata as Record<string, unknown> | undefined)
    ?.role;

  if (!userId) {
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (user) {
      userId = user.id;
      metaRole = user.user_metadata?.role;
    }
  }

  const redirectWithCookies = (target: URL) => {
    const redirectRes = NextResponse.redirect(target);
    response.cookies.getAll().forEach((c) => {
      redirectRes.cookies.set(c);
    });
    return redirectRes;
  };

  if (!userId) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set(
      "role",
      pathname.startsWith("/lecturer") ? "lecturer" : "student"
    );
    return redirectWithCookies(loginUrl);
  }

  let role: "student" | "lecturer";

  if (metaRole === "lecturer" || metaRole === "student") {
    role = metaRole;
  } else {
    const { data: profile } = await supabase
      .from("users")
      .select("role")
      .eq("id", userId)
      .maybeSingle();
    role = profile?.role === "lecturer" ? "lecturer" : "student";
  }

  if (pathname.startsWith("/lecturer") && role !== "lecturer") {
    return redirectWithCookies(new URL("/student", request.url));
  }
  if (pathname.startsWith("/student") && role !== "student") {
    return redirectWithCookies(new URL("/lecturer", request.url));
  }

  return response;
}

export const config = {
  matcher: ["/student/:path*", "/lecturer/:path*"],
};
