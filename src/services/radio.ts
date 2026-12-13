import Hls from "hls.js";

const RADIO_API_URL = "https://data-rosy.vercel.app/radio.json";
const QURAN_STATION_NAME = "القرآن الكريم";
const CAIRO_STATION_NAME = "القاهرة";
const CAIRO_QURAN_HLS_URL =
  "https://service.webvideocore.net/CL1olYogIrDWvwqiIKK7eCxOS4PStqG9DuEjAr2ZjZQtvS3d4y9r0cvRhvS17SGN/a_7a4vuubc6mo8.m3u8";
const CAIRO_QURAN_MP3_URL = "https://stream.zeno.fm/tv0x28xvyc9uv";

export interface QuranRadioStation {
  id: number;
  name: string;
  /** Fresh, short-lived URL returned by the Islamic-APIs radio directory. */
  url: string;
  /** Official Cairo HLS stream used if the API radio stream cannot be played. */
  hlsFallbackUrl: string;
  /** Direct MP3 stream used if HLS playback is unavailable. */
  mp3FallbackUrl: string;
  source: "islamic-api" | "official-fallback";
}

export interface QuranRadioPlaybackState {
  playing: boolean;
  loading: boolean;
  volume: number;
  error: string;
}

const OFFICIAL_FALLBACK_STATION: QuranRadioStation = {
  id: 19,
  name: "إذاعة القرآن الكريم من القاهرة",
  url: CAIRO_QURAN_HLS_URL,
  hlsFallbackUrl: CAIRO_QURAN_HLS_URL,
  mp3FallbackUrl: CAIRO_QURAN_MP3_URL,
  source: "official-fallback",
};

const playbackState: QuranRadioPlaybackState = {
  playing: false,
  loading: false,
  volume: 0.62,
  error: "",
};

const playbackSubscribers = new Set<(state: QuranRadioPlaybackState) => void>();
let radioAudio: HTMLAudioElement | null = null;
let radioHls: Hls | null = null;
let playbackAttempt = 0;
let activeStream: "api" | "hls" | "mp3" | "none" = "none";
let preparedSourceUrl = "";
let preparedStation: QuranRadioStation | null = null;
let retryPreparedStream = false;

function publishPlaybackState(update: Partial<QuranRadioPlaybackState>): void {
  Object.assign(playbackState, update);
  const snapshot = getQuranRadioPlaybackState();
  for (const subscriber of playbackSubscribers) subscriber(snapshot);
}

function errorMessage(reason: unknown): string {
  if (reason instanceof Error) return reason.name ? reason.name + ": " + reason.message : reason.message;
  return String(reason);
}

function isAutoplayBlocked(reason: unknown): boolean {
  return reason instanceof Error && reason.name === "NotAllowedError";
}

function normalizeArabic(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/gu, "")
    .replace(/[أإآٱ]/gu, "ا")
    .replace(/[\s\u0640]/gu, "");
}

function extractRadioRecords(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (typeof payload !== "object" || payload === null) return [];
  const root = payload as Record<string, unknown>;
  return Array.isArray(root.radios) ? root.radios : [];
}

function officialFallbackStation(): QuranRadioStation {
  return { ...OFFICIAL_FALLBACK_STATION };
}

/**
 * Islamic-APIs documents https://data-rosy.vercel.app/radio.json.
 * Its live response currently uses { radios: [...] } and the Cairo record's
 * stream field is url (the README example calls it radio_url). Cairo's
 * RadioJar URL is signed for only a few seconds, so the page's lookup is used
 * immediately on click; an expired URL is refreshed and retried.
 */
