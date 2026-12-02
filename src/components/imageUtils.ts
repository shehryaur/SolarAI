import type { ImageInput } from "@/contracts";

export interface ClientImageAttachment extends ImageInput {
  id: string;
  previewUrl: string;
  sizeKb: number;
}

const MAX_EDGE_PX = 1400;
const TARGET_QUALITY = 0.82;

/**
 * Downscales any browser-decodable image to JPEG <= 1400px long edge so inline base64
 * stays well under the 1.5 MB / 2.1M base64 char API contract limit.
 */
export async function compressImageFile(
  file: File,
  label?: string,
): Promise<ClientImageAttachment> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode image"));
      el.src = objectUrl;
    });

    const longest = Math.max(img.naturalWidth, img.naturalHeight, 1);
    const scale = longest > MAX_EDGE_PX ? MAX_EDGE_PX / longest : 1;
    const width = Math.max(1, Math.round(img.naturalWidth * scale));
    const height = Math.max(1, Math.round(img.naturalHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas 2D unavailable");
    ctx.drawImage(img, 0, 0, width, height);

    let quality = TARGET_QUALITY;
    let dataUrl = canvas.toDataURL("image/jpeg", quality);
    // Step down quality if still > 1.4MB base64
    while (dataUrl.length > 1_850_000 && quality > 0.45) {
      quality -= 0.12;
      dataUrl = canvas.toDataURL("image/jpeg", quality);
    }

    const base64 = dataUrl.split(",")[1] ?? "";
    const sizeKb = Math.round((base64.length * 3) / 4 / 1024);

    return {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      mimeType: "image/jpeg",
      base64,
      label: label ?? file.name.slice(0, 80),
      previewUrl: dataUrl,
      sizeKb,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
