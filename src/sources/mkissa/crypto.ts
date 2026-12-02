// The API protects the chapter response with a small AES-GCM/HMAC scheme.
// Suwatte's native crypto only exposes SHA-256 and CBC, so GCM and HMAC are
// assembled here from the native SHA-256 primitive and an AES block cipher.

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function decodeBase64(value: string): Uint8Array {
  const clean = value.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (clean.length % 4 === 1) throw new Error("Invalid base64 value.");
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let buffer = 0;
  let bits = 0;
  let index = 0;
  for (let i = 0; i < clean.length; i++) {
    const digit = BASE64.indexOf(clean[i]);
    if (digit < 0) throw new Error("Invalid base64 value.");
    buffer = ((buffer << 6) | digit) & 0xffffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes[index++] = (buffer >> bits) & 0xff;
    }
  }
  return bytes.subarray(0, index);
}

export function encodeBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const chunk = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const count = Math.min(3, bytes.length - i) + 1;
    for (let j = 0; j < count; j++) out += BASE64[(chunk >> (18 - j * 6)) & 63];
    while (out.length % 4 !== 0 && count < 4) out += "=";
  }
  return out;
}

export function utf8Encode(value: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < value.length; i++) {
    let point = value.charCodeAt(i);
    if (point >= 0xd800 && point <= 0xdbff && i + 1 < value.length) {
      const low = value.charCodeAt(i + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        point = 0x10000 + ((point - 0xd800) << 10) + (low - 0xdc00);
        i++;
      }
    }
    if (point < 0x80) bytes.push(point);
    else if (point < 0x800) bytes.push(0xc0 | (point >> 6), 0x80 | (point & 0x3f));
    else if (point < 0x10000)
      bytes.push(
        0xe0 | (point >> 12),
        0x80 | ((point >> 6) & 0x3f),
        0x80 | (point & 0x3f)
      );
    else
      bytes.push(
        0xf0 | (point >> 18),
        0x80 | ((point >> 12) & 0x3f),
        0x80 | ((point >> 6) & 0x3f),
        0x80 | (point & 0x3f)
      );
  }
  return new Uint8Array(bytes);
}

