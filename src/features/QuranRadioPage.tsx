import { useEffect, useState } from "react";
import { Icon } from "../components/Icon";
import { fetchRadioStatus, formatRadioTime, type RadioStatus } from "../services/radio";

interface QuranRadioPageProps {
  ar: boolean;
}

const KAABA_IMAGE = "https://upload.wikimedia.org/wikipedia/commons/thumb/5/5a/Holy_Kaaba.jpg/1280px-Holy_Kaaba.jpg";

export function QuranRadioPage({ ar }: QuranRadioPageProps) {
  const [status, setStatus] = useState<RadioStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    const refresh = async (initial: boolean) => {
      if (initial) setLoading(true);
      else setRefreshing(true);
      try {
        const next = await fetchRadioStatus(controller.signal);
        if (!active) return;
        setStatus(next);
        setError("");
      } catch (reason) {
        if (!active || (reason instanceof Error && reason.name === "AbortError")) return;
        setError(reason instanceof Error
          ? reason.message
          : (ar ? "تعذّر الاتصال بإذاعة القرآن الكريم." : "Could not connect to Quran Radio."));
      } finally {
        if (active) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    };

    void refresh(true);
    const timer = window.setInterval(() => void refresh(false), 30_000);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [ar]);

  const track = status?.current_track;
  const progress = typeof track?.progress_percentage === "number"
    ? Math.max(0, Math.min(100, track.progress_percentage))
    : track?.duration && track.elapsed_seconds
      ? Math.max(0, Math.min(100, (track.elapsed_seconds / track.duration) * 100))
      : 0;

  return (
    <section className="quran-radio-page" dir={ar ? "rtl" : "ltr"}>
      <header className="quran-radio-heading">
        <div>
          <span className="quran-radio-eyebrow">{ar ? "بث مباشر على مدار الساعة" : "LIVE QURAN BROADCAST"}</span>
          <h2>{ar ? "إذاعة القرآن الكريم" : "Quran Radio"}</h2>
          <p>{ar ? "استمع إلى تلاوات القرآن الكريم مباشرةً" : "Listen to Quran recitations live"}</p>
        </div>
        <button
          type="button"
          className="quran-radio-refresh"
          onClick={() => {
            setRefreshing(true);
            void fetchRadioStatus().then((next) => {
              setStatus(next);
              setError("");
            }).catch((reason: unknown) => {
              setError(reason instanceof Error ? reason.message : "Radio status could not be refreshed.");
            }).finally(() => setRefreshing(false));
          }}
          disabled={refreshing || loading}
          aria-label={ar ? "تحديث حالة الإذاعة" : "Refresh radio status"}
          title={ar ? "تحديث" : "Refresh"}
        >
          <Icon name="refresh" size={17} />
        </button>
      </header>

      <div className="quran-radio-player">
        <div className="quran-radio-photo-frame">
          <img
            src={KAABA_IMAGE}
            alt={ar ? "الكعبة المشرفة في المسجد الحرام" : "The Holy Kaaba at Masjid al-Haram"}
            loading="lazy"
            decoding="async"
          />
          <div className="quran-radio-photo-shade" />
          <div className="quran-radio-live-pill">
            <span className={status?.is_live ? "quran-radio-live-dot is-live" : "quran-radio-live-dot"} />
            {status?.is_live ? (ar ? "على الهواء" : "ON AIR") : (ar ? "إذاعة القرآن الكريم" : "QURAN RADIO")}
          </div>
          <button
            type="button"
            className="quran-radio-play is-coming-soon"
            disabled
            aria-label={ar ? "سيُتاح تشغيل الإذاعة لاحقًا" : "Radio playback coming soon"}
            title={ar ? "سيُتاح التشغيل بعد تأكيد حقوق البث" : "Playback will be enabled after broadcast permissions are confirmed"}
          >
            <Icon name="play" size={28} />
          </button>
          <div className="quran-radio-photo-caption">
            <span>{ar ? "الكعبة المشرفة" : "The Holy Kaaba"}</span>
            <small>{ar ? "مكة المكرمة" : "Makkah Al-Mukarramah"}</small>
          </div>
        </div>

        <div className="quran-radio-information">
          <div className="quran-radio-track-label">
            <span>{ar ? "يُبث الآن" : "NOW PLAYING"}</span>
            <span className="quran-radio-listeners">
              <Icon name="headphones" size={15} />
              {typeof status?.listeners_count === "number"
                ? new Intl.NumberFormat(ar ? "ar" : "en").format(status.listeners_count)
                : "—"}
              <small>{ar ? "مستمع" : "listeners"}</small>
            </span>
          </div>
          <h3>{track?.title || (ar ? "إذاعة القرآن الكريم" : "Quran Radio")}</h3>
          <p className="quran-radio-reciter">{track?.scholar || (ar ? "تلاوات قرآنية متواصلة" : "Continuous Quran recitation")}</p>

          <div className="quran-radio-progress" aria-label={ar ? "تقدم المقطع الحالي" : "Current track progress"}>
            <span style={{ width: `${progress}%` }} />
          </div>
          <div className="quran-radio-time-row" dir="ltr">
            <span>{formatRadioTime(track?.elapsed_seconds)}</span>
            <span>{formatRadioTime(track?.duration)}</span>
          </div>

          <div className="quran-radio-status-line">
            <span className={status?.is_live ? "quran-radio-state-dot is-playing" : "quran-radio-state-dot"} />
            {loading
              ? (ar ? "جارٍ تحديث بيانات الإذاعة…" : "Refreshing radio information…")
              : status?.is_live
                ? (ar ? "البث المباشر متاح" : "Live broadcast available")
                : (ar ? "لا توجد بيانات بث حاليًا" : "No broadcast information currently available")}
            {refreshing && <small>{ar ? "تحديث…" : "Updating…"}</small>}
          </div>
          {error && (
            <p className="quran-radio-error" role="alert">{error}</p>
          )}
        </div>
      </div>
      <p className="quran-radio-note">
        {ar
          ? "يتم تحديث معلومات الإذاعة تلقائيًا كل 30 ثانية. سيتم تفعيل التشغيل بعد تأكيد حقوق استخدام البث."
          : "Radio information refreshes every 30 seconds. Playback will be enabled after broadcast permissions are confirmed."}
      </p>
    </section>
  );
}
