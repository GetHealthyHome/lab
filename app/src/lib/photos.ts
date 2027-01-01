// Tool photos: shrinking before upload, and signed links for showing them.
import { useEffect, useState } from "react";
import * as api from "./api";

/** Longest side of a stored photo, in pixels: enough to tell a box apart on the shelf, about 40 KB as JPEG. */
export const PHOTO_MAX_SIDE = 800;

/** The size a photo is drawn at so its longest side is at most `max`, never enlarged. */
export function fitWithin(width: number, height: number, max = PHOTO_MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Turns a phone photo (often 3–5 MB) into a small JPEG, upright and on white. */
export async function shrinkPhoto(file: Blob, max = PHOTO_MAX_SIDE, quality = 0.65): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    throw new Error("That file couldn't be read as a photo. Try a JPEG or PNG.");
  }
  const { width, height } = fitWithin(bitmap.width, bitmap.height, max);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't resize photos.");
  ctx.fillStyle = "#fff"; // transparent PNGs get a white background, not black
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  if (!blob) throw new Error("The photo couldn't be saved as a JPEG.");
  return blob;
}

// Signed links last an hour; reuse them until ten minutes before they run out.
const cache = new Map<string, { url: string; until: number }>();
const fresh = (path: string) => {
  const hit = cache.get(path);
  return hit && hit.until > Date.now() ? hit.url : undefined;
};

/** Links for the given photo paths, fetched in one request and shared across screens. */
export function usePhotoUrls(paths: Array<string | null | undefined>): Map<string, string> {
  const wanted = [...new Set(paths.filter((p): p is string => !!p))].sort();
  const key = wanted.join("|");
  const known = () => new Map(wanted.flatMap((p) => (fresh(p) ? [[p, fresh(p)!] as const] : [])));
  const [urls, setUrls] = useState(known);

  useEffect(() => {
    let live = true;
    const missing = wanted.filter((p) => !fresh(p));
    setUrls(known());
    if (missing.length === 0) return;
    api
      .signPhotoUrls(missing)
      .then((signed) => {
        const until = Date.now() + 50 * 60 * 1000;
        for (const [p, url] of Object.entries(signed)) cache.set(p, { url, until });
        if (live) setUrls(known());
      })
      .catch(() => {}); // photos are a nicety; the screen works without them
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  return urls;
}
