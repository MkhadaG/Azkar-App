import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { AppState } from "../app/model";
import type { copy } from "../app/locale";
import { Icon } from "../components/Icon";
import { QuranRadioPage } from "./QuranRadioPage";
import {
  adjacentQuranPage, fetchAyahTafsir, fetchQuranPage, fetchQuranPageNumber,
  fetchSurahList, quranAyahAudioUrl, type QuranPage as QuranPageData,
  type QuranPageVerse, type SurahInfo,
} from "../services/quran";

const TOTAL_PAGES = 604;

interface QuranPageProps {
  state: AppState;
  text: (typeof copy)["ar"] | (typeof copy)["en"];
  onChange: (update: (state: AppState) => AppState) => void;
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
interface QuranAudioTrack {
  surahNumber: number;
  ayahNumber: number;
  globalAyahNumber: number;
  quranFoundationUrl: string;
  fallbackUrl: string;
}
type QuranAudioMode = "ayah" | "surah";

function selectedAyahFromVerse(ayah: QuranPageVerse): SelectedAyah {
  return {
    key: `${ayah.surah.number}:${ayah.numberInSurah}`,
    number: ayah.number,
    numberInSurah: ayah.numberInSurah,
    surahNumber: ayah.surah.number,
    surahName: ayah.surah.name,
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
  let displayText = value.replace(/\u06dd/gu, "").trim();

  // Many Uthmani text feeds prefix the basmala to the first ayah's text.
  // The app already renders it separately as calligraphy above the ayah, so
  // strip only that duplicated prefix. Al-Fatihah's basmala is itself ayah 1,
  // and At-Tawbah intentionally has no opening basmala.
  if (ayahNumber === 1 && surahNumber !== 1 && surahNumber !== 9) {
    displayText = stripLeadingBasmala(displayText);
  }

  return displayText.trim();
}

export function QuranPage({ state, text, onChange }: QuranPageProps) {
  const { language } = state.preferences;
  const ar = language === "ar";
  const page = state.quranPage;
  const [surahs, setSurahs] = useState<SurahInfo[]>([]);
  const [pageData, setPageData] = useState<QuranPageData | null>(null);
  const [, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [retryToken, setRetryToken] = useState(0);
  const [showSaved, setShowSaved] = useState(false);
  const [radioOpen, setRadioOpen] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [selectedAyah, setSelectedAyah] = useState<SelectedAyah | null>(null);
  const [popoverPosition, setPopoverPosition] = useState<PopoverPosition | null>(null);
  const [tafsirOpen, setTafsirOpen] = useState(false);
  const [tafsirLoading, setTafsirLoading] = useState(false);
  const [tafsirText, setTafsirText] = useState("");
  const [tafsirError, setTafsirError] = useState("");
  const [audioError, setAudioError] = useState("");
  const [playingAyah, setPlayingAyah] = useState<number | null>(null);
  const [audioQueueMode, setAudioQueueMode] = useState<QuranAudioMode | null>(null);
  const [pendingScrollKey, setPendingScrollKey] = useState<string | null>(null);

  const selectedAyahElement = useRef<HTMLSpanElement | null>(null);
  const selectedRangeRef = useRef<Range | null>(null);
  const ayahElements = useRef(new Map<string, HTMLSpanElement>());
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioQueueRef = useRef<QuranAudioTrack[]>([]);
  const audioQueueIndexRef = useRef(0);
  const audioQueueModeRef = useRef<QuranAudioMode | null>(null);
  const audioFallbackAttemptedRef = useRef(false);

  const pageLabel = page === null ? "—" : `${page} / ${TOTAL_PAGES}`;
  const bookmarkKey = `${state.quranSurah}:${state.quranAyah}`;
  const bookmarked = state.quranBookmarks.includes(bookmarkKey);
  const readingMark = state.quranReadingMark;
  const selectedAyahIsMarked = !!selectedAyah && !!readingMark &&
    readingMark.surah === selectedAyah.surahNumber &&
    readingMark.ayah === selectedAyah.numberInSurah;

  useEffect(() => {
    let active = true;
    fetchSurahList().then((items) => {
      if (active) setSurahs(items);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : "Could not load the surah index.");
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (state.quranPage !== null) return;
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
  }, [state.quranPage, state.quranSurah, state.quranAyah, retryToken, onChange]);

  useEffect(() => {
    if (state.quranPage === null) return;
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
  }, [state.quranPage, retryToken]);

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
      if (target.closest(".quran-ayah, .ayah-action-popover, .quran-play-button")) return;
      setSelectedAyah(null);
      selectedAyahElement.current = null;
      selectedRangeRef.current = null;
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [tafsirOpen]);

  function movePage(direction: "previous" | "next") {
    setShowSaved(false);
    setRadioOpen(false);
    onChange((current) => {
      const next = current.quranPage === null ? null : adjacentQuranPage(current.quranPage, direction);
      return next === null ? current : { ...current, quranPage: next };
    });
    setShowSaved(false);
    setSelectedAyah(null);
    setPopoverPosition(null);
  }

  function chooseSurah(number: number, ayah = 1) {
    onChange((current) => ({ ...current, quranSurah: number, quranAyah: ayah, quranPage: null }));
    setShowSaved(false);
    setRadioOpen(false);
    setSelectedAyah(null);
    setPopoverPosition(null);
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
    setAudioError("");
    setShowSaved(false);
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

  function audioTrack(surahNumber: number, ayahNumber: number): QuranAudioTrack {
    const globalOffset = surahs
      .filter((surah) => surah.number < surahNumber)
      .reduce((total, surah) => total + surah.numberOfAyahs, 0);
    const globalAyahNumber = globalOffset + ayahNumber;
    const surahPart = String(surahNumber).padStart(3, "0");
    const ayahPart = String(ayahNumber).padStart(3, "0");
    return {
      surahNumber,
      ayahNumber,
      globalAyahNumber,
      quranFoundationUrl: "https://verses.quran.foundation/Alafasy/mp3/" + surahPart + ayahPart + ".mp3",
      fallbackUrl: quranAyahAudioUrl(globalAyahNumber),
    };
  }

  function playAudioQueueItem(index: number, useFallback = false) {
    const audio = audioRef.current;
    const track = audioQueueRef.current[index];
    if (!audio || !track) return;

    audioQueueIndexRef.current = index;
    audioFallbackAttemptedRef.current = useFallback;
    setAudioError("");
    audio.pause();
    audio.src = useFallback ? track.fallbackUrl : track.quranFoundationUrl;
    audio.load();
    void audio.play().then(() => {
      setPlayingAyah(track.globalAyahNumber);
    }).catch(() => {
      if (!useFallback) {
        // The media error event may already have started the fallback.
        if (!audioFallbackAttemptedRef.current) playAudioQueueItem(index, true);
        return;
      }
      advanceAfterAudioFailure(index);
    });
  }

  function advanceAfterAudioFailure(index: number) {
    if (audioQueueIndexRef.current !== index) return;
    const queue = audioQueueRef.current;
    const nextIndex = index + 1;
    if (audioQueueModeRef.current === "surah" && nextIndex < queue.length) {
      playAudioQueueItem(nextIndex);
      return;
    }
    setPlayingAyah(null);
    audioQueueModeRef.current = null;
    setAudioQueueMode(null);
    audioQueueRef.current = [];
    setAudioError(ar
      ? "تعذّر تحميل ملف التلاوة. تحقق من اتصالك بالإنترنت وحاول مجددًا."
      : "The recitation audio could not be loaded. Check your connection and try again.");
  }

  function handleQuranAudioError() {
    const index = audioQueueIndexRef.current;
    const track = audioQueueRef.current[index];
    if (!track) return;
    if (!audioFallbackAttemptedRef.current) {
      playAudioQueueItem(index, true);
    } else {
      advanceAfterAudioFailure(index);
    }
  }

  function handleQuranAudioEnded() {
    const nextIndex = audioQueueIndexRef.current + 1;
    if (audioQueueModeRef.current === "surah" && nextIndex < audioQueueRef.current.length) {
      playAudioQueueItem(nextIndex);
      return;
    }
    setPlayingAyah(null);
    audioQueueModeRef.current = null;
    setAudioQueueMode(null);
    audioQueueRef.current = [];
    audioQueueIndexRef.current = 0;
  }

  function startQuranAudioQueue(queue: QuranAudioTrack[], mode: QuranAudioMode) {
    if (queue.length === 0) {
      setAudioError(ar ? "تعذّر العثور على آيات هذه السورة." : "No verses were found for this Surah.");
      return;
    }
    audioQueueRef.current = queue;
    audioQueueIndexRef.current = 0;
    audioFallbackAttemptedRef.current = false;
    audioQueueModeRef.current = mode;
    setAudioQueueMode(mode);
    playAudioQueueItem(0);
  }

  function stopQuranAudio() {
    audioRef.current?.pause();
    if (audioRef.current) audioRef.current.currentTime = 0;
    audioQueueRef.current = [];
    audioQueueIndexRef.current = 0;
    audioFallbackAttemptedRef.current = false;
    audioQueueModeRef.current = null;
    setPlayingAyah(null);
    setAudioQueueMode(null);
  }

  async function playSelectedAyah() {
    if (!selectedAyah) return;
    if (playingAyah === selectedAyah.number) {
      stopQuranAudio();
      return;
    }
    startQuranAudioQueue(
      [audioTrack(selectedAyah.surahNumber, selectedAyah.numberInSurah)],
      "ayah",
    );
  }

  function playSurahOrSelectedVerse() {
    if (playingAyah !== null) {
      stopQuranAudio();
      return;
    }
    if (selectedAyah) {
      startQuranAudioQueue(
        [audioTrack(selectedAyah.surahNumber, selectedAyah.numberInSurah)],
        "ayah",
      );
      return;
    }
    const selectedSurah = surahs.find((surah) => surah.number === state.quranSurah);
    if (!selectedSurah) return;
    const queue = Array.from({ length: selectedSurah.numberOfAyahs }, (_, index) =>
      audioTrack(selectedSurah.number, index + 1),
    );
    startQuranAudioQueue(queue, "surah");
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
    setShowSaved(false);
    setRadioOpen(false);
    setSelectedAyah(null);
    selectedAyahElement.current = null;
    selectedRangeRef.current = null;
    setPopoverPosition(null);
    setShowSaved(false);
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
      if (showSaved || page === null || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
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
  }, [fullscreen, showSaved, page, ar, selectedAyah, tafsirOpen]);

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
      <button type="button" className="ayah-action-button" onClick={() => void playSelectedAyah()} title={ar ? "استماع إلى الآية" : "Play recitation"}>
        <Icon name={playingAyah === selectedAyah.number ? "check" : "play"} size={16} />
        <span>{playingAyah === selectedAyah.number ? "إيقاف" : "استماع"}</span>
      </button>
    </div>,
    document.body,
  ) : null;

  return (
    <div className={`page quran-page${showSaved ? " is-saved" : ""}${error ? " has-error" : ""}`}>
      <audio
        ref={audioRef}
        preload="none"
        onEnded={handleQuranAudioEnded}
        onError={handleQuranAudioError}
      />

      <header className="quran-workspace-header" dir="ltr">
        <div className="quran-workspace-brand" aria-label="القرآن الكريم">
          <span className="quran-workspace-bookmark" aria-hidden="true" />
          <span className="quran-workspace-wordmark" aria-hidden="true" />
        </div>
        <nav className="quran-workspace-tabs" aria-label={ar ? "أقسام القرآن الكريم" : "Quran sections"} dir="ltr">
          <button
            type="button"
            className={`quran-workspace-tab${showSaved ? " is-active" : ""}`} dir="rtl"
            onClick={() => { stopQuranAudio(); setRadioOpen(false); setShowSaved(true); }}
          >
            {ar ? "المحفوظات" : "Bookmarks"}
          </button>
          <button
            type="button"
            className={`quran-workspace-tab${radioOpen ? " is-active" : ""}`} dir="rtl"
            onClick={() => { stopQuranAudio(); setShowSaved(false); setRadioOpen(true); }}
          >
            {ar ? "الاستماع" : "Listen"}
          </button>
          <button
            type="button"
            className={`quran-workspace-tab${!showSaved && !radioOpen ? " is-active" : ""}`} dir="rtl"
            onClick={() => { setShowSaved(false); setRadioOpen(false); }}
          >
            {ar ? "المصحف" : "Mushaf"}
          </button>
        </nav>
      </header>

      {!showSaved && !radioOpen && (
        <section className="quran-controls-row" dir="ltr">
          <div className="quran-controls-start">
            <button type="button" className="quran-control-button quran-expand-control" onClick={() => void openFullscreen()} title={ar ? "ملء الشاشة" : "Fullscreen"} aria-label={ar ? "ملء الشاشة" : "Fullscreen"}>
              <Icon name="fullscreen" size={17} />
            </button>
            <button
              type="button"
              className={`quran-control-button quran-play-button${playingAyah !== null ? " is-playing" : ""}`}
              onClick={playSurahOrSelectedVerse}
              title={ar ? "تشغيل الآية المحددة أو السورة كاملة" : "Play selected verse or the whole Surah"}
            >
              <span>{playingAyah !== null ? (ar ? "إيقاف الصوت" : "Stop audio") : (ar ? "تشغيل الصوت" : "Play audio")}</span>
              <Icon name={playingAyah !== null ? "check" : "play"} size={16} />
            </button>
            <button type="button" className={`quran-control-button${bookmarked ? " is-saved" : ""}`} onClick={toggleBookmark} aria-pressed={bookmarked} disabled={pageData?.number !== page}>
              <span>{ar ? "حفظ الموضع" : "Save place"}</span>
              <Icon name={bookmarked ? "bookmark" : "bookmarkOutline"} size={16} />
            </button>
            {readingMark && (
              <button type="button" className="quran-control-button quran-return-mark" onClick={returnToReadingMark}>
                <span>{ar ? "العودة للعلامة" : "Go to mark"}</span>
                <Icon name="bookmark" size={15} />
              </button>
            )}
          </div>

          <div className="quran-nav quran-controls-navigation">
            {nextButton}
            <span className="page-indicator" dir="ltr">{pageLabel}</span>
            {previousButton}
          </div>

          <label className="quran-surah-selector" dir="rtl">
            <span>{ar ? "السورة:" : "Surah:"}</span>
            <select className="input" value={state.quranSurah} onChange={(event) => chooseSurah(Number(event.target.value))}>
              {surahs.map((surah) => (
                <option value={surah.number} key={surah.number}>
                  {String(surah.number).padStart(3, "0")} · {surah.name} · {surah.englishName}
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
      {audioError && (
        <div className="notice notice-error quran-audio-status" role="alert">
          <span>{audioError}</span>
          <button type="button" className="btn btn-ghost" onClick={() => setAudioError("")}>{ar ? "إغلاق" : "Dismiss"}</button>
        </div>
      )}

      {radioOpen ? (
        <QuranRadioPage ar={ar} />
      ) : showSaved ? (
        <section className="card quran-saved-view">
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
                    <span className="list-title">{ar ? surah?.name : surah?.englishName} · {surahNumber}:{ayahNumber}</span>
                    <Icon name="arrow" flip size={16} />
                  </button>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <section className="card reader">
          {!fullscreen && renderSheet(true)}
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
