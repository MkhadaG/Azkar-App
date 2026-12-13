import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { AppState, NavSection } from "../app/model";
import type { copy } from "../app/locale";
import { Icon } from "../components/Icon";
import { QuranRadioPage } from "./QuranRadioPage";
import {
  adjacentQuranPage, cleanQuranTextForDisplay, fetchAyahTafsir, fetchQuranPage, fetchQuranPageNumber,
  fetchSurahList, getLocalizedSurahMeaning, type QuranPage as QuranPageData,
  type QuranPageVerse, type SurahInfo,
} from "../services/quran";

const TOTAL_PAGES = 604;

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
  const [loading, setLoading] = useState(false);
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

  const selectedAyahElement = useRef<HTMLSpanElement | null>(null);
  const selectedRangeRef = useRef<Range | null>(null);
  const ayahElements = useRef(new Map<string, HTMLSpanElement>());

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
    if (showSurahIndex || state.quranPage !== null) return;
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
    if (showSurahIndex || state.quranPage === null) return;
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

  function movePage(direction: "previous" | "next") {
    onChange((current) => {
      const next = current.quranPage === null ? null : adjacentQuranPage(current.quranPage, direction);
      return next === null ? current : { ...current, quranPage: next };
    });
    setShowSaved(false);
    setShowRadio(false);
    setShowSurahIndex(false);
    setSelectedAyah(null);
    setPopoverPosition(null);
  }

  function chooseSurah(number: number, ayah = 1) {
    onChange((current) => ({ ...current, quranSurah: number, quranAyah: ayah, quranPage: null }));
    setShowSaved(false);
    setShowRadio(false);
    setShowSurahIndex(false);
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
      if (showSaved || showRadio || showSurahIndex || page === null || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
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
  }, [fullscreen, showSaved, showRadio, showSurahIndex, page, ar, selectedAyah, tafsirOpen]);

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
        className="ayah-action-button is-unavailable"
        disabled
        title={ar ? "سيُتاح الاستماع بعد تأكيد حقوق استخدام التسجيلات" : "Audio will be enabled after recording permissions are confirmed"}
      >
        <Icon name="play" size={16} />
        <span>{ar ? "استماع قريبًا" : "Listen soon"}</span>
      </button>
    </div>,
    document.body,
  ) : null;

  return (
    <div className={`page quran-page${showSurahIndex ? " is-index" : ""}${showSaved ? " is-saved" : ""}${showRadio ? " is-radio" : ""}${error ? " has-error" : ""}`}>
      <header className="quran-portal-header" dir="ltr">
        <div className="quran-portal-brand" aria-hidden="true">
          <span className="quran-portal-book"><Icon name="mosque" size={23} /></span>
          <span className="quran-portal-wordmark" />
        </div>
        <nav className="quran-section-tabs" aria-label={ar ? "أقسام القرآن الكريم" : "Quran sections"} dir={ar ? "rtl" : "ltr"}>
          <button type="button" className={showSurahIndex ? "is-active" : ""} onClick={() => { clearAyahSelection(); setShowSurahIndex(true); setShowSaved(false); setShowRadio(false); setFullscreen(false); }} aria-current={showSurahIndex ? "page" : undefined}>
            {ar ? "السور" : "Surahs"}
            <span className="quran-tab-count">114</span>
          </button>
          <button type="button" className={!showSurahIndex && !showSaved && !showRadio ? "is-active" : ""} onClick={() => { setShowSurahIndex(false); setShowSaved(false); setShowRadio(false); }} aria-current={!showSurahIndex && !showSaved && !showRadio ? "page" : undefined}>
            {ar ? "المصحف" : "Mushaf"}
          </button>
          <button type="button" className={showSaved ? "is-active" : ""} onClick={() => { clearAyahSelection(); setShowSurahIndex(false); setShowSaved(true); setShowRadio(false); setFullscreen(false); }} aria-current={showSaved ? "page" : undefined}>
            {ar ? "المحفوظات" : "Saved"}
            <span className="quran-tab-count">{state.quranBookmarks.length}</span>
          </button>
          <button type="button" className={showRadio ? "is-active" : ""} onClick={() => { clearAyahSelection(); setShowSurahIndex(false); setShowSaved(false); setShowRadio(true); setFullscreen(false); }} aria-current={showRadio ? "page" : undefined}>
            {ar ? "الاستماع" : "Listen"}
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

      {!showSurahIndex && !showSaved && !showRadio && (
        <section className="quran-bar quran-toolbar-row" dir="ltr">
          <div className="quran-toolbar-actions">
            <button type="button" className="btn quran-fullscreen-control" onClick={() => void openFullscreen()} aria-label={ar ? "ملء الشاشة" : "Full screen"} title={ar ? "ملء الشاشة" : "Full screen"}>
              <Icon name="fullscreen" size={17} />
            </button>
            <button
              type="button"
              className="btn quran-audio-main-button"
              disabled
              title={ar ? "سيُتاح تشغيل التلاوة بعد تأكيد حقوق استخدام التسجيلات" : "Recitation playback will be enabled after recording permissions are confirmed"}
            >
              <Icon name="play" size={17} />
              <span>{ar ? "تشغيل الصوت قريبًا" : "Audio coming soon"}</span>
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
              <p>{ar ? "اختر سورة لبدء القراءة" : "Choose a Surah to start reading"}</p>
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
                <button type="button" className="quran-surah-card" key={surah.number} onClick={() => chooseSurah(surah.number)} role="listitem" dir="ltr">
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
