import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, Switch, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Boton, COLORES, Encabezado, EstadoCarga, Insignia, Pantalla, s as ui, T, Tarjeta } from '@/components/ui';
import { useDatos } from '@/hooks/use-datos';
import { SesionExpiradaError } from '@/lib/api';
import { useNegocio } from '@/lib/contexto-negocio';
import { useSesion } from '@/lib/contexto-sesion';
import { avisar, DESCRIPCION_ROL, hace, NOMBRE_ROL } from '@/lib/formato';
import type { Rol, Usuario } from '@/lib/tipos';

const ROLES: Rol[] = ['dueno', 'encargado', 'ayudante'];
const LARGO_MINIMO_PASSWORD = 10;

const COLOR_ROL: Record<Rol, { color: string; fondo: string }> = {
  dueno: { color: COLORES.texto, fondo: '#efe8ea' },
  encargado: { color: COLORES.verde, fondo: COLORES.verdeFondo },
  ayudante: { color: COLORES.ambar, fondo: COLORES.ambarFondo },
};

/** Las personas que usan la app y qué puede hacer cada una (solo el dueño). */
export default function Usuarios() {
  const { usuario: yo } = useSesion();
  const { acento } = useNegocio();
  const { bottom } = useSafeAreaInsets();
  const { datos, error, cargando, refrescando, recargar, actualizar } = useDatos<{ usuarios: Usuario[] }>('/usuarios');
  const [editando, setEditando] = useState<Usuario | 'nuevo' | null>(null);

  const lista = datos?.usuarios ?? [];
  const activos = lista.filter((u) => u.activo).length;

  return (
    <View style={{ flex: 1 }}>
      <Encabezado titulo="Usuarios" subtitulo={datos ? `${activos} con acceso` : undefined} />
      <Pantalla refrescando={refrescando} alRefrescar={recargar} espacioInferior={bottom + 100}>
        <T variante="suave">
          Cada persona entra a la app con su usuario y su contraseña. Lo que puede hacer depende de su rol, y queda
          registrado quién aprobó, rechazó, entregó o canceló cada pedido.
        </T>
        <EstadoCarga cargando={cargando} error={error} alReintentar={recargar}>
          {lista.map((u) => (
            <TouchableOpacity key={u.id_usuario} onPress={() => setEditando(u)} accessibilityRole="button"
              accessibilityLabel={`Editar a ${u.nombre}`}>
              <Tarjeta estilo={[s.fila, !u.activo && { opacity: 0.55 }]}>
                <View style={[s.avatar, { backgroundColor: COLOR_ROL[u.rol].fondo }]}>
                  <T variante="titulo" estilo={{ fontSize: 17, color: COLOR_ROL[u.rol].color }}>{u.nombre.charAt(0).toUpperCase()}</T>
                </View>
                <View style={{ flex: 1, gap: 3 }}>
                  <T variante="fuerte" lineas={1}>{u.nombre}{u.id_usuario === yo?.id_usuario ? ' (tú)' : ''}</T>
                  <T variante="suave" lineas={1}>Usuario: {u.usuario}</T>
                  <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    <Insignia texto={NOMBRE_ROL[u.rol]} {...COLOR_ROL[u.rol]} />
                    {!u.activo ? <Insignia texto="Sin acceso" color={COLORES.rojo} fondo={COLORES.rojoFondo} /> : null}
                    <T variante="suave" estilo={{ fontSize: 12 }}>
                      {u.ultimo_acceso ? `Entró ${hace(u.ultimo_acceso)}` : 'Aún no entra'}
                    </T>
                  </View>
                </View>
                <Ionicons name="chevron-forward" size={18} color={COLORES.textoSuave} />
              </Tarjeta>
            </TouchableOpacity>
          ))}
        </EstadoCarga>
      </Pantalla>

      <TouchableOpacity style={[s.flotante, { backgroundColor: acento, bottom: bottom + 20, shadowColor: acento }]}
        onPress={() => setEditando('nuevo')} accessibilityRole="button" accessibilityLabel="Agregar usuario">
        <Ionicons name="person-add" size={20} color="#ffffff" />
        <T variante="fuerte" estilo={{ color: '#ffffff', fontSize: 16 }}>Agregar usuario</T>
      </TouchableOpacity>

      {editando ? (
        <FormularioUsuario usuario={editando === 'nuevo' ? undefined : editando} esYo={editando !== 'nuevo' && editando.id_usuario === yo?.id_usuario}
          alGuardar={() => { setEditando(null); actualizar(); }} alCerrar={() => setEditando(null)} />
      ) : null}
    </View>
  );
}

