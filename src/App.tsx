import { useEffect, useRef, useState } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { copy, navigation, sectionTitles } from "./app/locale";
import { getHomeHadithForLaunch } from "./app/hadiths";
import { initialState, type AppState, type NavSection } from "./app/model";
import { loadAppState, saveAppState } from "./app/storage";
import { upcomingPrayerReminders } from "./services/prayer";
import { usePrayerSchedules } from "./features/usePrayerSchedules";
import { FeatureView } from "./features/FeatureView";
import { Icon, type IconName } from "./components/Icon";
import { Onboarding } from "./components/Onboarding";
import { TitleBar } from "./components/TitleBar";
import { UpdateNotice } from "./components/UpdateNotice";
import { TrayPopup } from "./components/TrayPopup";
import { TaskbarPrayerWidget } from "./components/TaskbarPrayerWidget";
import { PrayerCalendarPopup } from "./components/PrayerCalendarPopup";
import brandIcon from "./assets/azkar-icon.png";
import "./styles.css";

const sectionIcons: Record<NavSection, IconName> = {
  home: "home",
  prayer: "moon",
  quran: "book",
  azkar: "sun",
  reminders: "bell",
  tasbih: "tasbih",
  calendar: "calendar",
  settings: "settings",
};

const REMINDER_GRACE_MS = 5 * 60_000;

function messageOf(reason: unknown, fallback: string): string {
  return reason instanceof Error ? reason.message : fallback;
}

