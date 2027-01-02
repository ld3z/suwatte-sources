import type { STTStore } from "@suwatte/toolchain";

import { LAST_READ_PREFIX, SECURE_TOKEN, SECURE_USERNAME } from "./constants";

/** Provided by the app and the emulator, but not declared by the toolchain typings. */
declare const SecureStore: STTStore;

export interface Session {
  token: string;
  username: string;
}

export async function loadSession(): Promise<Session | null> {
  const [token, username] = await Promise.all([
    SecureStore.string(SECURE_TOKEN),
    SecureStore.string(SECURE_USERNAME),
  ]);
  return token ? { token, username: username ?? "" } : null;
}

export async function saveSession(session: Session): Promise<void> {
  await Promise.all([
    SecureStore.set(SECURE_TOKEN, session.token),
    SecureStore.set(SECURE_USERNAME, session.username),
  ]);
}

export async function clearSession(): Promise<void> {
  await Promise.all([
    SecureStore.remove(SECURE_TOKEN),
    SecureStore.remove(SECURE_USERNAME),
  ]);
}

/** Local last-read time, used only for ContentProgressData.lastReadDate. */
export async function saveLastReadDate(contentId: string, date: Date): Promise<void> {
  await ObjectStore.set(`${LAST_READ_PREFIX}${contentId}`, date.getTime());
}

export async function loadLastReadDate(contentId: string): Promise<Date | undefined> {
  const value = await ObjectStore.number(`${LAST_READ_PREFIX}${contentId}`);
  if (value === null || !Number.isFinite(value) || value <= 0) return undefined;
  return new Date(value);
}