function FormularioUsuario({ usuario, esYo, alGuardar, alCerrar }: {
  usuario?: Usuario; esYo: boolean; alGuardar: () => void; alCerrar: () => void;
}) {
  const { api } = useSesion();
  const { acento, acentoSuave } = useNegocio();
  const [nombre, setNombre] = useState(usuario?.nombre ?? '');
  const [nombreUsuario, setNombreUsuario] = useState(usuario?.usuario ?? '');
  const [rol, setRol] = useState<Rol>(usuario?.rol ?? 'ayudante');
  const [activo, setActivo] = useState(usuario?.activo ?? true);
  const [password, setPassword] = useState('');
  const [verPassword, setVerPassword] = useState(false);
  const [guardando, setGuardando] = useState(false);

  const nuevo = !usuario;
  const passwordValida = nuevo ? password.length >= LARGO_MINIMO_PASSWORD : password.length === 0 || password.length >= LARGO_MINIMO_PASSWORD;
  const valido = nombre.trim().length >= 2 && (!nuevo || nombreUsuario.trim().length >= 3) && passwordValida;

  const guardar = async () => {
    setGuardando(true);
    try {
      if (nuevo) {
        await api('/usuarios', { metodo: 'POST', cuerpo: { nombre: nombre.trim(), usuario: nombreUsuario.trim().toLowerCase(), rol, password } });
        avisar('Usuario creado', `Pásale a ${nombre.trim()} su usuario «${nombreUsuario.trim().toLowerCase()}» y la contraseña por un medio privado.`);
      } else {
        const cuerpo: Record<string, unknown> = {};
        if (nombre.trim() !== usuario.nombre) cuerpo.nombre = nombre.trim();
        if (!esYo && rol !== usuario.rol) cuerpo.rol = rol;
        if (!esYo && activo !== usuario.activo) cuerpo.activo = activo;
        if (password) cuerpo.password = password;
        if (Object.keys(cuerpo).length === 0) { alCerrar(); return; }
        await api(`/usuarios/${usuario.id_usuario}`, { metodo: 'PUT', cuerpo });
      }
      alGuardar();
    } catch (e) {
      if (!(e instanceof SesionExpiradaError)) avisar('No se pudo guardar', e instanceof Error ? e.message : undefined);
    } finally {
      setGuardando(false);
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={alCerrar}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.fondoHoja}>
        <ScrollView style={s.hoja} contentContainerStyle={{ gap: 14, paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
          <View style={s.asa} />
          <T variante="titulo">{nuevo ? 'Nuevo usuario' : `Editar a ${usuario.nombre}`}</T>

          <View style={{ gap: 6 }}>
            <T variante="semi">Nombre</T>
            <TextInput style={ui.input} value={nombre} onChangeText={setNombre} maxLength={80}
              placeholder="Ej: Luis Pérez" placeholderTextColor={COLORES.textoSuave} accessibilityLabel="Nombre" />
          </View>

          <View style={{ gap: 6 }}>
            <T variante="semi">Usuario {nuevo ? <T variante="suave">(con el que entra a la app)</T> : null}</T>
            {nuevo ? (
              <TextInput style={ui.input} value={nombreUsuario} onChangeText={(t) => setNombreUsuario(t.replace(/\s/g, '').toLowerCase())}
                maxLength={40} autoCapitalize="none" autoCorrect={false} placeholder="Ej: luis" placeholderTextColor={COLORES.textoSuave}
                accessibilityLabel="Nombre de usuario" />
            ) : (
              <T variante="fuerte">{usuario.usuario}</T>
            )}
          </View>

          <View style={{ gap: 8 }}>
            <T variante="semi">Rol</T>
            {esYo ? <T variante="suave" estilo={{ fontSize: 12 }}>No puedes cambiar tu propio rol.</T> : null}
            {ROLES.map((r) => {
              const elegido = rol === r;
              return (
                <TouchableOpacity key={r} onPress={() => setRol(r)} disabled={esYo} accessibilityRole="radio"
                  accessibilityState={{ selected: elegido, disabled: esYo }}
                  style={[s.opcionRol, elegido && { borderColor: acento, backgroundColor: acentoSuave }, esYo && !elegido && { opacity: 0.4 }]}>
                  <Ionicons name={elegido ? 'radio-button-on' : 'radio-button-off'} size={20} color={elegido ? acento : COLORES.textoSuave} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <T variante="fuerte">{NOMBRE_ROL[r]}</T>
                    <T variante="suave" estilo={{ fontSize: 12 }}>{DESCRIPCION_ROL[r]}</T>
                  </View>
                </TouchableOpacity>
              );
            })}
          </View>

          <View style={{ gap: 6 }}>
            <T variante="semi">{nuevo ? 'Contraseña' : 'Nueva contraseña'} {!nuevo ? <T variante="suave">(vacío: no cambia)</T> : null}</T>
            <View style={s.campo}>
              <TextInput style={[ui.input, { flex: 1, borderWidth: 0, backgroundColor: 'transparent' }]} value={password}
                onChangeText={setPassword} secureTextEntry={!verPassword} autoCapitalize="none" autoCorrect={false}
                placeholder={`Mínimo ${LARGO_MINIMO_PASSWORD} caracteres`} placeholderTextColor={COLORES.textoSuave}
                accessibilityLabel="Contraseña" />
              <TouchableOpacity onPress={() => setVerPassword((v) => !v)} style={s.ojo} accessibilityRole="button"
                accessibilityLabel={verPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}>
                <Ionicons name={verPassword ? 'eye-off-outline' : 'eye-outline'} size={22} color={COLORES.textoSuave} />
              </TouchableOpacity>
            </View>
            {password.length > 0 && password.length < LARGO_MINIMO_PASSWORD ? (
              <T variante="suave" estilo={{ color: COLORES.rojo, fontSize: 12 }}>Faltan {LARGO_MINIMO_PASSWORD - password.length} caracteres.</T>
            ) : null}
            {!nuevo && password ? <T variante="suave" estilo={{ fontSize: 12 }}>Al cambiarla se cierra su sesión en todos sus teléfonos.</T> : null}
          </View>

          {!nuevo ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 44 }}>
              <View style={{ flex: 1 }}>
                <T>Tiene acceso a la app</T>
                <T variante="suave" estilo={{ fontSize: 12 }}>
                  {esYo ? 'No puedes quitarte el acceso a ti mismo.' : 'Si lo apagas, se cierra su sesión y ya no puede entrar.'}
                </T>
              </View>
              <Switch value={activo} onValueChange={setActivo} disabled={esYo}
                trackColor={{ true: COLORES.verde, false: '#c9bfc3' }} thumbColor="#ffffff" accessibilityLabel="Tiene acceso" />
            </View>
          ) : null}

          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Boton texto="Cancelar" tipo="secundario" alPresionar={alCerrar} estilo={{ flex: 1 }} desactivado={guardando} grande />
            <Boton texto={nuevo ? 'Crear' : 'Guardar'} icono="checkmark" alPresionar={guardar} estilo={{ flex: 1 }}
              desactivado={!valido} cargando={guardando} grande />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  fila: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12 },
  avatar: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  flotante: { position: 'absolute', right: 18, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 22, minHeight: 56, borderRadius: 18, shadowOpacity: 0.3, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  fondoHoja: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  hoja: { flexGrow: 0, maxHeight: '92%', backgroundColor: '#ffffff', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, maxWidth: 640, width: '100%', alignSelf: 'center' },
  asa: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: COLORES.bordeFuerte, marginBottom: 4 },
  opcionRol: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 12, borderWidth: 1.5, borderColor: COLORES.bordeFuerte },
  campo: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ffffff', borderRadius: 12, borderWidth: 1, borderColor: '#d9cfd3' },
  ojo: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
});
