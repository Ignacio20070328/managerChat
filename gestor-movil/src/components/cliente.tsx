import type { ReactNode } from 'react';
import { Linking, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { COLORES, Insignia, T, Tarjeta } from '@/components/ui';
import { avisar, telefonoBonito } from '@/lib/formato';
import type { Calificacion, Cliente, NivelCliente } from '@/lib/tipos';

const DORADO = '#b7791f';

export const COLOR_NIVEL: Record<NivelCliente, { color: string; fondo: string }> = {
  excelente: { color: COLORES.verde, fondo: COLORES.verdeFondo },
  bueno: { color: COLORES.verde, fondo: COLORES.verdeFondo },
  regular: { color: COLORES.ambar, fondo: COLORES.ambarFondo },
  riesgoso: { color: COLORES.rojo, fondo: COLORES.rojoFondo },
  nuevo: { color: COLORES.textoSuave, fondo: COLORES.superficie },
};

/** Cinco estrellas, con medias. */
export function Estrellas({ valor, tamano = 16 }: { valor: number; tamano?: number }) {
  return (
    <View style={{ flexDirection: 'row', gap: 1 }} accessibilityLabel={`${valor} de 5 estrellas`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Ionicons key={i} size={tamano} color={DORADO}
          name={valor >= i ? 'star' : valor >= i - 0.5 ? 'star-half' : 'star-outline'} />
      ))}
    </View>
  );
}

/** Estrellas + etiqueta («Buen cliente», «Con problemas»…). Sin historial: solo «Cliente nuevo». */
export function CalificacionCliente({ calificacion, tamano }: { calificacion: Calificacion; tamano?: number }) {
  const { color, fondo } = COLOR_NIVEL[calificacion.nivel];
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      {calificacion.estrellas != null ? <Estrellas valor={calificacion.estrellas} tamano={tamano} /> : null}
      <Insignia texto={calificacion.texto} color={color} fondo={fondo} />
    </View>
  );
}

/** WhatsApp no da el número de algunos clientes (LID): con esos no se puede abrir el chat. */
export const puedeAbrirChat = (telefono: string) => /^\d{8,15}$/.test(telefono);

/** Abre el chat con el cliente en WhatsApp; el dueño escribe el mensaje. */
export async function abrirWhatsApp(telefono: string) {
  if (!puedeAbrirChat(telefono)) {
    avisar('No se puede abrir el chat', 'WhatsApp no compartió el número de este cliente.');
    return;
  }
  try {
    await Linking.openURL(`https://wa.me/${telefono}`);
  } catch {
    avisar('No se pudo abrir WhatsApp', '¿Está instalado en este teléfono?');
  }
}

export function BotonWhatsApp({ telefono }: { telefono: string }) {
  if (!puedeAbrirChat(telefono)) return null;
  return (
    <TouchableOpacity onPress={() => abrirWhatsApp(telefono)} style={s.whatsapp} hitSlop={4}
      accessibilityRole="button" accessibilityLabel="Abrir chat de WhatsApp">
      <Ionicons name="logo-whatsapp" size={22} color={COLORES.verde} />
    </TouchableOpacity>
  );
}

/** Fila de un cliente: nombre, teléfono, calificación y un detalle según la lista. */
export function TarjetaCliente({ cliente, detalle, alPresionar }: {
  cliente: Cliente; detalle?: ReactNode; alPresionar: () => void;
}) {
  return (
    <Tarjeta estilo={{ padding: 0 }}>
      <View style={s.fila}>
        <TouchableOpacity onPress={alPresionar} style={s.contenido} accessibilityRole="button"
          accessibilityLabel={`Ver cliente ${cliente.nombre}`}>
          <T variante="fuerte" lineas={1}>{cliente.nombre}</T>
          <T variante="suave" lineas={1}>{telefonoBonito(cliente.telefono)}</T>
          <CalificacionCliente calificacion={cliente.calificacion} tamano={14} />
          {detalle ? <T variante="suave" estilo={{ color: COLORES.textoMedio }}>{detalle}</T> : null}
          {cliente.nota ? (
            <View style={{ flexDirection: 'row', gap: 6, alignItems: 'flex-start' }}>
              <Ionicons name="document-text-outline" size={14} color={COLORES.textoSuave} style={{ marginTop: 2 }} />
              <T variante="suave" estilo={{ flex: 1, fontStyle: 'italic' }} lineas={2}>{cliente.nota}</T>
            </View>
          ) : null}
        </TouchableOpacity>
        <BotonWhatsApp telefono={cliente.telefono} />
      </View>
    </Tarjeta>
  );
}

const s = StyleSheet.create({
  fila: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingRight: 8 },
  contenido: { flex: 1, padding: 14, gap: 5 },
  whatsapp: { width: 48, height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: COLORES.verdeFondo },
});