export async function fetchQuranRadioStation(): Promise<QuranRadioStation> {
  try {
    const response = await fetch(RADIO_API_URL, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) return officialFallbackStation();

    const records = extractRadioRecords(await response.json());
    const quranName = normalizeArabic(QURAN_STATION_NAME);
    const cairoName = normalizeArabic(CAIRO_STATION_NAME);

    const isQuranStation = (record: unknown): record is Record<string, unknown> => {
      if (typeof record !== "object" || record === null) return false;
      const name = (record as Record<string, unknown>).name;
      return typeof name === "string" &&
        normalizeArabic(name).includes(quranName) &&
        !normalizeArabic(name).includes(normalizeArabic("السنة"));
    };

    const cairoRecord = records.find((record): record is Record<string, unknown> =>
      isQuranStation(record) &&
      normalizeArabic(String(record.name)).includes(cairoName)
    );
    const selectedRecord = cairoRecord ?? records.find(isQuranStation);
    if (!selectedRecord) return officialFallbackStation();

    // The deployed endpoint returns url; accept radio_url as documented in
    // the repository README so either response shape remains supported.
    const streamUrl = typeof selectedRecord.url === "string"
      ? selectedRecord.url.trim()
      : typeof selectedRecord.radio_url === "string"
        ? selectedRecord.radio_url.trim()
        : "";
    const name = typeof selectedRecord.name === "string" ? selectedRecord.name.trim() : "";
    const id = typeof selectedRecord.id === "number" ? selectedRecord.id : Number(selectedRecord.id);

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(streamUrl);
    } catch {
      return officialFallbackStation();
    }

    if (!Number.isInteger(id) || id < 1 || !name || parsedUrl.protocol !== "https:") {
      return officialFallbackStation();
    }

    // Do not strip or replace rj-ttl / rj-tok. Those query values are the
    // fresh credentials that make the directory's RadioJar stream playable.
    return {
      id,
      name,
      url: parsedUrl.toString(),
      hlsFallbackUrl: CAIRO_QURAN_HLS_URL,
      mp3FallbackUrl: CAIRO_QURAN_MP3_URL,
      source: "islamic-api",
    };
  } catch {
    // The broadcaster's direct HLS and MP3 feeds remain available if the
    // community-hosted station directory is offline.
    return officialFallbackStation();
  }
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

function destroyRadioHls(): void {
  if (!radioHls) return;
  radioHls.destroy();
  radioHls = null;
}

function prepareAudioSource(
  audio: HTMLAudioElement,
  url: string,
  station: QuranRadioStation,
  stream: "api" | "hls" | "mp3",
): void {
  audio.pause();
  audio.removeAttribute("src");
  audio.src = url;
  audio.volume = playbackState.volume;
  audio.load();
  preparedSourceUrl = url;
  preparedStation = station;
  activeStream = stream;
  retryPreparedStream = false;
}

function getRadioAudio(): HTMLAudioElement {
  if (!radioAudio) {
    radioAudio = new Audio();
    radioAudio.preload = "none";
    radioAudio.addEventListener("playing", () => {
      publishPlaybackState({ playing: true, loading: false, error: "" });
    });
    radioAudio.addEventListener("pause", () => {
      // Changing sources pauses the old stream while the next source loads.
      if (playbackState.loading) return;
      publishPlaybackState({ playing: false, loading: false });
    });
    radioAudio.addEventListener("ended", () => {
      if (playbackState.loading) return;
      publishPlaybackState({ playing: false, loading: false });
    });
    radioAudio.addEventListener("error", () => {
      if (playbackState.loading) return;
      const failedStream = activeStream;
      activeStream = "none";
      retryPreparedStream = false;
      const streamName = failedStream === "api"
        ? "The Islamic-APIs radio stream"
        : failedStream === "hls"
          ? "The official Cairo HLS stream"
          : failedStream === "mp3"
            ? "The backup MP3 stream"
            : "The Quran radio stream";
      publishPlaybackState({
        playing: false,
        loading: false,
        error: streamName + " was interrupted. Press Play to reconnect.",
      });
    });
  }
  return radioAudio;
}

function autoplayError(reason: unknown): string {
  return isAutoplayBlocked(reason)
    ? "NotAllowedError: press Play again to allow audio playback."
    : errorMessage(reason);
}

async function playHlsFallback(
  audio: HTMLAudioElement,
  station: QuranRadioStation,
  attempt: number,
): Promise<void> {
  if (!Hls.isSupported()) {
    throw new Error("HLS playback is not supported in this WebView.");
  }

  destroyRadioHls();
  prepareAudioSource(audio, station.hlsFallbackUrl, station, "hls");
  const hls = new Hls({
    enableWorker: true,
    maxBufferLength: 30,
    maxMaxBufferLength: 60,
    maxBufferSize: 10 * 1024 * 1024,
    backBufferLength: 0,
    liveBackBufferLength: 0,
    lowLatencyMode: false,
  });
  radioHls = hls;

  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(() => {
      finish(new Error("The official Cairo HLS stream timed out."));
    }, 15000);

    const finish = (reason?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (reason) reject(reason);
      else resolve();
    };

    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (attempt !== playbackAttempt) {
        finish(new Error("Radio playback was cancelled."));
        return;
      }
      void audio.play().then(() => finish()).catch((reason: unknown) => {
        if (isAutoplayBlocked(reason)) retryPreparedStream = true;
        finish(reason);
      });
    });

    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (data.fatal) finish(new Error(data.type + ": " + data.details));
    });

    try {
      hls.loadSource(station.hlsFallbackUrl);
      hls.attachMedia(audio);
    } catch (reason) {
      finish(reason);
    }
  });
}

