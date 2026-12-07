import { useEffect, useState } from "react";
import type { AppState } from "./app/model";
import { initialState } from "./app/model";
import { loadAppState } from "./app/storage";
import { usePrayerSchedules } from "./features/usePrayerSchedules";
import { PrayerCalendarPopup } from "./components/PrayerCalendarPopup";
import "./styles.css";

export default function PrayerCalendarEntry() {
  const [state, setState] = useState<AppState>(initialState);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;

    const refreshState = async () => {
      try {
        const saved = await loadAppState();
        if (active) {
          setState((current) =>
            JSON.stringify(current) === JSON.stringify(saved) ? current : saved,
          );
        }
      } catch (error) {
        console.error("Could not load the prayer timetable settings.", error);
      } finally {
        if (active) setReady(true);
      }
    };

    void refreshState();
    const timer = window.setInterval(() => {
      void refreshState();
    }, 4000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const { schedules } = usePrayerSchedules(
    state.preferences.location,
    state.preferences.calculationMethod,
  );

  useEffect(() => {
    document.documentElement.lang = state.preferences.language;
    document.documentElement.dir = state.preferences.language === "ar" ? "rtl" : "ltr";
    document.documentElement.dataset.theme = state.preferences.theme;
  }, [state.preferences.language, state.preferences.theme]);

  if (!ready) {
    return (
      <main className="prayer-calendar-root" aria-busy="true">
        <div className="prayer-calendar-panel" />
      </main>
    );
  }

  return <PrayerCalendarPopup state={state} schedules={schedules} />;
}
