import { createRequire } from 'node:module';
import path from 'node:path';
import sharp from 'sharp';
import { createWorker, type Worker } from 'tesseract.js';

export interface TextRecognizer {
  /** The engine's name and version, stored with each reading for provenance. */
  readonly engine: string;
  recognize(image: Buffer): Promise<{ text: string; confidence: number }>;
  close(): Promise<void>;
}

/**
 * VIS-008: Tesseract OCR with English data from the installed package, so the worker reads text
 * without reaching the network. The engine starts on first use and is reused; one engine reads
 * one photo at a time.
 */
export function createTesseractRecognizer(): TextRecognizer {
  const require = createRequire(import.meta.url);
  const langPath = path.join(
    path.dirname(require.resolve('@tesseract.js-data/eng/package.json')),
    '4.0.0_best_int',
  );
  const version = (require('tesseract.js/package.json') as { version: string }).version;
  let engine: Promise<Worker> | null = null;
  const start = () =>
    (engine ??= createWorker('eng', 1, { langPath, cacheMethod: 'none', gzip: true }).catch(
      (error: unknown) => {
        engine = null;
        throw error;
      },
    ));
  return {
    engine: `tesseract.js ${version} (eng)`,
    async recognize(image) {
      // Grey, contrast-stretched and at least 1600 px wide reads far better than a small preview.
      const prepared = await sharp(image)
        .rotate()
        .greyscale()
        .normalize()
        .resize({ width: 1600, height: 1600, fit: 'inside' })
        // Tesseract reads the resolution from the file; without one it guesses badly.
        .withMetadata({ density: 300 })
        .png()
        .toBuffer();
      const { data } = await (await start()).recognize(prepared);
      return { text: data.text, confidence: Math.round(data.confidence) };
    },
    async close() {
      if (engine) await (await engine).terminate().catch(() => undefined);
      engine = null;
    },
  };
}
