const api = "https://api.alquran.cloud/v1";
const pageCachePrefix = "azkar.quran.page.v1.";
const pageLookupPrefix = "azkar.quran.page-lookup.v1.";
const listCacheKey = "azkar.quran.surahs.v1";

export interface SurahInfo {
  number: number;
  name: string;
  englishName: string;
  englishNameTranslation: string;
  numberOfAyahs: number;
  revelationType?: "Meccan" | "Medinan" | string;
}

/**
 * Remove Quranic annotation marks that the chosen display font renders as
 * distracting filled circles: U+06DF (small high rounded zero) and U+06EC
 * (rounded high stop with filled centre). Preserve the other Quranic marks
 * and ordinary recitation diacritics.
 */
export function cleanQuranTextForDisplay(value: string): string {
  return value.replace(/[\u06DF\u06EC]/gu, "");
}



const arabicSurahMeanings: Record<number, string> = {
  1: "الفاتحة",
  2: "البقرة",
  3: "آل عمران",
  4: "النساء",
  5: "المائدة",
  6: "الأنعام",
  7: "الأعراف",
  8: "الأنفال",
  9: "التوبة",
  10: "يونس",
  11: "هود",
  12: "يوسف",
  13: "الرعد",
  14: "إبراهيم",
  15: "الحجر",
  16: "النحل",
  17: "الإسراء",
  18: "الكهف",
  19: "مريم",
  20: "طه",
  21: "الأنبياء",
  22: "الحج",
  23: "المؤمنون",
  24: "النور",
  25: "الفرقان",
  26: "الشعراء",
  27: "النمل",
  28: "القصص",
  29: "العنكبوت",
  30: "الروم",
  31: "لقمان",
  32: "السجدة",
  33: "الأحزاب",
  34: "سبأ",
  35: "فاطر",
  36: "يس",
  37: "الصافات",
  38: "ص",
  39: "الزمر",
  40: "غافر",
  41: "فصلت",
  42: "الشورى",
  43: "الزخرف",
  44: "الدخان",
  45: "الجاثية",
  46: "الأحقاف",
  47: "محمد",
  48: "الفتح",
  49: "الحجرات",
  50: "ق",
  51: "الذاريات",
  52: "الطور",
  53: "النجم",
  54: "القمر",
  55: "الرحمن",
  56: "الواقعة",
  57: "الحديد",
  58: "المجادلة",
  59: "الحشر",
  60: "الممتحنة",
  61: "الصف",
  62: "الجمعة",
  63: "المنافقون",
  64: "التغابن",
  65: "الطلاق",
  66: "التحريم",
  67: "الملك",
  68: "القلم",
  69: "الحاقة",
  70: "المعارج",
  71: "نوح",
  72: "الجن",
  73: "المزمل",
  74: "المدثر",
  75: "القيامة",
  76: "الإنسان",
  77: "المرسلات",
  78: "النبأ",
  79: "النازعات",
  80: "عبس",
  81: "التكوير",
  82: "الانفطار",
  83: "المطففين",
  84: "الانشقاق",
  85: "البروج",
  86: "الطارق",
  87: "الأعلى",
  88: "الغاشية",
  89: "الفجر",
  90: "البلد",
  91: "الشمس",
  92: "الليل",
  93: "الضحى",
  94: "الشرح",
  95: "التين",
  96: "العلق",
  97: "القدر",
  98: "البينة",
  99: "الزلزلة",
  100: "العاديات",
  101: "القارعة",
  102: "التكاثر",
  103: "العصر",
  104: "الهمزة",
  105: "الفيل",
  106: "قريش",
  107: "الماعون",
  108: "الكوثر",
  109: "الكافرون",
  110: "النصر",
  111: "المسد",
  112: "الإخلاص",
  113: "الفلق",
  114: "الناس",
};

export function getLocalizedSurahMeaning(surah: SurahInfo, language: "ar" | "en"): string {
  if (language === "ar") return arabicSurahMeanings[surah.number] ?? surah.name;
  return surah.englishNameTranslation || surah.englishName;
}

export interface QuranPageVerse {
  text: string;
  number: number;
  numberInSurah: number;
  page: number;
  surah: SurahInfo;
}

export interface QuranPage {
  number: number;
  ayahs: QuranPageVerse[];
  cached: boolean;
}

interface ApiResponse<T> {
  code: number;
  data: T;
}

