import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchQuranRadioStation } from "./radio";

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
