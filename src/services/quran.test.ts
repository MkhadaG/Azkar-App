import { afterEach, describe, expect, it, vi } from "vitest";
import { adjacentQuranPage, cleanQuranTextForDisplay, fetchQuranListeningSurah, fetchQuranPage, getLocalizedSurahMeaning, quranAyahAudioUrl, type QuranPage, type SurahInfo } from "./quran";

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
  it("supports the selected reciter edition", () => {
    expect(quranAyahAudioUrl(262, "ar.husary")).toBe("https://cdn.islamic.network/quran/audio/128/ar.husary/262.mp3");
  });
  it("rejects invalid verse numbers and reciter editions", () => {
    expect(() => quranAyahAudioUrl(0)).toThrow();
    expect(() => quranAyahAudioUrl(6237)).toThrow();
    expect(() => quranAyahAudioUrl(262, "en.sahih")).toThrow();
  });
});


describe("fetchQuranListeningSurah", () => {
  it("combines Arabic, transliteration and English translation by Ayah number", async () => {
    const storage = new Map<string, string>();
    const localStorage = {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    };
    const metadata = {
      number: 1,
      name: "سُورَةُ الْفَاتِحَةِ",
      englishName: "Al-Faatiha",
      englishNameTranslation: "The Opening",
      numberOfAyahs: 1,
      revelationType: "Meccan",
    };
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        code: 200,
        data: [
          { ...metadata, ayahs: [{ number: 1, numberInSurah: 1, text: "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ" }] },
          { ...metadata, ayahs: [{ number: 1, numberInSurah: 1, text: "Bismillaahir Rahmaanir Raheem" }] },
          { ...metadata, ayahs: [{ number: 1, numberInSurah: 1, text: "In the name of Allah, the Entirely Merciful, the Especially Merciful." }] },
        ],
      }),
    });
    vi.stubGlobal("window", { localStorage });
    vi.stubGlobal("fetch", fetch);

    await expect(fetchQuranListeningSurah(1)).resolves.toMatchObject({
      number: 1,
      englishName: "Al-Faatiha",
      numberOfAyahs: 1,
      ayahs: [{
        number: 1,
        numberInSurah: 1,
        arabic: "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ",
        transliteration: "Bismillaahir Rahmaanir Raheem",
        translation: "In the name of Allah, the Entirely Merciful, the Especially Merciful.",
      }],
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(storage.has("azkar.quran.listening.v1.1")).toBe(true);
  });

  it("rejects editions whose Ayahs are not aligned", async () => {
    const localStorage = { getItem: () => null, setItem: () => undefined };
    const edition = {
      number: 1,
      name: "Al-Faatiha",
      englishName: "Al-Faatiha",
      englishNameTranslation: "The Opening",
      numberOfAyahs: 1,
      revelationType: "Meccan",
      ayahs: [{ number: 1, numberInSurah: 1, text: "verse" }],
    };
    vi.stubGlobal("window", { localStorage });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ code: 200, data: [edition, edition, { ...edition, ayahs: [{ ...edition.ayahs[0], numberInSurah: 2 }] }] }),
    }));
    await expect(fetchQuranListeningSurah(1)).rejects.toThrow("not aligned");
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
