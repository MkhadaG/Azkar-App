import Hls from "hls.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchQuranRadioStation, getQuranRadioPlaybackState, startQuranRadio } from "./radio";

const API_URL = "https://data-rosy.vercel.app/radio.json";
const HLS_URL =
  "https://service.webvideocore.net/CL1olYogIrDWvwqiIKK7eCxOS4PStqG9DuEjAr2ZjZQtvS3d4y9r0cvRhvS17SGN/a_7a4vuubc6mo8.m3u8";
const MP3_URL = "https://stream.zeno.fm/tv0x28xvyc9uv";

function apiPayload(streamUrl: string) {
  return {
    radios: [
      {
        id: 1,
        name: "إذاعة أبو بكر الشاطري",
        url: "https://backup.qurango.net/radio/shaik_abu_bakr_al_shatri",
      },
      {
        id: 19,
        name: "إذاعة القرأن الكريم من القاهرة",
        url: streamUrl,
        img: "https://example.com/quran.jpg",
      },
      {
        id: 20,
        name: "إذاعة السنة النبوية",
        url: "https://n01.radiojar.com/x0vs2vzy6k0uv?rj-ttl=5&rj-tok=sunnah",
      },
    ],
  };
}

function mockResponse(payload: unknown) {
  return {
    ok: true,
    json: async () => payload,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fetchQuranRadioStation", () => {
  it("selects Cairo from the deployed radios array and preserves its short-lived RadioJar token", async () => {
    const signedUrl = "https://n0e.radiojar.com/8s5u5tpdtwzuv?rj-ttl=5&rj-tok=fresh-token";
    const fetch = vi.fn().mockResolvedValue(mockResponse(apiPayload(signedUrl)));
    vi.stubGlobal("fetch", fetch);

    await expect(fetchQuranRadioStation()).resolves.toEqual({
      id: 19,
      name: "إذاعة القرأن الكريم من القاهرة",
      url: signedUrl,
      hlsFallbackUrl: HLS_URL,
      mp3FallbackUrl: MP3_URL,
      source: "islamic-api",
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(API_URL, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
  });

  it("also accepts the radio_url property shown in the repository README", async () => {
    const signedUrl = "https://n0e.radiojar.com/8s5u5tpdtwzuv?rj-ttl=5&rj-tok=readme-shape";
    const payload = {
      radios: [{
        id: 19,
        name: "إذاعة القرآن الكريم من القاهرة",
        radio_url: signedUrl,
      }],
    };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(mockResponse(payload)));

    await expect(fetchQuranRadioStation()).resolves.toMatchObject({
      id: 19,
      url: signedUrl,
      source: "islamic-api",
    });
  });

  it("uses the official Cairo fallback if the directory is unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network unavailable")));

    await expect(fetchQuranRadioStation()).resolves.toEqual({
      id: 19,
      name: "إذاعة القرآن الكريم من القاهرة",
      url: HLS_URL,
      hlsFallbackUrl: HLS_URL,
      mp3FallbackUrl: MP3_URL,
      source: "official-fallback",
    });
  });
});

