import type { InstagramData } from "@/lib/instagram/types";

/** Takes the server's new data after an action, and a sentence for screen readers. */
export type OnDone = (next: InstagramData, message: string) => void;

export const jsonRequest = (method: "POST" | "PUT", body: unknown): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const QUEUE_TITLE_ID = "queue-title";

/** Keeps keyboard focus on the page after the row that held it has gone. */
export function focusQueue() {
  requestAnimationFrame(() => document.getElementById(QUEUE_TITLE_ID)?.focus());
}
