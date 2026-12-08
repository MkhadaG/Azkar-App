import { useEffect, useRef, useState } from "react";
import { Icon } from "../components/Icon";
import { fetchQuranRadioStatus, type QuranRadioStatus } from "../services/radio";

const KAABA_IMAGE = "https://upload.wikimedia.org/wikipedia/commons/4/42/Kaaba%2C_Masjid_Al_Haram%2C_Mecca.jpg";

interface QuranRadioPageProps {
  ar: boolean;
}

function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  const remaining = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remaining).padStart(2, "0")}`;
}

export function QuranRadioPage({ ar }: QuranRadioPageProps) {
  const [status, setStatus] = useState<QuranRadioStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState("");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [refreshTick, setRefreshTick] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fallbackAttemptedRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const loadStatus = async () => {
      try {
        setRefreshing(true);
        const next = await fetchQuranRadioStatus(controller.signal);
        if (!active) return;
        setStatus(next);
        setElapsedSeconds(next.currentTrack?.elapsedSeconds ?? 0);
        setError("");
      } catch (reason) {
        if (!active || (reason instanceof Error && reason.name === "AbortError")) return;
        setError(reason instanceof Error ? reason.message : "تعذّر تحميل حالة الإذاعة.");
      } finally {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    };
    void loadStatus();
    const interval = window.setInterval(() => setRefreshTick((value) => value + 1), 30_000);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(interval);
    };
  }, [refreshTick]);

  useEffect(() => {
    if (!playing || !status?.currentTrack?.durationSeconds) return;
    const timer = window.setInterval(() => {
      setElapsedSeconds((value) => Math.min(status.currentTrack?.durationSeconds ?? value, value + 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [playing, status]);

  function handleAudioError() {
    const audio = audioRef.current;
    const fallbackUrl = status?.currentTrack?.audioUrl;
    if (audio && !fallbackAttemptedRef.current && fallbackUrl && fallbackUrl !== status?.streamUrl) {
      fallbackAttemptedRef.current = true;
      audio.src = fallbackUrl;
      audio.load();
      void audio.play().then(() => setPlaying(true)).catch(() => {
        setPlaying(false);
        setError(ar ? "تعذّر تشغيل بث الإذاعة. حاول مجددًا." : "The radio stream could not be played. Try again.");
      });
      return;
    }
    setPlaying(false);
    setError(ar ? "انقطع بث الإذاعة. يمكنك تحديث الحالة والمحاولة مجددًا." : "The radio stream disconnected. Refresh the status and try again.");
  }

  async function togglePlayback() {
    const audio = audioRef.current;
    if (!audio || !status) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
      return;
    }

    const source = status.streamUrl || status.currentTrack?.audioUrl;
    if (!source) {
      setError(ar ? "رابط البث غير متاح حاليًا." : "The stream URL is not available right now.");
      return;
    }

    fallbackAttemptedRef.current = false;
    setError("");
    if (audio.src !== source) {
      audio.src = source;
      audio.load();
    }
    try {
      await audio.play();
      setPlaying(true);
    } catch {
      handleAudioError();
    }
  }

  const track = status?.currentTrack;
  const progress = track?.progressPercentage ?? 0;

  return (
    <section className="quran-radio-page" dir={ar ? "rtl" : "ltr"}>
      <header className="quran-radio-heading">
        <div>
          <p className="quran-radio-eyebrow">{ar ? "بث مباشر من إذاعة القرآن الكريم" : "Live Quran radio"}</p>
          <h2>{ar ? "إذاعة القرآن الكريم" : "The Holy Quran Radio"}</h2>
          <p className="quran-radio-subtitle">{ar ? "استمع إلى تلاوات القرآن الكريم على مدار الساعة" : "Listen to Quran recitations around the clock"}</p>
        </div>
        <button type="button" className="quran-radio-refresh" onClick={() => setRefreshTick((value) => value + 1)} disabled={refreshing} title={ar ? "تحديث حالة الإذاعة" : "Refresh radio status"}>
          <span className={refreshing ? "is-spinning" : ""}>↻</span>
          {ar ? "تحديث" : "Refresh"}
        </button>
      </header>

      <div className="quran-radio-player">
        <div className="quran-radio-art-frame">
          {!imageFailed ? (
            <img src={KAABA_IMAGE} alt={ar ? "الكعبة المشرفة في المسجد الحرام" : "The Kaaba at Masjid al-Haram"} onError={() => setImageFailed(true)} />
          ) : (
            <div className="quran-radio-art-fallback" aria-hidden="true">الكعبة المشرفة</div>
          )}
          <div className="quran-radio-art-shade" />
          <button type="button" className="quran-radio-art-play" onClick={() => void togglePlayback()} disabled={!status || loading} aria-label={playing ? (ar ? "إيقاف البث" : "Pause radio") : (ar ? "تشغيل البث" : "Play radio")}>
            {playing ? "Ⅱ" : "▶"}
          </button>
        </div>

        <div className="quran-radio-details">
          <div className="quran-radio-status-row">
            <span className={status?.isLive ? "quran-radio-live is-live" : "quran-radio-live"}>
              <span className="quran-radio-live-dot" />
              {status?.isLive ? (ar ? "مباشر الآن" : "LIVE NOW") : (ar ? "إذاعة القرآن الكريم" : "Quran Radio")}
            </span>
            <span className="quran-radio-listeners">
              <span aria-hidden="true">◉</span>
              {status ? new Intl.NumberFormat(ar ? "ar" : "en").format(status.listenersCount) : "—"}
              <span>{ar ? "مستمع" : "listeners"}</span>
            </span>
          </div>

          <div className="quran-radio-track">
            <span className="quran-radio-track-label">{ar ? "يُبث الآن" : "NOW PLAYING"}</span>
            <h3>{track?.title || (loading ? (ar ? "جارٍ الاتصال بالإذاعة…" : "Connecting to radio…") : (ar ? "إذاعة القرآن الكريم" : "The Holy Quran Radio"))}</h3>
            {track?.scholar && <p>{track.scholar}</p>}
          </div>

          <div className="quran-radio-progress">
            <div className="quran-radio-progress-track"><span style={{ width: `${progress}%` }} /></div>
            <div className="quran-radio-time">
              <span>{track?.durationSeconds ? formatTime(elapsedSeconds) : (ar ? "بث مباشر" : "Live stream")}</span>
              <span>{track?.durationSeconds ? formatTime(track.durationSeconds) : "∞"}</span>
            </div>
          </div>

          <button type="button" className="quran-radio-main-play" onClick={() => void togglePlayback()} disabled={!status || loading}>
            <span>{playing ? "Ⅱ" : "▶"}</span>
            {playing ? (ar ? "إيقاف الإذاعة" : "Pause radio") : (ar ? "تشغيل الإذاعة" : "Play radio")}
          </button>

          {error && <p className="quran-radio-error" role="alert">{error}</p>}
          {!error && <p className="quran-radio-footnote">{ar ? "يتم تحديث معلومات البث تلقائيًا كل 30 ثانية." : "Stream information refreshes automatically every 30 seconds."}</p>}
        </div>
      </div>
      <audio
        ref={audioRef}
        preload="none"
        onPlaying={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onError={handleAudioError}
      />
    </section>
  );
}