describe("startQuranRadio", () => {
  it("fetches a fresh signed URL again when Play is pressed instead of reusing the page-load URL", async () => {
    const oldUrl = "https://n0e.radiojar.com/8s5u5tpdtwzuv?rj-ttl=5&rj-tok=old-token";
    const freshUrl = "https://n0e.radiojar.com/8s5u5tpdtwzuv?rj-ttl=5&rj-tok=play-click-token";
    const fetch = vi.fn()
      .mockResolvedValueOnce(mockResponse(apiPayload(oldUrl)))
      .mockResolvedValueOnce(mockResponse(apiPayload(freshUrl)));
    vi.stubGlobal("fetch", fetch);

    let audio: FakeAudio | null = null;
    const playSpy = vi.fn().mockResolvedValue(undefined);
    class FakeAudio extends EventTarget {
      preload = "none";
      volume = 1;
      error: MediaError | null = null;
      private currentSource = "";
      play = playSpy;
      load = vi.fn();
      pause() {
        this.dispatchEvent(new Event("pause"));
      }
      removeAttribute(name: string) {
        if (name === "src") this.currentSource = "";
      }
      set src(value: string) {
        this.currentSource = value;
      }
      get src() {
        return this.currentSource;
      }
      get currentSrc() {
        return this.currentSource;
      }
      constructor() {
        super();
        audio = this;
      }
    }
    vi.stubGlobal("Audio", FakeAudio);

    // This first lookup represents the station metadata loaded when the page opened.
    await fetchQuranRadioStation();
    const station = await startQuranRadio();

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(audio?.src).toBe(freshUrl);
    expect(audio?.src).not.toBe(oldUrl);
    expect(playSpy).toHaveBeenCalledOnce();
    expect(station.url).toBe(freshUrl);
    expect(getQuranRadioPlaybackState().playing).toBe(true);
  });

  it("tries the MP3 backup when the API stream fails and HLS is unsupported", async () => {
    const signedUrl = "https://n0e.radiojar.com/8s5u5tpdtwzuv?rj-ttl=5&rj-tok=bad-stream";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(mockResponse(apiPayload(signedUrl))));

    let audio: FakeAudio | null = null;
    const playSpy = vi.fn().mockImplementation(() => {
      if (audio?.src === signedUrl) return Promise.reject(new Error("The radio stream is not supported."));
      return Promise.resolve();
    });
    const setSources: string[] = [];
    class FakeAudio extends EventTarget {
      preload = "none";
      volume = 1;
      error: MediaError | null = null;
      private currentSource = "";
      play = playSpy;
      load = vi.fn();
      pause() {
        this.dispatchEvent(new Event("pause"));
      }
      removeAttribute(name: string) {
        if (name === "src") this.currentSource = "";
      }
      set src(value: string) {
        this.currentSource = value;
        setSources.push(value);
      }
      get src() {
        return this.currentSource;
      }
      get currentSrc() {
        return this.currentSource;
      }
      constructor() {
        super();
        audio = this;
      }
    }
    vi.stubGlobal("Audio", FakeAudio);
    vi.spyOn(Hls, "isSupported").mockReturnValue(false);

    const station = await startQuranRadio();

    expect(setSources).toEqual([signedUrl, MP3_URL]);
    expect(playSpy).toHaveBeenCalledTimes(2);
    expect(station.source).toBe("islamic-api");
    expect(getQuranRadioPlaybackState().playing).toBe(true);
  });

  it("does not trigger delayed fallbacks when the WebView explicitly blocks playback", async () => {
    const signedUrl = "https://n0e.radiojar.com/8s5u5tpdtwzuv?rj-ttl=5&rj-tok=blocked";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(mockResponse(apiPayload(signedUrl))));

    const blocked = new DOMException("Playback requires a user gesture.", "NotAllowedError");
    const playSpy = vi.fn().mockRejectedValue(blocked);
    class FakeAudio extends EventTarget {
      preload = "none";
      volume = 1;
      private currentSource = "";
      play = playSpy;
      load = vi.fn();
      pause() {
        this.dispatchEvent(new Event("pause"));
      }
      removeAttribute(name: string) {
        if (name === "src") this.currentSource = "";
      }
      set src(value: string) {
        this.currentSource = value;
      }
      get src() {
        return this.currentSource;
      }
      get currentSrc() {
        return this.currentSource;
      }
    }
    vi.stubGlobal("Audio", FakeAudio);

    await expect(startQuranRadio()).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(playSpy).toHaveBeenCalledOnce();
    expect(getQuranRadioPlaybackState().error).toContain("NotAllowedError");
    expect(getQuranRadioPlaybackState().playing).toBe(false);
  });
});

type FakeAudio = HTMLAudioElement;
