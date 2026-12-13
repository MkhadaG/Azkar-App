import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import {
  fetchQuranRadioStation,
  getQuranRadioPlaybackState,
  pauseQuranRadio,
  setQuranRadioVolume,
  startQuranRadio,
  subscribeQuranRadioPlayback,
  type QuranRadioPlaybackState,
  type QuranRadioStation,
} from "../services/radio";

interface QuranRadioPageProps {
  ar: boolean;
}

const KAABA_IMAGE = "https://png.pngtree.com/thumb_back/fh260/background/20240204/pngtree-a-large-crowd-gathers-around-the-kaaba-in-meccas-grand-mosque-image_15595792.png";

export function QuranRadioPage({ ar }: QuranRadioPageProps) {
  const [station, setStation] = useState<QuranRadioStation | null>(null);
  const [stationLoading, setStationLoading] = useState(true);
  const [stationError, setStationError] = useState("");
  const [playback, setPlayback] = useState<QuranRadioPlaybackState>(getQuranRadioPlaybackState);
  const [refreshing, setRefreshing] = useState(false);

  async function refreshStation() {
    setRefreshing(true);
    try {
      const currentStation = await fetchQuranRadioStation();
      setStation(currentStation);
      setStationError("");
    } catch (reason) {
      setStationError(reason instanceof Error
        ? reason.message
        : (ar ? "تعذّر الاتصال بإذاعة القرآن الكريم." : "Could not connect to Quran Radio."));
    } finally {
      setStationLoading(false);
      setRefreshing(false);
    }
  }

  useEffect(() => {
    const unsubscribe = subscribeQuranRadioPlayback(setPlayback);
    void refreshStation();
    return unsubscribe;
  }, []);

  async function togglePlayback() {
    if (playback.loading) return;
    if (playback.playing) {
      pauseQuranRadio();
      return;
    }

    try {
      if (!station) return;
      // Use the freshly loaded token immediately in the click handler. If it
      // has expired, the audio service refreshes it and retains a source for
      // a direct second-click retry if WebView blocks delayed playback.
      const currentStation = await startQuranRadio(station);
      setStation(currentStation);
      setStationError("");
    } catch {
      // The audio service publishes its detailed error to the shared state.
    }
  }

  const statusText = playback.loading || stationLoading
    ? (ar ? "جارٍ الاتصال بالإذاعة…" : "Connecting to the radio…")
    : playback.playing
      ? (ar ? "يتم التشغيل في الخلفية" : "Playing in the background")
      : (ar ? "البث جاهز للتشغيل" : "Ready to play");

  return (
    <section className="quran-radio-page" dir={ar ? "rtl" : "ltr"}>
      <header className="quran-radio-topline" dir={ar ? "rtl" : "ltr"}>
        <button
          type="button"
          className="quran-radio-refresh"
          onClick={() => void refreshStation()}
          disabled={refreshing || stationLoading}
          aria-label={ar ? "تحديث بيانات الإذاعة" : "Refresh radio station"}
          title={ar ? "تحديث" : "Refresh"}
        >
          <Icon name="refresh" size={17} />
        </button>
        <div className="quran-radio-broadcast-label">
          <span className="quran-radio-broadcast-dot" />
          {ar ? "البث الإذاعي المباشر • القاهرة" : "LIVE QURAN BROADCAST • CAIRO"}
        </div>
      </header>

      <section className="quran-radio-hero" aria-label={ar ? "مشغل إذاعة القرآن الكريم" : "Quran Radio player"}>
        <div className="quran-radio-hero-art">
          <img
            src={KAABA_IMAGE}
            alt={ar ? "الكعبة المشرفة في المسجد الحرام" : "The Holy Kaaba at Masjid al-Haram"}
            loading="eager"
            decoding="async"
          />
          <div className="quran-radio-hero-shade" />
          <div className="quran-radio-photo-listen-pill">
            <Icon name="headphones" size={14} />
            <span>{ar ? "مستمع" : "LISTENING"}</span>
          </div>
          <div className="quran-radio-photo-location">
            <span>{ar ? "الكعبة المشرفة — مكة المكرمة" : "The Holy Kaaba — Makkah"}</span>
            <span className="quran-radio-location-dot" />
          </div>
        </div>

        <div className="quran-radio-hero-content" dir={ar ? "rtl" : "ltr"}>
          <div className="quran-radio-live-pill">
            <span className="quran-radio-live-dot" />
            {ar ? "بث حي" : "LIVE"}
          </div>
          <h2>{ar ? "إذاعة القرآن الكريم" : "Quran Radio"}</h2>
          <p className="quran-radio-subtitle">{ar ? "تلاوات قرآنية متواصلة" : "Continuous Quran recitation"}</p>
          <p className="quran-radio-station-name">
            {station?.name || (ar ? "إذاعة القرآن الكريم" : "Quran Radio")}
          </p>

          <div className="quran-radio-controls" dir="ltr">
            <div className="quran-radio-volume-control">
              <input
                type="range"
                className="quran-radio-volume-slider"
                min="0"
                max="1"
                step="0.01"
                value={playback.volume}
                onChange={(event) => setQuranRadioVolume(Number(event.currentTarget.value))}
                aria-label={ar ? "مستوى الصوت" : "Volume"}
              />
              <Icon name="volume" size={16} />
            </div>
            <span className="quran-radio-playing-label">
              <span className={playback.playing ? "quran-radio-equalizer is-playing" : "quran-radio-equalizer"} aria-hidden="true">
                <i /><i /><i /><i />
              </span>
              {ar ? "بث مباشر" : "LIVE STREAM"}
            </span>
            <button
              type="button"
              className="quran-radio-play"
              onClick={() => void togglePlayback()}
              disabled={stationLoading || !station || playback.loading}
              aria-label={playback.playing ? (ar ? "إيقاف الإذاعة" : "Pause radio") : (ar ? "تشغيل الإذاعة" : "Play radio")}
              title={playback.playing ? (ar ? "إيقاف" : "Pause") : (ar ? "تشغيل" : "Play")}
            >
              {playback.loading
                ? <span className="quran-radio-spinner" aria-hidden="true" />
                : <Icon name={playback.playing ? "pause" : "play"} size={25} />}
            </button>
          </div>

          <div className="quran-radio-status-pill">
            <span className={playback.playing ? "quran-radio-status-dot is-playing" : "quran-radio-status-dot"} />
            {statusText}
          </div>

          {(stationError || playback.error) && (
            <p className="quran-radio-error" role="alert">
              {ar
                ? ((playback.error || stationError).toLowerCase().includes("notallowed")
                  ? "اضغط تشغيل مرة أخرى للسماح بتشغيل الصوت."
                  : (playback.error || stationError).toLowerCase().includes("backup mp3 stream")
                    ? "تعذّر تشغيل البث الرسمي والبث الاحتياطي. تحقق من اتصالك وحاول مجددًا."
                    : "حدثت مشكلة أثناء الاتصال ببث إذاعة القرآن الكريم. حاول مرة أخرى.")
                : (playback.error || stationError)}
            </p>
          )}
        </div>
      </section>

      <p className="quran-radio-note">
        {ar
          ? "يستمر البث عند إخفاء نافذة أذكار. استخدم زر الإيقاف لإنهاء الاستماع."
          : "Radio continues playing when the Azkar window is hidden. Use Pause to stop it."}
      </p>
    </section>
  );
}
