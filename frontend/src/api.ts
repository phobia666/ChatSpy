import * as mock from "@/mocks/mockApi";
import type { TimelineFilters } from "@/mocks/mockApi";
import type { EventRecord, IncidentSummary, QueryRequest, QueryResponse, TimelineResponse } from "@/types/api";
import type { IngestRequest, IngestResponse, Investigation } from "@/types/extra";

export { QUICK_PROMPTS } from "@/mocks/mockApi";
export type { TimelineFilters };

const BASE = import.meta.env["VITE_API_URL"] || "http://127.0.0.1:8000/api";
export const USE_MOCK = import.meta.env["VITE_USE_MOCK"] === "true";

export interface AuthUser {
  username: string;
  created_at: number;
}

export interface AuthResponse {
  access_token: string;
  token_type: string;
  user: AuthUser;
}

export class BackendUnreachableError extends Error {
  constructor() { super(`Backend unreachable at ${BASE}. Is the API server running?`); }
}

function readToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return localStorage.getItem("incident-investigator:auth-token");
  } catch {
    return null;
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  const token = readToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(init?.headers as Record<string, string> | undefined),
  };
  if (token && !headers["Authorization"]) {
    headers["Authorization"] = `Bearer ${token}`;
  }
  try {
    res = await fetch(BASE + path, { ...init, headers });
  } catch {
    throw new BackendUnreachableError();
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let detail = text;
    try {
      const parsed = JSON.parse(text);
      if (parsed?.detail) detail = String(parsed.detail);
    } catch {
      // keep raw text
    }
    throw new Error(detail || `Request failed (${res.status})`);
  }
  return res.json();
}

export function loginUser(username: string, password: string): Promise<AuthResponse> {
  return req("/auth/login", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
}

export function registerUser(username: string, password: string): Promise<AuthResponse> {
  return req("/auth/register", {
    method: "POST",
    body: JSON.stringify({ username, password }),
  });
}

export function fetchCurrentUser(token: string): Promise<AuthUser> {
  return req("/auth/me", {
    headers: { Authorization: `Bearer ${token}` },
  });
}

export function listIncidents(): Promise<IncidentSummary[]> {
  return USE_MOCK ? mock.listIncidents() : req("/incidents");
}

export function getTimeline(incidentId: string, f: TimelineFilters = {}): Promise<TimelineResponse> {
  if (USE_MOCK) return mock.getTimeline(incidentId, f);
  const q = new URLSearchParams();
  if (f.start_time) q.set("start_time", f.start_time);
  if (f.end_time) q.set("end_time", f.end_time);
  if (f.source_type) q.set("source_type", f.source_type);
  return req(`/incidents/${encodeURIComponent(incidentId)}/timeline?${q}`);
}

export function getEvent(incidentId: string, sourceId: string): Promise<EventRecord> {
  return USE_MOCK
    ? mock.getEvent(incidentId, sourceId)
    : req(`/incidents/${encodeURIComponent(incidentId)}/events/${encodeURIComponent(sourceId)}`);
}

export function queryIncident(incidentId: string, body: QueryRequest): Promise<QueryResponse> {
  return USE_MOCK
    ? mock.queryIncident(incidentId, body)
    : req(`/incidents/${encodeURIComponent(incidentId)}/query`, { method: "POST", body: JSON.stringify(body) });
}

export async function ingestIncident(payload: IngestRequest): Promise<IngestResponse> {
  if (USE_MOCK) {
    return mock.ingestIncident(payload as unknown as Parameters<typeof mock.ingestIncident>[0]);
  }
  return req("/incidents/ingest", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function listInvestigations(extra: Investigation[] = []): Promise<Investigation[]> {
  if (USE_MOCK) {
    return mock.listInvestigations(extra);
  }
  if (!readToken()) {
    return [];
  }
  try {
    const serverMine = await req<Investigation[]>("/investigations");
    const serverIds = new Set(serverMine.map((i) => i.id));
    return [...serverMine, ...extra.filter((i) => !serverIds.has(i.id))].sort(
      (a, b) => new Date(b.last_activity).getTime() - new Date(a.last_activity).getTime()
    );
  } catch {
    return [...extra].sort(
      (a, b) => new Date(b.last_activity).getTime() - new Date(a.last_activity).getTime()
    );
  }
}

export async function saveInvestigation(inv: Investigation): Promise<Investigation> {
  if (USE_MOCK || !readToken()) {
    return mock.saveInvestigation(inv);
  }
  try {
    return await req<Investigation>("/investigations", {
      method: "POST",
      body: JSON.stringify(inv),
    });
  } catch {
    return mock.saveInvestigation(inv);
  }
}

export async function deleteInvestigation(id: string): Promise<void> {
  await mock.deleteInvestigation(id).catch(() => {});
  if (!USE_MOCK && readToken()) {
    await req(`/investigations/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
  }
}

export async function clearInvestigations(): Promise<void> {
  await mock.clearInvestigations().catch(() => {});
  if (!USE_MOCK && readToken()) {
    await req("/investigations", { method: "DELETE" }).catch(() => {});
  }
}
