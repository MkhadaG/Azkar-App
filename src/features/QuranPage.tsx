import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { AppState, NavSection } from "../app/model";
import type { copy } from "../app/locale";
import { Icon } from "../components/Icon";
import { QuranRadioPage } from "./QuranRadioPage";
import {
  adjacentQuranPage, cleanQuranTextForDisplay, fetchAyahTafsir, fetchQuranListeningSurah,
  fetchQuranPage, fetchQuranPageNumber, fetchSurahList, getLocalizedSurahMeaning,
  quranAyahAudioUrl, type QuranListeningSurah, type QuranPage as QuranPageData,
  type QuranPageVerse, type SurahInfo,
} from "../services/quran";

const TOTAL_PAGES = 604;

const QURAN_RECITERS = [
  { id: "ar.alafasy", nameAr: "مشاري راشد العفاسي", nameEn: "Mishary Rashid Alafasy" },
  { id: "ar.husary", nameAr: "محمود خليل الحصري", nameEn: "Mahmoud Khalil Al-Husary" },
  { id: "ar.mahermuaiqly", nameAr: "ماهر المعيقلي", nameEn: "Maher Al Muaiqly" },
  { id: "ar.abdurrahmaansudais", nameAr: "عبدالرحمن السديس", nameEn: "Abdurrahmaan As-Sudais" },
  { id: "ar.abdullahbasfar", nameAr: "عبدالله بصفر", nameEn: "Abdullah Basfar" },
  { id: "ar.muhammadayyoub", nameAr: "محمد أيوب", nameEn: "Muhammad Ayyoub" },
  { id: "ar.saoodshuraym", nameAr: "سعود الشريم", nameEn: "Saood Ash-Shuraym" },
] as const;

const PLAYBACK_SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;

function formatAudioTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "00:00";
  const total = Math.floor(seconds);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

interface QuranPageProps {
  state: AppState;
  text: (typeof copy)["ar"] | (typeof copy)["en"];
  onChange: (update: (state: AppState) => AppState) => void;
  onNavigate: (section: NavSection) => void;
}
interface SelectedAyah {
  key: string;
  number: number;
  numberInSurah: number;
  surahNumber: number;
  surahName: string;
  text: string;
  page: number;
}
interface PopoverPosition { left: number; top: number; }

function selectedAyahFromVerse(ayah: QuranPageVerse): SelectedAyah {
  return {
    key: `${ayah.surah.number}:${ayah.numberInSurah}`,
    number: ayah.number,
    numberInSurah: ayah.numberInSurah,
    surahNumber: ayah.surah.number,
    surahName: cleanQuranTextForDisplay(ayah.surah.name),
    text: ayahDisplayText(ayah.text, ayah.surah.number, ayah.numberInSurah),
    page: ayah.page,
  };
}

function BismillahArtwork() {
  return (
    <img
      className="quran-bismillah-art"
      src="https://upload.wikimedia.org/wikipedia/commons/1/15/Basmala.png"
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}

const BASMALAH_FOR_MATCH = "بسم الله الرحمن الرحيم";

function normalizeArabicForMatch(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/gu, "")
    .replace(/[ٱأإآ]/gu, "ا")
    .replace(/ى/gu, "ي")
    .replace(/[\s\u0640]/gu, "");
}

function stripLeadingBasmala(value: string): string {
  const target = normalizeArabicForMatch(BASMALAH_FOR_MATCH);
  let normalized = "";
  const originalEndOffsets: number[] = [];
  let originalOffset = 0;

  // Keep the original character offsets so we can remove the prefix without
  // changing any of the Uthmani spelling, recitation marks, or diacritics after it.
  for (const character of value) {
    const normalizedCharacter = normalizeArabicForMatch(character);
    normalized += normalizedCharacter;
    for (let index = 0; index < normalizedCharacter.length; index += 1) {
      originalEndOffsets.push(originalOffset + character.length);
    }
    originalOffset += character.length;
  }

  if (!normalized.startsWith(target)) return value;

  let endOffset = originalEndOffsets[target.length - 1] ?? 0;

  // Include any marks attached to the final letter and the separator before
  // the actual first ayah begins.
  while (endOffset < value.length) {
    const character = String.fromCodePoint(value.codePointAt(endOffset) ?? 0);
    if (normalizeArabicForMatch(character) !== "") break;
    endOffset += character.length;
  }

  return value.slice(endOffset).trimStart();
}

function ayahDisplayText(
  value: string,
  surahNumber: number,
  ayahNumber: number,
): string {
  // The verse number is rendered separately as a stable (1) marker.
  // Remove the source's end-of-ayah glyph so it cannot affect bidirectional layout.
  let displayText = cleanQuranTextForDisplay(value).replace(/\u06dd/gu, "").trim();

  // Many Uthmani text feeds prefix the basmala to the first ayah's text.
  // The app already renders it separately as calligraphy above the ayah, so
  // strip only that duplicated prefix. Al-Fatihah's basmala is itself ayah 1,
  // and At-Tawbah intentionally has no opening basmala.
  if (ayahNumber === 1 && surahNumber !== 1 && surahNumber !== 9) {
    displayText = stripLeadingBasmala(displayText);
  }

  return displayText.trim();
}

