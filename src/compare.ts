export interface DiffInput {
  imageA: string;
  imageB: string;
  threshold: number;
  cellSizePx: number;
  maxRegions: number;
}

export interface DiffOutput {
  width: number;
  height: number;
  totalPixels: number;
  mismatchedPixels: number;
  worstRegions: Array<{ x: number; y: number; width: number; height: number; mismatchPercent: number }>;
  diffImage: string;
}

/**
 * Pixel-diff two PNG data URLs inside Chromium using canvas — no native image-decoding
 * dependency needed. Produces an overall mismatch count, the worst-matching grid
 * regions, and a visual diff (dimmed original with mismatched pixels in red).
 * Runs via page.evaluate, so it must stay self-contained.
 */
export async function diffScreenshotsInPage(input: DiffInput): Promise<DiffOutput> {
  const load = (data: string): Promise<HTMLImageElement> =>
    new Promise((resolve, reject) => {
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

  const diffCanvas = document.createElement("canvas");
  diffCanvas.width = width;
  diffCanvas.height = height;
  const diffContext = diffCanvas.getContext("2d")!;
  const diffData = diffContext.createImageData(width, height);

  const cols = Math.max(1, Math.ceil(width / input.cellSizePx));
  const rows = Math.max(1, Math.ceil(height / input.cellSizePx));
  const cellMismatch = new Uint32Array(cols * rows);
  const cellTotal = new Uint32Array(cols * rows);

  let mismatchedPixels = 0;
  const a = dataA.data;
  const b = dataB.data;
  const out = diffData.data;
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(rows - 1, Math.floor(y / input.cellSizePx));
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      const delta =
        Math.abs(a[index]! - b[index]!) +
        Math.abs(a[index + 1]! - b[index + 1]!) +
        Math.abs(a[index + 2]! - b[index + 2]!);
      const cell = row * cols + Math.min(cols - 1, Math.floor(x / input.cellSizePx));
      cellTotal[cell] = (cellTotal[cell] ?? 0) + 1;
      if (delta > input.threshold) {
        mismatchedPixels += 1;
        cellMismatch[cell] = (cellMismatch[cell] ?? 0) + 1;
        out[index] = 255;
        out[index + 1] = 40;
        out[index + 2] = 40;
        out[index + 3] = 255;
      } else {
        // Dimmed grayscale of the original keeps context around the red mismatches.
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
    worstRegions: regions.slice(0, input.maxRegions),
    diffImage: diffCanvas.toDataURL("image/png").split(",")[1] ?? "",
  };
}
