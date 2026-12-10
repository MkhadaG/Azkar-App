import Hls from "hls.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchQuranRadioStation, getQuranRadioPlaybackState, startQuranRadio } from "./radio";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("fetchQuranRadioStation", () => {
  it("uses the official Cairo HLS stream and a direct MP3 fallback without a third-party directory request", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    await expect(fetchQuranRadioStation()).resolves.toEqual({
      id: 19,
      name: "إذاعة القرآن الكريم من القاهرة",
      url: "https://service.webvideocore.net/CL1olYogIrDWvwqiIKK7eCxOS4PStqG9DuEjAr2ZjZQtvS3d4y9r0cvRhvS17SGN/a_7a4vuubc6mo8.m3u8",
      fallbackUrl: "https://stream.zeno.fm/tv0x28xvyc9uv",
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("startQuranRadio", () => {
  it("plays the MP3 fallback when this WebView does not support HLS", async () => {
    const playSpy = vi.fn().mockImplementation(() => {
      expect(getQuranRadioPlaybackState().loading).toBe(true);
      return Promise.resolve();
    });
    const setSourceSpy = vi.fn();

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
        if (name === "src") {
          this.currentSource = "";
        }
      }
      set src(value: string) {
        this.currentSource = value;
        setSourceSpy(value);
      }
      get src() {
        return this.currentSource;
      }
      get currentSrc() {
        return this.currentSource;
      }
    }

    vi.stubGlobal("Audio", FakeAudio);
    vi.spyOn(Hls, "isSupported").mockReturnValue(false);

    const station = await fetchQuranRadioStation();
    const pendingPlayback = startQuranRadio(station);

    // Direct MP3 playback is started immediately; no second station-directory
    // request is made between the click and audio.play().
    expect(playSpy).toHaveBeenCalledOnce();
    expect(setSourceSpy).toHaveBeenCalledWith(station.fallbackUrl);
    await expect(pendingPlayback).resolves.toEqual(station);
    expect(getQuranRadioPlaybackState().playing).toBe(true);
  });
});
