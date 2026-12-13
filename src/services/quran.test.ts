import { afterEach, describe, expect, it, vi } from "vitest";
import { adjacentQuranPage, cleanQuranTextForDisplay, fetchQuranPage, getLocalizedSurahMeaning, quranAyahAudioUrl, type QuranPage, type SurahInfo } from "./quran";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("cleanQuranTextForDisplay", () => {
  it("removes the filled-centre stop mark (U+06EC) and the existing U+06DF mark", () => {
    expect(cleanQuranTextForDisplay("عَذَابٌ عَظِيمٌ۬")).toBe("عَذَابٌ عَظِيمٌ");
    expect(cleanQuranTextForDisplay("ا۟لرَّحْمَٰن")).toBe("الرَّحْمَٰن");
    expect(cleanQuranTextForDisplay("سُورَةُ ا۟لْفَاتِحَةِ")).toBe("سُورَةُ الْفَاتِحَةِ");
  });

  it("preserves other Quranic pause marks and normal vowel diacritics", () => {
    expect(cleanQuranTextForDisplay("غِشَاوَةٌۖ")).toBe("غِشَاوَةٌۖ");
  });
});

describe("adjacentQuranPage", () => {
  it("moves in the requested direction without crossing the page bounds", () => {
    expect(adjacentQuranPage(22, "previous")).toBe(21);
    expect(adjacentQuranPage(22, "next")).toBe(23);
    expect(adjacentQuranPage(1, "previous")).toBeNull();
    expect(adjacentQuranPage(604, "next")).toBeNull();
  });
});

describe("fetchQuranPage", () => {
  it("uses a valid local page cache without a network request", async () => {
    const cachedPage: QuranPage = {
      number: 1,
      cached: false,
      ayahs: [{
        text: "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ",
        number: 1,
        numberInSurah: 1,
        page: 1,
        surah: {
          number: 1,
          name: "سُورَةُ ٱلْفَاتِحَةِ",
          englishName: "Al-Fatiha",
          englishNameTranslation: "The Opening",
          numberOfAyahs: 7,
        },
      }],
    };
    const storage = new Map([["azkar.quran.page.v1.1", JSON.stringify(cachedPage)]]);
    const localStorage = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    };
    const fetch = vi.fn();
    vi.stubGlobal("window", { localStorage });
    vi.stubGlobal("fetch", fetch);

    await expect(fetchQuranPage(1)).resolves.toEqual({ ...cachedPage, cached: true });
    expect(fetch).not.toHaveBeenCalled();
  });
});


describe("quranAyahAudioUrl", () => {
  it("builds the AlQuran Cloud ayah audio CDN URL", () => {
    expect(quranAyahAudioUrl(262)).toBe("https://cdn.islamic.network/quran/audio/128/ar.alafasy/262.mp3");
  });
  it("rejects verse numbers outside the Quran", () => {
    expect(() => quranAyahAudioUrl(0)).toThrow();
    expect(() => quranAyahAudioUrl(6237)).toThrow();
  });
});


describe("getLocalizedSurahMeaning", () => {
  const surah: SurahInfo = {
    number: 2,
    name: "سُورَةُ الْبَقَرَةِ",
    englishName: "Al-Baqara",
    englishNameTranslation: "The Cow",
    numberOfAyahs: 286,
    revelationType: "Medinan",
  };

  it("uses the Arabic surah label for Arabic and the translated meaning for English", () => {
    expect(getLocalizedSurahMeaning(surah, "ar")).toBe("البقرة");
    expect(getLocalizedSurahMeaning(surah, "en")).toBe("The Cow");
  });
});
