export interface QuranRadioTrack {
  title: string;
  scholar: string;
  durationSeconds: number | null;
  elapsedSeconds: number;
  progressPercentage: number;
  audioUrl: string | null;
}

export interface QuranRadioStatus {
  isLive: boolean;
  listenersCount: number;
  streamUrl: string;
  currentTrack: QuranRadioTrack | null;
  serverTime: string | null;
}

const RADIO_STATUS_URL = "https://radio.menhagmuslim.com/api/v1/radio/status";

function asNumber(value: unknown, fallback = 0): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export async function fetchQuranRadioStatus(signal?: AbortSignal): Promise<QuranRadioStatus> {
  const response = await fetch(RADIO_STATUS_URL, {
    method: "GET",
    headers: { Accept: "application/json" },
    cache: "no-store",
    signal,
  });

  if (!response.ok) {
    throw new Error(`تعذّر الاتصال بإذاعة القرآن الكريم (HTTP ${response.status}).`);
  }

  const payload: unknown = await response.json();
  if (!payload || typeof payload !== "object") {
    throw new Error("استجابة الإذاعة غير صالحة.");
  }

  const root = payload as Record<string, unknown>;
  const data = (root.data && typeof root.data === "object"
    ? root.data
    : root) as Record<string, unknown>;
  const rawTrack = (data.current_track && typeof data.current_track === "object"
    ? data.current_track
    : data.currentTrack && typeof data.currentTrack === "object"
      ? data.currentTrack
      : null) as Record<string, unknown> | null;

  const duration = rawTrack
    ? asNumber(rawTrack.duration ?? rawTrack.duration_seconds ?? rawTrack.durationSeconds, 0)
    : 0;
  const elapsed = rawTrack
    ? asNumber(rawTrack.elapsed_seconds ?? rawTrack.elapsedSeconds, 0)
    : 0;
  const progress = rawTrack
    ? asNumber(rawTrack.progress_percentage ?? rawTrack.progressPercentage, duration > 0 ? (elapsed / duration) * 100 : 0)
    : 0;

  const currentTrack: QuranRadioTrack | null = rawTrack ? {
    title: asString(rawTrack.title ?? rawTrack.name) || "إذاعة القرآن الكريم",
    scholar: asString(rawTrack.scholar ?? rawTrack.reciter ?? rawTrack.artist),
    durationSeconds: duration > 0 ? duration : null,
    elapsedSeconds: Math.max(0, elapsed),
    progressPercentage: Math.max(0, Math.min(100, progress)),
    audioUrl: asString(rawTrack.audio_url ?? rawTrack.audioUrl) || null,
  } : null;

  const streamUrl = asString(data.stream_url ?? data.streamUrl)
    || asString((data.stream && typeof data.stream === "object"
      ? (data.stream as Record<string, unknown>).url
      : ""));

  if (!streamUrl && !currentTrack?.audioUrl) {
    throw new Error("لم تُرجع الإذاعة رابط بث صالحًا.");
  }

  return {
    isLive: Boolean(data.is_live ?? data.isLive),
    listenersCount: Math.max(0, asNumber(data.listeners_count ?? data.listenersCount, 0)),
    streamUrl,
    currentTrack,
    serverTime: asString(data.server_time ?? data.serverTime) || null,
  };
}
