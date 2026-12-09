let cachedToken = "";
let tokenExpiresAt = 0;

const PRODUCTION_AUTH = "https://oauth2.quran.foundation";
const PRODUCTION_API = "https://apis.quran.foundation/content/api/v4";
const PRELIVE_AUTH = "https://prelive-oauth2.quran.foundation";
const PRELIVE_API = "https://apis-prelive.quran.foundation/content/api/v4";

function send(res, status, payload) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(payload));
}

function getEnvironment() {
  const prelive = process.env.QF_ENV === "prelive";
  return {
    auth: prelive ? PRELIVE_AUTH : PRODUCTION_AUTH,
    api: prelive ? PRELIVE_API : PRODUCTION_API,
  };
}

async function getAccessToken(forceRefresh = false) {
  const clientId = process.env.QF_CLIENT_ID;
  const clientSecret = process.env.QF_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error("Quran Foundation audio credentials are not configured on the backend.");
  }

  if (!forceRefresh && cachedToken && Date.now() < tokenExpiresAt - 60_000) {
    return cachedToken;
  }

  const { auth } = getEnvironment();
  const scope = process.env.QF_AUDIO_SCOPE || "content.audio.read";
  const basic = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  const response = await fetch(`${auth}/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      scope,
    }),
  });

  if (!response.ok) {
    throw new Error(`Quran Foundation authentication failed (HTTP ${response.status}).`);
  }

  const payload = await response.json();
  if (typeof payload.access_token !== "string" || !payload.access_token) {
    throw new Error("Quran Foundation did not return an access token.");
  }

  cachedToken = payload.access_token;
  tokenExpiresAt = Date.now() + (Number(payload.expires_in) || 3600) * 1000;
  return cachedToken;
}

async function requestContentApi(path, retry = true) {
  const clientId = process.env.QF_CLIENT_ID;
  const { api } = getEnvironment();
  const token = await getAccessToken();
  const response = await fetch(`${api}${path}`, {
    headers: {
      "x-auth-token": token,
      "x-client-id": clientId,
      Accept: "application/json",
    },
  });

  if (response.status === 401 && retry) {
    await getAccessToken(true);
    return requestContentApi(path, false);
  }
  if (!response.ok) {
    throw new Error(`Quran Foundation audio request failed (HTTP ${response.status}).`);
  }
  return response.json();
}

function findAudioUrl(payload, kind) {
  const root = payload && typeof payload === "object" && payload.data && typeof payload.data === "object"
    ? payload.data
    : payload;

  const candidates = kind === "chapter"
    ? [root?.audio_file?.audio_url, root?.audio_file?.url, root?.audio_url, root?.url]
    : [
        root?.audio_files?.[0]?.audio_url,
        root?.audio_files?.[0]?.url,
        root?.audio_file?.audio_url,
        root?.audio_file?.url,
        root?.audio_url,
        root?.url,
      ];

  const value = candidates.find((candidate) => typeof candidate === "string" && candidate.trim());
  if (!value) return null;

  try {
    const absolute = new URL(value, "https://audio.qurancdn.com/");
    return absolute.protocol === "https:" ? absolute.toString() : null;
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Vary", "Origin");

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    return res.end();
  }
  if (req.method !== "GET") {
    return send(res, 405, { error: "Method not allowed." });
  }

  const kind = req.query?.type;
  const surah = Number(req.query?.surah);
  const ayah = Number(req.query?.ayah);

  if ((kind !== "chapter" && kind !== "verse") ||
      !Number.isInteger(surah) || surah < 1 || surah > 114 ||
      (kind === "verse" && (!Number.isInteger(ayah) || ayah < 1 || ayah > 286))) {
    return send(res, 400, { error: "A valid audio type, Surah and Ayah are required." });
  }

  const resourceId = kind === "chapter"
    ? process.env.QF_CHAPTER_RECITER_ID
    : process.env.QF_VERSE_RECITATION_ID;

  if (!resourceId) {
    return send(res, 503, {
      error: kind === "chapter"
        ? "Set QF_CHAPTER_RECITER_ID on the backend."
        : "Set QF_VERSE_RECITATION_ID on the backend.",
    });
  }

  try {
    const path = kind === "chapter"
      ? `/chapter_recitations/${encodeURIComponent(resourceId)}/${surah}`
      : `/recitations/${encodeURIComponent(resourceId)}/by_ayah/${encodeURIComponent(`${surah}:${ayah}`)}`;

    const payload = await requestContentApi(path);
    const audioUrl = findAudioUrl(payload, kind);
    if (!audioUrl) {
      return send(res, 502, { error: "Quran Foundation returned no playable audio URL." });
    }
    return send(res, 200, { audioUrl });
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : "The Quran audio request failed.";
    return send(res, 502, { error: message });
  }
}
