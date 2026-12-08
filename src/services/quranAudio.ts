type AudioKind = "verse" | "chapter";

const audioProxyBase = (import.meta.env.VITE_QURAN_AUDIO_API_BASE_URL ?? "").trim().replace(/\/+$/, "");

export async function fetchQuranFoundationAudioUrl(
  kind: AudioKind,
  surah: number,
  ayah?: number,
): Promise<string | null> {
  if (!audioProxyBase) return null;
  if (!Number.isInteger(surah) || surah < 1 || surah > 114) return null;
  if (kind === "verse" && (!Number.isInteger(ayah) || !ayah || ayah < 1)) return null;

  const query = new URLSearchParams({ type: kind, surah: String(surah) });
  if (kind === "verse" && ayah) query.set("ayah", String(ayah));

  try {
    const response = await fetch(`${audioProxyBase}/api/quran-audio?${query.toString()}`, {
      headers: { Accept: "application/json" },
    });
    if (!response.ok) return null;

    const payload: unknown = await response.json();
    if (typeof payload !== "object" || payload === null) return null;
    const audioUrl = (payload as Record<string, unknown>).audioUrl;
    if (typeof audioUrl !== "string") return null;

    const parsed = new URL(audioUrl);
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}