async function requestJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Quran text service returned ${response.status}.`);
  const result = (await response.json()) as ApiResponse<T>;
  if (result.code !== 200 || result.data === undefined) {
    throw new Error("Quran text service returned an invalid response.");
  }
  return result.data;
}

function isPageNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 604;
}

export function adjacentQuranPage(
  page: number,
  direction: "previous" | "next",
): number | null {
  if (!isPageNumber(page)) return null;
  const adjacent = page + (direction === "previous" ? -1 : 1);
  return isPageNumber(adjacent) ? adjacent : null;
}

function savePage(page: QuranPage): void {
  try {
    window.localStorage.setItem(`${pageCachePrefix}${page.number}`, JSON.stringify(page));
    for (const ayah of page.ayahs) {
      window.localStorage.setItem(
        `${pageLookupPrefix}${ayah.surah.number}:${ayah.numberInSurah}`,
        String(page.number),
      );
    }
  } catch (reason) {
    console.warn("Could not cache this Quran page on the device.", reason);
  }
}

export async function fetchSurahList(): Promise<SurahInfo[]> {
  const cached = window.localStorage.getItem(listCacheKey);
  try {
    const data = await requestJson<SurahInfo[]>(`${api}/surah`);
    window.localStorage.setItem(listCacheKey, JSON.stringify(data));
    return data;
  } catch (reason) {
    if (cached) return JSON.parse(cached) as SurahInfo[];
    throw reason;
  }
}

export interface QuranListeningAyah {
  number: number;
  numberInSurah: number;
  arabic: string;
  transliteration: string;
  translation: string;
}

export interface QuranListeningSurah {
  number: number;
  name: string;
  englishName: string;
  englishNameTranslation: string;
  numberOfAyahs: number;
  revelationType: string;
  ayahs: QuranListeningAyah[];
}

interface QuranSurahEditionVerse {
  number: number;
  numberInSurah: number;
  text: string;
}

interface QuranSurahEdition {
  number: number;
  name: string;
  englishName: string;
  englishNameTranslation: string;
  numberOfAyahs: number;
  revelationType: string;
  ayahs: QuranSurahEditionVerse[];
}

const listeningSurahCachePrefix = "azkar.quran.listening.v1.";

export async function fetchQuranListeningSurah(surahNumber: number): Promise<QuranListeningSurah> {
  if (!Number.isInteger(surahNumber) || surahNumber < 1 || surahNumber > 114) {
    throw new Error("The requested Surah number is invalid.");
  }

  const cacheKey = `${listeningSurahCachePrefix}${surahNumber}`;
  const cached = window.localStorage.getItem(cacheKey);
  if (cached) {
    try {
      const saved = JSON.parse(cached) as QuranListeningSurah;
      if (
        saved.number === surahNumber &&
        Array.isArray(saved.ayahs) &&
        saved.ayahs.length > 0 &&
        saved.ayahs.every((ayah) =>
          typeof ayah.arabic === "string" &&
          typeof ayah.transliteration === "string" &&
          typeof ayah.translation === "string" &&
          Number.isInteger(ayah.number) &&
          Number.isInteger(ayah.numberInSurah)
        )
      ) return saved;
    } catch (reason) {
      console.warn("Ignoring invalid cached Quran listening data.", reason);
    }
  }

  const editions = await requestJson<QuranSurahEdition[]>(
    `${api}/surah/${surahNumber}/editions/quran-uthmani,en.transliteration,en.sahih`,
  );
  if (!Array.isArray(editions) || editions.length < 3) {
    throw new Error("The Quran text service did not return all listening editions.");
  }

  const [arabicEdition, transliterationEdition, translationEdition] = editions;
  if (
    !Array.isArray(arabicEdition.ayahs) ||
    !Array.isArray(transliterationEdition.ayahs) ||
    !Array.isArray(translationEdition.ayahs) ||
    arabicEdition.ayahs.length === 0
  ) {
    throw new Error("The Quran text service returned incomplete Surah data.");
  }

  const ayahs = arabicEdition.ayahs.map((ayah, index) => {
    const transliteration = transliterationEdition.ayahs[index];
    const translation = translationEdition.ayahs[index];
    if (
      !transliteration ||
      !translation ||
      transliteration.numberInSurah !== ayah.numberInSurah ||
      translation.numberInSurah !== ayah.numberInSurah
    ) {
      throw new Error("The Quran text editions are not aligned by Ayah number.");
    }
    return {
      number: ayah.number,
      numberInSurah: ayah.numberInSurah,
      arabic: cleanQuranTextForDisplay(ayah.text).replace(/\u06dd/gu, "").trim(),
      transliteration: transliteration.text.trim(),
      translation: translation.text.trim(),
    };
  });

  const result: QuranListeningSurah = {
    number: arabicEdition.number,
    name: cleanQuranTextForDisplay(arabicEdition.name),
    englishName: arabicEdition.englishName,
    englishNameTranslation: arabicEdition.englishNameTranslation,
    numberOfAyahs: arabicEdition.numberOfAyahs,
    revelationType: arabicEdition.revelationType,
    ayahs,
  };

  try {
    window.localStorage.setItem(cacheKey, JSON.stringify(result));
  } catch (reason) {
    console.warn("Could not cache Quran listening data on this device.", reason);
  }
  return result;
}

export async function fetchQuranPageNumber(surah: number, ayah: number): Promise<number> {
  const cacheKey = `${pageLookupPrefix}${surah}:${ayah}`;
  const cached = window.localStorage.getItem(cacheKey);
  try {
    const data = await requestJson<{ page: number }>(`${api}/ayah/${surah}:${ayah}/quran-uthmani`);
    if (!isPageNumber(data.page)) throw new Error("Quran text service returned an invalid page number.");
    window.localStorage.setItem(cacheKey, String(data.page));
    return data.page;
  } catch (reason) {
    const cachedPage = cached ? Number(cached) : NaN;
    if (isPageNumber(cachedPage)) return cachedPage;
    throw reason;
  }
}

export async function fetchQuranPage(number: number): Promise<QuranPage> {
  if (!isPageNumber(number)) throw new Error("Quran page number must be between 1 and 604.");

  const cacheKey = `${pageCachePrefix}${number}`;
  const cached = window.localStorage.getItem(cacheKey);
  let cachedPage: QuranPage | null = null;
  if (cached) {
    try {
      const page = JSON.parse(cached) as QuranPage;
      if (isPageNumber(page.number) && page.number === number && Array.isArray(page.ayahs) && page.ayahs.length > 0 && page.ayahs.every((ayah) => typeof ayah.text === "string" && ayah.text.length > 0)) {
        cachedPage = { ...page, cached: true };
      } else {
        console.warn(`Ignoring invalid cached Quran page data for page ${number}.`);
      }
    } catch (reason) {
      console.warn(`Ignoring invalid cached Quran page data for page ${number}.`, reason);
    }
  }
  if (cachedPage) return cachedPage;

  const data = await requestJson<{ number: number; ayahs: QuranPageVerse[] }>(
    `${api}/page/${number}/quran-uthmani`,
  );
  if (!isPageNumber(data.number) || data.number !== number || !Array.isArray(data.ayahs) || data.ayahs.length === 0 || !data.ayahs.every((ayah) => typeof ayah.text === "string" && ayah.text.length > 0)) {
    throw new Error("Quran text service returned an invalid page.");
  }
  const page = { number: data.number, ayahs: data.ayahs, cached: false };
  savePage(page);
  return page;
}


const tafsirCachePrefix = "azkar.quran.tafsir.v1.";

export async function fetchAyahTafsir(surah: number, ayah: number): Promise<string> {
  if (!Number.isInteger(surah) || surah < 1 || surah > 114 || !Number.isInteger(ayah) || ayah < 1) {
    throw new Error("The requested verse reference is invalid.");
  }
  const cacheKey = `${tafsirCachePrefix}${surah}:${ayah}`;
  const cached = window.localStorage.getItem(cacheKey);
  try {
    const data = await requestJson<{ text: string }>(`${api}/ayah/${surah}:${ayah}/ar.muyassar`);
    if (typeof data.text !== "string" || !data.text.trim()) {
      throw new Error("The Tafsir service returned an empty explanation.");
    }
    window.localStorage.setItem(cacheKey, data.text);
    return data.text;
  } catch (reason) {
    if (cached) return cached;
    throw reason;
  }
}

export function quranAyahAudioUrl(globalAyahNumber: number, edition = "ar.alafasy"): string {
  if (!Number.isInteger(globalAyahNumber) || globalAyahNumber < 1 || globalAyahNumber > 6236) {
    throw new Error("The requested verse number is invalid.");
  }
  if (!/^ar\.[a-z0-9]+$/u.test(edition)) {
    throw new Error("The requested Quran reciter is invalid.");
  }
  return `https://cdn.islamic.network/quran/audio/128/${edition}/${globalAyahNumber}.mp3`;
}
