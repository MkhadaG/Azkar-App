const BASE_URL = "https://radio.menhagmuslim.com/api/v1";

export interface RadioTrack {
  title?: string;
  scholar?: string;
  duration?: number;
  elapsed_seconds?: number;
  progress_percentage?: number;
}

export interface RadioStatus {
  is_live: boolean;
  listeners_count?: number;
  current_track?: RadioTrack | null;
  server_time?: string;
}

export async function fetchRadioStatus(signal?: AbortSignal): Promise<RadioStatus> {
  const response = await fetch(`${BASE_URL}/radio/status`, {
    headers: { Accept: "application/json" },
    signal,
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Radio service returned HTTP ${response.status}.`);

  const payload: unknown = await response.json();
  if (typeof payload !== "object" || payload === null) {
    throw new Error("Radio service returned an invalid response.");
  }

  const root = payload as Record<string, unknown>;
  const data = typeof root.data === "object" && root.data !== null
    ? root.data as Record<string, unknown>
    : root;

  const rawTrack = typeof data.current_track === "object" && data.current_track !== null
    ? data.current_track as Record<string, unknown>
    : null;

  const currentTrack: RadioTrack | null = rawTrack
    ? {
        title: typeof rawTrack.title === "string" ? rawTrack.title : undefined,
        scholar: typeof rawTrack.scholar === "string" ? rawTrack.scholar : undefined,
        duration: typeof rawTrack.duration === "number" ? rawTrack.duration : undefined,
        elapsed_seconds: typeof rawTrack.elapsed_seconds === "number" ? rawTrack.elapsed_seconds : undefined,
        progress_percentage: typeof rawTrack.progress_percentage === "number" ? rawTrack.progress_percentage : undefined,
      }
    : null;

  return {
    is_live: data.is_live === true,
    listeners_count: typeof data.listeners_count === "number" ? data.listeners_count : undefined,
    current_track: currentTrack,
    server_time: typeof data.server_time === "string" ? data.server_time : undefined,
  };
}

export function formatRadioTime(seconds: number | undefined): string {
  if (!Number.isFinite(seconds) || seconds === undefined || seconds < 0) return "--:--";
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const remainder = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`
    : `${minutes}:${String(remainder).padStart(2, "0")}`;
}
