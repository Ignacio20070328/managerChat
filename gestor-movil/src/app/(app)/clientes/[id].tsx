import { useState } from 'react';
import { StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';

import { abrirWhatsApp, CalificacionCliente, COLOR_NIVEL, puedeAbrirChat } from '@/components/cliente';
import { Boton, COLORES, Encabezado, EstadoCarga, Pantalla, s as ui, T, Tarjeta } from '@/components/ui';
import { useDatos } from '@/hooks/use-datos';
import { SesionExpiradaError } from '@/lib/api';
import { useSesion } from '@/lib/contexto-sesion';
import { avisar, fechaHora, hace, NOMBRE_ESTADO, pesos, telefonoBonito } from '@/lib/formato';
import type { DetalleCliente } from '@/lib/tipos';

/** Ficha del cliente: calificación y sus motivos, nota del dueño, historial y botón para escribirle. */
export default function FichaCliente() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { datos: cliente, setDatos, error, cargando, refrescando, recargar } = useDatos<DetalleCliente>(`/clientes/${id}`);
  const { puede } = useSesion();

  return (
    <View style={{ flex: 1 }}>
      <Encabezado volver titulo={cliente?.nombre ?? 'Cliente'} subtitulo={cliente ? telefonoBonito(cliente.telefono) : undefined} />
      <Pantalla refrescando={refrescando} alRefrescar={recargar}>
        <EstadoCarga cargando={cargando} error={error} alReintentar={recargar}>
          {cliente ? (
            <>
              <Tarjeta estilo={{ gap: 10, borderColor: COLOR_NIVEL[cliente.calificacion.nivel].fondo, borderWidth: 2 }}>
                <T variante="etiqueta">Calificación</T>
                <CalificacionCliente calificacion={cliente.calificacion} tamano={24} />
                {cliente.calificacion.motivos.map((m) => (
                  <View key={m.texto} style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                    <Ionicons name={m.positivo ? 'checkmark-circle' : 'alert-circle'} size={18}
                      color={m.positivo ? COLORES.verde : COLORES.ambar} />
                    <T estilo={{ flex: 1 }}>{m.texto}</T>
                  </View>
                ))}
                <T variante="suave" estilo={{ fontSize: 12 }}>
                  {cliente.calificacion.nivel === 'nuevo'
                    ? 'Aún no tiene pedidos pagados ni problemas: la calificación aparece con su primer pedido.'
                    : 'Se calcula sola con su historial de pedidos. Es solo una referencia.'}
                </T>
              </Tarjeta>

              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Dato titulo="Compró" valor={pesos(cliente.total_comprado)} />
                <Dato titulo="Pedidos" valor={String(cliente.pedidos)} />
                <Dato titulo="Cliente desde" valor={new Date(cliente.fecha_registro).toLocaleDateString('es-CL', { month: 'short', year: 'numeric' })} />
              </View>

              {puedeAbrirChat(cliente.telefono) ? (
                <Boton texto="Escribirle por WhatsApp" icono="logo-whatsapp" tipo="exito" grande
                  alPresionar={() => abrirWhatsApp(cliente.telefono)} />
              ) : null}

              {puede('editar_clientes') ? <FormularioCliente key={cliente.id_cliente} cliente={cliente} alGuardar={setDatos} /> : null}

              <Tarjeta estilo={{ gap: 4 }}>
                <T variante="etiqueta" estilo={{ marginBottom: 6 }}>Últimos pedidos</T>
                {cliente.ultimos_pedidos.length === 0 ? (
                  <T variante="suave">
                    {cliente.fecha_ultimo_mensaje ? `Escribió ${hace(cliente.fecha_ultimo_mensaje)}, pero aún no hace pedidos.` : 'Sin pedidos.'}
                  </T>
                ) : cliente.ultimos_pedidos.map((p) => (
                  <TouchableOpacity key={p.id_pedido} style={s.pedido} accessibilityRole="button"
                    onPress={() => router.push({ pathname: '/comprobantes/[id]', params: { id: String(p.id_pedido) } })}>
                    <View style={{ flex: 1 }}>
                      <T variante="semi">#{p.id_pedido} · {NOMBRE_ESTADO[p.estado]}{p.estado === 'Cancelado' && p.cancelado_por === 'cliente' ? ' por el cliente' : ''}</T>
                      <T variante="suave">{fechaHora(p.fecha)}</T>
                    </View>
                    <T variante="cifra" estilo={{ fontSize: 15 }}>{pesos(p.total)}</T>
                    <Ionicons name="chevron-forward" size={18} color={COLORES.textoSuave} />
                  </TouchableOpacity>
                ))}
              </Tarjeta>
            </>
          ) : null}
        </EstadoCarga>
      </Pantalla>
    </View>
  );
}

function Dato({ titulo, valor }: { titulo: string; valor: string }) {
  return (
    <Tarjeta estilo={{ flex: 1, gap: 2, padding: 12 }}>
      <T variante="suave" estilo={{ fontSize: 12 }}>{titulo}</T>
      <T variante="cifra" estilo={{ fontSize: 15 }} lineas={1}>{valor}</T>
    </Tarjeta>
  );
}

/** Nombre y nota del dueño. El nombre llega del perfil de WhatsApp; si el dueño lo cambia, se respeta el suyo. */
function FormularioCliente({ cliente, alGuardar }: { cliente: DetalleCliente; alGuardar: (c: DetalleCliente) => void }) {
  const { api } = useSesion();
  const [nombre, setNombre] = useState(cliente.nombre);
  const [nota, setNota] = useState(cliente.nota ?? '');
  const [guardando, setGuardando] = useState(false);
  const cambio = nombre.trim() !== cliente.nombre || nota.trim() !== (cliente.nota ?? '');

  const guardar = async () => {
    setGuardando(true);
    try {
      const cuerpo = { ...(nombre.trim() !== cliente.nombre ? { nombre } : {}), nota };
      alGuardar(await api<DetalleCliente>(`/clientes/${cliente.id_cliente}`, { metodo: 'PUT', cuerpo }));
    } catch (e) {
      if (!(e instanceof SesionExpiradaError)) avisar('No se pudo guardar', e instanceof Error ? e.message : undefined);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Tarjeta estilo={{ gap: 10 }}>
      <T variante="etiqueta">Tus notas</T>
      <T variante="semi">Nombre</T>
      <TextInput style={ui.input} value={nombre} onChangeText={setNombre} maxLength={120}
        placeholder="Nombre del cliente" placeholderTextColor={COLORES.textoSuave} accessibilityLabel="Nombre del cliente" />
      <T variante="semi">Nota</T>
      <TextInput style={[ui.input, { minHeight: 90, textAlignVertical: 'top' }]} value={nota} onChangeText={setNota}
        multiline maxLength={500} placeholder="Ej: paga siempre a tiempo, prefiere retirar en la tarde"
        placeholderTextColor={COLORES.textoSuave} accessibilityLabel="Nota sobre el cliente" />
      <T variante="suave" estilo={{ fontSize: 12 }}>Solo la ves tú: el cliente no la recibe.</T>
      <Boton texto="Guardar" icono="save-outline" cargando={guardando} desactivado={!cambio || !nombre.trim()} alPresionar={guardar} />
    </Tarjeta>
  );
}

const s = StyleSheet.create({
  pedido: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 52, borderTopWidth: 1, borderTopColor: COLORES.borde, paddingVertical: 6 },
});
