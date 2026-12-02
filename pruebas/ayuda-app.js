// Ayuda para probar la API: levanta crearApp() con usuarios falsos de cada rol (sin base de datos).
// No es un archivo de pruebas (no termina en .test.js).
const { crearApp } = require('../app');
const { crearToken, hashearPassword } = require('../lib/auth');
const { PERMISOS } = require('../servicios/usuarios');

const SECRETO = 'secreto-de-prueba-'.repeat(3);
const PASSWORD = 'correcta-123';

/** Usuarios de prueba: uno por rol. Cambiar `version_sesion` simula cerrar sus sesiones. */
function usuariosFalsos() {
    const lista = ['dueno', 'encargado', 'ayudante'].map((rol, i) => ({
        id_usuario: i + 1, usuario: rol, nombre: `Usuario ${rol}`, rol, activo: true, version_sesion: 0, permisos: PERMISOS[rol],
    }));
    return {
        lista,
        async autenticar(db, usuario, password) {
            const u = lista.find((x) => x.usuario === usuario && x.activo);
            return u && password === PASSWORD ? { ...u } : null;
        },
        async buscarParaSesion(db, id, version) {
            const u = lista.find((x) => x.id_usuario === id && x.activo);
            return u && u.version_sesion === version ? { ...u } : null;
        },
    };
}

const botFalso = (extra = {}) => ({
    estado: () => 'desactivado',
    vinculacion: () => ({ estado: 'desactivado', qr: null, codigo: null, vence: null, numero: null }),
    notificar: async () => false,
    ...extra,
});

/**
 * Levanta la app en un puerto libre y entrega `pedir(ruta, { rol, metodo, cuerpo, cabeceras })` (rol: con su token).
 */
async function conApp({ bot = botFalso(), db = null, usuarios = usuariosFalsos() } = {}, fn) {
    const app = crearApp({ db, auth: { secreto: SECRETO, passwordHash: hashearPassword(PASSWORD) }, bot, usuarios });
    const servidor = app.listen(0, '127.0.0.1');
    await new Promise((r) => servidor.once('listening', r));
    const base = `http://127.0.0.1:${servidor.address().port}`;
    const tokenDe = (rol) => {
        const u = usuarios.lista.find((x) => x.rol === rol);
        return crearToken(SECRETO, { idUsuario: u.id_usuario, version: u.version_sesion });
    };
    const pedir = (ruta, { rol, metodo = 'GET', cuerpo, cabeceras = {} } = {}) => fetch(`${base}${ruta}`, {
        method: metodo,
        headers: { 'Content-Type': 'application/json', ...(rol ? { Authorization: `Bearer ${tokenDe(rol)}` } : {}), ...cabeceras },
        body: cuerpo === undefined ? undefined : typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo),
    });
    try {
        await fn({ base, pedir, tokenDe, usuarios });
    } finally {
        servidor.close();
    }
}

module.exports = { PASSWORD, SECRETO, botFalso, conApp, usuariosFalsos };
