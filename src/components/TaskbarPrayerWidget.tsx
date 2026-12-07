import { useEffect, useMemo } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { AppState } from "../app/model";
import type { PrayerSchedule, PrayerName } from "../services/prayer";
import { prayerNames, toZonedInstant } from "../services/prayer";

interface Props { state: AppState; schedules: PrayerSchedule[]; }

const prayerOrder: Exclude<PrayerName, "Sunrise">[] = ["Fajr", "Dhuhr", "Asr", "Maghrib", "Isha"];
const popupPrayerOrder: Exclude<PrayerName, "Sunrise">[] = ["Dhuhr", "Asr", "Maghrib", "Isha", "Fajr"];

export function TaskbarPrayerWidget({ state, schedules }: Props) {
  const desktop = isTauri();
  const ar = state.preferences.language === "ar";
  const location = state.preferences.location;
  const timeline = useMemo(() => schedules.flatMap((schedule) => prayerOrder.map((name) => {
    const at = toZonedInstant(schedule.date, schedule.timings[name], schedule.timezone);
    return {
      key: name.toLowerCase(),
      label: prayerNames[name][ar ? "ar" : "en"],
      time: new Intl.DateTimeFormat(ar ? "ar" : "en", {
        hour: "numeric", minute: "2-digit", hour12: true,
        timeZone: location?.timezone ?? schedule.timezone,
      }).format(at),
      atMs: at.getTime(),
    };
  })).sort((a, b) => a.atMs - b.atMs), [schedules, ar, location?.timezone]);

  const todayEntries = useMemo(() => {
    const schedule = schedules[0];
    if (!schedule) return [];
    return popupPrayerOrder.map((name) => {
      const at = toZonedInstant(schedule.date, schedule.timings[name], schedule.timezone);
      return {
        key: name.toLowerCase(),
        label: prayerNames[name][ar ? "ar" : "en"],
        time: new Intl.DateTimeFormat(ar ? "ar" : "en", {
          hour: "numeric", minute: "2-digit", hour12: true,
          timeZone: location?.timezone ?? schedule.timezone,
        }).format(at),
        atMs: at.getTime(),
      };
    });
  }, [schedules, ar, location?.timezone]);

  const dateLabel = useMemo(() => {
    const schedule = schedules[0];
    if (!schedule) return "";
    const midday = toZonedInstant(schedule.date, "12:00:00", schedule.timezone);
    return new Intl.DateTimeFormat(ar ? "ar" : "en", {
      weekday: "long", day: "numeric", month: "long",
      timeZone: location?.timezone ?? schedule.timezone,
    }).format(midday);
  }, [schedules, ar, location?.timezone]);

  const locationName = location
    ? [location.name, location.country].filter(Boolean).join(" · ")
    : (ar ? "اختر الموقع" : "Set location");

  useEffect(() => {
    if (!desktop || !state.preferences.taskbarWidgetEnabled) return;
    void invoke("update_taskbar_widget_content", {
      timeline,
      todayEntries,
      locationName,
      dateLabel,
      isArabic: ar,
      appTheme: state.preferences.theme,
    }).catch((reason) => console.error("Could not update the native Azkar taskbar indicator.", reason));
  }, [desktop, state.preferences.taskbarWidgetEnabled, state.preferences.theme, timeline, todayEntries, locationName, dateLabel, ar]);

  // A native watchdog handles periodic recovery. Wake it immediately on resume.
  useEffect(() => {
    if (!desktop || !state.preferences.taskbarWidgetEnabled) return;
    const ensure = () => {
      if (document.visibilityState === "visible") {
        void invoke("reposition_taskbar_widget").catch((reason) => {
          console.warn("Could not reattach the native Azkar taskbar indicator.", reason);
        });
      }
    };
    ensure();
    window.addEventListener("focus", ensure);
    window.addEventListener("pageshow", ensure);
    document.addEventListener("visibilitychange", ensure);
    return () => {
      window.removeEventListener("focus", ensure);
      window.removeEventListener("pageshow", ensure);
      document.removeEventListener("visibilitychange", ensure);
    };
  }, [desktop, state.preferences.taskbarWidgetEnabled]);

  return null;
}
