import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const CLAVE_TOKEN = 'terrychat_token';

// En el teléfono el token se guarda cifrado (Keychain / Keystore).
// SecureStore no existe en la versión web: ahí se usa localStorage.
export async function leerToken(): Promise<string | null> {
  if (Platform.OS === 'web') {
    try { return localStorage.getItem(CLAVE_TOKEN); } catch { return null; }
  }
  return SecureStore.getItemAsync(CLAVE_TOKEN);
}

export async function guardarToken(token: string): Promise<void> {
  if (Platform.OS === 'web') {
    try { localStorage.setItem(CLAVE_TOKEN, token); } catch {}
    return;
  }
  await SecureStore.setItemAsync(CLAVE_TOKEN, token);
}

export async function borrarToken(): Promise<void> {
  if (Platform.OS === 'web') {
    try { localStorage.removeItem(CLAVE_TOKEN); } catch {}
    return;
  }
  await SecureStore.deleteItemAsync(CLAVE_TOKEN);
}

// Dirección del servidor elegida en la pantalla de inicio de sesión (no es un secreto)
const CLAVE_SERVIDOR = 'terrychat_servidor';

export async function leerServidor(): Promise<string | null> {
  if (Platform.OS === 'web') {
    try { return localStorage.getItem(CLAVE_SERVIDOR); } catch { return null; }
  }
  return SecureStore.getItemAsync(CLAVE_SERVIDOR);
}

export async function guardarServidor(direccion: string): Promise<void> {
  if (Platform.OS === 'web') {
    try { localStorage.setItem(CLAVE_SERVIDOR, direccion); } catch {}
    return;
  }
  await SecureStore.setItemAsync(CLAVE_SERVIDOR, direccion);
}

// Último usuario con que se ingresó en este teléfono (para no escribirlo cada vez; no es un secreto)
const CLAVE_USUARIO = 'terrychat_usuario';

export async function leerUltimoUsuario(): Promise<string | null> {
  if (Platform.OS === 'web') {
    try { return localStorage.getItem(CLAVE_USUARIO); } catch { return null; }
  }
  return SecureStore.getItemAsync(CLAVE_USUARIO);
}

export async function guardarUltimoUsuario(usuario: string): Promise<void> {
  if (Platform.OS === 'web') {
    try { localStorage.setItem(CLAVE_USUARIO, usuario); } catch {}
    return;
  }
  await SecureStore.setItemAsync(CLAVE_USUARIO, usuario);
}
