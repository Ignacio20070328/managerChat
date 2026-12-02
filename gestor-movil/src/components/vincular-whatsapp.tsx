import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Image, StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';

import { Boton, COLORES, s as ui, T, Tarjeta } from '@/components/ui';
import { SesionExpiradaError } from '@/lib/api';
import { useNegocio } from '@/lib/contexto-negocio';
import { useSesion } from '@/lib/contexto-sesion';
import { avisar, confirmar, telefonoBonito, TEXTO_ESTADO_BOT } from '@/lib/formato';
import type { VinculacionWhatsApp } from '@/lib/tipos';

const SEGUNDOS_ENTRE_CONSULTAS = 3;

/** Igual que bot/whatsapp.numeroParaVincular: un celular chileno sin el 56 se completa. */
function numeroParaVincular(texto: string) {
  const digitos = texto.replace(/\D/g, '').replace(/^00/, '');
  return /^9\d{8}$/.test(digitos) ? `56${digitos}` : digitos;
}

/** "ABCD1234" → "ABCD-1234", como lo muestra WhatsApp. */
const codigoBonito = (codigo: string) => (codigo.length === 8 ? `${codigo.slice(0, 4)}-${codigo.slice(4)}` : codigo);

function minutosRestantes(vence: string | null) {
  if (!vence) return null;
  const minutos = Math.ceil((new Date(vence).getTime() - Date.now()) / 60_000);
  return Math.max(0, minutos);
}

/**
 * Vincular el WhatsApp del negocio desde la app: con un código (sirve en este mismo teléfono) o con el QR
 * (desde otro teléfono). También reconectar si se cae y desvincular el número.
 */
export function VincularWhatsApp() {
  const { api } = useSesion();
  const [datos, setDatos] = useState<VinculacionWhatsApp | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const consultar = useCallback(async () => {
    try {
      setDatos(await api<VinculacionWhatsApp>('/whatsapp'));
      setError(null);
    } catch (e) {
      if (!(e instanceof SesionExpiradaError)) setError(e instanceof Error ? e.message : 'No se pudo consultar WhatsApp');
    }
  }, [api]);

  // Al abrir Ajustes; y mientras se está vinculando, cada pocos segundos (el QR cambia y hay que saber cuándo conecta)
  useFocusEffect(useCallback(() => { consultar(); }, [consultar]));
  const vinculando = datos?.estado === 'iniciando' || datos?.estado === 'esperando_qr';
  useEffect(() => {
    if (!vinculando) return;
    const intervalo = setInterval(consultar, SEGUNDOS_ENTRE_CONSULTAS * 1000);
    return () => clearInterval(intervalo);
  }, [vinculando, consultar]);

  const accion = async (ruta: string, cuerpo?: unknown) => {
    setOcupado(true);
    try {
      setDatos(await api<VinculacionWhatsApp>(ruta, { metodo: 'POST', cuerpo }));
      return true;
    } catch (e) {
      if (!(e instanceof SesionExpiradaError)) avisar('WhatsApp', e instanceof Error ? e.message : undefined);
      return false;
    } finally {
      setOcupado(false);
    }
  };

  const desvincular = async () => {
    const ok = await confirmar('Desvincular WhatsApp',
      'El bot dejará de recibir y responder mensajes en este número hasta que lo vuelvas a vincular. ¿Continuar?', 'Desvincular');
    if (ok) accion('/whatsapp/desvincular');
  };

  const estado = datos?.estado;
  const info = estado ? TEXTO_ESTADO_BOT[estado] : null;

  return (
    <Tarjeta estilo={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Ionicons name="logo-whatsapp" size={28} color={info?.color ?? COLORES.textoSuave} />
        <View style={{ flex: 1 }}>
          <T variante="fuerte">WhatsApp del negocio</T>
          <T estilo={{ fontSize: 14, color: info?.color ?? COLORES.textoSuave }}>
            {error ?? (estado === 'conectado' && datos?.numero ? `Conectado: ${telefonoBonito(datos.numero)}` : info?.texto ?? 'Consultando…')}
          </T>
        </View>
      </View>

      {estado === 'conectado' ? (
        <Boton texto="Desvincular este número" tipo="peligro" icono="unlink-outline" cargando={ocupado} alPresionar={desvincular} />
      ) : null}

      {estado === 'iniciando' ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <ActivityIndicator color={COLORES.textoSuave} />
          <T variante="suave" estilo={{ flex: 1 }}>Abriendo WhatsApp en el servidor… puede tardar hasta un minuto.</T>
        </View>
      ) : null}

      {estado === 'esperando_qr' && datos ? <Vincular datos={datos} ocupado={ocupado} pedirCodigo={(telefono) => accion('/whatsapp/codigo', { telefono })} /> : null}

      {estado === 'sin_vincular' || estado === 'desconectado' || estado === 'error_autenticacion' ? (
        <>
          <T variante="suave">
            {estado === 'sin_vincular'
              ? 'Vincula el WhatsApp del negocio para que el bot reciba pedidos y comprobantes. Usa un número dedicado al negocio: el bot atiende todos los chats de ese número.'
              : 'La conexión con WhatsApp se cortó. Al reconectar, si la sesión sigue guardada no hace falta volver a vincular.'}
          </T>
          <Boton texto={estado === 'sin_vincular' ? 'Vincular WhatsApp' : 'Reconectar'} icono="logo-whatsapp"
            cargando={ocupado} alPresionar={() => accion('/whatsapp/conectar')} />
        </>
      ) : null}

      {estado === 'desactivado' ? (
        <T variante="suave">
          Está apagado en el servidor (BOT_DESACTIVADO=1 en el archivo .env). Quita esa línea y reinicia el servicio para poder vincularlo desde aquí.
        </T>
      ) : null}
    </Tarjeta>
  );
}

