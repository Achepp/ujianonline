export const ALLOWED_AVATAR_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const MAX_RAW_INPUT_BYTES = 10 * 1024 * 1024;
const TARGET_DIMENSION = 512;

function isSupportedType(mimeType: string): boolean {
  const normalized = mimeType.toLowerCase();
  return (
    normalized === "image/jpeg" ||
    normalized === "image/jpg" ||
    normalized === "image/png" ||
    normalized === "image/webp"
  );
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("File gambar tidak valid atau rusak."));
    };
    img.src = objectUrl;
  });
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), mimeType, quality);
  });
}

export async function prepareAvatarFile(file: File): Promise<File> {
  if (!isSupportedType(file.type)) {
    throw new Error("Format file tidak didukung. Gunakan JPG, PNG, atau WebP.");
  }

  if (file.size <= 0) {
    throw new Error("File gambar kosong. Pilih file lain.");
  }

  if (file.size > MAX_RAW_INPUT_BYTES) {
    throw new Error("Ukuran file awal maksimal 10 MB.");
  }

  if (typeof document === "undefined") {
    if (file.size <= MAX_UPLOAD_BYTES) return file;
    throw new Error("Ukuran foto profil maksimal 2 MB.");
  }

  try {
    const img = await loadImageFromFile(file);
    const minSide = Math.min(img.naturalWidth, img.naturalHeight);
    if (!minSide || minSide <= 0) {
      throw new Error("Dimensi gambar tidak valid.");
    }

    const outputSize = Math.min(TARGET_DIMENSION, minSide);
    const sx = Math.floor((img.naturalWidth - minSide) / 2);
    const sy = Math.floor((img.naturalHeight - minSide) / 2);

    const canvas = document.createElement("canvas");
    canvas.width = outputSize;
    canvas.height = outputSize;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      if (file.size <= MAX_UPLOAD_BYTES) return file;
      throw new Error("Browser tidak mendukung pemrosesan gambar.");
    }

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      img,
      sx,
      sy,
      minSide,
      minSide,
      0,
      0,
      outputSize,
      outputSize
    );

    let encodedBlob = await canvasToBlob(canvas, "image/webp", 0.86);
    let ext = "webp";
    let mimeType = "image/webp";

    if (!encodedBlob || encodedBlob.type !== "image/webp") {
      encodedBlob = await canvasToBlob(canvas, "image/jpeg", 0.88);
      ext = "jpg";
      mimeType = "image/jpeg";
    }

    if (encodedBlob && encodedBlob.size > MAX_UPLOAD_BYTES) {
      encodedBlob = await canvasToBlob(canvas, mimeType, 0.72);
    }

    if (!encodedBlob) {
      if (file.size <= MAX_UPLOAD_BYTES) return file;
      throw new Error("Gagal memproses gambar. Coba pilih file lain.");
    }

    if (encodedBlob.size > MAX_UPLOAD_BYTES) {
      throw new Error(
        "Ukuran foto setelah dikompresi masih melebihi 2 MB. Pilih gambar lain."
      );
    }

    return new File([encodedBlob], `avatar.${ext}`, { type: mimeType });
  } catch (err) {
    if (
      file.size <= MAX_UPLOAD_BYTES &&
      !(err instanceof Error && err.message.includes("tidak valid"))
    ) {
      return file;
    }
    throw err instanceof Error
      ? err
      : new Error("Gagal memproses gambar profil.");
  }
}
