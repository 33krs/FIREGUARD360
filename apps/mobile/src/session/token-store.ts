import * as SecureStore from "expo-secure-store";
import type { TokenStore } from "./session.ts";

const KEY = "fireguard.token";

/** The phone's keychain. The token stays on this phone, out of its backups. */
export const tokenStore: TokenStore = {
  read: () => SecureStore.getItemAsync(KEY),
  save: (token) =>
    SecureStore.setItemAsync(KEY, token, {
      keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
  clear: () => SecureStore.deleteItemAsync(KEY),
};