export function QuranPage({ state, text, onChange, onNavigate }: QuranPageProps) {
  const { language } = state.preferences;
  const ar = language === "ar";
  const page = state.quranPage;
  const [surahs, setSurahs] = useState<SurahInfo[]>([]);
  const [surahSearch, setSurahSearch] = useState("");
  const [surahLoading, setSurahLoading] = useState(true);
  const [pageData, setPageData] = useState<QuranPageData | null>(null);
  const [, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retryToken, setRetryToken] = useState(0);
  const [showSurahIndex, setShowSurahIndex] = useState(true);
  const [showSaved, setShowSaved] = useState(false);
  const [showRadio, setShowRadio] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [selectedAyah, setSelectedAyah] = useState<SelectedAyah | null>(null);
  const [popoverPosition, setPopoverPosition] = useState<PopoverPosition | null>(null);
  const [tafsirOpen, setTafsirOpen] = useState(false);
  const [tafsirLoading, setTafsirLoading] = useState(false);
  const [tafsirText, setTafsirText] = useState("");
  const [tafsirError, setTafsirError] = useState("");
  const [pendingScrollKey, setPendingScrollKey] = useState<string | null>(null);
  const [surahPickerMode, setSurahPickerMode] = useState<"surahs" | "listening">("surahs");
  const [showListeningView, setShowListeningView] = useState(false);
  const [listeningSurahNumber, setListeningSurahNumber] = useState<number | null>(null);
  const [listeningSurahData, setListeningSurahData] = useState<QuranListeningSurah | null>(null);
  const [listeningLoading, setListeningLoading] = useState(false);
  const [listeningError, setListeningError] = useState("");
  const [pendingListeningAyahNumber, setPendingListeningAyahNumber] = useState<number | null>(null);
  const [activeAudioIndex, setActiveAudioIndex] = useState<number | null>(null);
  const [audioPlaying, setAudioPlaying] = useState(false);
  const [audioTime, setAudioTime] = useState(0);
  const [audioDuration, setAudioDuration] = useState(0);
  const [audioVolume, setAudioVolume] = useState(0.82);
  const [audioSpeed, setAudioSpeed] = useState(1);
  const [audioReciter, setAudioReciter] = useState<string>("ar.alafasy");
  const [repeatMode, setRepeatMode] = useState<"off" | "ayah" | "surah">("off");
  const [audioError, setAudioError] = useState("");
  const [shareNotice, setShareNotice] = useState("");

  const selectedAyahElement = useRef<HTMLSpanElement | null>(null);
  const selectedRangeRef = useRef<Range | null>(null);
  const ayahElements = useRef(new Map<string, HTMLSpanElement>());
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const standbyAudioRef = useRef<HTMLAudioElement | null>(null);
  const preloadedAyahIndexRef = useRef<number | null>(null);
  const listeningAyahElements = useRef(new Map<number, HTMLElement>());

  const pageLabel = page === null ? "—" : `${page} / ${TOTAL_PAGES}`;
  const bookmarkKey = `${state.quranSurah}:${state.quranAyah}`;
  const bookmarked = state.quranBookmarks.includes(bookmarkKey);
  const readingMark = state.quranReadingMark;
  const selectedAyahIsMarked = !!selectedAyah && !!readingMark &&
    readingMark.surah === selectedAyah.surahNumber &&
    readingMark.ayah === selectedAyah.numberInSurah;
  const searchTerm = surahSearch.trim();
  const normalizedSearchTerm = normalizeArabicForMatch(searchTerm).toLocaleLowerCase();
  const filteredSurahs = surahs.filter((surah) => {
    if (!searchTerm) return true;
    const searchable = [
      String(surah.number),
      surah.englishName,
      surah.englishNameTranslation,
      surah.name,
      getLocalizedSurahMeaning(surah, language),
    ];
    return searchable.some((value) =>
      value.toLocaleLowerCase().includes(searchTerm.toLocaleLowerCase()) ||
      normalizeArabicForMatch(value).toLocaleLowerCase().includes(normalizedSearchTerm)
    );
  });
  const listeningSurahInfo = listeningSurahData ??
    surahs.find((surah) => surah.number === listeningSurahNumber) ?? null;
  const activeReciter = QURAN_RECITERS.find((reciter) => reciter.id === audioReciter) ?? QURAN_RECITERS[0];

  useEffect(() => {
    let active = true;
    setSurahLoading(true);
    fetchSurahList().then((items) => {
      if (active) setSurahs(items);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : "Could not load the surah index.");
    }).finally(() => {
      if (active) setSurahLoading(false);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!showListeningView || listeningSurahNumber === null) return;
    let active = true;
    setListeningLoading(true);
    setListeningError("");
    setListeningSurahData(null);
    setActiveAudioIndex(null);
    setAudioTime(0);
    setAudioDuration(0);
    setAudioError("");
    audioRef.current?.pause();
    standbyAudioRef.current?.pause();
    standbyAudioRef.current?.removeAttribute("src");
    standbyAudioRef.current?.load();
    preloadedAyahIndexRef.current = null;

    fetchQuranListeningSurah(listeningSurahNumber)
      .then((data) => {
        if (!active) return;
        setListeningSurahData(data);
        const initialIndex = Math.min(
          data.ayahs.length - 1,
          Math.max(0, (pendingListeningAyahNumber ?? 1) - 1),
        );
        setActiveAudioIndex(initialIndex);
        setPendingListeningAyahNumber(null);
      })
      .catch((reason: unknown) => {
        if (active) setListeningError(reason instanceof Error ? reason.message : "Could not load this Surah.");
      })
      .finally(() => {
        if (active) setListeningLoading(false);
      });

    return () => { active = false; };
  }, [showListeningView, listeningSurahNumber]);

  useEffect(() => {
    if (!showListeningView || activeAudioIndex === null) return;
    const element = listeningAyahElements.current.get(activeAudioIndex);
    element?.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
  }, [activeAudioIndex, showListeningView, listeningSurahData]);

  useEffect(() => () => {
    audioRef.current?.pause();
    standbyAudioRef.current?.pause();
  }, []);

  useEffect(() => {
    if (showSurahIndex || showListeningView || showSaved || showRadio || state.quranPage !== null) return;
    let active = true;
    setLoading(true);
    setError("");
    fetchQuranPageNumber(state.quranSurah, state.quranAyah)
      .then((found) => {
        if (active) onChange((current) => current.quranPage === null ? { ...current, quranPage: found } : current);
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Could not locate this passage.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [showSurahIndex, state.quranPage, state.quranSurah, state.quranAyah, retryToken, onChange]);

  useEffect(() => {
    if (showSurahIndex || showListeningView || showSaved || showRadio || state.quranPage === null) return;
    let active = true;
    setLoading(true);
    setError("");
    fetchQuranPage(state.quranPage)
      .then((data) => { if (active) setPageData(data); })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : "Could not load this page.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [showSurahIndex, state.quranPage, retryToken]);

  useEffect(() => {
    setSelectedAyah(null);
    selectedAyahElement.current = null;
    selectedRangeRef.current = null;
    setPopoverPosition(null);
    setTafsirOpen(false);
  }, [page]);

  useEffect(() => {
    if (!pageData || pageData.number !== state.quranPage || pageData.ayahs.length === 0) return;

    const activeSurahAyahs = pageData.ayahs.filter(
      (ayah) => ayah.surah.number === state.quranSurah,
    );

    // Keep a printed page visually dedicated to the selected Surah. A physical
    // Mushaf page can contain the tail of the preceding Surah and the opening
    // of the next one, but those verses should not be mixed in this reader.
    if (activeSurahAyahs.length > 0) {
      const currentAyahIsOnPage = activeSurahAyahs.some(
        (ayah) => ayah.numberInSurah === state.quranAyah,
      );
      if (currentAyahIsOnPage) return;

      const firstAyahOfActiveSurahOnPage = activeSurahAyahs[0];
      onChange((current) => current.quranPage === pageData.number &&
        current.quranSurah === state.quranSurah
        ? { ...current, quranAyah: firstAyahOfActiveSurahOnPage.numberInSurah }
        : current);
      return;
    }

    const firstPageAyah = pageData.ayahs[0];
    const lastPageAyah = pageData.ayahs[pageData.ayahs.length - 1];

    // Moving forward past the selected Surah: jump to the page where the next
    // Surah actually starts. Its first Ayah may be printed at the bottom of the
    // page we just left, so use its Ayah 1 lookup rather than starting at Ayah 2.
    if (firstPageAyah.surah.number > state.quranSurah) {
      const nextSurah = firstPageAyah.surah;
      let active = true;
      fetchQuranPageNumber(nextSurah.number, 1)
        .then((startPage) => {
          if (!active) return;
          onChange((current) => current.quranPage === pageData.number &&
            current.quranSurah === state.quranSurah
            ? {
                ...current,
                quranSurah: nextSurah.number,
                quranAyah: 1,
                quranPage: startPage,
              }
            : current);
        })
        .catch((reason: unknown) => {
          if (active) setError(reason instanceof Error ? reason.message : "Could not locate the next Surah.");
        });
      return () => { active = false; };
    }

    // Moving backward before the selected Surah: show the nearest preceding
    // Surah's verses on this page, ending at its last Ayah on the page.
    if (lastPageAyah.surah.number < state.quranSurah) {
      const previousSurahNumber = lastPageAyah.surah.number;
      const previousSurahPageAyahs = pageData.ayahs.filter(
        (ayah) => ayah.surah.number === previousSurahNumber,
      );
      const lastAyahOfPreviousSurahOnPage = previousSurahPageAyahs[previousSurahPageAyahs.length - 1];
      if (!lastAyahOfPreviousSurahOnPage) return;

      onChange((current) => current.quranPage === pageData.number &&
        current.quranSurah === state.quranSurah
        ? {
            ...current,
            quranSurah: previousSurahNumber,
            quranAyah: lastAyahOfPreviousSurahOnPage.numberInSurah,
          }
        : current);
    }
  }, [pageData, state.quranPage, state.quranSurah, state.quranAyah, onChange]);

  useEffect(() => {
    if (!pendingScrollKey || !pageData || pageData.number !== page) return;
    const element = ayahElements.current.get(pendingScrollKey);
    if (!element) return;
    element.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" });
    setPendingScrollKey(null);
  }, [pendingScrollKey, pageData, page, fullscreen]);

  useEffect(() => {
    if (!selectedAyah) {
      setPopoverPosition(null);
      return;
    }
    const updatePosition = () => {
      const element = selectedAyahElement.current;
      if (!element) return;
      const rangeRect = selectedRangeRef.current?.getBoundingClientRect();
      const rect = rangeRect && rangeRect.width > 0 && rangeRect.height > 0
        ? rangeRect
        : element.getBoundingClientRect();
      const width = 252;
      const left = Math.max(8 + width / 2, Math.min(window.innerWidth - 8 - width / 2, rect.left + rect.width / 2));
      const above = rect.top - 58;
      const top = above >= 8 ? above : Math.min(window.innerHeight - 56, rect.bottom + 12);
      setPopoverPosition({ left, top });
    };
    const frame = window.requestAnimationFrame(updatePosition);
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  }, [selectedAyah, fullscreen]);

  useEffect(() => {
    if (tafsirOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (target.closest(".quran-ayah, .ayah-action-popover")) return;
      setSelectedAyah(null);
      selectedAyahElement.current = null;
      selectedRangeRef.current = null;
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [tafsirOpen]);

  function stopListeningAudio() {
    for (const player of [audioRef.current, standbyAudioRef.current]) {
      if (!player) continue;
      player.pause();
      player.removeAttribute("src");
      player.dataset.ayahIndex = "";
      player.load();
    }
    preloadedAyahIndexRef.current = null;
    setAudioPlaying(false);
  }

  function movePage(direction: "previous" | "next") {
    stopListeningAudio();
    onChange((current) => {
      const next = current.quranPage === null ? null : adjacentQuranPage(current.quranPage, direction);
      return next === null ? current : { ...current, quranPage: next };
    });
    setShowSaved(false);
    setShowRadio(false);
    setShowSurahIndex(false);
    setShowListeningView(false);
    setSelectedAyah(null);
    setPopoverPosition(null);
  }

  function chooseSurah(number: number, ayah = 1) {
    stopListeningAudio();
    onChange((current) => ({ ...current, quranSurah: number, quranAyah: ayah, quranPage: null }));
    setShowSaved(false);
    setShowRadio(false);
    setShowSurahIndex(false);
    setShowListeningView(false);
    setSelectedAyah(null);
    setPopoverPosition(null);
  }

  function openListeningSurah(number: number, ayahNumber = 1) {
    stopListeningAudio();
    setPendingListeningAyahNumber(ayahNumber);
    setListeningSurahNumber(number);
    setListeningSurahData(null);
    setListeningError("");
    setAudioError("");
    setShowSaved(false);
    setShowRadio(false);
    setShowSurahIndex(false);
    setShowListeningView(true);
    setSelectedAyah(null);
    selectedAyahElement.current = null;
    selectedRangeRef.current = null;
    setPopoverPosition(null);
    onChange((current) => ({
      ...current,
      quranSurah: number,
      quranAyah: ayahNumber,
      quranPage: null,
    }));
  }

  function chooseSurahFromIndex(number: number) {
    if (surahPickerMode === "surahs") {
      chooseSurah(number);
      return;
    }
    openListeningSurah(number, 1);
  }

  function returnToSurahIndex() {
    stopListeningAudio();
    setShowListeningView(false);
    setShowSurahIndex(true);
    setShowSaved(false);
    setShowRadio(false);
    setSurahPickerMode("surahs");
    setListeningSurahNumber(null);
    setListeningSurahData(null);
    setListeningLoading(false);
    setListeningError("");
    setPendingListeningAyahNumber(null);
    setActiveAudioIndex(null);
    setAudioTime(0);
    setAudioDuration(0);
    setSelectedAyah(null);
    setPopoverPosition(null);
    onChange((current) => current.quranPage === null ? current : { ...current, quranPage: null });
  }

  function clearAyahSelection() {
    setSelectedAyah(null);
    selectedAyahElement.current = null;
    selectedRangeRef.current = null;
    setPopoverPosition(null);
  }

  function selectAyah(ayah: QuranPageVerse, element: HTMLSpanElement, range: Range) {
    const selected = selectedAyahFromVerse(ayah);
    selectedRangeRef.current = range.cloneRange();
    selectedAyahElement.current = element;
    setSelectedAyah(selected);
    setShowSaved(false);
    setShowRadio(false);
    setShowSurahIndex(false);
    onChange((current) => (
      current.quranSurah === selected.surahNumber &&
      current.quranAyah === selected.numberInSurah &&
      current.quranPage === selected.page
        ? current
        : { ...current, quranSurah: selected.surahNumber, quranAyah: selected.numberInSurah, quranPage: selected.page }
    ));
  }

  function handleTextSelection() {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || !selection.toString().trim() || selection.rangeCount === 0 || !pageData) {
      clearAyahSelection();
      return;
    }

    const getAyahElement = (node: Node | null): HTMLSpanElement | null => {
      if (!node) return null;
      const element = node instanceof Element ? node : node.parentElement;
      return element?.closest<HTMLSpanElement>(".quran-ayah") ?? null;
    };

    const anchorAyah = getAyahElement(selection.anchorNode);
    const focusAyah = getAyahElement(selection.focusNode);
    const anchorFlow = anchorAyah?.closest(".mushaf-text-flow");
    const focusFlow = focusAyah?.closest(".mushaf-text-flow");

    // Ignore selections that begin or end outside an Ayah, including the
    // decorative Bismillah image. This keeps the toolbar tied to verse text.
    if (!anchorAyah || !focusAyah || !anchorFlow || anchorFlow !== focusFlow) {
      clearAyahSelection();
      return;
    }

    const key = focusAyah.dataset.ayahKey;
    if (!key) {
      clearAyahSelection();
      return;
    }

    const ayah = pageData.ayahs.find((item) =>
      `${item.surah.number}:${item.numberInSurah}` === key,
    );
    if (!ayah) {
      clearAyahSelection();
      return;
    }

    selectAyah(ayah, focusAyah, selection.getRangeAt(0));
  }

  async function openFullscreen() {
    try {
      if (isTauri()) await invoke("set_quran_fullscreen", { enabled: true });
      else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
      setFullscreen(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not open full-screen reading mode.");
    }
  }

  async function closeFullscreen() {
    try {
      if (isTauri()) await invoke("set_quran_fullscreen", { enabled: false });
      else if (document.fullscreenElement && document.exitFullscreen) await document.exitFullscreen();
      setFullscreen(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not exit full-screen reading mode.");
    }
  }

  async function openTafsir() {
    if (!selectedAyah) return;
    setTafsirOpen(true);
    setTafsirLoading(true);
    setTafsirText("");
    setTafsirError("");
    try {
      setTafsirText(await fetchAyahTafsir(selectedAyah.surahNumber, selectedAyah.numberInSurah));
    } catch (reason) {
      setTafsirError(reason instanceof Error ? reason.message : "تعذّر تحميل التفسير.");
    } finally {
      setTafsirLoading(false);
    }
  }

  function markSelectedAyah() {
    if (!selectedAyah) return;
    onChange((current) => {
      const existingMark = current.quranReadingMark;
      const isAlreadyMarked = existingMark !== null &&
        existingMark.surah === selectedAyah.surahNumber &&
        existingMark.ayah === selectedAyah.numberInSurah;

      return {
        ...current,
        quranSurah: selectedAyah.surahNumber,
        quranAyah: selectedAyah.numberInSurah,
        quranPage: selectedAyah.page,
        quranReadingMark: isAlreadyMarked
          ? null
          : { surah: selectedAyah.surahNumber, ayah: selectedAyah.numberInSurah, page: selectedAyah.page },
      };
    });
  }

  function returnToReadingMark() {
    if (!readingMark) return;
    setPendingScrollKey(`${readingMark.surah}:${readingMark.ayah}`);
    setSelectedAyah(null);
    selectedAyahElement.current = null;
    selectedRangeRef.current = null;
    setPopoverPosition(null);
    setShowSaved(false);
    setShowRadio(false);
    setShowSurahIndex(false);
    onChange((current) => ({
      ...current,
      quranSurah: readingMark.surah,
      quranAyah: readingMark.ayah,
      quranPage: readingMark.page,
    }));
  }

  function toggleBookmark() {
    onChange((current) => ({
      ...current,
      quranBookmarks: current.quranBookmarks.includes(bookmarkKey)
        ? current.quranBookmarks.filter((item) => item !== bookmarkKey)
        : [...current.quranBookmarks, bookmarkKey],
    }));
  }

  function nextListeningAyahIndex(
    currentIndex: number,
    mode: "off" | "ayah" | "surah" = repeatMode,
  ): number | null {
    if (!listeningSurahData) return null;
    if (mode === "ayah") return currentIndex;
    const nextIndex = currentIndex + 1;
    if (nextIndex < listeningSurahData.ayahs.length) return nextIndex;
    return mode === "surah" ? 0 : null;
  }

  function prepareNextAyah(
    currentIndex: number,
    reciterId = audioReciter,
    mode: "off" | "ayah" | "surah" = repeatMode,
  ) {
    if (!listeningSurahData) return;
    const standby = standbyAudioRef.current;
    if (!standby) return;

    const nextIndex = nextListeningAyahIndex(currentIndex, mode);
    if (nextIndex === null) {
      standby.pause();
      standby.removeAttribute("src");
      standby.dataset.ayahIndex = "";
      standby.load();
      preloadedAyahIndexRef.current = null;
      return;
    }

    const nextAyah = listeningSurahData.ayahs[nextIndex];
    const nextSource = quranAyahAudioUrl(nextAyah.number, reciterId);
    if (
      standby.getAttribute("src") !== nextSource ||
      preloadedAyahIndexRef.current !== nextIndex
    ) {
      standby.pause();
      standby.preload = "auto";
      standby.setAttribute("src", nextSource);
      standby.dataset.ayahIndex = String(nextIndex);
      preloadedAyahIndexRef.current = nextIndex;
      standby.load();
    }
    standby.volume = audioVolume;
    standby.playbackRate = audioSpeed;
  }

  function startAyahPlayback(index: number, reciterId = audioReciter) {
    if (!listeningSurahData || index < 0 || index >= listeningSurahData.ayahs.length) return;
    const audio = audioRef.current;
    if (!audio) return;
    const ayah = listeningSurahData.ayahs[index];
    setActiveAudioIndex(index);
    setAudioTime(0);
    setAudioDuration(0);
    setAudioError("");
    onChange((current) => (
      current.quranSurah === listeningSurahData.number &&
      current.quranAyah === ayah.numberInSurah
        ? current
        : { ...current, quranSurah: listeningSurahData.number, quranAyah: ayah.numberInSurah, quranPage: null }
    ));
    audio.pause();
    audio.preload = "auto";
    audio.src = quranAyahAudioUrl(ayah.number, reciterId);
    audio.currentTime = 0;
    audio.playbackRate = audioSpeed;
    audio.volume = audioVolume;
    audio.load();
    void audio.play().then(() => {
      setAudioPlaying(true);
      prepareNextAyah(index, reciterId);
    }).catch((reason: unknown) => {
      setAudioPlaying(false);
      setAudioError(reason instanceof Error ? reason.message : (ar ? "تعذّر تشغيل التلاوة." : "Could not play this Ayah."));
    });
  }

  function toggleAyahPlayback(index: number) {
    if (activeAudioIndex === index && audioPlaying) {
      audioRef.current?.pause();
      setAudioPlaying(false);
      return;
    }
    startAyahPlayback(index);
  }

  function toggleListeningPlayback() {
    if (audioPlaying) {
      audioRef.current?.pause();
      setAudioPlaying(false);
      return;
    }
    startAyahPlayback(activeAudioIndex ?? 0);
  }

  function handleListeningAudioEnded() {
    if (!listeningSurahData || activeAudioIndex === null) return;
    const nextIndex = nextListeningAyahIndex(activeAudioIndex);
    if (nextIndex === null) {
      setAudioPlaying(false);
      return;
    }

    const currentAudio = audioRef.current;
    const preparedAudio = standbyAudioRef.current;
    const expectedSource = quranAyahAudioUrl(
      listeningSurahData.ayahs[nextIndex].number,
      audioReciter,
    );
    if (
      !currentAudio ||
      !preparedAudio ||
      preloadedAyahIndexRef.current !== nextIndex ||
      preparedAudio.getAttribute("src") !== expectedSource
    ) {
      startAyahPlayback(nextIndex);
      return;
    }

    // Promote the already-buffering player instead of requesting the next
    // Ayah only after the previous file has ended.
    audioRef.current = preparedAudio;
    standbyAudioRef.current = currentAudio;
    preloadedAyahIndexRef.current = null;
    const nextAyah = listeningSurahData.ayahs[nextIndex];
    setActiveAudioIndex(nextIndex);
    setAudioTime(0);
    setAudioDuration(Number.isFinite(preparedAudio.duration) ? preparedAudio.duration : 0);
    setAudioError("");
    onChange((current) => (
      current.quranSurah === listeningSurahData.number &&
      current.quranAyah === nextAyah.numberInSurah
        ? current
        : { ...current, quranSurah: listeningSurahData.number, quranAyah: nextAyah.numberInSurah, quranPage: null }
    ));
    preparedAudio.currentTime = 0;
    preparedAudio.playbackRate = audioSpeed;
    preparedAudio.volume = audioVolume;
    void preparedAudio.play().then(() => {
      setAudioPlaying(true);
      prepareNextAyah(nextIndex);
    }).catch((reason: unknown) => {
      setAudioPlaying(false);
      setAudioError(reason instanceof Error ? reason.message : (ar ? "تعذّر تشغيل التلاوة." : "Could not play this Ayah."));
    });
  }

  function playPreviousAyah() {
    if (activeAudioIndex !== null && activeAudioIndex > 0) startAyahPlayback(activeAudioIndex - 1);
  }

  function playNextAyah() {
    if (
      listeningSurahData &&
      activeAudioIndex !== null &&
      activeAudioIndex < listeningSurahData.ayahs.length - 1
    ) startAyahPlayback(activeAudioIndex + 1);
  }

  function changeReciter(reciterId: string) {
    setAudioReciter(reciterId);
    if (audioPlaying && activeAudioIndex !== null) startAyahPlayback(activeAudioIndex, reciterId);
  }

  function changeAudioVolume(volume: number) {
    const next = Math.max(0, Math.min(1, volume));
    setAudioVolume(next);
    if (audioRef.current) audioRef.current.volume = next;
  }

  function cyclePlaybackSpeed() {
    const currentIndex = PLAYBACK_SPEEDS.indexOf(audioSpeed as (typeof PLAYBACK_SPEEDS)[number]);
    const nextSpeed = PLAYBACK_SPEEDS[(currentIndex + 1) % PLAYBACK_SPEEDS.length];
    setAudioSpeed(nextSpeed);
    if (audioRef.current) audioRef.current.playbackRate = nextSpeed;
  }

  function cycleRepeatMode() {
    const nextMode = repeatMode === "off" ? "ayah" : repeatMode === "ayah" ? "surah" : "off";
    setRepeatMode(nextMode);
    if (audioPlaying && activeAudioIndex !== null) {
      prepareNextAyah(activeAudioIndex, audioReciter, nextMode);
    }
  }

  function toggleListeningBookmark(ayahIndex: number) {
    if (!listeningSurahData) return;
    const ayah = listeningSurahData.ayahs[ayahIndex];
    const key = `${listeningSurahData.number}:${ayah.numberInSurah}`;
    onChange((current) => ({
      ...current,
      quranBookmarks: current.quranBookmarks.includes(key)
        ? current.quranBookmarks.filter((item) => item !== key)
        : [...current.quranBookmarks, key],
    }));
  }

  async function openListeningTafsir(ayahIndex: number) {
    if (!listeningSurahData) return;
    const ayah = listeningSurahData.ayahs[ayahIndex];
    selectedAyahElement.current = null;
    selectedRangeRef.current = null;
    setPopoverPosition(null);
    setSelectedAyah({
      key: `${listeningSurahData.number}:${ayah.numberInSurah}`,
      number: ayah.number,
      numberInSurah: ayah.numberInSurah,
      surahNumber: listeningSurahData.number,
      surahName: listeningSurahData.name,
      text: ayahDisplayText(ayah.arabic, listeningSurahData.number, ayah.numberInSurah),
      page: state.quranPage ?? 1,
    });
    setTafsirOpen(true);
    setTafsirLoading(true);
    setTafsirText("");
    setTafsirError("");
    try {
      setTafsirText(await fetchAyahTafsir(listeningSurahData.number, ayah.numberInSurah));
    } catch (reason) {
      setTafsirError(reason instanceof Error ? reason.message : "تعذّر تحميل التفسير.");
    } finally {
      setTafsirLoading(false);
    }
  }

  async function shareListeningAyah(ayahIndex: number) {
    if (!listeningSurahData) return;
    const ayah = listeningSurahData.ayahs[ayahIndex];
    const verse = [
      ayahDisplayText(ayah.arabic, listeningSurahData.number, ayah.numberInSurah),
      ayah.transliteration,
      ayah.translation,
      `${listeningSurahData.name} · ${ayah.numberInSurah}`,
    ].filter(Boolean).join("\n\n");
    const url = `https://quran.com/${listeningSurahData.number}/${ayah.numberInSurah}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: listeningSurahData.name, text: verse, url });
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(`${verse}\n\n${url}`);
        setShareNotice(ar ? "تم نسخ الآية ورابطها." : "Ayah and link copied.");
      } else {
        setShareNotice(ar ? "تعذّرت مشاركة الآية من هذا الجهاز." : "Sharing is unavailable on this device.");
      }
    } catch {
      // A dismissed native share sheet is not an application error.
    }
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        if (tafsirOpen) {
          event.preventDefault();
          setTafsirOpen(false);
          return;
        }
        if (selectedAyah) {
          event.preventDefault();
          setSelectedAyah(null);
          selectedAyahElement.current = null;
          selectedRangeRef.current = null;
          return;
        }
        if (fullscreen) {
          event.preventDefault();
          void closeFullscreen();
          return;
        }
      }
      if (showSaved || showRadio || showSurahIndex || showListeningView || page === null || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.isContentEditable || ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName))) return;
      const forward = ar ? "ArrowLeft" : "ArrowRight";
      const back = ar ? "ArrowRight" : "ArrowLeft";
      if (event.key === forward) {
        event.preventDefault();
        movePage("next");
      } else if (event.key === back) {
        event.preventDefault();
        movePage("previous");
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen, showSaved, showRadio, showSurahIndex, showListeningView, page, ar, selectedAyah, tafsirOpen]);

  const renderSheet = (expandable: boolean) => (
    <div className="mushaf-sheet mushaf-text-sheet">
      {page === null || pageData?.number !== page ? (
        <div className="mushaf-status" role={error ? "alert" : "status"}>
          <p>{error
            ? (ar ? "تعذّر تحميل نص الصفحة. تحقق من اتصال الإنترنت." : "Could not load the page text. Check your connection.")
            : text.loading}</p>
          {error && (
            <button type="button" className="btn btn-soft" onClick={() => setRetryToken((value) => value + 1)}>
              {text.retry}
            </button>
          )}
        </div>
      ) : (
        <div className="mushaf-text-scroll">
          <div
            className="mushaf-text-flow"
            dir="rtl"
            onMouseDown={() => {
              // Clear any previous selection first. Otherwise a plain click can
              // leave the old browser Range active and reopen the verse toolbar.
              window.getSelection()?.removeAllRanges();
              clearAyahSelection();
            }}
            onMouseUp={handleTextSelection}
          >
            {pageData.ayahs
              .filter((ayah) => ayah.surah.number === state.quranSurah)
              .map((ayah) => {
              const key = `${ayah.surah.number}:${ayah.numberInSurah}`;
              const marked = readingMark?.surah === ayah.surah.number && readingMark.ayah === ayah.numberInSurah;
              return (
                <span key={key} className="quran-ayah-wrap">
                  {ayah.numberInSurah === 1 && ayah.surah.number !== 1 && ayah.surah.number !== 9 && (
                    <BismillahArtwork />
                  )}
                  <span
                    ref={(element) => {
                      if (element) {
                        ayahElements.current.set(key, element);
                        if (selectedAyah?.key === key) selectedAyahElement.current = element;
                      } else {
                        ayahElements.current.delete(key);
                      }
                    }}
                    className={`quran-ayah${marked ? " is-marked" : ""}`}
                    data-ayah-key={key}
                  >
                    <span className="quran-ayah-text">{ayahDisplayText(ayah.text, ayah.surah.number, ayah.numberInSurah)}</span>
                    {marked && (
                      <span className="quran-reading-marker" title={ar ? "علامة القراءة" : "Reading mark"} aria-label={ar ? "علامة القراءة" : "Reading mark"}>
                        <Icon name="bookmark" size={12} />
                      </span>
                    )}
                    <span className="quran-ayah-symbol" dir="ltr" aria-label={ar ? `الآية ${ayah.numberInSurah}` : `Ayah ${ayah.numberInSurah}`}>
                      ({ayah.numberInSurah})
                    </span>
                  </span>
                </span>
              );
            })}
          </div>
        </div>
      )}
      {expandable && pageData?.number === page && (
        <button
          type="button"
          className="mushaf-expand"
          onClick={() => void openFullscreen()}
          aria-label={ar ? "ملء الشاشة" : "Full screen"}
          title={ar ? "ملء الشاشة" : "Full screen"}
        >
          <Icon name="fullscreen" size={20} />
        </button>
      )}
    </div>
  );

  const previousButton = (
    <button type="button" className="btn btn-outline" onClick={() => movePage("previous")} disabled={page === null || page <= 1}>
      <Icon name="arrow" size={16} className="icon-mirror" />
      {ar ? "السابق" : "Previous"}
    </button>
  );
  const nextButton = (
    <button type="button" className="btn btn-outline" onClick={() => movePage("next")} disabled={page === null || page >= TOTAL_PAGES}>
      <Icon name="arrow" flip size={16} />
      {ar ? "التالي" : "Next"}
    </button>
  );

  const actionPopover = selectedAyah && popoverPosition ? createPortal(
    <div
      className="ayah-action-popover"
      role="toolbar"
      aria-label={ar ? "إجراءات الآية المحددة" : "Selected verse actions"}
      style={{ left: popoverPosition.left, top: popoverPosition.top }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <button type="button" className="ayah-action-button" onClick={() => void openTafsir()} title={ar ? "شرح الآية" : "Tafsir"}>
        <Icon name="book" size={16} />
        <span>شرح</span>
      </button>
      <span className="ayah-action-divider" aria-hidden="true" />
      <button
        type="button"
        className="ayah-action-button"
        onClick={markSelectedAyah}
        title={selectedAyahIsMarked ? (ar ? "إزالة علامة القراءة" : "Remove reading mark") : (ar ? "حفظ علامة القراءة" : "Save reading mark")}
        aria-pressed={selectedAyahIsMarked}
      >
        <Icon name={selectedAyahIsMarked ? "bookmark" : "bookmarkOutline"} size={16} />
        <span>{selectedAyahIsMarked ? (ar ? "إزالة" : "Remove") : (ar ? "علامة" : "Mark")}</span>
      </button>
      <span className="ayah-action-divider" aria-hidden="true" />
      <button
        type="button"
        className="ayah-action-button"
        onClick={() => openListeningSurah(selectedAyah.surahNumber, selectedAyah.numberInSurah)}
        title={ar ? "الاستماع إلى هذه الآية" : "Listen to this Ayah"}
      >
        <Icon name="play" size={16} />
        <span>{ar ? "استماع" : "Listen"}</span>
      </button>
    </div>,
    document.body,
  ) : null;

  return (
    <div className={`page quran-page${showSurahIndex ? " is-index" : ""}${showSaved ? " is-saved" : ""}${showRadio ? " is-radio" : ""}${showListeningView ? " is-listening-view" : ""}${error ? " has-error" : ""}`}>
      <header className="quran-portal-header" dir="ltr">
        <div className="quran-portal-brand" aria-hidden="true">
          <span className="quran-portal-book"><Icon name="quranBook" size={76} /></span>
          <span className="quran-portal-wordmark" />
        </div>
        <nav className="quran-section-tabs" aria-label={ar ? "أقسام القرآن الكريم" : "Quran sections"} dir={ar ? "rtl" : "ltr"}>
          <button type="button" className={showSurahIndex || (!showSaved && !showRadio) ? "is-active" : ""} onClick={() => {
            stopListeningAudio();
            clearAyahSelection();
            setSurahPickerMode("surahs");
            setShowSurahIndex(true);
            setShowSaved(false);
            setShowRadio(false);
            setShowListeningView(false);
            setFullscreen(false);
          }} aria-current={showSurahIndex || (!showSaved && !showRadio) ? "page" : undefined}>
            {ar ? "السور" : "Surahs"}
            <span className="quran-tab-count">114</span>
          </button>
          <button type="button" className={showSaved ? "is-active" : ""} onClick={() => {
            stopListeningAudio();
            clearAyahSelection();
            setShowSurahIndex(false);
            setShowSaved(true);
            setShowRadio(false);
            setShowListeningView(false);
            setFullscreen(false);
          }} aria-current={showSaved ? "page" : undefined}>
            {ar ? "المحفوظات" : "Saved"}
            <span className="quran-tab-count">{state.quranBookmarks.length}</span>
          </button>
          <button type="button" className={showRadio ? "is-active" : ""} onClick={() => {
            stopListeningAudio();
            clearAyahSelection();
            setShowSurahIndex(false);
            setShowSaved(false);
            setShowRadio(true);
            setShowListeningView(false);
            setFullscreen(false);
          }} aria-current={showRadio ? "page" : undefined}>
            {ar ? "إذاعة القرآن الكريم" : "Quran Radio"}
          </button>
        </nav>
        <button
          type="button"
          className="quran-portal-back"
          onClick={() => onNavigate("home")}
          dir={ar ? "rtl" : "ltr"}
        >
          <Icon name="arrow" flip size={16} />
          <span>{ar ? "الرجوع" : "Back"}</span>
        </button>
      </header>

      {!showSurahIndex && !showSaved && !showRadio && !showListeningView && (
        <section className="quran-bar quran-toolbar-row" dir="ltr">
          <div className="quran-toolbar-actions">
            <button type="button" className="btn quran-fullscreen-control" onClick={() => void openFullscreen()} aria-label={ar ? "ملء الشاشة" : "Full screen"} title={ar ? "ملء الشاشة" : "Full screen"}>
              <Icon name="fullscreen" size={17} />
            </button>
            <button
              type="button"
              className="btn quran-audio-main-button"
              onClick={() => openListeningSurah(state.quranSurah, state.quranAyah)}
              title={ar ? "الاستماع إلى السورة آيةً بآية" : "Listen to the Surah Ayah by Ayah"}
            >
              <Icon name="play" size={17} />
              <span>{ar ? "الاستماع" : "Listen"}</span>
            </button>
            {readingMark && (
              <button type="button" className="btn btn-soft" onClick={returnToReadingMark}>
                <Icon name="bookmark" size={16} />
                {ar ? "العودة للعلامة" : "Go to mark"}
              </button>
            )}
            <button
              type="button"
              className={`btn ${bookmarked ? "btn-soft" : "btn-outline"}`}
              onClick={toggleBookmark}
              aria-pressed={bookmarked}
              disabled={pageData?.number !== page}
            >
              <Icon name={bookmarked ? "bookmark" : "bookmarkOutline"} size={16} />
              {ar ? "حفظ الموضع" : "Save place"}
            </button>
          </div>
          <div className="quran-nav">
            {nextButton}
            <span className="page-indicator" dir="ltr">{pageLabel}</span>
            {previousButton}
          </div>
          <label className="field-inline quran-surah-picker" dir="rtl">
            <span className="eyebrow">{ar ? "اختيار السورة" : "Choose Surah"}</span>
            <select className="input" value={state.quranSurah} onChange={(event) => chooseSurah(Number(event.target.value))}>
              {surahs.map((surah) => (
                <option value={surah.number} key={surah.number}>
                  {String(surah.number).padStart(3, "0")} · {cleanQuranTextForDisplay(surah.name)} · {surah.englishName}
                </option>
              ))}
            </select>
          </label>
        </section>
      )}

      {error && (
        <div className="notice notice-error" role="alert">
          <span>{error}</span>
          <button type="button" className="btn btn-soft" onClick={() => setRetryToken((value) => value + 1)}>{text.retry}</button>
        </div>
      )}
      {showSurahIndex ? (
        <section className="quran-surah-index" aria-label={ar ? "فهرس سور القرآن الكريم" : "Quran surah index"}>
          <div className="quran-index-heading">
            <div>
              <span className="eyebrow">{ar ? "المصحف الشريف" : "THE HOLY QURAN"}</span>
              <h2>{ar ? "فهرس السور" : "Surah index"}</h2>
              <p>{surahPickerMode === "listening"
                ? (ar ? "اختر سورة لبدء الاستماع" : "Choose a Surah to start listening")
                : (ar ? "اختر سورة لبدء القراءة" : "Choose a Surah to start reading")}</p>
            </div>
            <span className="quran-index-total">{ar ? "١١٤ سورة" : "114 Chapters"}</span>
          </div>

          <label className="quran-surah-search" dir={ar ? "rtl" : "ltr"}>
            <Icon name="search" size={18} />
            <input
              type="search"
              value={surahSearch}
              onChange={(event) => setSurahSearch(event.currentTarget.value)}
              placeholder={ar ? "ابحث باسم السورة أو معناها أو رقمها..." : "Search by Surah name, meaning, or number..."}
              aria-label={ar ? "ابحث في سور القرآن" : "Search Quran chapters"}
            />
            {surahSearch && (
              <button type="button" className="quran-search-clear" onClick={() => setSurahSearch("")} aria-label={ar ? "مسح البحث" : "Clear search"}>
                <Icon name="close" size={15} />
              </button>
            )}
          </label>

          <div className="quran-mode-switch" role="tablist" aria-label={ar ? "وضع القرآن" : "Quran mode"} dir={ar ? "rtl" : "ltr"}>
            <button type="button" role="tab" aria-selected={surahPickerMode === "surahs"} className={surahPickerMode === "surahs" ? "is-active" : ""} onClick={() => setSurahPickerMode("surahs")}>
              {ar ? "السور" : "Surahs"}
            </button>
            <button type="button" role="tab" aria-selected={surahPickerMode === "listening"} className={surahPickerMode === "listening" ? "is-active" : ""} onClick={() => setSurahPickerMode("listening")}>
              {ar ? "الاستماع" : "Listening"}
            </button>
          </div>

          <div className="quran-surah-list" role="list">
            {filteredSurahs.map((surah) => {
              const meaning = getLocalizedSurahMeaning(surah, language);
              const verseCount = new Intl.NumberFormat(ar ? "ar" : "en").format(surah.numberOfAyahs);
              const revelation = surah.revelationType?.toLowerCase() === "medinan"
                ? (ar ? "مدنية" : "Medinan")
                : surah.revelationType?.toLowerCase() === "meccan"
                  ? (ar ? "مكية" : "Meccan")
                  : (ar ? "نوع النزول غير محدد" : "Revelation type unavailable");
              return (
                <button type="button" className="quran-surah-card" key={surah.number} onClick={() => chooseSurahFromIndex(surah.number)} dir="ltr">
                  <span className="quran-surah-number" aria-hidden="true">
                    <span>{new Intl.NumberFormat(ar ? "ar" : "en").format(surah.number)}</span>
                  </span>
                  <span className="quran-surah-card-copy">
                    <strong>{surah.englishName}</strong>
                    <small dir={ar ? "rtl" : "ltr"}>
                      {meaning} <span aria-hidden="true">·</span> {verseCount} {ar ? "آية" : "verses"} <span aria-hidden="true">·</span> {revelation}
                    </small>
                  </span>
                  <span className="quran-surah-card-arabic" dir="rtl">{cleanQuranTextForDisplay(surah.name)}</span>
                  <Icon name="arrow" flip size={16} className="quran-surah-card-arrow" />
                </button>
              );
            })}
            {surahLoading && surahs.length === 0 && (
              <div className="quran-index-message" aria-live="polite">
                {ar ? "جارٍ تحميل فهرس السور..." : "Loading the Surah index..."}
              </div>
            )}
            {!surahLoading && filteredSurahs.length === 0 && (
              <div className="quran-index-message">
                <Icon name="search" size={22} />
                <strong>{ar ? "لم يتم العثور على سورة" : "No Surahs found"}</strong>
                <span>{ar ? "جرّب البحث باسم آخر أو برقم السورة." : "Try another name or Surah number."}</span>
              </div>
            )}
          </div>
        </section>
      ) : showListeningView ? (
        <section className="quran-listening-view" dir={ar ? "rtl" : "ltr"}>
          <header className="quran-listening-heading">
            <button type="button" className="quran-listening-back" onClick={returnToSurahIndex}>
              <Icon name="arrow" flip size={16} />
              <span>{ar ? "العودة" : "Back"}</span>
            </button>
            <div className="quran-listening-title">
              <span className="eyebrow">{ar ? "المصحف الشريف" : "THE HOLY QURAN"}</span>
              <h2>{cleanQuranTextForDisplay(listeningSurahInfo?.name ?? "")}</h2>
              <p>
                {listeningSurahInfo?.englishName ?? ""}
                {listeningSurahInfo ? ` · ${new Intl.NumberFormat(ar ? "ar" : "en").format(listeningSurahInfo.numberOfAyahs)} ${ar ? "آية" : "verses"}` : ""}
                {listeningSurahInfo?.revelationType
                  ? ` · ${listeningSurahInfo.revelationType.toLowerCase() === "medinan" ? (ar ? "مدنية" : "Medinan") : (ar ? "مكية" : "Meccan")}`
                  : ""}
              </p>
            </div>
            <span className="quran-listening-duration">
              {ar ? "مدة الاستماع" : "Duration"}: {formatAudioTime(audioDuration)}
            </span>
          </header>

          <div className="quran-mode-switch quran-mode-switch-detail" role="tablist" aria-label={ar ? "وضع السورة" : "Surah mode"} dir={ar ? "rtl" : "ltr"}>
            <button type="button" role="tab" aria-selected={false} onClick={returnToSurahIndex}>
              {ar ? "السور" : "Reading"}
            </button>
            <button type="button" role="tab" aria-selected={true} className="is-active">
              {ar ? "الاستماع" : "Listening"}
            </button>
          </div>

          {listeningLoading && (
            <div className="quran-listening-message" aria-live="polite">
              {ar ? "جارٍ تحميل آيات السورة..." : "Loading Surah verses..."}
            </div>
          )}
          {listeningError && (
            <div className="quran-listening-message is-error" role="alert">
              <span>{listeningError}</span>
              <button type="button" className="btn btn-soft" onClick={() => {
                if (listeningSurahNumber !== null) {
                  setListeningSurahNumber(null);
                  window.requestAnimationFrame(() => setListeningSurahNumber(listeningSurahNumber));
                }
              }}>{text.retry}</button>
            </div>
          )}

          {listeningSurahData && (
            <>
              <div className="quran-listening-ayah-list">
                {listeningSurahData.ayahs.map((ayah, index) => {
                  const key = `${listeningSurahData.number}:${ayah.numberInSurah}`;
                  const bookmarkedListeningAyah = state.quranBookmarks.includes(key);
                  const active = activeAudioIndex === index;
                  return (
                    <article
                      key={key}
                      ref={(element) => {
                        if (element) listeningAyahElements.current.set(index, element);
                        else listeningAyahElements.current.delete(index);
                      }}
                      className={`quran-listening-ayah-card${active ? " is-active" : ""}`}
                    >
                      <div className="quran-listening-ayah-toolbar" dir="ltr">
                        <span className="quran-listening-ayah-number">
                          {new Intl.NumberFormat(ar ? "ar" : "en").format(ayah.numberInSurah)}
                        </span>
                        <div className="quran-listening-ayah-actions">
                          <button type="button" onClick={() => toggleAyahPlayback(index)} aria-label={audioPlaying && active ? (ar ? "إيقاف الآية" : "Pause Ayah") : (ar ? "تشغيل الآية" : "Play Ayah")} title={audioPlaying && active ? (ar ? "إيقاف" : "Pause") : (ar ? "تشغيل" : "Play")}>
                            <Icon name={audioPlaying && active ? "pause" : "play"} size={16} />
                          </button>
                          <button type="button" onClick={() => toggleListeningBookmark(index)} aria-pressed={bookmarkedListeningAyah} aria-label={bookmarkedListeningAyah ? (ar ? "إزالة العلامة" : "Remove bookmark") : (ar ? "حفظ الآية" : "Bookmark Ayah")} title={bookmarkedListeningAyah ? (ar ? "إزالة العلامة" : "Remove bookmark") : (ar ? "حفظ الآية" : "Bookmark Ayah")}>
                            <Icon name={bookmarkedListeningAyah ? "bookmark" : "bookmarkOutline"} size={16} />
                          </button>
                          <button type="button" onClick={() => void openListeningTafsir(index)} aria-label={ar ? "تفسير الآية" : "Ayah Tafsir"} title={ar ? "التفسير" : "Tafsir"}>
                            <Icon name="book" size={16} />
                          </button>
                          <button type="button" onClick={() => void shareListeningAyah(index)} aria-label={ar ? "مشاركة الآية" : "Share Ayah"} title={ar ? "مشاركة" : "Share"}>
                            <Icon name="share" size={16} />
                          </button>
                        </div>
                      </div>
                      <p className="quran-listening-arabic" dir="rtl">
                        {ayahDisplayText(ayah.arabic, listeningSurahData.number, ayah.numberInSurah)}
                      </p>
                      <p className="quran-listening-transliteration" dir="ltr">{ayah.transliteration}</p>
                      <p className="quran-listening-translation" dir="ltr">{ayah.translation}</p>
                    </article>
                  );
                })}
              </div>

              {shareNotice && <p className="quran-listening-share-notice" role="status">{shareNotice}</p>}
              {audioError && <p className="quran-listening-audio-error" role="alert">{audioError}</p>}

              <audio
                ref={audioRef}
                preload="auto"
                onPlay={(event) => {
                  if (event.currentTarget === audioRef.current) setAudioPlaying(true);
                }}
                onPause={(event) => {
                  if (event.currentTarget === audioRef.current) setAudioPlaying(false);
                }}
                onTimeUpdate={(event) => {
                  if (event.currentTarget === audioRef.current) setAudioTime(event.currentTarget.currentTime);
                }}
                onLoadedMetadata={(event) => {
                  if (event.currentTarget === audioRef.current) setAudioDuration(event.currentTarget.duration || 0);
                }}
                onEnded={(event) => {
                  if (event.currentTarget === audioRef.current) handleListeningAudioEnded();
                }}
                onError={(event) => {
                  if (event.currentTarget !== audioRef.current || !event.currentTarget.src) return;
                  setAudioPlaying(false);
                  setAudioError(ar ? "تعذّر تحميل التلاوة. تحقق من اتصالك وحاول مجددًا." : "The recitation could not be loaded. Check your connection and try again.");
                }}
              />
              <audio
                ref={standbyAudioRef}
                preload="auto"
                hidden
                aria-hidden="true"
                tabIndex={-1}
                onPlay={(event) => {
                  if (event.currentTarget === audioRef.current) setAudioPlaying(true);
                }}
                onPause={(event) => {
                  if (event.currentTarget === audioRef.current) setAudioPlaying(false);
                }}
                onTimeUpdate={(event) => {
                  if (event.currentTarget === audioRef.current) setAudioTime(event.currentTarget.currentTime);
                }}
                onLoadedMetadata={(event) => {
                  if (event.currentTarget === audioRef.current) setAudioDuration(event.currentTarget.duration || 0);
                }}
                onEnded={(event) => {
                  if (event.currentTarget === audioRef.current) handleListeningAudioEnded();
                }}
                onError={(event) => {
                  if (event.currentTarget !== audioRef.current || !event.currentTarget.src) return;
                  setAudioPlaying(false);
                  setAudioError(ar ? "تعذّر تحميل التلاوة. تحقق من اتصالك وحاول مجددًا." : "The recitation could not be loaded. Check your connection and try again.");
                }}
              />

              <div className="quran-listening-player" dir="ltr">
                <div className="quran-listening-player-main">
                  <div className="quran-listening-player-track" dir={ar ? "rtl" : "ltr"}>
                    <strong>{cleanQuranTextForDisplay(listeningSurahData.name)}</strong>
                    <span>
                      {ar ? "الآية" : "Ayah"} {new Intl.NumberFormat(ar ? "ar" : "en").format((listeningSurahData.ayahs[activeAudioIndex ?? 0]?.numberInSurah) ?? 1)}
                      {" · "}
                      {ar ? activeReciter.nameAr : activeReciter.nameEn}
                    </span>
                  </div>
                  <div className="quran-listening-player-controls">
                    <button type="button" className={repeatMode === "off" ? "" : "is-selected"} onClick={cycleRepeatMode} title={repeatMode === "off" ? (ar ? "تكرار الآية" : "Repeat Ayah") : repeatMode === "ayah" ? (ar ? "تكرار السورة" : "Repeat Surah") : (ar ? "إيقاف التكرار" : "Turn repeat off")} aria-label={repeatMode === "off" ? (ar ? "التكرار متوقف" : "Repeat off") : repeatMode === "ayah" ? (ar ? "تكرار الآية" : "Repeat Ayah") : (ar ? "تكرار السورة" : "Repeat Surah")}>
                      <Icon name="repeat" size={17} />
                      {repeatMode !== "off" && <span className="quran-repeat-state">{repeatMode === "ayah" ? "1" : "S"}</span>}
                    </button>
                    <button type="button" onClick={playPreviousAyah} disabled={activeAudioIndex === null || activeAudioIndex <= 0} title={ar ? "الآية السابقة" : "Previous Ayah"} aria-label={ar ? "الآية السابقة" : "Previous Ayah"}>
                      <Icon name="skipPrevious" size={19} />
                    </button>
                    <button type="button" className="quran-listening-player-play" onClick={toggleListeningPlayback} aria-label={audioPlaying ? (ar ? "إيقاف مؤقت" : "Pause") : (ar ? "تشغيل" : "Play")}>
                      <Icon name={audioPlaying ? "pause" : "play"} size={20} />
                    </button>
                    <button type="button" onClick={playNextAyah} disabled={!listeningSurahData || activeAudioIndex === null || activeAudioIndex >= listeningSurahData.ayahs.length - 1} title={ar ? "الآية التالية" : "Next Ayah"} aria-label={ar ? "الآية التالية" : "Next Ayah"}>
                      <Icon name="skipNext" size={19} />
                    </button>
                    <button type="button" className="quran-player-speed" onClick={cyclePlaybackSpeed} title={ar ? "سرعة التشغيل" : "Playback speed"}>
                      {audioSpeed.toFixed(2).replace(/0+$/u, "").replace(/\.$/u, "")}x
                    </button>
                  </div>
                  <div className="quran-listening-player-options">
                    <label className="quran-player-reciter">
                      <span>{ar ? "القارئ" : "Reciter"}</span>
                      <select value={audioReciter} onChange={(event) => changeReciter(event.currentTarget.value)}>
                        {QURAN_RECITERS.map((reciter) => (
                          <option value={reciter.id} key={reciter.id}>{ar ? reciter.nameAr : reciter.nameEn}</option>
                        ))}
                      </select>
                    </label>
                    <label className="quran-player-volume">
                      <Icon name="volume" size={16} />
                      <input type="range" min="0" max="1" step="0.01" value={audioVolume} onChange={(event) => changeAudioVolume(Number(event.currentTarget.value))} aria-label={ar ? "مستوى الصوت" : "Volume"} />
                    </label>
                  </div>
                </div>
                <div className="quran-listening-progress">
                  <span>{formatAudioTime(audioTime)}</span>
                  <input
                    type="range"
                    min="0"
                    max={Math.max(audioDuration, 1)}
                    step="0.1"
                    value={Math.min(audioTime, audioDuration || 0)}
                    onChange={(event) => {
                      const nextTime = Number(event.currentTarget.value);
                      if (audioRef.current) audioRef.current.currentTime = nextTime;
                      setAudioTime(nextTime);
                    }}
                    disabled={!audioDuration}
                    aria-label={ar ? "موضع التلاوة" : "Recitation position"}
                  />
                  <span>{formatAudioTime(audioDuration)}</span>
                </div>
              </div>
            </>
          )}
        </section>
      ) : showRadio ? (
        <QuranRadioPage ar={ar} />
      ) : showSaved ? (
        <section className="card quran-saved-panel">
          <div className="card-head"><h2>{ar ? "مواضع القراءة المحفوظة" : "Saved reading positions"}</h2></div>
          {state.quranBookmarks.length === 0 ? (
            <p className="muted">{ar ? "لا توجد مواضع محفوظة بعد." : "No saved positions yet."}</p>
          ) : (
            <div className="list">
              {state.quranBookmarks.map((key) => {
                const [surahNumber, ayahNumber] = key.split(":").map(Number);
                const surah = surahs.find((item) => item.number === surahNumber);
                return (
                  <button type="button" className="list-row list-button" key={key} onClick={() => chooseSurah(surahNumber, ayahNumber)}>
                    <span className="list-title">{ar ? cleanQuranTextForDisplay(surah?.name ?? "") : surah?.englishName} · {surahNumber}:{ayahNumber}</span>
                    <Icon name="arrow" flip size={16} />
                  </button>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <section className="card reader">
          {!fullscreen && renderSheet(false)}
        </section>
      )}

      {fullscreen && createPortal(
        <div className="mushaf-overlay" role="dialog" aria-modal="true" aria-label={ar ? "قارئ المصحف" : "Mushaf reader"}>
          <div className="mushaf-overlay-bar">
            <span className="page-indicator" dir="ltr">{pageLabel}</span>
            <button type="button" className="btn btn-icon btn-ghost" onClick={() => void closeFullscreen()} aria-label={ar ? "إغلاق" : "Close"}>
              <Icon name="fullscreenExit" size={18} />
            </button>
          </div>
          <button
            type="button"
            className="mushaf-side-arrow is-left"
            onClick={() => movePage(ar ? "next" : "previous")}
            disabled={page === null || (ar ? page >= TOTAL_PAGES : page <= 1)}
            aria-label={ar ? "الصفحة التالية" : "Previous page"}
          >
            <Icon name="arrow" flip size={23} />
          </button>
          <div className="mushaf-overlay-body">{renderSheet(false)}</div>
          <button
            type="button"
            className="mushaf-side-arrow is-right"
            onClick={() => movePage(ar ? "previous" : "next")}
            disabled={page === null || (ar ? page <= 1 : page >= TOTAL_PAGES)}
            aria-label={ar ? "الصفحة السابقة" : "Next page"}
          >
            <Icon name="arrow" size={23} />
          </button>
        </div>,
        document.body,
      )}

      {actionPopover}
      {tafsirOpen && createPortal(
        <div className="quran-tafsir-overlay" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setTafsirOpen(false);
        }}>
          <section className="quran-tafsir-dialog" role="dialog" aria-modal="true" aria-labelledby="quran-tafsir-title" dir="rtl">
            <header className="quran-tafsir-header">
              <div>
                <span>{ar ? "التفسير الميسر" : "Al-Tafsir al-Muyassar"}</span>
                <h2 id="quran-tafsir-title">
                  {selectedAyah ? `${selectedAyah.surahName} · الآية ${new Intl.NumberFormat("ar").format(selectedAyah.numberInSurah)}` : ""}
                </h2>
              </div>
              <button type="button" className="btn btn-icon btn-ghost" onClick={() => setTafsirOpen(false)} aria-label={ar ? "إغلاق" : "Close"}>
                <Icon name="close" size={18} />
              </button>
            </header>
            {selectedAyah && <p className="quran-tafsir-verse">{selectedAyah.text}</p>}
            <div className="quran-tafsir-body" aria-live="polite">
              {tafsirLoading
                ? <p className="muted">{ar ? "جارٍ تحميل التفسير…" : "Loading tafsir…"}</p>
                : tafsirError
                  ? <p className="quran-tafsir-error">{tafsirError}</p>
                  : <p>{tafsirText}</p>}
            </div>
            <footer className="quran-tafsir-footer">التفسير الميسر · AlQuran Cloud</footer>
          </section>
        </div>,
        document.body,
      )}
    </div>
  );
}
