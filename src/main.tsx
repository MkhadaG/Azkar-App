import React from "react";
import ReactDOM from "react-dom/client";

const root = ReactDOM.createRoot(document.getElementById("root") as HTMLElement);
const isPrayerCalendar = new URLSearchParams(window.location.search).has("prayer-calendar");

if (isPrayerCalendar) {
  void import("./PrayerCalendarEntry").then(({ default: PrayerCalendarEntry }) => {
    root.render(
      <React.StrictMode>
        <PrayerCalendarEntry />
      </React.StrictMode>,
    );
  }).catch((error: unknown) => {
    console.error("Could not load the prayer timetable.", error);
  });
} else {
  void import("./App").then(({ default: App }) => {
    root.render(
      <React.StrictMode>
        <App />
      </React.StrictMode>,
    );
  });
}
