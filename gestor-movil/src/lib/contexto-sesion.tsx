import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { pedirApi, SesionExpiradaError, servidorActual, usarServidor } from './api';
import { borrarToken, guardarServidor, guardarToken, leerServidor, leerToken } from './sesion';
import type { Permiso, Usuario } from './tipos';

interface Sesion {
  token: string | null;
  cargando: boolean;
  /** Usuario de la sesión (null mientras se consulta /yo). */
  usuario: Usuario | null;
  /** Error al consultar el usuario (sin conexión, etc.) y cómo reintentar. */
  errorUsuario: string | null;
  recargarUsuario: () => void;
  /** ¿El rol del usuario permite esto? La app oculta lo que no puede usar (el servidor igual lo impide). */
  puede: (permiso: Permiso) => boolean;
  /** Aviso para la pantalla de login (por ejemplo, "tu sesión expiró"). */
  aviso: string | null;
  ingresar: (token: string) => Promise<void>;
  cerrarSesion: (aviso?: string) => Promise<void>;
  /** Llama a la API con la sesión actual; si el token expiró, cierra la sesión. */
  api: <T>(ruta: string, opciones?: { metodo?: string; cuerpo?: unknown }) => Promise<T>;
}

const ContextoSesion = createContext<Sesion | null>(null);

export function ProveedorSesion({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [cargando, setCargando] = useState(true);
  const [aviso, setAviso] = useState<string | null>(null);
  const [usuario, setUsuario] = useState<Usuario | null>(null);
  const [errorUsuario, setErrorUsuario] = useState<string | null>(null);
  const [intentoUsuario, setIntentoUsuario] = useState(0);
  const recargarUsuario = useCallback(() => {
    setErrorUsuario(null);
    setIntentoUsuario((n) => n + 1);
  }, []);

  // Al abrir la app, recupera el servidor y la sesión guardados (si existen)
  useEffect(() => {
    leerServidor()
      .then((guardado) => { if (guardado) usarServidor(guardado); })
      .catch(() => {})
      .then(leerToken)
      .then(setToken)
      .catch(() => setToken(null))
      .finally(() => setCargando(false));
  }, []);

  const cerrarSesion = useCallback(async (nuevoAviso?: string) => {
    await borrarToken().catch(() => {});
    setAviso(nuevoAviso ?? null);
    setToken(null);
    setUsuario(null);
  }, []);

  const ingresar = useCallback(async (nuevoToken: string) => {
    await guardarToken(nuevoToken);
    // El servidor con que se ingresó queda como el de esta app
    await guardarServidor(servidorActual()).catch(() => {});
    setAviso(null);
    setUsuario(null);
    setToken(nuevoToken);
  }, []);

  // Con cada sesión nueva se pregunta quién es el usuario y qué puede hacer
  useEffect(() => {
    if (!token) return;
    let vigente = true;
    pedirApi<Usuario>('/yo', token)
      .then((yo) => { if (vigente) setUsuario(yo); })
      .catch((error) => {
        if (!vigente) return;
        // Sesión vencida o cerrada (p. ej. le cambiaron el rol): a iniciar sesión. Sin conexión: se puede reintentar.
        if (error instanceof SesionExpiradaError) cerrarSesion(error.message);
        else setErrorUsuario(error instanceof Error ? error.message : 'No se pudo cargar tu usuario');
      });
    return () => { vigente = false; };
  }, [token, cerrarSesion, intentoUsuario]);

  const puede = useCallback((permiso: Permiso) => usuario?.permisos.includes(permiso) ?? false, [usuario]);

  const api = useCallback(
    async <T,>(ruta: string, opciones?: { metodo?: string; cuerpo?: unknown }) => {
      if (!token) throw new SesionExpiradaError('No hay sesión');
      try {
        return await pedirApi<T>(ruta, token, opciones);
      } catch (error) {
        if (error instanceof SesionExpiradaError) await cerrarSesion(error.message);
        throw error;
      }
    },
    [token, cerrarSesion]
  );

  const valor = useMemo(
    () => ({ token, cargando, aviso, usuario, errorUsuario, recargarUsuario, puede, ingresar, cerrarSesion, api }),
    [token, cargando, aviso, usuario, errorUsuario, recargarUsuario, puede, ingresar, cerrarSesion, api]
  );
  return <ContextoSesion.Provider value={valor}>{children}</ContextoSesion.Provider>;
}

export function useSesion() {
  const sesion = useContext(ContextoSesion);
  if (!sesion) throw new Error('useSesion debe usarse dentro de <ProveedorSesion>');
  return sesion;
}
