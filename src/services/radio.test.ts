import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchQuranRadioStation, getQuranRadioPlaybackState, startQuranRadio } from "./radio";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchQuranRadioStation", () => {
  it("replaces Cairo's five-second RadioJar token with the documented stable stream", async () => {
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        radios: [{
          id: 19,
          name: "إذاعة القرأن الكريم من القاهرة",
          url: "https://n0e.radiojar.com/8s5u5tpdtwzuv?rj-ttl=5&rj-tok=temporary",
        }],
      }),
    });
    vi.stubGlobal("fetch", fetch);

    await expect(fetchQuranRadioStation()).resolves.toEqual({
      id: 19,
      name: "إذاعة القرأن الكريم من القاهرة",
      url: "https://stream.radiojar.com/8s5u5tpdtwzuv",
    });
  });

  it("falls back to the documented Cairo stream when the radio directory is unavailable", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network unavailable")));

    await expect(fetchQuranRadioStation()).resolves.toEqual({
      id: 19,
      name: "إذاعة القرآن الكريم من القاهرة",
      url: "https://stream.radiojar.com/8s5u5tpdtwzuv",
    });
  });

  it("prefers the stable radio_url value when the API supplies it", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        radios: [{
          id: 19,
          name: "إذاعة القرآن الكريم من القاهرة",
          radio_url: "https://stream.radiojar.com/8s5u5tpdtwzuv",
          url: "https://n0e.radiojar.com/8s5u5tpdtwzuv?rj-ttl=5&rj-tok=temporary",
        }],
      }),
    }));

    await expect(fetchQuranRadioStation()).resolves.toMatchObject({
      url: "https://stream.radiojar.com/8s5u5tpdtwzuv",
    });
  });
});


describe("startQuranRadio", () => {
  it("starts a station already loaded by the page without fetching again after the click", async () => {
    const playSpy = vi.fn().mockImplementation(() => {
      expect(getQuranRadioPlaybackState().loading).toBe(true);
      return Promise.resolve();
    });
    class FakeAudio extends EventTarget {
      preload = "none";
      volume = 1;
      src = "";
      play = playSpy;
      pause() {
        this.dispatchEvent(new Event("pause"));
      }
      load = vi.fn();
    }
    vi.stubGlobal("Audio", FakeAudio);
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    const station = {
      id: 19,
      name: "إذاعة القرآن الكريم من القاهرة",
      url: "https://stream.radiojar.com/8s5u5tpdtwzuv",
    };

    const pendingPlayback = startQuranRadio(station);
    // play() must run before startQuranRadio yields, and the playback request
    // must not make another network request once the user presses Play.
    expect(playSpy).toHaveBeenCalledOnce();
    await expect(pendingPlayback).resolves.toEqual(station);
    expect(getQuranRadioPlaybackState().playing).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
});
