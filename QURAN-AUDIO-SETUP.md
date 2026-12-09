# Quran Foundation audio setup

Azkar calls the Quran Foundation Audio API through this serverless endpoint:

- `GET /api/quran-audio?type=verse&surah=2&ayah=255`
- `GET /api/quran-audio?type=chapter&surah=2`

The Windows app never contains your Quran Foundation client secret. The official Content Audio API requires a backend; browser/mobile apps must call their own backend rather than embed the secret. See the [Quran Foundation OAuth2 quickstart](https://api-docs.quran.com/docs/quickstart/) and [Audio API guide](https://api-docs.quran.com/docs/sdk/javascript/audio/).

## 1. Create backend credentials

In the Quran Foundation Developer Console, create a **Backend/server** app with the Client Credentials grant and the `content.audio.read` permission.

Get the two resource IDs from the separate resource catalogues:
- Chapter reciter ID: `/resources/chapter_reciters`
- Ayah-by-ayah recitation ID: `/resources/recitations`

Choose **Mishari Rashid al-Afasy (Murattal)** in each catalogue so the chapter and verse playback use the same reciter. Copy each catalogue's ID into its matching variable below. These IDs are different types and must not be interchanged. The documented single-Ayah route is `/recitations/{recitation_id}/by_ayah/{surah}:{ayah}`; chapter playback uses `/chapter_recitations/{reciter_id}/{surah}`.

## 2. Deploy the API

Deploy this repository to Vercel (the `api/quran-audio.js` function is included). Add these server-side environment variables in the Vercel project:

- `QF_CLIENT_ID`
- `QF_CLIENT_SECRET`
- `QF_CHAPTER_RECITER_ID`
- `QF_VERSE_RECITATION_ID`
- `QF_AUDIO_SCOPE` = `content.audio.read` for new granular-scope credentials. Use `content` only if your existing credentials were issued with the legacy `content` scope.
- `QF_ENV` = `production` (omit for production; use `prelive` only while testing with the limited pre-live dataset).

Do not put `QF_CLIENT_SECRET` in GitHub, the app's `.env` file, or any `VITE_...` variable. It belongs only in the backend's private environment settings.

## 3. Connect the Windows build

Set the GitHub Actions repository secret `VITE_QURAN_AUDIO_API_BASE_URL` to the deployed Vercel base URL, for example `https://your-project.vercel.app` (no trailing slash).

The release workflow injects this public endpoint address into the desktop build. It is not a secret. The backend credentials remain on Vercel.

## Playback fallback

Until the backend URL and Quran Foundation credentials are configured, Azkar keeps playback usable:
- A selected Ayah uses the existing Mishary Alafasy single-Ayah audio source.
- With no selected Ayah, the whole Surah uses the Menhag Muslim Quran playlist (Mishary Alafasy).

Once configured, Quran Foundation audio URLs are preferred for both Ayah and chapter playback.
