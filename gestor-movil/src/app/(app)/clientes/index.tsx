import { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';

import { TarjetaCliente } from '@/components/cliente';
import { COLORES, Encabezado, EstadoCarga, Pantalla, s as ui, T } from '@/components/ui';
import { useDatos } from '@/hooks/use-datos';
import { hace, pesos } from '@/lib/formato';
import type { Cliente, NivelCliente } from '@/lib/tipos';

type Filtro = 'todos' | 'buenos' | 'problemas' | 'nuevos';

const FILTROS: { clave: Filtro; titulo: string; niveles?: NivelCliente[] }[] = [
  { clave: 'todos', titulo: 'Todos' },
  { clave: 'buenos', titulo: 'Buenos clientes', niveles: ['excelente', 'bueno'] },
  { clave: 'problemas', titulo: 'Con problemas', niveles: ['regular', 'riesgoso'] },
  { clave: 'nuevos', titulo: 'Nuevos', niveles: ['nuevo'] },
];

/** Sin tildes ni mayúsculas, para buscar "jose" y encontrar "José". */
const normalizar = (texto: string) => texto.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

function detalle(c: Cliente) {
  if (c.pagados > 0) return `${c.pagados === 1 ? '1 compra' : `${c.pagados} compras`} · ${pesos(c.total_comprado)} · última ${hace(c.ultima_compra)}`;
  if (c.pedidos > 0) return `${c.pedidos === 1 ? '1 pedido' : `${c.pedidos} pedidos`}, ninguno pagado aún`;
  return `Escribió ${hace(c.fecha_ultimo_mensaje ?? c.fecha_registro)}, sin pedidos`;
}

/** Clientes con su calificación (calculada por el historial) y la nota del dueño. */
export default function Clientes() {
  const { datos, error, cargando, refrescando, recargar } = useDatos<Cliente[]>('/clientes');
  const [busqueda, setBusqueda] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todos');

  const visibles = useMemo(() => {
    const niveles = FILTROS.find((f) => f.clave === filtro)?.niveles;
    const texto = normalizar(busqueda.trim());
    const digitos = busqueda.replace(/\D/g, '');
    return (datos ?? []).filter((c) =>
      (!niveles || niveles.includes(c.calificacion.nivel))
      && (!texto || normalizar(c.nombre).includes(texto) || (digitos.length > 0 && c.telefono.includes(digitos)))
    );
  }, [datos, busqueda, filtro]);

  return (
    <View style={{ flex: 1 }}>
      <Encabezado titulo="Clientes" subtitulo={datos ? `${datos.length} en total` : undefined} />
      <View style={s.barra}>
        <View style={s.buscador}>
          <Ionicons name="search" size={18} color={COLORES.textoSuave} />
          <TextInput style={[ui.input, s.inputBusqueda]} value={busqueda} onChangeText={setBusqueda}
            placeholder="Buscar por nombre o teléfono" placeholderTextColor={COLORES.textoSuave}
            autoCorrect={false} accessibilityLabel="Buscar cliente" />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingHorizontal: 16 }}>
          {FILTROS.map((f) => {
            const activo = filtro === f.clave;
            return (
              <TouchableOpacity key={f.clave} onPress={() => setFiltro(f.clave)} accessibilityRole="tab"
                accessibilityState={{ selected: activo }} style={[s.filtro, activo && s.filtroActivo]}>
                <T variante="semi" estilo={{ fontSize: 13, color: activo ? '#ffffff' : COLORES.textoMedio }}>{f.titulo}</T>
              </TouchableOpacity>
            );
          })}
        </ScrollView>
      </View>
      <Pantalla refrescando={refrescando} alRefrescar={recargar}>
        <EstadoCarga cargando={cargando} error={error} alReintentar={recargar} iconoVacio="people-outline"
          vacio={visibles.length === 0}
          textoVacio={datos?.length ? 'Ningún cliente coincide con la búsqueda.' : 'Aún no hay clientes. Aparecen cuando alguien escribe al bot o hace un pedido.'}>
          {visibles.map((c) => (
            <TarjetaCliente key={c.id_cliente} cliente={c} detalle={detalle(c)}
              alPresionar={() => router.push({ pathname: '/clientes/[id]', params: { id: String(c.id_cliente) } })} />
          ))}
        </EstadoCarga>
      </Pantalla>
    </View>
  );
}

const s = StyleSheet.create({
  barra: { backgroundColor: '#ffffff', paddingBottom: 12, gap: 10, borderBottomWidth: 1, borderBottomColor: COLORES.borde },
  buscador: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 16, paddingLeft: 12, borderRadius: 12, borderWidth: 1, borderColor: '#d9cfd3', backgroundColor: '#ffffff' },
  inputBusqueda: { flex: 1, borderWidth: 0, paddingLeft: 0, backgroundColor: 'transparent' },
  filtro: { minHeight: 36, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1, borderColor: COLORES.bordeFuerte, justifyContent: 'center' },
  filtroActivo: { backgroundColor: COLORES.texto, borderColor: COLORES.texto },
});
