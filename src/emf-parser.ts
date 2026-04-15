import C2S from "canvas2svg";
import { convertEmfToDataUrl, convertWmfToDataUrl } from "emf-converter";

/**
 * Converts a raw EMF or WMF ArrayBuffer into an SVG data URL.
 * It does this by temporarily intercepting canvas creation during the
 * conversion process to inject canvas2svg, which captures the rendering
 * commands into a vector SVG document instead of rasterizing to PNG.
 */
export async function convertMetafileToSvgDataUrl(
    buffer: ArrayBuffer,
    format: "emf" | "wmf"
): Promise<string | null> {
    let capturedSvg: string | null = null;
    
    // Save original APIs
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
    const origOffscreen = (window as any).OffscreenCanvas;

    try {
        // Force emf-converter to use HTMLCanvasElement instead of OffscreenCanvas
        // because we can easily monkey-patch HTMLCanvasElement.prototype.
        (window as any).OffscreenCanvas = undefined;

        // Monkey-patch getContext to return canvas2svg instead of a real 2D Canvas
        HTMLCanvasElement.prototype.getContext = function (
            type: string,
            ...args: any[]
        ) {
            if (type === "2d") {
                // Initialize canvas2svg with the dimensions parsed by emf-converter
                const ctx = new C2S(this.width, this.height);
                // Stash it on the canvas so toDataURL can retrieve it later
                (this as any).__c2s = ctx;
                return ctx as any;
            }
            return (origGetContext as any).apply(this, [type, ...args]);
        };

        // emf-converter calls exportCanvasToPngDataUrl, which calls toDataURL.
        // We intercept that call to serialize the SVG instead.
        HTMLCanvasElement.prototype.toDataURL = function (...args: any[]) {
            const ctx = (this as any).__c2s;
            if (ctx && typeof ctx.getSerializedSvg === "function") {
                // capture the SVG doc, including the XML declaration (true)
                capturedSvg = ctx.getSerializedSvg(true);
                // emf-converter expects a string return here. We could return anything,
                // but returning the actual SVG Data URL is cleanest.
                const b64 = btoa(unescape(encodeURIComponent(capturedSvg!)));
                return `data:image/svg+xml;base64,${b64}`;
            }
            return origToDataURL.apply(this, args as any);
        };

        // Run the conversion pipeline
        let svgDataUrl: string | null;
        if (format === "emf") {
            svgDataUrl = await convertEmfToDataUrl(buffer);
        } else {
            svgDataUrl = await convertWmfToDataUrl(buffer);
        }

        // If something failed internally, it might return null
        if (!svgDataUrl && !capturedSvg) {
            return null;
        }

        // The shim guarantees svgDataUrl IS the svg data URL natively from our mocked toDataURL
        return svgDataUrl;
    } catch (err) {
        console.error(`[emf-parser] Failed to convert ${format.toUpperCase()}:`, err);
        return null;
    } finally {
        // Restore environment
        HTMLCanvasElement.prototype.getContext = origGetContext;
        HTMLCanvasElement.prototype.toDataURL = origToDataURL;
        if (origOffscreen !== undefined) {
             (window as any).OffscreenCanvas = origOffscreen;
        }
    }
}
