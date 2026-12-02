import type { HttpClient as Client } from "@suwatte/toolchain";
import {
  BOOT_GT_PREFIX,
  BUILD_ID,
  EPOCH_HINT,
  LANE,
  MASK_B64,
} from "./constants";
import {
  aesGcmDecrypt,
  aesGcmEncrypt,
  concatBytes,
  decodeBase64,
  encodeBase64,
  hex,
  hmacSha256,
  utf8Decode,
  utf8Encode,
} from "./crypto";

type LaneState = { epoch: number; key: Uint8Array };

type GraphQLResponse = {
  data?: Record<string, unknown> & { tobeparsed?: string };
  errors?: { message: string }[];
};

/** GraphQL persisted queries plus the site's request/response signing layer. */
export class MkissaApi {
  private lane?: LaneState;
  private lanePromise?: Promise<LaneState>;

  constructor(private readonly client: Client) {}

  /** Ordinary, unencrypted persisted query. */
  async query<T>(hash: string, variables: Record<string, unknown>): Promise<T> {
    return this.graphql<T>(hash, variables);
  }

  /** Chapter pages: signed request, encrypted response. */
  async querySigned<T>(hash: string, variables: Record<string, unknown>): Promise<T> {
    const state = await this.getLane();
    const ts = Math.floor(Date.now() / 300_000) * 300_000;
    const iv = new Uint8Array(
      await Crypto.sha256(
        utf8Encode(`${state.epoch}:${BUILD_ID}:${hash}:${ts}:${LANE}`)
      )
    ).subarray(0, 12);
    const proof = encodeBase64(
      concatBytes(
        new Uint8Array([1]),
        iv,
        aesGcmEncrypt(
          state.key,
          iv,
          utf8Encode(
            JSON.stringify({ v: 1, ts, epoch: state.epoch, buildId: BUILD_ID, k: LANE })
          )
        )
      )
    );
    return this.graphql<T>(hash, variables, { k: LANE, aaReq: proof }, state.key);
  }

  private async graphql<T>(
    hash: string,
    variables: Record<string, unknown>,
    extra: Record<string, unknown> = {},
    key?: Uint8Array
  ): Promise<T> {
    const extensions = {
      persistedQuery: { version: 1, sha256Hash: hash },
      ...extra,
    };
    const path =
      `/api?variables=${encodeURIComponent(JSON.stringify(variables))}` +
      `&extensions=${encodeURIComponent(JSON.stringify(extensions))}`;
    const response = await this.client.get(path);
    if (!response.ok) {
      throw new Error(`MKissa API request failed (${response.status}).`);
    }
    const payload = await response.json<GraphQLResponse>();
    if (payload.errors?.length) {
      throw new Error(payload.errors.map((error) => error.message).join("; "));
    }
    const data = payload.data;
    if (!data) throw new Error("MKissa API returned no data.");
    if (typeof data.tobeparsed !== "string") return data as T;
    if (!key) throw new Error("MKissa API returned an encrypted response unexpectedly.");
    const raw = decodeBase64(data.tobeparsed);
    const iv = raw.subarray(1, 13);
    return JSON.parse(utf8Decode(aesGcmDecrypt(key, iv, raw.subarray(13)))) as T;
  }

  private getLane(): Promise<LaneState> {
    if (this.lane) return Promise.resolve(this.lane);
    this.lanePromise ??= this.bootstrap()
      .then((state) => {
        this.lane = state;
        return state;
      })
      .catch((error: unknown) => {
        this.lanePromise = undefined;
        throw error;
      });
    return this.lanePromise;
  }

  private async bootstrap(): Promise<LaneState> {
    const mask = decodeBase64(MASK_B64);
    const stage = await hmacSha256(mask, `${BOOT_GT_PREFIX}${BUILD_ID}`);
    let lastError: unknown;
    for (const epoch of [EPOCH_HINT, EPOCH_HINT - 1, EPOCH_HINT + 1]) {
      const proof = hex(
        await hmacSha256(stage, `${LANE}/mkissa/${epoch}/${BUILD_ID}/mkissa.to`)
      );
      const response = await this.client.get(
        `/client-crypto/v1/bootstrap?buildId=${BUILD_ID}&k=${LANE}`,
        { headers: { "x-aa-boot": proof } }
      );
      if (!response.ok) {
        lastError = new Error(`MKissa bootstrap failed (${response.status}).`);
        continue;
      }
      const boot = await response.json<{
        epoch?: number;
        partB?: string;
        k?: string;
      }>();
      if (!boot.partB) continue;
      const partB = decodeBase64(boot.partB);
      const key = new Uint8Array(32);
      for (let i = 0; i < key.length; i++) key[i] = mask[i] ^ partB[i % partB.length];
      return { epoch: typeof boot.epoch === "number" ? boot.epoch : epoch, key };
    }
    throw lastError ?? new Error("MKissa bootstrap did not return a key.");
  }
}
