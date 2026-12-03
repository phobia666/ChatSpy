import type { QueryResponse } from "@/types/api";
import type { Investigation } from "@/types/extra";
import {
  clearInvestigations as apiClearInvestigations,
  deleteInvestigation as apiDeleteInvestigation,
  listInvestigations,
  saveInvestigation,
} from "@/api";
import { getAuthUsername } from "@/lib/auth";

function storageKey(): string {
  const user = getAuthUsername();
  return user
    ? `incident-investigator:my-investigations:${user}`
    : "incident-investigator:my-investigations:anon";
}

export function loadMine(): Investigation[] {
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Investigation[]) : [];
  } catch {
    return [];
  }
}

function persistMine(list: Investigation[]) {
  try {
    localStorage.setItem(storageKey(), JSON.stringify(list));
  } catch {
    // storage unavailable — app keeps working with in-memory state
  }
}

/** Fetch all investigations: demo/seed ones plus the current authenticated user's investigations. */
export async function fetchInvestigations(): Promise<Investigation[]> {
  return listInvestigations(loadMine());
}

/** Create or update the current user's investigation for an incident after a question is answered. */
export async function recordQuestion(
  incidentId: string,
  title: string,
  query: string,
  res: QueryResponse
): Promise<Investigation> {
  const username = getAuthUsername() || "You";
  const mine = loadMine();
  let inv = mine.find((i) => i.incident_id === incidentId);
  const now = new Date().toISOString();
  if (!inv) {
    inv = {
      id: `inv-${username}-${incidentId}`,
      incident_id: incidentId,
      title,
      analyst: username,
      is_mine: true,
      status: "in_progress",
      question_count: 0,
      last_activity: now,
      questions: [],
    };
    mine.push(inv);
  }
  inv.questions.push({ query, answer: res.answer, citations: res.citations, asked_at: now });
  inv.question_count = inv.questions.length;
  inv.last_activity = now;
  persistMine(mine);
  await saveInvestigation(inv).catch(() => inv);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("investigations-updated"));
  }
  return inv;
}

export async function removeInvestigation(id: string): Promise<void> {
  const mine = loadMine().filter((i) => i.id !== id);
  persistMine(mine);
  await apiDeleteInvestigation(id);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("investigations-updated"));
  }
}

export async function clearAllInvestigations(): Promise<void> {
  persistMine([]);
  await apiClearInvestigations();
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("investigations-updated"));
  }
}

export function relTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diff)) return "";
  const min = Math.max(0, Math.round(diff / 60000));
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return `${d}d ago`;
}