function Vincular({ datos, ocupado, pedirCodigo }: {
  datos: VinculacionWhatsApp; ocupado: boolean; pedirCodigo: (telefono: string) => Promise<boolean>;
}) {
  const { acento } = useNegocio();
  const [modo, setModo] = useState<'codigo' | 'qr'>('codigo');
  const [telefono, setTelefono] = useState('');
  const minutos = minutosRestantes(datos.vence);
  const numero = numeroParaVincular(telefono);
  const numeroValido = /^\d{10,15}$/.test(numero);

  return (
    <View style={{ gap: 12 }}>
      <View style={s.selector} accessibilityRole="tablist">
        {([['codigo', 'Con código', 'En este teléfono'], ['qr', 'Con QR', 'Desde otro teléfono']] as const).map(([clave, titulo, sub]) => {
          const activo = modo === clave;
          return (
            <TouchableOpacity key={clave} onPress={() => setModo(clave)} accessibilityRole="tab" accessibilityState={{ selected: activo }}
              style={[s.opcion, activo && { backgroundColor: '#ffffff', borderColor: acento }]}>
              <T variante="fuerte" estilo={{ fontSize: 14, color: activo ? acento : COLORES.textoMedio }}>{titulo}</T>
              <T variante="suave" estilo={{ fontSize: 12 }}>{sub}</T>
            </TouchableOpacity>
          );
        })}
      </View>

      {modo === 'codigo' ? (
        datos.codigo ? (
          <View style={{ gap: 10 }}>
            <View style={s.codigo}>
              <T variante="titulo" estilo={{ fontSize: 34, letterSpacing: 4 }} >{codigoBonito(datos.codigo)}</T>
            </View>
            <Pasos pasos={['Abre WhatsApp en el teléfono del negocio', 'Menú ⋮ → Dispositivos vinculados → Vincular un dispositivo',
              'Toca «Vincular con el número de teléfono»', 'Escribe este código']} />
          </View>
        ) : (
          <View style={{ gap: 8 }}>
            <T variante="semi">Número del WhatsApp del negocio</T>
            <TextInput style={ui.input} value={telefono} onChangeText={setTelefono} keyboardType="phone-pad"
              placeholder="Ej: 9 1234 5678" placeholderTextColor={COLORES.textoSuave} accessibilityLabel="Número del WhatsApp del negocio" />
            <T variante="suave" estilo={{ fontSize: 12, color: numeroValido ? COLORES.verde : COLORES.textoSuave }}>
              {numeroValido
                ? `Se pedirá el código para ${telefonoBonito(numero)}. Debe ser el mismo número de la cuenta donde lo escribas.`
                : 'Un celular chileno se escribe tal cual (9 1234 5678); de otro país, con su código (ej. 54…).'}
            </T>
            <Boton texto="Pedir código" icono="key-outline" cargando={ocupado} desactivado={!numeroValido}
              alPresionar={() => pedirCodigo(numero)} />
          </View>
        )
      ) : datos.qr ? (
        <View style={{ gap: 10, alignItems: 'center' }}>
          <Image source={{ uri: datos.qr }} style={s.qr} accessibilityLabel="Código QR para vincular WhatsApp" />
          <Pasos pasos={['En OTRO teléfono, abre el WhatsApp del negocio', 'Menú ⋮ → Dispositivos vinculados → Vincular un dispositivo',
            'Escanea este QR (se actualiza solo)']} />
        </View>
      ) : (
        <ActivityIndicator color={acento} />
      )}

      {minutos != null ? (
        <T variante="suave" estilo={{ fontSize: 12, textAlign: 'center' }}>
          {minutos > 0 ? `Tienes ${minutos} min para vincular.` : 'Se acabó el tiempo.'} Si se acaba, vuelve a tocar «Vincular WhatsApp».
        </T>
      ) : null}
    </View>
  );
}

function Pasos({ pasos }: { pasos: string[] }) {
  return (
    <View style={{ gap: 6, alignSelf: 'stretch' }}>
      {pasos.map((paso, i) => (
        <View key={paso} style={{ flexDirection: 'row', gap: 8 }}>
          <T variante="fuerte" estilo={{ width: 18 }}>{i + 1}.</T>
          <T estilo={{ flex: 1 }}>{paso}</T>
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  selector: { flexDirection: 'row', gap: 8 },
  opcion: { flex: 1, padding: 10, borderRadius: 12, borderWidth: 1.5, borderColor: COLORES.bordeFuerte, backgroundColor: COLORES.superficie, gap: 2 },
  codigo: { alignItems: 'center', paddingVertical: 16, borderRadius: 14, backgroundColor: COLORES.superficie, borderWidth: 1, borderColor: COLORES.borde },
  qr: { width: 240, height: 240, borderRadius: 8, backgroundColor: '#ffffff' },
});
