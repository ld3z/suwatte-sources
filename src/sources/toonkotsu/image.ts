const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Decodes padded or unpadded base64 (the SVG tiles use the standard alphabet). */
function decodeBase64(value: string): Uint8Array {
  const clean = value.replace(/\s/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (!clean || clean.length % 4 === 1) throw new Error("Invalid page tile data.");
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (const character of clean) {
    buffer = ((buffer << 6) | BASE64.indexOf(character)) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[index++] = (buffer >> bits) & 0xff;
    }
  }
  return bytes.subarray(0, index);
}

/** The SVG pages are ASCII apart from their base64 payloads. */
function decodeAscii(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return text;
}

type DecodedImage = Awaited<ReturnType<typeof NativeImage.decode>>;

interface Tile {
  image: DecodedImage;
  x: number;
  y: number;
  width: number;
  height: number;
}

const attribute = (source: string, name: string): string | undefined =>
  new RegExp(`\\b${name}="([^"]+)"`).exec(source)?.[1];

/**
 * Some pages arrive as an SVG wrapper that stacks two inline AVIF tiles. The
 * app can't decode SVG, so draw the tiles onto one PNG canvas.
 */
export async function flattenSvgPage(
  body: Uint8Array
): Promise<{ body: Uint8Array; mime: string } | undefined> {
  const svg = decodeAscii(body);
  if (!/^\s*<svg\b/i.test(svg)) return undefined;
  const width = Number(attribute(svg, "width"));
  const height = Number(attribute(svg, "height"));
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return undefined;
  }

  const tiles: Tile[] = [];
  try {
    for (const match of svg.matchAll(/<image\b([^>]*)>/gi)) {
      const attrs = match[1];
      const payload = /href="data:image\/[a-z\d.+-]+;base64,([^"]+)"/i.exec(attrs)?.[1];
      if (!payload) continue;
      const targetWidth = Number(attribute(attrs, "width"));
      const targetHeight = Number(attribute(attrs, "height"));
      if (!Number.isFinite(targetWidth) || !Number.isFinite(targetHeight)) continue;
      const image = await NativeImage.decode(decodeBase64(payload));
      tiles.push({
        image,
        x: Number(attribute(attrs, "x") ?? 0) || 0,
        y: Number(attribute(attrs, "y") ?? 0) || 0,
        width: targetWidth,
        height: targetHeight,
      });
    }
    if (!tiles.length) return undefined;

    const canvas = new NativeCanvas(width, height);
    try {
      for (const tile of tiles) {
        canvas.draw(
          tile.image,
          { origin: { x: 0, y: 0 }, size: { width: tile.image.width, height: tile.image.height } },
          {
            origin: { x: tile.x, y: tile.y },
            size: { width: tile.width, height: tile.height },
          }
        );
      }
      return { body: await canvas.encode("png"), mime: "image/png" };
    } finally {
      canvas.dispose();
    }
  } finally {
    for (const tile of tiles) tile.image.dispose();
  }
}

/** Adds or advances the origin-retry query parameter on a page URL. */
export function nextPageUrl(url: string): string {
  const match = /([?&])r=(\d+)/.exec(url);
  if (!match) return `${url}${url.includes("?") ? "&" : "?"}r=2`;
  const attempt = Number(match[2]) || 0;
  return url.slice(0, match.index) + `${match[1]}r=${attempt + 1}` + url.slice(match.index + match[0].length);
}

/** Reads the reader-session cookie handed out with the CDN redirect. */
export function redirectCookies(header: string | null): { name: string; value: string }[] {
  if (!header) return [];
  const pair = header.split(";")[0];
  const equals = pair.indexOf("=");
  if (equals <= 0) return [];
  return [{ name: pair.slice(0, equals).trim(), value: pair.slice(equals + 1).trim() }];
}
