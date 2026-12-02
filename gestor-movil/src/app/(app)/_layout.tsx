import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  Drawer, DrawerContentScrollView, DrawerItemList, useDrawerStatus, type DrawerContentComponentProps,
} from 'expo-router/drawer';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Boton, COLORES, FUENTES, T, type NombreIcono } from '@/components/ui';
import { ProveedorNegocio, useNegocio } from '@/lib/contexto-negocio';
import { useSesion } from '@/lib/contexto-sesion';
import { confirmar, NOMBRE_ROL, TEXTO_ESTADO_BOT } from '@/lib/formato';
import type { Permiso, Resumen } from '@/lib/tipos';

// Secciones del menú, en orden. `name` es la ruta dentro de src/app/(app)/
// `contador`: qué cantidad de /resumen se muestra como globo junto al nombre
// `permiso`: sin él, la sección no aparece en el menú (y el servidor igual rechaza sus datos)
const SECCIONES: { name: string; titulo: string; icono: NombreIcono; contador?: 'Pendiente' | 'Aprobado'; permiso?: Permiso }[] = [
  { name: 'index', titulo: 'Inicio', icono: 'home-outline' },
  { name: 'comprobantes', titulo: 'Comprobantes', icono: 'receipt-outline', contador: 'Pendiente', permiso: 'ver_pedidos' },
  { name: 'ventas', titulo: 'Ventas y entregas', icono: 'bag-check-outline', contador: 'Aprobado', permiso: 'ver_pedidos' },
  { name: 'clientes', titulo: 'Clientes', icono: 'people-outline', permiso: 'ver_clientes' },
  { name: 'posibles', titulo: 'Posibles compradores', icono: 'person-add-outline', permiso: 'ver_clientes' },
  { name: 'estadisticas', titulo: 'Estadísticas', icono: 'bar-chart-outline' },
  { name: 'productos', titulo: 'Productos', icono: 'pricetags-outline', permiso: 'ver_productos' },
  { name: 'usuarios', titulo: 'Usuarios', icono: 'id-card-outline', permiso: 'usuarios' },
  { name: 'ajustes', titulo: 'Ajustes', icono: 'settings-outline' },
];

// Contadores de los globos del menú (se actualizan al abrirlo)
type Contadores = Partial<Record<'Pendiente' | 'Aprobado', number>>;
const ContextoContadores = createContext<{ contadores: Contadores; setContadores: (c: Contadores) => void }>({
  contadores: {}, setContadores: () => {},
});

function ContenidoMenu(props: DrawerContentComponentProps) {
  const { api, cerrarSesion, usuario } = useSesion();
  const { setContadores } = useContext(ContextoContadores);
  const { config, acento } = useNegocio();
  const { top, bottom } = useSafeAreaInsets();
  const abierto = useDrawerStatus() === 'open';
  const [resumen, setResumen] = useState<Resumen | null>(null);

  // Los contadores se actualizan cada vez que se abre el menú
  const cargarResumen = useCallback(() => {
    api<Resumen>('/resumen')
      .then((r) => {
        setResumen(r);
        setContadores(r.porEstado);
      })
      .catch(() => {});
  }, [api, setContadores]);
  useEffect(() => {
    if (abierto) cargarResumen();
  }, [abierto, cargarResumen]);

  const salir = async () => {
    if (await confirmar('Cerrar sesión', '¿Quieres salir de la app en este teléfono?', 'Salir')) cerrarSesion();
  };
  const bot = resumen ? TEXTO_ESTADO_BOT[resumen.bot] : null;

  return (
    <View style={{ flex: 1 }}>
      <View style={[s.cabecera, { backgroundColor: acento, paddingTop: top + 24 }]}>
        <View style={s.logo}>
          <Ionicons name="storefront" size={28} color="#ffffff" />
        </View>
        <T variante="titulo" estilo={{ color: '#ffffff', fontSize: 20 }} lineas={2}>{config?.nombre_negocio ?? ' '}</T>
        <T estilo={{ color: '#ffffff', opacity: 0.85, fontSize: 13 }} lineas={1}>
          {usuario ? `${usuario.nombre} · ${NOMBRE_ROL[usuario.rol]}` : 'Pedidos por WhatsApp'}
        </T>
      </View>
      <DrawerContentScrollView {...props} contentContainerStyle={{ paddingTop: 10 }}>
        <DrawerItemList {...props} />
      </DrawerContentScrollView>
      <View style={[s.pie, { paddingBottom: bottom + 18 }]}>
        {bot ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <View style={[s.punto, { backgroundColor: bot.color }]} />
            <T variante="semi" estilo={{ color: bot.color, fontSize: 13, flex: 1 }} lineas={2}>{bot.textoCorto}</T>
          </View>
        ) : null}
        <TouchableOpacity style={s.salir} onPress={salir} accessibilityRole="button">
          <Ionicons name="log-out-outline" size={22} color={COLORES.rojo} />
          <T variante="fuerte" estilo={{ color: COLORES.rojo }}>Cerrar sesión</T>
        </TouchableOpacity>
      </View>
    </View>
  );
}

