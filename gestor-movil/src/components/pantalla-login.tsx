import { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, StyleSheet, TextInput, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { COLORES, FUENTES, s as ui, T } from '@/components/ui';
import { login, normalizarServidor, servidorActual, servidorParaMostrar, usarServidor } from '@/lib/api';
import { guardarUltimoUsuario, leerUltimoUsuario } from '@/lib/sesion';

// Antes de iniciar sesión todavía no se conoce el color elegido por el negocio
const COLOR = '#a3133f';

export function PantallaLogin({ alIngresar, aviso }: { alIngresar: (token: string) => void; aviso?: string | null }) {
  const [usuario, setUsuario] = useState('');
  const [password, setPassword] = useState('');
  // El último usuario que entró en este teléfono (así solo se escribe la contraseña)
  useEffect(() => {
    leerUltimoUsuario().then((u) => { if (u) setUsuario((actual) => actual || u); }).catch(() => {});
  }, []);
  // Dirección del servidor: se muestra sin lo que se completa solo (protocolo y puerto por defecto)
  const [servidor, setServidor] = useState(servidorParaMostrar(servidorActual()));
  const [verServidor, setVerServidor] = useState(!servidorActual());
  const [visible, setVisible] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ingresar = async () => {
    if (!password || cargando) return;
    const direccion = normalizarServidor(servidor);
    if (!direccion) {
      setVerServidor(true);
      setError('Escribe la dirección del servidor, por ejemplo tunegocio.duckdns.org');
      return;
    }
    usarServidor(direccion);
    setCargando(true);
    setError(null);
    try {
      const token = await login(usuario, password);
      if (usuario.trim()) await guardarUltimoUsuario(usuario.trim().toLowerCase()).catch(() => {});
      setPassword('');
      alIngresar(token);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo iniciar sesión');
    } finally {
      setCargando(false);
    }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.contenedor}>
      <View style={s.caja}>
        <View style={s.logo}>
          <Ionicons name="storefront" size={34} color="#ffffff" />
        </View>
        <T variante="titulo" estilo={{ fontSize: 26, textAlign: 'center' }}>Gestor de pedidos</T>
        <T variante="suave" estilo={{ textAlign: 'center', fontSize: 15, marginBottom: 12 }}>
          Pedidos y pagos de tu negocio por WhatsApp
        </T>

        {aviso ? (
          <View style={s.aviso}>
            <Ionicons name="time-outline" size={18} color={COLORES.ambar} />
            <T variante="semi" estilo={{ color: COLORES.ambar, flex: 1 }}>{aviso}</T>
          </View>
        ) : null}

        <T variante="semi">Usuario</T>
        <TextInput
          style={ui.input}
          value={usuario}
          onChangeText={setUsuario}
          placeholder="Ej: luis (el dueño: dueno)"
          placeholderTextColor={COLORES.textoSuave}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="username"
          editable={!cargando}
          accessibilityLabel="Usuario"
        />

        <T variante="semi">Contraseña</T>
        <View style={s.campo}>
          <TextInput
            style={[ui.input, { flex: 1, borderWidth: 0, backgroundColor: 'transparent' }]}
            value={password}
            onChangeText={setPassword}
            placeholder="Tu contraseña"
            placeholderTextColor={COLORES.textoSuave}
            secureTextEntry={!visible}
            autoCapitalize="none"
            autoCorrect={false}
            onSubmitEditing={ingresar}
            returnKeyType="go"
            editable={!cargando}
            accessibilityLabel="Contraseña"
          />
          <TouchableOpacity onPress={() => setVisible((v) => !v)} style={s.ojo} accessibilityRole="button"
            accessibilityLabel={visible ? 'Ocultar contraseña' : 'Mostrar contraseña'}>
            <Ionicons name={visible ? 'eye-off-outline' : 'eye-outline'} size={22} color={COLORES.textoSuave} />
          </TouchableOpacity>
        </View>

        {verServidor ? (
          <>
            <T variante="semi">Servidor</T>
            <TextInput
              style={ui.input}
              value={servidor}
              onChangeText={setServidor}
              placeholder="Ej: tunegocio.duckdns.org"
              placeholderTextColor={COLORES.textoSuave}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              editable={!cargando}
              accessibilityLabel="Dirección del servidor"
            />
            <T variante="suave" estilo={{ fontSize: 12 }}>
              La dirección de tu servidor, por ejemplo tunegocio.duckdns.org. La app se conecta siempre con HTTPS.
            </T>
          </>
        ) : (
          <TouchableOpacity onPress={() => setVerServidor(true)} accessibilityRole="button" style={{ paddingVertical: 4 }}>
            <T variante="suave" estilo={{ fontSize: 13, textDecorationLine: 'underline' }}>Servidor: {servidor} · cambiar</T>
          </TouchableOpacity>
        )}

        {error ? (
          <View style={{ flexDirection: 'row', gap: 6, alignItems: 'flex-start' }}>
            <Ionicons name="alert-circle" size={18} color={COLORES.rojo} />
            <T estilo={{ color: COLORES.rojo, flex: 1, fontSize: 14 }}>{error}</T>
          </View>
        ) : null}

        <TouchableOpacity style={[s.boton, (!password || cargando) && { opacity: 0.5 }]} onPress={ingresar}
          disabled={!password || cargando} accessibilityRole="button" accessibilityLabel="Ingresar">
          {cargando ? <ActivityIndicator color="#ffffff" /> : (
            <T estilo={{ color: '#ffffff', fontFamily: FUENTES.negrita, fontSize: 16 }}>Ingresar</T>
          )}
        </TouchableOpacity>
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  contenedor: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: COLORES.fondo },
  caja: { width: '100%', maxWidth: 380, alignSelf: 'center', gap: 10 },
  logo: { alignSelf: 'center', width: 72, height: 72, borderRadius: 22, backgroundColor: COLOR, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  aviso: { flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: COLORES.ambarFondo, padding: 12, borderRadius: 12 },
  campo: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#ffffff', borderRadius: 12, borderWidth: 1, borderColor: '#d9cfd3' },
  ojo: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  boton: { backgroundColor: COLOR, minHeight: 54, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
});