async function playMp3Fallback(
  audio: HTMLAudioElement,
  station: QuranRadioStation,
  attempt: number,
): Promise<void> {
  if (attempt !== playbackAttempt) throw new Error("Radio playback was cancelled.");
  destroyRadioHls();
  prepareAudioSource(audio, station.mp3FallbackUrl, station, "mp3");
  try {
    await audio.play();
    if (attempt !== playbackAttempt) throw new Error("Radio playback was cancelled.");
  } catch (reason) {
    if (isAutoplayBlocked(reason)) retryPreparedStream = true;
    throw reason;
  }
}

export async function startQuranRadio(loadedStation?: QuranRadioStation): Promise<QuranRadioStation> {
  if (playbackState.loading) {
    throw new Error("The Quran radio is already starting.");
  }

  const audio = getRadioAudio();

  // First retry a source whose previous play() call was blocked by the
  // WebView. This call happens directly in the new Play click, before a fetch.
  if (retryPreparedStream && preparedSourceUrl && audio.src === preparedSourceUrl && preparedStation) {
    const stationToResume = preparedStation;
    publishPlaybackState({ playing: false, loading: true, error: "" });
    try {
      await audio.play();
      retryPreparedStream = false;
      publishPlaybackState({ playing: true, loading: false, error: "" });
      return stationToResume;
    } catch (reason) {
      publishPlaybackState({ playing: false, loading: false, error: autoplayError(reason) });
      throw reason;
    }
  }

  const attempt = ++playbackAttempt;
  publishPlaybackState({ playing: false, loading: true, error: "" });
  activeStream = "none";
  destroyRadioHls();

  // Use the page's just-loaded signed token first. Calling audio.play() before
  // the first await preserves the user's click activation in Chromium WebView.
  let station = loadedStation ?? await fetchQuranRadioStation();
  if (attempt !== playbackAttempt) throw new Error("Radio playback was cancelled.");

  let apiFailure: unknown;
  if (station.source === "islamic-api") {
    prepareAudioSource(audio, station.url, station, "api");
    try {
      await audio.play();
      if (attempt !== playbackAttempt) throw new Error("Radio playback was cancelled.");
      publishPlaybackState({ playing: true, loading: false, error: "" });
      return station;
    } catch (reason) {
      apiFailure = reason;
      if (isAutoplayBlocked(reason)) {
        retryPreparedStream = true;
        publishPlaybackState({ playing: false, loading: false, error: autoplayError(reason) });
        throw reason;
      }
    }

    // The page token may have expired while the Surah/Radio screen was open.
    // Ask the API for a new one and try it once before using the official feeds.
    station = await fetchQuranRadioStation();
    if (attempt !== playbackAttempt) throw new Error("Radio playback was cancelled.");
    if (station.source === "islamic-api" && station.url !== preparedSourceUrl) {
      prepareAudioSource(audio, station.url, station, "api");
      try {
        await audio.play();
        if (attempt !== playbackAttempt) throw new Error("Radio playback was cancelled.");
        publishPlaybackState({ playing: true, loading: false, error: "" });
        return station;
      } catch (reason) {
        apiFailure = reason;
        if (isAutoplayBlocked(reason)) {
          retryPreparedStream = true;
          publishPlaybackState({ playing: false, loading: false, error: autoplayError(reason) });
          throw reason;
        }
      }
    }
  }

  let hlsFailure: unknown;
  try {
    await playHlsFallback(audio, station, attempt);
    if (attempt !== playbackAttempt) throw new Error("Radio playback was cancelled.");
    publishPlaybackState({ playing: true, loading: false, error: "" });
    return station;
  } catch (reason) {
    hlsFailure = reason;
    if (isAutoplayBlocked(reason)) {
      publishPlaybackState({ playing: false, loading: false, error: autoplayError(reason) });
      throw reason;
    }
  }

  try {
    await playMp3Fallback(audio, station, attempt);
    publishPlaybackState({ playing: true, loading: false, error: "" });
    return station;
  } catch (reason) {
    const message = isAutoplayBlocked(reason)
      ? autoplayError(reason)
      : "The Islamic-APIs stream failed (" + errorMessage(apiFailure) +
        "). The official HLS fallback failed (" + errorMessage(hlsFailure) +
        "). The MP3 fallback also failed (" + errorMessage(reason) + ").";
    publishPlaybackState({ playing: false, loading: false, error: message });
    throw reason;
  }
}

export function pauseQuranRadio(): void {
  playbackAttempt += 1;
  destroyRadioHls();
  radioAudio?.pause();
  activeStream = "none";
  preparedSourceUrl = "";
  preparedStation = null;
  retryPreparedStream = false;
  publishPlaybackState({ playing: false, loading: false });
}

export function setQuranRadioVolume(volume: number): void {
  const next = Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0));
  if (radioAudio) radioAudio.volume = next;
  publishPlaybackState({ volume: next });
}
