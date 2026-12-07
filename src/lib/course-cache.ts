const COURSE_CATALOG_CACHE_TTL_MS = 10_000;

interface CourseCatalogCacheEntry {
  courses: Array<Record<string, unknown>>;
  expiresAt: number;
}

const globalForCourseCache = globalThis as unknown as {
  __smartExamCourseCatalogCache?: CourseCatalogCacheEntry | null;
};

export function getCachedCourseCatalog(): Array<Record<string, unknown>> | null {
  const entry = globalForCourseCache.__smartExamCourseCatalogCache;
  if (entry && entry.expiresAt > Date.now()) {
    return entry.courses;
  }
  return null;
}

export function setCachedCourseCatalog(
  courses: Array<Record<string, unknown>>
): void {
  globalForCourseCache.__smartExamCourseCatalogCache = {
    courses,
    expiresAt: Date.now() + COURSE_CATALOG_CACHE_TTL_MS,
  };
}

export function invalidateCourseCatalogCache(): void {
  globalForCourseCache.__smartExamCourseCatalogCache = null;
}
