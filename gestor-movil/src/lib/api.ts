const PUERTO_POR_DEFECTO = 3000;

/** IP o "localhost": un computador en la red local, sin certificado (http y puerto 3000). */
const esDireccionLocal = (host: string) => /^(\d{1,3}(\.\d{1,3}){3}|localhost)$/i.test(host);

/**
 * Completa la dirección del servidor. Sin protocolo:
 * - una IP de la red local → "http://192.168.1.20:3000" (desarrollo con el computador)
 * - un dominio → "https://tunegocio.duckdns.org" (servidor publicado con HTTPS)
 * Acepta también la dirección completa, con protocolo y puerto. Devuelve '' si no parece una dirección válida.
 */
export function normalizarServidor(texto: string): string {
  const limpio = texto.trim().replace(/\/+$/, '');
  const partes = /^(https?:\/\/)?([a-z0-9.-]+)(:\d{1,5})?$/i.exec(limpio);
  if (!partes) return '';
  const host = partes[2].toLowerCase();
  const protocolo = (partes[1] ?? (esDireccionLocal(host) ? 'http://' : 'https://')).toLowerCase();
  const puerto = partes[3] ?? (protocolo === 'http://' && esDireccionLocal(host) ? `:${PUERTO_POR_DEFECTO}` : '');
  return `${protocolo}${host}${puerto}`;
}

/** La dirección como se escribe en la pantalla de inicio: sin lo que normalizarServidor agrega solo. */
export function servidorParaMostrar(direccion: string): string {
  const sinProtocolo = direccion.replace(/^https?:\/\//, '');
  const corta = sinProtocolo.replace(new RegExp(`:${PUERTO_POR_DEFECTO}$`), '');
  return normalizarServidor(corta) === direccion ? corta : direccion;
}

// Dirección del servidor. Por defecto la de gestor-movil/.env.local (EXPO_PUBLIC_API_URL, ver .env.example);
// en la pantalla de inicio de sesión se puede cambiar y queda guardada en el teléfono (útil en la APK:
// si cambia la IP del computador no hay que volver a compilar). No es un secreto.
let servidor = normalizarServidor(process.env.EXPO_PUBLIC_API_URL ?? '');

export const servidorActual = () => servidor;
export function usarServidor(direccion: string) {
  servidor = normalizarServidor(direccion);
}

/** El servidor rechazó el token (vencido, inválido o contraseña cambiada). */
export class SesionExpiradaError extends Error {}

/** Error con el mensaje que envió el servidor (apto para mostrar). */
export class ErrorDeApi extends Error {
  constructor(public status: number, mensaje: string) {
    super(mensaje);
  }
}

const SIN_CONEXION = 'No se pudo conectar con el servidor. Revisa la dirección y tu conexión a internet.';

/** Usuario vacío: el servidor entiende "dueno" (como antes de que hubiera usuarios). */
export async function login(usuario: string, password: string): Promise<string> {
  let respuesta: Response;
  try {
    respuesta = await fetch(`${servidor}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...(usuario.trim() ? { usuario: usuario.trim().toLowerCase() } : {}), password }),
    });
  } catch {
    throw new Error(SIN_CONEXION);
  }
  const datos = await respuesta.json().catch(() => null);
  if (!respuesta.ok || !datos?.token) {
    throw new Error(datos?.error ?? 'No se pudo iniciar sesión');
  }
  return datos.token;
}

/**
 * Llama a la API con el token y devuelve el JSON.
 * Lanza SesionExpiradaError (401) o ErrorDeApi con el mensaje del servidor.
 */
export async function pedirApi<T>(ruta: string, token: string, opciones: { metodo?: string; cuerpo?: unknown } = {}): Promise<T> {
  let respuesta: Response;
  try {
    respuesta = await fetch(`${servidor}/api${ruta}`, {
      method: opciones.metodo ?? 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(opciones.cuerpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: opciones.cuerpo !== undefined ? JSON.stringify(opciones.cuerpo) : undefined,
    });
  } catch {
    throw new ErrorDeApi(0, SIN_CONEXION);
  }
  if (respuesta.status === 401) throw new SesionExpiradaError('Tu sesión expiró. Vuelve a ingresar.');
  const datos = await respuesta.json().catch(() => null);
  if (!respuesta.ok) throw new ErrorDeApi(respuesta.status, datos?.error ?? `Error del servidor (${respuesta.status})`);
  return datos as T;
}

/** Fuente de imagen protegida: la app envía el token al pedir la foto del comprobante. */
export function imagenProtegida(ruta: string, token: string) {
  return { uri: `${servidor}${ruta}`, headers: { Authorization: `Bearer ${token}` } };
}