export function utf8Decode(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; ) {
    const first = bytes[i++];
    if (first < 0x80) out += String.fromCharCode(first);
    else if (first < 0xe0) {
      out += String.fromCharCode(((first & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if (first < 0xf0) {
      out += String.fromCharCode(
        ((first & 0x0f) << 12) | ((bytes[i++] & 0x3f) << 6) | (bytes[i++] & 0x3f)
      );
    } else {
      const point =
        ((first & 0x07) << 18) |
        ((bytes[i++] & 0x3f) << 12) |
        ((bytes[i++] & 0x3f) << 6) |
        (bytes[i++] & 0x3f);
      const adjusted = point - 0x10000;
      out += String.fromCharCode(0xd800 | (adjusted >> 10), 0xdc00 | (adjusted & 0x3ff));
    }
  }
  return out;
}

export function hex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

export function concatBytes(...arrays: Uint8Array[]): Uint8Array {
  const length = arrays.reduce((total, array) => total + array.length, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  for (const array of arrays) {
    result.set(array, offset);
    offset += array.length;
  }
  return result;
}

/** HMAC-SHA256 built on the app's native SHA-256 primitive. */
export function hmacSha256(key: Uint8Array, message: Uint8Array | string): Uint8Array {
  const data = typeof message === "string" ? utf8Encode(message) : message;
  const block = new Uint8Array(64);
  if (key.length > 64) block.set(Crypto.sha256(key));
  else block.set(key);
  const inner = new Uint8Array(64 + data.length);
  const outer = new Uint8Array(64 + 32);
  for (let i = 0; i < 64; i++) {
    inner[i] = block[i] ^ 0x36;
    outer[i] = block[i] ^ 0x5c;
  }
  inner.set(data, 64);
  outer.set(Crypto.sha256(inner), 64);
  return Crypto.sha256(outer);
}

// ================================ AES ================================

const SBOX = new Uint8Array([
  0x63, 0x7c, 0x77, 0x7b, 0xf2, 0x6b, 0x6f, 0xc5, 0x30, 0x01, 0x67, 0x2b, 0xfe, 0xd7, 0xab, 0x76,
  0xca, 0x82, 0xc9, 0x7d, 0xfa, 0x59, 0x47, 0xf0, 0xad, 0xd4, 0xa2, 0xaf, 0x9c, 0xa4, 0x72, 0xc0,
  0xb7, 0xfd, 0x93, 0x26, 0x36, 0x3f, 0xf7, 0xcc, 0x34, 0xa5, 0xe5, 0xf1, 0x71, 0xd8, 0x31, 0x15,
  0x04, 0xc7, 0x23, 0xc3, 0x18, 0x96, 0x05, 0x9a, 0x07, 0x12, 0x80, 0xe2, 0xeb, 0x27, 0xb2, 0x75,
  0x09, 0x83, 0x2c, 0x1a, 0x1b, 0x6e, 0x5a, 0xa0, 0x52, 0x3b, 0xd6, 0xb3, 0x29, 0xe3, 0x2f, 0x84,
  0x53, 0xd1, 0x00, 0xed, 0x20, 0xfc, 0xb1, 0x5b, 0x6a, 0xcb, 0xbe, 0x39, 0x4a, 0x4c, 0x58, 0xcf,
  0xd0, 0xef, 0xaa, 0xfb, 0x43, 0x4d, 0x33, 0x85, 0x45, 0xf9, 0x02, 0x7f, 0x50, 0x3c, 0x9f, 0xa8,
  0x51, 0xa3, 0x40, 0x8f, 0x92, 0x9d, 0x38, 0xf5, 0xbc, 0xb6, 0xda, 0x21, 0x10, 0xff, 0xf3, 0xd2,
  0xcd, 0x0c, 0x13, 0xec, 0x5f, 0x97, 0x44, 0x17, 0xc4, 0xa7, 0x7e, 0x3d, 0x64, 0x5d, 0x19, 0x73,
  0x60, 0x81, 0x4f, 0xdc, 0x22, 0x2a, 0x90, 0x88, 0x46, 0xee, 0xb8, 0x14, 0xde, 0x5e, 0x0b, 0xdb,
  0xe0, 0x32, 0x3a, 0x0a, 0x49, 0x06, 0x24, 0x5c, 0xc2, 0xd3, 0xac, 0x62, 0x91, 0x95, 0xe4, 0x79,
  0xe7, 0xc8, 0x37, 0x6d, 0x8d, 0xd5, 0x4e, 0xa9, 0x6c, 0x56, 0xf4, 0xea, 0x65, 0x7a, 0xae, 0x08,
  0xba, 0x78, 0x25, 0x2e, 0x1c, 0xa6, 0xb4, 0xc6, 0xe8, 0xdd, 0x74, 0x1f, 0x4b, 0xbd, 0x8b, 0x8a,
  0x70, 0x3e, 0xb5, 0x66, 0x48, 0x03, 0xf6, 0x0e, 0x61, 0x35, 0x57, 0xb9, 0x86, 0xc1, 0x1d, 0x9e,
  0xe1, 0xf8, 0x98, 0x11, 0x69, 0xd9, 0x8e, 0x94, 0x9b, 0x1e, 0x87, 0xe9, 0xce, 0x55, 0x28, 0xdf,
  0x8c, 0xa1, 0x89, 0x0d, 0xbf, 0xe6, 0x42, 0x68, 0x41, 0x99, 0x2d, 0x0f, 0xb0, 0x54, 0xbb, 0x16,
]);

const RCON = [0x00, 0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1b, 0x36];

function expandKey(key: Uint8Array): Uint32Array {
  const words = key.length / 4;
  if (key.length !== 16 && key.length !== 24 && key.length !== 32) {
    throw new Error("Unsupported AES key length.");
  }
  const schedule = new Uint32Array((words + 7) * 4);
  for (let i = 0; i < schedule.length; i++) {
    if (i < words) {
      schedule[i] =
        (key[i * 4] << 24) | (key[i * 4 + 1] << 16) | (key[i * 4 + 2] << 8) | key[i * 4 + 3];
      continue;
    }
    let word = schedule[i - 1];
    if (i % words === 0) {
      word = (word << 8) | (word >>> 24);
      word =
        ((SBOX[word >>> 24] << 24) |
          (SBOX[(word >>> 16) & 0xff] << 16) |
          (SBOX[(word >>> 8) & 0xff] << 8) |
          SBOX[word & 0xff]) ^
        (RCON[i / words] << 24);
    } else if (words > 6 && i % words === 4) {
      word =
        (SBOX[word >>> 24] << 24) |
        (SBOX[(word >>> 16) & 0xff] << 16) |
        (SBOX[(word >>> 8) & 0xff] << 8) |
        SBOX[word & 0xff];
    }
    schedule[i] = schedule[i - words] ^ word;
  }
  return schedule;
}

/** Encrypt one AES block. State is column-major, as GCM requires. */
function encryptBlock(block: Uint8Array, schedule: Uint32Array): Uint8Array {
  const rounds = schedule.length / 4 - 1;
  const state = new Uint8Array(16);
  for (let i = 0; i < 16; i++) state[i] = block[i];
  const addRoundKey = (round: number): void => {
    for (let column = 0; column < 4; column++) {
      const word = schedule[round * 4 + column];
      state[column * 4] ^= word >>> 24;
      state[column * 4 + 1] ^= (word >>> 16) & 0xff;
      state[column * 4 + 2] ^= (word >>> 8) & 0xff;
      state[column * 4 + 3] ^= word & 0xff;
    }
  };
  addRoundKey(0);
  for (let round = 1; round <= rounds; round++) {
    for (let i = 0; i < 16; i++) state[i] = SBOX[state[i]];
    const shifted = new Uint8Array(16);
    for (let column = 0; column < 4; column++) {
      for (let row = 0; row < 4; row++) {
        shifted[column * 4 + row] = state[((column + row) % 4) * 4 + row];
      }
    }
    state.set(shifted);
    if (round < rounds) {
      const double = (value: number): number => (value < 128 ? value << 1 : (value << 1) ^ 0x11b) & 0xff;
      for (let column = 0; column < 4; column++) {
        const offset = column * 4;
        const a0 = state[offset];
        const a1 = state[offset + 1];
        const a2 = state[offset + 2];
        const a3 = state[offset + 3];
        const d0 = double(a0);
        const d1 = double(a1);
        const d2 = double(a2);
        const d3 = double(a3);
        state[offset] = d0 ^ d1 ^ a1 ^ a2 ^ a3;
        state[offset + 1] = a0 ^ d1 ^ d2 ^ a2 ^ a3;
        state[offset + 2] = a0 ^ a1 ^ d2 ^ d3 ^ a3;
        state[offset + 3] = d0 ^ a0 ^ a1 ^ a2 ^ d3;
      }
    }
    addRoundKey(round);
  }
  return state;
}

// ================================ GCM ================================

function ghash(h: Uint8Array, data: Uint8Array): Uint8Array {
  const y = new Uint8Array(16);
  const r = 0xe1 << 24; // 0xe1000000, the reduction polynomial's top bit
  for (let offset = 0; offset < data.length; offset += 16) {
    for (let i = 0; i < 16; i++) y[i] ^= data[offset + i] ?? 0;
    const hLocal = Uint8Array.from(h);
    const z = new Uint8Array(16);
    for (let bit = 0; bit < 128; bit++) {
      const mask = (y[bit >> 3] >> (7 - (bit & 7))) & 1;
      if (mask) {
        for (let i = 0; i < 16; i++) z[i] ^= hLocal[i];
      }
      const lsb = hLocal[15] & 1;
      let carry = 0;
      for (let i = 0; i < 16; i++) {
        const next = hLocal[i] & 1;
        hLocal[i] = (hLocal[i] >> 1) | (carry << 7);
        carry = next;
      }
      if (lsb) hLocal[0] ^= r >>> 24;
    }
    y.set(z);
  }
  return y;
}

function gctr(counter: Uint8Array, data: Uint8Array, schedule: Uint32Array): Uint8Array {
  const output = new Uint8Array(data.length);
  const block = Uint8Array.from(counter);
  for (let offset = 0; offset < data.length; offset += 16) {
    const stream = encryptBlock(block, schedule);
    for (let i = 0; i < 16 && offset + i < data.length; i++) {
      output[offset + i] = data[offset + i] ^ stream[i];
    }
    for (let i = 15; i >= 12; i--) {
      block[i] = (block[i] + 1) & 0xff;
      if (block[i] !== 0) break;
    }
  }
  return output;
}

function gcmTag(
  schedule: Uint32Array,
  j0: Uint8Array,
  ciphertext: Uint8Array
): Uint8Array {
  const h = encryptBlock(new Uint8Array(16), schedule);
  const bits = ciphertext.length * 8;
  const lengths = new Uint8Array(16);
  const view = new DataView(lengths.buffer);
  view.setUint32(8, Math.floor(bits / 0x100000000), false);
  view.setUint32(12, bits >>> 0, false);
  const padding = new Uint8Array((16 - (ciphertext.length % 16)) % 16);
  const hash = ghash(h, concatBytes(ciphertext, padding, lengths));
  return gctr(j0, hash, schedule);
}

/** AES-256-GCM encryption. Returns ciphertext followed by the 16-byte tag. */
export function aesGcmEncrypt(key: Uint8Array, iv: Uint8Array, plaintext: Uint8Array): Uint8Array {
  const schedule = expandKey(key);
  const j0 = concatBytes(iv, new Uint8Array([0, 0, 0, 1]));
  const counter = Uint8Array.from(j0);
  counter[15] = 2;
  const ciphertext = gctr(counter, plaintext, schedule);
  return concatBytes(ciphertext, gcmTag(schedule, j0, ciphertext));
}

/** AES-256-GCM decryption of ciphertext followed by a 16-byte tag. */
export function aesGcmDecrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array {
  if (data.length < 16) throw new Error("Invalid AES-GCM payload.");
  const ciphertext = data.subarray(0, data.length - 16);
  const tag = data.subarray(data.length - 16);
  const schedule = expandKey(key);
  const j0 = concatBytes(iv, new Uint8Array([0, 0, 0, 1]));
  const expected = gcmTag(schedule, j0, ciphertext);
  let mismatch = 0;
  for (let i = 0; i < 16; i++) mismatch |= expected[i] ^ tag[i];
  if (mismatch !== 0) throw new Error("AES-GCM authentication failed.");
  const counter = Uint8Array.from(j0);
  counter[15] = 2;
  return gctr(counter, ciphertext, schedule);
}
