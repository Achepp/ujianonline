import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import {
  getServerSession,
  invalidateUserProfileCache,
  isMissingAvatarColumnError,
} from "@/lib/auth";
import { logEvent, recordApiMetric } from "@/lib/logger";
import {
  createSupabaseAdminClient,
  insertAuditLog,
} from "@/lib/supabase/server";

const AVATARS_BUCKET = "avatars";
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"];

let avatarsBucketReady = false;

interface DetectedImageType {
  ext: "jpg" | "png" | "webp";
  contentType: "image/jpeg" | "image/png" | "image/webp";
}

function detectImageType(bytes: Uint8Array): DetectedImageType | null {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return { ext: "jpg", contentType: "image/jpeg" };
  }

  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { ext: "png", contentType: "image/png" };
  }

  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { ext: "webp", contentType: "image/webp" };
  }

  return null;
}

async function ensureAvatarsBucket(adminClient: SupabaseClient | null) {
  if (!adminClient || avatarsBucketReady) return;

  const { data: bucket, error: getErr } =
    await adminClient.storage.getBucket(AVATARS_BUCKET);

  if (bucket && !getErr) {
    avatarsBucketReady = true;
    return;
  }

  const { error: createErr } = await adminClient.storage.createBucket(
    AVATARS_BUCKET,
    {
      public: true,
      fileSizeLimit: MAX_AVATAR_BYTES,
      allowedMimeTypes: ALLOWED_MIME_TYPES,
    }
  );

  if (
    !createErr ||
    createErr.message.toLowerCase().includes("already exists")
  ) {
    avatarsBucketReady = true;
  }
}

async function listUserAvatarPaths(
  storageClient: SupabaseClient,
  userId: string
): Promise<string[]> {
  try {
    const { data, error } = await storageClient.storage
      .from(AVATARS_BUCKET)
      .list(userId, { limit: 50 });
    if (error || !data) return [];
    return data
      .filter((item) => item.name && !item.name.endsWith("/"))
      .map((item) => `${userId}/${item.name}`);
  } catch {
    return [];
  }
}

async function removeAvatarPaths(
  storageClient: SupabaseClient,
  paths: string[]
) {
  if (paths.length === 0) return;
  try {
    await storageClient.storage.from(AVATARS_BUCKET).remove(paths);
  } catch {
    // Cleanup of old avatar files is best-effort
  }
}

async function persistAvatarUrl(
  sessionSupabase: SupabaseClient,
  adminClient: SupabaseClient | null,
  userId: string,
  avatarUrl: string | null
): Promise<void> {
  const dbClient = adminClient ?? sessionSupabase;
  const { error: dbError } = await dbClient
    .from("users")
    .update({ avatar_url: avatarUrl })
    .eq("id", userId);

  if (dbError && !isMissingAvatarColumnError(dbError)) {
    throw new Error(dbError.message || "Gagal memperbarui profil pengguna.");
  }

  const { error: authUpdateErr } = await sessionSupabase.auth.updateUser({
    data: { avatar_url: avatarUrl },
  });

  if (!authUpdateErr) {
    try {
      await sessionSupabase.auth.refreshSession();
    } catch {
      // Session refresh failure should not fail an already persisted update
    }
    return;
  }

  if (adminClient) {
    const { data: adminUserData } =
      await adminClient.auth.admin.getUserById(userId);
    const currentMeta =
      (adminUserData?.user?.user_metadata as Record<string, unknown>) ?? {};
    const { error: adminUpdateErr } =
      await adminClient.auth.admin.updateUserById(userId, {
        user_metadata: {
          ...currentMeta,
          avatar_url: avatarUrl,
        },
      });
    if (adminUpdateErr) {
      throw new Error(
        adminUpdateErr.message || "Gagal memperbarui metadata pengguna."
      );
    }
    return;
  }

  if (dbError && isMissingAvatarColumnError(dbError)) {
    throw new Error(
      authUpdateErr.message || "Gagal menyimpan foto profil pengguna."
    );
  }
}