function dateKeyInTimezone(timezone: string, date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function App() {
  const isTrayWindow = new URLSearchParams(window.location.search).has("tray");
  const isPrayerCalendarWindow = new URLSearchParams(window.location.search).has("prayer-calendar");
  const initialThemeParam = new URLSearchParams(window.location.search).get("theme");
  const [state, setState] = useState<AppState>(() => ({
    ...initialState,
    preferences: {
      ...initialState.preferences,
      theme: initialThemeParam === "light" ? "light" : "dark",
    },
  }));
  const [section, setSection] = useState<NavSection>("home");
  const [editingLocation, setEditingLocation] = useState(false);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [isTaskbarCalendarOpen, setIsTaskbarCalendarOpen] = useState(false);
  const [now, setNow] = useState(() => new Date());
  const [dailyHadith] = useState(getHomeHadithForLaunch);
  const scrollRef = useRef<HTMLDivElement>(null);
  const dayRef = useRef("");

  const prefs = state.preferences;
  const language = prefs.language;
  const text = copy[language];
  const timezone = prefs.location?.timezone;
  const {
    schedules,
    loading,
    error: prayerError,
    refresh,
  } = usePrayerSchedules(prefs.location, prefs.calculationMethod);

  useEffect(() => {
    const openCalendar = () => setIsTaskbarCalendarOpen(true);
    const closeCalendar = () => setIsTaskbarCalendarOpen(false);
    window.addEventListener("azkar-prayer-calendar-open", openCalendar);
    window.addEventListener("azkar-prayer-calendar-close", closeCalendar);
    return () => {
      window.removeEventListener("azkar-prayer-calendar-open", openCalendar);
      window.removeEventListener("azkar-prayer-calendar-close", closeCalendar);
    };
  }, []);

  useEffect(() => {
    let active = true;
    loadAppState()
      .then((saved) => {
        if (active) setState(saved);
      })
      .catch((reason: unknown) => {
        if (active) setLoadError(messageOf(reason, "Could not load saved Azkar data."));
      })
      .finally(() => {
        if (active) setReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Debounced save: a burst of taps becomes one write.
  useEffect(() => {
    if (!ready || loadError || isTrayWindow || isPrayerCalendarWindow) return;
    const timer = window.setTimeout(() => {
      saveAppState(state)
        .then(() => setSaveError(""))
        .catch((reason: unknown) => setSaveError(messageOf(reason, "Could not save your changes.")));
    }, 300);
    return () => window.clearTimeout(timer);
  }, [state, ready, loadError, isTrayWindow, isPrayerCalendarWindow]);

  // Keep the optional taskbar widget alive when enabled, including after a restart.
  useEffect(() => {
    if (!ready || !isTauri() || isTrayWindow || isPrayerCalendarWindow) return;
    void invoke("set_taskbar_widget", {
      enabled: prefs.taskbarWidgetEnabled,
    }).catch((reason) => {
      console.error("Could not sync the Azkar taskbar widget.", reason);
    });
  }, [ready, prefs.taskbarWidgetEnabled, isTrayWindow, isPrayerCalendarWindow]);

  // Keep the native prayer-calendar window background and its WebView theme in sync.
  useEffect(() => {
    if (!ready || !isTauri() || isTrayWindow || isPrayerCalendarWindow) return;
    void invoke("set_prayer_calendar_theme", { theme: prefs.theme }).catch((reason) => {
      console.error("Could not update the prayer calendar theme.", reason);
    });
  }, [ready, prefs.theme, isTrayWindow, isPrayerCalendarWindow]);

  // The prayer calendar uses its own WebView, so refresh its saved state when
  // the main window changes the city, language, or calculation method.
  useEffect(() => {
    if (!ready || !isPrayerCalendarWindow) return;
    const timer = window.setInterval(() => {
      void loadAppState().then((saved) => {
        setState((current) => JSON.stringify(current) === JSON.stringify(saved) ? current : saved);
      }).catch((reason) => console.error("Could not refresh the prayer calendar.", reason));
    }, 4000);
    return () => window.clearInterval(timer);
  }, [ready, isPrayerCalendarWindow]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!timezone) {
      dayRef.current = "";
      return;
    }
    dayRef.current = dateKeyInTimezone(timezone, new Date());
    const refreshForNewDay = () => {
      const key = dateKeyInTimezone(timezone, new Date());
      if (key !== dayRef.current) {
        dayRef.current = key;
        refresh();
      }
    };
    const timer = window.setInterval(refreshForNewDay, 60_000);
    window.addEventListener("focus", refreshForNewDay);
    document.addEventListener("visibilitychange", refreshForNewDay);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refreshForNewDay);
      document.removeEventListener("visibilitychange", refreshForNewDay);
    };
  }, [timezone, refresh]);

  useEffect(() => {
    document.documentElement.lang = language;
    document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
    document.documentElement.dataset.theme = prefs.theme;
  }, [language, prefs.theme]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0;
  }, [section]);



  // Native reminders are checked by a Rust worker, independently of hidden WebView timers.
  useEffect(() => {
    if (!ready || !isTauri() || isTrayWindow || isPrayerCalendarWindow) return;
    const enabled = prefs.notificationsEnabled && !!prefs.location;
    const reminders = enabled
      ? upcomingPrayerReminders(
          schedules,
          prefs.prayerReminders,
          new Date(Date.now() - REMINDER_GRACE_MS),
        ).map(({ id, name, at }) => ({ id, name, atMs: at.getTime() }))
      : [];
    void invoke("sync_prayer_reminders", {
      enabled,
      reminders,
      isArabic: language === "ar",
    }).catch((reason) => console.error("Could not sync native Azkar prayer reminders.", reason));
  }, [
    ready,
    isTrayWindow,
    isPrayerCalendarWindow,
    schedules,
    prefs.notificationsEnabled,
    prefs.location,
    prefs.prayerReminders,
    language,
  ]);

  function toggleTheme() {
    setState((current) => ({
      ...current,
      preferences: {
        ...current.preferences,
        theme: current.preferences.theme === "light" ? "dark" : "light",
      },
    }));
  }

  if (!ready) {
        if (isPrayerCalendarWindow) {
      return <main className="prayer-calendar-root" aria-busy="true"><div className="prayer-calendar-panel" /></main>;
    }
    if (isTrayWindow) {
      return <main className="tray-root" aria-busy="true"><div className="tray-panel tray-panel-loading" /></main>;
    }
    return (
      <div className="app">
        <TitleBar language={language} timezone={timezone} />
        <div className="boot" aria-busy="true" />
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="app">
        <TitleBar language={language} timezone={timezone} />
        <main className="fatal">
          <Icon name="moon" size={30} />
          <h1>Azkar</h1>
          <p>{loadError}</p>
          <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
            {text.retry}
          </button>
        </main>
      </div>
    );
  }

  if (isTrayWindow) {
    return <TrayPopup state={state} schedules={schedules} now={now} />;
  }

  if (isPrayerCalendarWindow || isTaskbarCalendarOpen) {
    return <PrayerCalendarPopup state={state} schedules={schedules} />;
  }

  if (!state.hasCompletedOnboarding) {
    return (
      <div className="app">
        <TitleBar language={language} timezone={timezone} />
        <Onboarding
          preferences={prefs}
          onThemePreview={(theme) =>
            setState((current) => ({ ...current, preferences: { ...current.preferences, theme } }))}
          onComplete={(next) => {
            setState((current) => ({ ...current, hasCompletedOnboarding: true, preferences: next }));
          }}
        />
      </div>
    );
  }

  const ar = language === "ar";
  const menu = navigation[language];

  return (
    <div className="app">
      <TitleBar language={language} timezone={timezone} />
      <UpdateNotice ar={ar} />
      <div className="shell">
        <aside className="sidebar">
          <button
            type="button"
            className="brand"
            onClick={() => setSection("home")}
            aria-label={ar ? "الصفحة الرئيسية" : "Home"}
          >
            <img src={brandIcon} alt="" className="brand-mark" width={28} height={28} />
            <span className="brand-name" lang="ar">أذكار</span>
          </button>

          <nav className="nav" aria-label={ar ? "التنقل" : "Navigation"}>
            {menu.map((item) => (
              <button
                type="button"
                key={item.section}
                className={`nav-item${section === item.section ? " is-active" : ""}`}
                onClick={() => setSection(item.section)}
                aria-current={section === item.section ? "page" : undefined}
                title={item.label}
              >
                <Icon name={sectionIcons[item.section]} size={20} />
                <span className="nav-label">{item.label}</span>
              </button>
            ))}
          </nav>

          <div className="sidebar-foot">
            <button
              type="button"
              className={`nav-item${section === "settings" ? " is-active" : ""}`}
              onClick={() => setSection("settings")}
              aria-current={section === "settings" ? "page" : undefined}
              title={text.settings}
            >
              <Icon name="settings" size={20} />
              <span className="nav-label">{text.settings}</span>
            </button>
          </div>
        </aside>

        <main className="main">
          <header className="topbar">
            <div className="topbar-title">
              <h1>{sectionTitles[language][section]}</h1>
            </div>
            <div className="topbar-actions">
              {prefs.location && (
                <button type="button" className="chip" onClick={() => setSection("settings")}>
                  <Icon name="pin" size={15} />
                  <span>{prefs.location.name}</span>
                </button>
              )}
              <button
                type="button"
                className="chip"
                onClick={toggleTheme}
                aria-label={prefs.theme === "light" ? text.dark : text.light}
              >
                <Icon name={prefs.theme === "light" ? "moon" : "sun"} size={15} />
                <span>{prefs.theme === "light" ? text.dark : text.light}</span>
              </button>
            </div>
          </header>

          {saveError && (
            <div className="notice notice-error notice-banner" role="alert">
              <span>{saveError}</span>
            </div>
          )}

          <div className="scroll" ref={scrollRef}>
            <FeatureView
              section={section}
              state={state}
              text={text}
              hadith={dailyHadith}
              onNavigate={setSection}
              onChange={setState}
              schedules={schedules}
              loading={loading}
              error={prayerError}
              refresh={refresh}
              onEditLocation={() => setEditingLocation(true)}
            />
          </div>
        </main>
      </div>
      {prefs.taskbarWidgetEnabled && <TaskbarPrayerWidget state={state} schedules={schedules} />}
      {editingLocation && (
        <div className="location-overlay">
          <div className="location-dialog" role="dialog" aria-modal="true" aria-label={ar ? "تغيير الموقع" : "Change location"}>
            <Onboarding
              preferences={prefs}
              mode="location"
              onThemePreview={(theme) =>
                setState((current) => ({ ...current, preferences: { ...current.preferences, theme } }))}
              onComplete={(next) => {
                setState((current) => ({ ...current, hasCompletedOnboarding: true, preferences: next }));
                setEditingLocation(false);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
