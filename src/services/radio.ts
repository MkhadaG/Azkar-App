const RADIO_API_URL = "https://data-rosy.vercel.app/radio.json";
const QURAN_STATION_NAME = "القرآن الكريم";
const CAIRO_QURAN_STREAM_URL = "https://stream.radiojar.com/8s5u5tpdtwzuv";
const CAIRO_QURAN_STATION: QuranRadioStation = {
  id: 19,
  name: "إذاعة القرآن الكريم من القاهرة",
  url: CAIRO_QURAN_STREAM_URL,
};

function cairoQuranStationFallback(): QuranRadioStation {
  return { ...CAIRO_QURAN_STATION };
}

export interface QuranRadioStation {
  id: number;
  name: string;
  url: string;
}

export interface QuranRadioPlaybackState {
  playing: boolean;
  loading: boolean;
  volume: number;
  error: string;
}

const playbackState: QuranRadioPlaybackState = {
  playing: false,
  loading: false,
  volume: 0.62,
  error: "",
};

const playbackSubscribers = new Set<(state: QuranRadioPlaybackState) => void>();
let radioAudio: HTMLAudioElement | null = null;

function publishPlaybackState(update: Partial<QuranRadioPlaybackState>): void {
  Object.assign(playbackState, update);
  const snapshot = getQuranRadioPlaybackState();
  for (const subscriber of playbackSubscribers) subscriber(snapshot);
}

function getRadioAudio(): HTMLAudioElement {
  if (!radioAudio) {
    radioAudio = new Audio();
    radioAudio.preload = "none";
    radioAudio.addEventListener("playing", () => {
      publishPlaybackState({ playing: true, loading: false, error: "" });
    });
    radioAudio.addEventListener("pause", () => {
      // Changing streams pauses the previous source while the next one is loading.
      // Do not let that internal pause event cancel the new playback attempt.
      if (playbackState.loading) return;
      publishPlaybackState({ playing: false, loading: false });
    });
    radioAudio.addEventListener("ended", () => {
      if (playbackState.loading) return;
      publishPlaybackState({ playing: false, loading: false });
    });
    radioAudio.addEventListener("error", () => {
      publishPlaybackState({
        playing: false,
        loading: false,
        error: "The Quran radio stream could not be played.",
      });
    });
  }
  return radioAudio;
}

function normalizeArabic(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/gu, "")
    .replace(/[أإآٱ]/gu, "ا")
    .replace(/[\s\u0640]/gu, "");
}

/**
 * This deliberately calls only the Quran Radio endpoint from Islamic-APIs.
 * It selects the dedicated Quran broadcast and excludes Sunnah, ruqyah,
 * Eid and tafsir stations. Fresh data is fetched before every play because
 * some returned RadioJar stream URLs include short-lived authorization
 * query parameters.
 */
export async function fetchQuranRadioStation(signal?: AbortSignal): Promise<QuranRadioStation> {
  let payload: unknown;
  try {
    const response = await fetch(RADIO_API_URL, {
      headers: { Accept: "application/json" },
      signal,
      cache: "no-store",
    });
    if (!response.ok) return cairoQuranStationFallback();
    payload = await response.json();
  } catch (reason) {
    // Respect an intentional cancellation, but keep the Cairo broadcast
    // available when the community-hosted station directory is temporarily down.
    if (signal?.aborted) throw reason;
    return cairoQuranStationFallback();
  }

  if (typeof payload !== "object" || payload === null) {
    return cairoQuranStationFallback();
  }

  const root = payload as Record<string, unknown>;
  const records = Array.isArray(root.radios)
    ? root.radios
    : Array.isArray(payload)
      ? payload
      : [];

  const quranName = normalizeArabic(QURAN_STATION_NAME);
  const station = records.find((item) => {
    if (typeof item !== "object" || item === null) return false;
    const record = item as Record<string, unknown>;
    if (typeof record.name !== "string") return false;
    const name = normalizeArabic(record.name);
    return name.includes(quranName) && !name.includes(normalizeArabic("السنة"));
  });

  if (typeof station !== "object" || station === null) {
    return cairoQuranStationFallback();
  }

  const record = station as Record<string, unknown>;
  const id = typeof record.id === "number" ? record.id : Number(record.id);
  const name = typeof record.name === "string" ? record.name.trim() : "";
  // Prefer the stable radio_url field documented by the API. Its current
  // live response may instead contain a RadioJar URL signed for only 5 seconds.
  const streamUrl = typeof record.radio_url === "string" && record.radio_url.trim()
    ? record.radio_url.trim()
    : typeof record.url === "string"
      ? record.url.trim()
      : "";

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(streamUrl);
  } catch {
    return cairoQuranStationFallback();
  }

  if (!Number.isInteger(id) || !name || parsedUrl.protocol !== "https:") {
    return cairoQuranStationFallback();
  }

  const isCairoBroadcast = normalizeArabic(name).includes(normalizeArabic("القاهرة"));
  const hasShortLivedRadioJarToken =
    parsedUrl.searchParams.has("rj-ttl") || parsedUrl.searchParams.has("rj-tok");
  if (isCairoBroadcast && hasShortLivedRadioJarToken) {
    parsedUrl = new URL(CAIRO_QURAN_STREAM_URL);
  }

  return { id, name, url: parsedUrl.toString() };
}

export function getQuranRadioPlaybackState(): QuranRadioPlaybackState {
  return { ...playbackState };
}

export function subscribeQuranRadioPlayback(
  subscriber: (state: QuranRadioPlaybackState) => void,
): () => void {
  playbackSubscribers.add(subscriber);
  return () => playbackSubscribers.delete(subscriber);
}

export async function startQuranRadio(loadedStation?: QuranRadioStation): Promise<QuranRadioStation> {
  if (playbackState.loading) {
    throw new Error("The Quran radio is already starting.");
  }

  const audio = getRadioAudio();
  publishPlaybackState({ loading: true, error: "" });

  try {
    // The page fetches the station before enabling Play. Reuse that URL here so
    // audio.play() runs directly inside the user click, without another network wait.
    const station = loadedStation ?? await fetchQuranRadioStation();
    audio.pause();
    audio.src = station.url;
    audio.volume = playbackState.volume;
    // Setting src is enough to start loading; an explicit load() is unnecessary here.
    await audio.play();
    publishPlaybackState({ playing: true, loading: false, error: "" });
    return station;
  } catch (reason) {
    publishPlaybackState({
      playing: false,
      loading: false,
      error: reason instanceof Error ? reason.message : "The Quran radio could not be started.",
    });
    throw reason;
  }
}

export function pauseQuranRadio(): void {
  radioAudio?.pause();
  publishPlaybackState({ playing: false, loading: false });
}

export function setQuranRadioVolume(volume: number): void {
  const next = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0));
  if (radioAudio) radioAudio.volume = next;
  publishPlaybackState({ volume: next });
}