/** Nombre de la sección con un globo que muestra cuántas cosas esperan ahí. */
function EtiquetaConGlobo({ titulo, color, contador, colorGlobo }: {
  titulo: string; color: string; contador: keyof Contadores; colorGlobo: string;
}) {
  const cantidad = useContext(ContextoContadores).contadores[contador];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <T variante="semi" estilo={{ color, fontSize: 15, flex: 1 }}>{titulo}</T>
      {cantidad ? (
        <View style={[s.globo, { backgroundColor: colorGlobo }]} accessibilityLabel={`${cantidad} pendientes`}>
          <T variante="fuerte" estilo={{ color: '#ffffff', fontSize: 12 }}>{cantidad}</T>
        </View>
      ) : null}
    </View>
  );
}

function LayoutConMenu() {
  const { acento, acentoSuave } = useNegocio();
  const { puede } = useSesion();
  const [contadores, setContadores] = useState<Contadores>({});
  const valorContadores = useMemo(() => ({ contadores, setContadores }), [contadores]);
  return (
    <ContextoContadores.Provider value={valorContadores}>
    <Drawer
      drawerContent={(props) => <ContenidoMenu {...props} />}
      screenOptions={{
        headerShown: false, // cada pantalla dibuja su propio <Encabezado />
        drawerActiveTintColor: acento,
        drawerActiveBackgroundColor: acentoSuave,
        drawerInactiveTintColor: COLORES.textoMedio,
        drawerLabelStyle: { fontFamily: FUENTES.semi, fontSize: 15 },
        drawerItemStyle: { borderRadius: 12 },
        drawerStyle: { width: 300, borderTopRightRadius: 24, borderBottomRightRadius: 24, overflow: 'hidden' },
        sceneStyle: { backgroundColor: COLORES.fondo },
      }}>
      {SECCIONES.map(({ name, titulo, icono, contador, permiso }) => (
        <Drawer.Screen
          key={name}
          name={name}
          options={{
            title: titulo,
            drawerLabel: titulo,
            drawerIcon: ({ color, size }) => <Ionicons name={icono} size={size} color={color as string} />,
            drawerItemStyle: permiso && !puede(permiso) ? { display: 'none' } : { borderRadius: 12 },
            ...(contador
              ? { drawerLabel: ({ color }) => (
                  <EtiquetaConGlobo titulo={titulo} color={color as string} contador={contador}
                    colorGlobo={contador === 'Pendiente' ? acento : COLORES.verde} />
                ) }
              : {}),
          }}
        />
      ))}
    </Drawer>
    </ContextoContadores.Provider>
  );
}

/** Hasta saber quién es el usuario (y qué puede ver) no se muestra el menú. */
function EsperarUsuario() {
  const { usuario, errorUsuario, recargarUsuario, cerrarSesion } = useSesion();
  if (usuario) return <LayoutConMenu />;
  return (
    <View style={s.esperando}>
      {errorUsuario ? (
        <>
          <Ionicons name="cloud-offline-outline" size={40} color={COLORES.rojo} />
          <T variante="suave" estilo={{ textAlign: 'center' }}>{errorUsuario}</T>
          <Boton texto="Reintentar" tipo="secundario" icono="refresh" alPresionar={recargarUsuario} />
          <Boton texto="Cerrar sesión" tipo="peligro" alPresionar={() => cerrarSesion()} />
        </>
      ) : (
        <ActivityIndicator size="large" color={COLORES.textoSuave} />
      )}
    </View>
  );
}

export default function LayoutApp() {
  return (
    <ProveedorNegocio>
      <EsperarUsuario />
    </ProveedorNegocio>
  );
}

const s = StyleSheet.create({
  esperando: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24, backgroundColor: COLORES.fondo },
  cabecera: { paddingHorizontal: 20, paddingBottom: 22, gap: 6 },
  logo: { width: 52, height: 52, borderRadius: 16, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center', marginBottom: 6 },
  pie: { paddingHorizontal: 20, paddingTop: 14, gap: 12, borderTopWidth: 1, borderTopColor: COLORES.borde },
  punto: { width: 8, height: 8, borderRadius: 4 },
  salir: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  globo: { minWidth: 24, height: 24, paddingHorizontal: 7, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
});
