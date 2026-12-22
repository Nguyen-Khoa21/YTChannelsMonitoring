/** Shared browser-side API helpers used by all dashboard pages. */

/** Calls the API; a signed-out answer goes to the login page. */
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, { cache: "no-store", ...init });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    throw new Error("The dashboard could not be reached. Check your connection.");
  }
  if (response.status === 401) {
    window.location.assign("/login");
    throw new Error("You are signed out.");
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || body === null) {
    throw new Error(body?.error ?? "Something went wrong on the server.");
  }
  return body as T;
}

export const messageOf = (e: unknown) =>
  e instanceof Error ? e.message : "Something went wrong.";
