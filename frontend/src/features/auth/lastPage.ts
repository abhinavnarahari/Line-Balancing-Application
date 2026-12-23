/**
 * Remembers the last page each user was on (path + query, e.g. /monthly-planning?month=1&tab=plan) so opening the
 * app's main address, or signing in again, takes them back there instead of a fixed dashboard. Stored per user in
 * this browser only.
 */
const KEY = "m2b:lastPage:";

/** Only in-app paths are remembered or restored (never the login page, the bare root or another site). */
export function isRestorablePath(path: string | null | undefined): path is string {
  if (!path || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return false;
  const pathname = path.split(/[?#]/)[0];
  return pathname !== "/" && pathname !== "/login";
}

export function saveLastPage(userId: string, path: string): void {
  if (!userId || !isRestorablePath(path)) return;
  try {
    localStorage.setItem(KEY + userId, path);
  } catch {
    /* storage full or blocked: nothing to remember */
  }
}

export function readLastPage(userId: string | undefined): string | null {
  if (!userId) return null;
  try {
    const path = localStorage.getItem(KEY + userId);
    return isRestorablePath(path) ? path : null;
  } catch {
    return null;
  }
}
