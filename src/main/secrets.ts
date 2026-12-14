/*
  The token's encryption: Electron's safeStorage, which uses the system's keychain (Windows DPAPI, macOS Keychain,
  Linux Secret Service / KWallet). On Linux without a keychain safeStorage falls back to a fixed key ("basic_text"),
  which isn't real encryption: the token is then kept plain and marked so (config.ts).
*/
import { safeStorage } from 'electron';
import type { SecretBox } from './config';

export function systemSecretBox(): SecretBox {
  return {
    async available() {
      if (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text') return false;
      return safeStorage.isAsyncEncryptionAvailable();
    },
    encrypt: (text) => safeStorage.encryptStringAsync(text),
    async decrypt(data) {
      const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(data);
      return { text: result, stale: shouldReEncrypt };
    },
  };
}
