import Hls from "hls.js";

const CAIRO_QURAN_HLS_URL =
  "https://service.webvideocore.net/CL1olYogIrDWvwqiIKK7eCxOS4PStqG9DuEjAr2ZjZQtvS3d4y9r0cvRhvS17SGN/a_7a4vuubc6mo8.m3u8";
const CAIRO_QURAN_MP3_FALLBACK_URL = "https://stream.zeno.fm/tv0x28xvyc9uv";

const CAIRO_QURAN_STATION: QuranRadioStation = {
  id: 19,
  name: "إذاعة القرآن الكريم من القاهرة",
  url: CAIRO_QURAN_HLS_URL,
  fallbackUrl: CAIRO_QURAN_MP3_FALLBACK_URL,
};

export interface QuranRadioStation {
  id: number;
  name: string;
  /** Official Cairo radio HLS stream. */
  url: string;
  /** Direct MP3 stream used when HLS cannot be loaded or decoded. */
  fallbackUrl: string;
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
let radioHls: Hls | null = null;
let fallbackActive = false;
let playbackAttempt = 0;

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

function destroyRadioHls(): void {
  if (!radioHls) return;
  radioHls.destroy();
  radioHls = null;
}

function getRadioAudio(): HTMLAudioElement {
  if (!radioAudio) {
    radioAudio = new Audio();
    radioAudio.preload = "none";
    radioAudio.addEventListener("playing", () => {
      publishPlaybackState({ playing: true, loading: false, error: "" });
    });
    radioAudio.addEventListener("pause", () => {
      // Replacing a source pauses the previous one while the new source loads.
      if (playbackState.loading) return;
      publishPlaybackState({ playing: false, loading: false });
    });
    radioAudio.addEventListener("ended", () => {
      if (playbackState.loading) return;
      publishPlaybackState({ playing: false, loading: false });
    });
    radioAudio.addEventListener("error", () => {
      if (playbackState.loading || (radioHls && !fallbackActive)) return;
      if (fallbackActive) {
        publishPlaybackState({
          playing: false,
          loading: false,
          error: "The backup MP3 stream stopped or became unavailable.",
        });
      }
    });
  }
  return radioAudio;
}

/**
 * The old community radio directory returned a short-lived RadioJar URL that
 * repeatedly failed in the Windows WebView. Use the broadcaster's published
 * Cairo HLS feed directly, with a separate direct-MP3 fallback.
 */
export async function fetchQuranRadioStation(): Promise<QuranRadioStation> {
  return { ...CAIRO_QURAN_STATION };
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

async function playExistingSource(
  audio: HTMLAudioElement,
  station: QuranRadioStation,
): Promise<QuranRadioStation> {
  publishPlaybackState({ loading: true, error: "" });
  try {
    // This call is made directly in the Play button's click path. If the
    // browser previously blocked autoplay, the next click retries the already
    // attached source without rebuilding the HLS player or fetching anything.
    await audio.play();
    publishPlaybackState({ playing: true, loading: false, error: "" });
    return station;
  } catch (reason) {
    publishPlaybackState({
      playing: false,
      loading: false,
      error: isAutoplayBlocked(reason)
        ? "NotAllowedError: press Play again to allow audio playback."
        : errorMessage(reason),
    });
    throw reason;
  }
}

async function playMp3Fallback(
  audio: HTMLAudioElement,
  station: QuranRadioStation,
  attempt: number,
  primaryFailure: string,
): Promise<QuranRadioStation> {
  if (attempt !== playbackAttempt) return station;

  fallbackActive = true;
  destroyRadioHls();
  audio.pause();
  audio.removeAttribute("src");
  audio.src = station.fallbackUrl;
  audio.volume = playbackState.volume;
  audio.load();

  try {
    // This is the direct MP3 fallback; unlike the HLS source it does not need
    // MediaSource or a JavaScript HLS demuxer.
    await audio.play();
    if (attempt !== playbackAttempt) return station;
    publishPlaybackState({ playing: true, loading: false, error: "" });
    return station;
  } catch (reason) {
    const message = isAutoplayBlocked(reason)
      ? "NotAllowedError: press Play again to allow audio playback."
      : "The official HLS stream failed (" + primaryFailure + "). The backup MP3 stream also failed (" + errorMessage(reason) + ").";
    publishPlaybackState({ playing: false, loading: false, error: message });
    throw reason;
  }
}

export async function startQuranRadio(loadedStation?: QuranRadioStation): Promise<QuranRadioStation> {
  if (playbackState.loading) {
    throw new Error("The Quran radio is already starting.");
  }

  const audio = getRadioAudio();
  const station = loadedStation ?? await fetchQuranRadioStation();

  // Resume a source that is already attached. This also handles browsers that
  // require a second, explicit click after an autoplay restriction.
  const currentSource = audio.currentSrc || audio.src;
  const hlsIsReady = !!radioHls && !fallbackActive && !audio.error;
  const mp3IsReady = fallbackActive && currentSource === station.fallbackUrl && !audio.error;
  if (hlsIsReady || mp3IsReady) {
    return playExistingSource(audio, station);
  }

  const attempt = ++playbackAttempt;
  fallbackActive = false;
  publishPlaybackState({ playing: false, loading: true, error: "" });
  destroyRadioHls();
  audio.pause();
  audio.removeAttribute("src");
  audio.volume = playbackState.volume;
  audio.load();

  if (!Hls.isSupported()) {
    return playMp3Fallback(audio, station, attempt, "HLS playback is not supported in this WebView");
  }

  try {
    return await new Promise<QuranRadioStation>((resolve, reject) => {
      let fallbackStarted = false;
      let promiseSettled = false;

      const resolveOnce = (result: QuranRadioStation) => {
        if (promiseSettled) return;
        promiseSettled = true;
        resolve(result);
      };
      const rejectOnce = (reason: unknown) => {
        if (promiseSettled) return;
        promiseSettled = true;
        reject(reason);
      };
      const startFallback = (reason: unknown) => {
        if (fallbackStarted || attempt !== playbackAttempt) return;
        fallbackStarted = true;
        void playMp3Fallback(audio, station, attempt, errorMessage(reason))
          .then(resolveOnce)
          .catch(rejectOnce);
      };

      try {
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

        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          if (attempt !== playbackAttempt || fallbackStarted) return;
          void audio.play().then(() => {
            if (attempt !== playbackAttempt || fallbackStarted) return;
            publishPlaybackState({ playing: true, loading: false, error: "" });
            resolveOnce(station);
          }).catch((reason: unknown) => {
            if (isAutoplayBlocked(reason)) {
              publishPlaybackState({
                playing: false,
                loading: false,
                error: "NotAllowedError: press Play again to allow audio playback.",
              });
              rejectOnce(reason);
              return;
            }
            startFallback(reason);
          });
        });

        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return;
          startFallback(new Error(data.type + ": " + data.details));
        });

        hls.loadSource(station.url);
        hls.attachMedia(audio);
      } catch (reason) {
        startFallback(reason);
      }
    });
  } catch (reason) {
    if (attempt === playbackAttempt && playbackState.loading) {
      publishPlaybackState({ playing: false, loading: false, error: errorMessage(reason) });
    }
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
