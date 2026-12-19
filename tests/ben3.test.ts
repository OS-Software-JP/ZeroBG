import { describe, expect, test } from "bun:test";
import { RawImage, Tensor } from "@huggingface/transformers";
import { createBen3Processor, selectBen3Mask } from "../src/lib/ben3";

describe("BEN3", () => {
  test("prepares a single 1024 × 1024 RGB image scaled to [0, 1]", async () => {
    const image = new RawImage(
      new Uint8Array([255, 128, 0, 255, 255, 128, 0, 255]),
      2,
      1,
      4
    );
    const { pixel_values } = await createBen3Processor()(image);
    const plane = 1024 * 1024;
    expect(pixel_values.type).toBe("float32");
    expect(pixel_values.dims).toEqual([1, 3, 1024, 1024]);
    expect(pixel_values.data[0]).toBe(1);
    expect(pixel_values.data[plane]).toBeCloseTo(128 / 255);
    expect(pixel_values.data[2 * plane]).toBe(0);
  });

  const masks = new Tensor("float32", [0, 1, 0.25, 0.75, 1, 0], [1, 3, 1, 2]);

  test("selects the highest-scoring mask and preserves soft alpha", () => {
    const scores = new Tensor("float32", [-3, -1, -2], [1, 3]);
    const mask = selectBen3Mask({ masks, scores });
    expect(mask.dims).toEqual([1, 1, 2]);
    expect(mask.tolist()).toEqual([[[0.25, 0.75]]]);
  });

  test("uses the first winning candidate on ties", () => {
    const scores = new Tensor("float32", [1, 0, 1], [1, 3]);
    expect(selectBen3Mask({ masks, scores }).tolist()).toEqual([[[0, 1]]]);
  });

  test("rejects missing or mismatched scores", () => {
    const scores = new Tensor("float32", [0, 1], [1, 2]);
    expect(() => selectBen3Mask({ masks })).toThrow("BEN3");
    expect(() => selectBen3Mask({ masks, scores })).toThrow("BEN3");
  });
});
