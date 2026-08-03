/**
 * The YIQ color delta and anti-aliasing neighbor heuristic in this file are
 * adapted from pixelmatch v6.0.0: https://github.com/mapbox/pixelmatch
 *
 * ISC License
 *
 * Copyright (c) 2024, Mapbox
 *
 * Permission to use, copy, modify, and/or distribute this software for any purpose
 * with or without fee is hereby granted, provided that the above copyright notice
 * and this permission notice appear in all copies.
 *
 * THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
 * REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
 * FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
 * INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
 * OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
 * TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
 * THIS SOFTWARE.
 */

export type ColorMetric = "rgbSum" | "yiq";

export interface DiffInput {
  imageA: string;
  imageB: string;
  threshold: number;
  colorMetric: ColorMetric;
  ignoreAntialiasing: boolean;
  cellSizePx: number;
  maxRegions: number;
}

export interface DiffOutput {
  width: number;
  height: number;
  totalPixels: number;
  mismatchedPixels: number;
  aaPixels: number;
  worstRegions: Array<{ x: number; y: number; width: number; height: number; mismatchPercent: number }>;
  diffImage: string;
}

/** Canvas-backed, dependency-free perceptual screenshot diff. Must stay self-contained for page.evaluate. */
export async function diffScreenshotsInPage(input: DiffInput): Promise<DiffOutput> {
  const load = (data: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not decode screenshot for diffing."));
    image.src = data;
  });
  const [imageA, imageB] = await Promise.all([load(input.imageA), load(input.imageB)]);
  const width = Math.min(imageA.naturalWidth, imageB.naturalWidth);
  const height = Math.min(imageA.naturalHeight, imageB.naturalHeight);
  const rasterize = (image: HTMLImageElement): ImageData => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, width, height);
  };
  const dataA = rasterize(imageA);
  const dataB = rasterize(imageB);
  const a = dataA.data;
  const b = dataB.data;
  const a32 = new Uint32Array(a.buffer, a.byteOffset, width * height);
  const b32 = new Uint32Array(b.buffer, b.byteOffset, width * height);

  const yiqDelta = (first: Uint8ClampedArray, second: Uint8ClampedArray, k: number, m: number, yOnly = false): number => {
    let r1 = first[k]!;
    let g1 = first[k + 1]!;
    let b1 = first[k + 2]!;
    let r2 = second[m]!;
    let g2 = second[m + 1]!;
    let b2 = second[m + 2]!;
    const alpha1 = first[k + 3]! / 255;
    const alpha2 = second[m + 3]! / 255;
    if (alpha1 < 1) {
      r1 = 255 + (r1 - 255) * alpha1;
      g1 = 255 + (g1 - 255) * alpha1;
      b1 = 255 + (b1 - 255) * alpha1;
    }
    if (alpha2 < 1) {
      r2 = 255 + (r2 - 255) * alpha2;
      g2 = 255 + (g2 - 255) * alpha2;
      b2 = 255 + (b2 - 255) * alpha2;
    }
    const red = r1 - r2;
    const green = g1 - g2;
    const blue = b1 - b2;
    const y = red * 0.29889531 + green * 0.58662247 + blue * 0.11448223;
    if (yOnly) return y;
    const i = red * 0.59597799 - green * 0.2741761 - blue * 0.32180189;
    const q = red * 0.21147017 - green * 0.52261711 + blue * 0.31114694;
    const delta = 0.5053 * y * y + 0.299 * i * i + 0.1957 * q * q;
    return y > 0 ? -delta : delta;
  };
  const hasManySiblings = (image: Uint32Array, x1: number, y1: number): boolean => {
    const x0 = Math.max(0, x1 - 1);
    const y0 = Math.max(0, y1 - 1);
    const x2 = Math.min(width - 1, x1 + 1);
    const y2 = Math.min(height - 1, y1 + 1);
    const value = image[y1 * width + x1];
    let equal = x1 === x0 || x1 === x2 || y1 === y0 || y1 === y2 ? 1 : 0;
    for (let x = x0; x <= x2; x += 1) {
      for (let y = y0; y <= y2; y += 1) {
        if (x === x1 && y === y1) continue;
        if (value === image[y * width + x]) equal += 1;
        if (equal > 2) return true;
      }
    }
    return false;
  };
  const antialiased = (
    image: Uint8ClampedArray,
    x1: number,
    y1: number,
    own32: Uint32Array,
    other32: Uint32Array,
  ): boolean => {
    const x0 = Math.max(0, x1 - 1);
    const y0 = Math.max(0, y1 - 1);
    const x2 = Math.min(width - 1, x1 + 1);
    const y2 = Math.min(height - 1, y1 + 1);
    const center = (y1 * width + x1) * 4;
    let equal = x1 === x0 || x1 === x2 || y1 === y0 || y1 === y2 ? 1 : 0;
    let minimum = 0;
    let maximum = 0;
    let minX = 0;
    let minY = 0;
    let maxX = 0;
    let maxY = 0;
    for (let x = x0; x <= x2; x += 1) {
      for (let y = y0; y <= y2; y += 1) {
        if (x === x1 && y === y1) continue;
        const delta = yiqDelta(image, image, center, (y * width + x) * 4, true);
        if (delta === 0) {
          equal += 1;
          if (equal > 2) return false;
        } else if (delta < minimum) {
          minimum = delta;
          minX = x;
          minY = y;
        } else if (delta > maximum) {
          maximum = delta;
          maxX = x;
          maxY = y;
        }
      }
    }
    if (minimum === 0 || maximum === 0) return false;
    return (hasManySiblings(own32, minX, minY) && hasManySiblings(other32, minX, minY)) ||
      (hasManySiblings(own32, maxX, maxY) && hasManySiblings(other32, maxX, maxY));
  };

  const diffCanvas = document.createElement("canvas");
  diffCanvas.width = width;
  diffCanvas.height = height;
  const diffContext = diffCanvas.getContext("2d")!;
  const diffData = diffContext.createImageData(width, height);
  const out = diffData.data;
  const cols = Math.max(1, Math.ceil(width / input.cellSizePx));
  const rows = Math.max(1, Math.ceil(height / input.cellSizePx));
  const cellMismatch = new Uint32Array(cols * rows);
  const cellTotal = new Uint32Array(cols * rows);
  const maxYiqDelta = 35_215 * (input.threshold / 765) * (input.threshold / 765);
  let mismatchedPixels = 0;
  let aaPixels = 0;
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(rows - 1, Math.floor(y / input.cellSizePx));
    for (let x = 0; x < width; x += 1) {
      const pixel = y * width + x;
      const index = pixel * 4;
      const rgbDelta = Math.abs(a[index]! - b[index]!) + Math.abs(a[index + 1]! - b[index + 1]!) + Math.abs(a[index + 2]! - b[index + 2]!);
      const perceptualDelta = a32[pixel] === b32[pixel] ? 0 : Math.abs(yiqDelta(a, b, index, index));
      const differs = input.colorMetric === "rgbSum" ? rgbDelta > input.threshold : perceptualDelta > maxYiqDelta;
      const cell = row * cols + Math.min(cols - 1, Math.floor(x / input.cellSizePx));
      cellTotal[cell] = cellTotal[cell]! + 1;
      if (differs) {
        const isAA = input.ignoreAntialiasing && (antialiased(a, x, y, a32, b32) || antialiased(b, x, y, b32, a32));
        if (isAA) {
          aaPixels += 1;
          out[index] = 255;
          out[index + 1] = 255;
          out[index + 2] = 0;
          out[index + 3] = 255;
        } else {
          mismatchedPixels += 1;
          cellMismatch[cell] = cellMismatch[cell]! + 1;
          out[index] = 255;
          out[index + 1] = 40;
          out[index + 2] = 40;
          out[index + 3] = 255;
        }
      } else {
        const gray = Math.round((a[index]! * 0.299 + a[index + 1]! * 0.587 + a[index + 2]! * 0.114) * 0.35 + 150);
        out[index] = gray;
        out[index + 1] = gray;
        out[index + 2] = gray;
        out[index + 3] = 255;
      }
    }
  }
  diffContext.putImageData(diffData, 0, 0);
  const regions: DiffOutput["worstRegions"] = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const cell = row * cols + col;
      if (!cellTotal[cell]) continue;
      const mismatchPercent = (cellMismatch[cell]! / cellTotal[cell]!) * 100;
      if (mismatchPercent < 1) continue;
      regions.push({
        x: col * input.cellSizePx,
        y: row * input.cellSizePx,
        width: Math.min(input.cellSizePx, width - col * input.cellSizePx),
        height: Math.min(input.cellSizePx, height - row * input.cellSizePx),
        mismatchPercent: Math.round(mismatchPercent * 100) / 100,
      });
    }
  }
  regions.sort((left, right) => right.mismatchPercent - left.mismatchPercent);
  return {
    width,
    height,
    totalPixels: width * height,
    mismatchedPixels,
    aaPixels,
    worstRegions: regions.slice(0, input.maxRegions),
    diffImage: diffCanvas.toDataURL("image/png").split(",")[1] ?? "",
  };
}