export async function POST(request: Request) {
  const startedAt = performance.now();
  const session = await getServerSession();
  if (!session) {
    recordApiMetric("/api/profile/avatar", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Silakan masuk terlebih dahulu." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const formData = await request.formData();
    const rawFile = formData.get("file");

    if (!(rawFile instanceof File)) {
      recordApiMetric("/api/profile/avatar", performance.now() - startedAt, false);
      return NextResponse.json(
        { error: "Pilih file gambar terlebih dahulu." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (rawFile.size <= 0) {
      recordApiMetric("/api/profile/avatar", performance.now() - startedAt, false);
      return NextResponse.json(
        { error: "File gambar kosong atau tidak dapat dibaca." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (rawFile.size > MAX_AVATAR_BYTES) {
      recordApiMetric("/api/profile/avatar", performance.now() - startedAt, false);
      return NextResponse.json(
        { error: "Ukuran foto profil maksimal 2 MB." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const arrayBuffer = await rawFile.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    const detected = detectImageType(bytes);

    if (!detected) {
      recordApiMetric("/api/profile/avatar", performance.now() - startedAt, false);
      return NextResponse.json(
        { error: "Format gambar harus JPG, PNG, atau WebP yang valid." },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }

    const { user, supabase } = session;
    const adminClient = createSupabaseAdminClient();
    const storageClient = adminClient ?? supabase;

    await ensureAvatarsBucket(adminClient);

    const existingPaths = await listUserAvatarPaths(storageClient, user.id);
    const objectPath = `${user.id}/avatar-${Date.now()}.${detected.ext}`;

    const { error: uploadError } = await storageClient.storage
      .from(AVATARS_BUCKET)
      .upload(objectPath, bytes, {
        contentType: detected.contentType,
        cacheControl: "3600",
        upsert: true,
      });

    if (uploadError) {
      logEvent("error", "api_error", "Failed uploading profile photo", {
        user_id: user.id,
        role: user.role,
        error: uploadError.message,
      });
      recordApiMetric("/api/profile/avatar", performance.now() - startedAt, false);
      return NextResponse.json(
        {
          error:
            "Gagal mengunggah foto ke penyimpanan. Pastikan bucket avatars sudah tersedia di Supabase.",
        },
        { status: 500, headers: { "Cache-Control": "no-store" } }
      );
    }

    const { data: publicUrlData } = storageClient.storage
      .from(AVATARS_BUCKET)
      .getPublicUrl(objectPath);
    const publicUrl = publicUrlData.publicUrl;

    try {
      await persistAvatarUrl(supabase, adminClient, user.id, publicUrl);
    } catch (persistErr) {
      await removeAvatarPaths(storageClient, [objectPath]);
      throw persistErr;
    }

    const oldPaths = existingPaths.filter((p) => p !== objectPath);
    await removeAvatarPaths(storageClient, oldPaths);

    invalidateUserProfileCache(user.id);

    await insertAuditLog(supabase, {
      user_id: user.id,
      action: "profile_avatar_updated",
      entity_type: "user",
      entity_id: user.id,
      metadata: {
        role: user.role,
        content_type: detected.contentType,
        size_bytes: rawFile.size,
      },
    });

    recordApiMetric("/api/profile/avatar", performance.now() - startedAt, true);
    return NextResponse.json(
      {
        avatar_url: publicUrl,
        user: {
          ...user,
          avatar_url: publicUrl,
        },
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    logEvent("error", "api_error", "Unhandled profile avatar upload error", {
      user_id: session.user.id,
      error: err instanceof Error ? err.message : "unknown",
    });
    recordApiMetric("/api/profile/avatar", performance.now() - startedAt, false);
    return NextResponse.json(
      {
        error:
          err instanceof Error && err.message
            ? err.message
            : "Terjadi kesalahan saat menyimpan foto profil.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function DELETE() {
  const startedAt = performance.now();
  const session = await getServerSession();
  if (!session) {
    recordApiMetric("/api/profile/avatar", performance.now() - startedAt, false);
    return NextResponse.json(
      { error: "Silakan masuk terlebih dahulu." },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const { user, supabase } = session;
    const adminClient = createSupabaseAdminClient();
    const storageClient = adminClient ?? supabase;

    const existingPaths = await listUserAvatarPaths(storageClient, user.id);
    await removeAvatarPaths(storageClient, existingPaths);

    await persistAvatarUrl(supabase, adminClient, user.id, null);
    invalidateUserProfileCache(user.id);

    await insertAuditLog(supabase, {
      user_id: user.id,
      action: "profile_avatar_removed",
      entity_type: "user",
      entity_id: user.id,
      metadata: { role: user.role },
    });

    recordApiMetric("/api/profile/avatar", performance.now() - startedAt, true);
    return NextResponse.json(
      {
        avatar_url: null,
        user: {
          ...user,
          avatar_url: null,
        },
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    logEvent("error", "api_error", "Unhandled profile avatar delete error", {
      user_id: session.user.id,
      error: err instanceof Error ? err.message : "unknown",
    });
    recordApiMetric("/api/profile/avatar", performance.now() - startedAt, false);
    return NextResponse.json(
      {
        error:
          err instanceof Error && err.message
            ? err.message
            : "Terjadi kesalahan saat menghapus foto profil.",
      },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
