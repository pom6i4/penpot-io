import { convertMetafileToDataUrl } from "emf-converter";

/**
 * Converts a raw EMF, EMF+, or WMF ArrayBuffer into a HiDPI data URL.
 */
export async function convertMetafileToSvgDataUrl(
  buffer: ArrayBuffer,
  format: "emf" | "wmf"
): Promise<string | null> {
  try {
    return await convertMetafileToDataUrl(buffer);
  } catch (err) {
    console.error(`[emf-parser] Failed to convert ${format.toUpperCase()}:`, err);
    return null;
  }
}
