import type { ReactNode } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';

import { TarjetaCliente } from '@/components/cliente';
import { COLORES, Encabezado, EstadoCarga, Pantalla, T, type NombreIcono } from '@/components/ui';
import { useDatos } from '@/hooks/use-datos';
import { hace, pesos } from '@/lib/formato';
import { useNegocio } from '@/lib/contexto-negocio';
import type { Cliente, PosiblesCompradores } from '@/lib/tipos';

const verCliente = (c: Cliente) => router.push({ pathname: '/clientes/[id]', params: { id: String(c.id_cliente) } });

/**
 * Personas a las que vale la pena escribirles: pidieron y no pagaron, preguntaron y no pidieron,
 * o compraron antes y no han vuelto. El botón de WhatsApp abre el chat; el mensaje lo escribe el dueño.
 */
export default function Posibles() {
  const { datos, error, cargando, refrescando, recargar } = useDatos<PosiblesCompradores>('/clientes/posibles');
  const total = datos ? datos.sinPagar.length + datos.sinPedido.length + datos.inactivos.length : 0;

  return (
    <View style={{ flex: 1 }}>
      <Encabezado titulo="Posibles compradores" subtitulo="Personas a las que podrías escribirles" />
      <Pantalla refrescando={refrescando} alRefrescar={recargar}>
        <EstadoCarga cargando={cargando} error={error} alReintentar={recargar} vacio={total === 0} iconoVacio="sparkles-outline"
          textoVacio="Por ahora no hay posibles compradores: nadie dejó un pedido sin pagar, preguntó sin pedir o dejó de comprar.">
          {datos ? (
            <>
              <Grupo icono="time-outline" titulo="Pidieron y no pagaron" clientes={datos.sinPagar}
                explicacion="Tienen un pedido esperando pago, o cancelaron el suyo antes de pagar. Un recordatorio amable puede cerrar la venta."
                detalle={(c) => (c.total_por_pagar != null
                  ? `Pedido de ${pesos(c.total_por_pagar)} esperando pago desde ${hace(c.ultimo_pedido)}`
                  : `Canceló su pedido ${hace(c.ultimo_pedido)}`)} />
              <Grupo icono="chatbubbles-outline" titulo="Escribieron y no pidieron" clientes={datos.sinPedido}
                explicacion={`Le escribieron al bot en los últimos ${datos.dias} días, pero nunca hicieron un pedido.`}
                detalle={(c) => `Escribió ${hace(c.fecha_ultimo_mensaje)}`} />
              <Grupo icono="refresh-outline" titulo="Compraron antes" clientes={datos.inactivos}
                explicacion={`Ya te compraron, pero no piden hace más de ${datos.diasInactivo} días.`}
                detalle={(c) => `${c.pagados === 1 ? '1 compra' : `${c.pagados} compras`} · ${pesos(c.total_comprado)} · última ${hace(c.ultima_compra)}`} />
            </>
          ) : null}
        </EstadoCarga>
      </Pantalla>
    </View>
  );
}

function Grupo({ icono, titulo, explicacion, clientes, detalle }: {
  icono: NombreIcono; titulo: string; explicacion: string; clientes: Cliente[]; detalle: (c: Cliente) => ReactNode;
}) {
  const { acento, acentoSuave } = useNegocio();
  if (clientes.length === 0) return null;
  return (
    <View style={{ gap: 10, marginBottom: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 }}>
        <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: acentoSuave, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name={icono} size={20} color={acento} />
        </View>
        <T variante="titulo" estilo={{ fontSize: 17, flex: 1 }}>{titulo}</T>
        <T variante="cifra" estilo={{ color: COLORES.textoSuave }}>{clientes.length}</T>
      </View>
      <T variante="suave">{explicacion}</T>
      {clientes.map((c) => (
        <TarjetaCliente key={c.id_cliente} cliente={c} detalle={detalle(c)} alPresionar={() => verCliente(c)} />
      ))}
    </View>
  );
}
