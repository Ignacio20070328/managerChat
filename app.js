const express = require('express');
const cors = require('cors');
const { MAX_INTENTOS, crearLimitadorDeIntentos, crearToken, requiereSesion } = require('./lib/auth');
const usuariosServicio = require('./servicios/usuarios');
const { ErrorApi } = require('./lib/errores');
const { RUTA_FOTO_PRODUCTO, crearRutas } = require('./rutas');
const { CARPETA_UPLOADS } = require('./config/carpetas');

/**
 * Construye la aplicación Express sin arrancar nada (ni servidor ni bot),
 * para poder probarla. El arranque real está en index.js.
 * @param db     pool de mysql2/promise
 * @param auth   { secreto, passwordHash } (lib/auth.leerConfiguracion)
 * @param bot    { estado(), notificar(telefono, texto) }
 * @param origenesCors  orígenes web con permiso CORS (la app nativa no lo necesita)
 * @param usuarios      { autenticar, buscarParaSesion } (servicios/usuarios; las pruebas pasan uno falso)
 */
function crearApp({ db, auth, bot, ia, origenesCors = [], carpetaUploads = CARPETA_UPLOADS, usuarios = usuariosServicio }) {
    const app = express();
    app.disable('x-powered-by');
    // Detrás de un proxy local (Caddy en el servidor) req.ip sería siempre 127.0.0.1 y 5 fallos de
    // cualquiera bloquearían el login de todos. Solo se cree X-Forwarded-For si la conexión viene de este
    // mismo equipo; un cliente de la red o de internet no puede falsearlo.
    app.set('trust proxy', 'loopback');

    if (origenesCors.length > 0) {
        app.use(cors({ origin: origenesCors }));
    }
    // JSON chico para todo, salvo la subida de fotos de productos: esa ruta lee su cuerpo (más grande)
    // recién después de verificar la sesión (rutas/index.js)
    const jsonChico = express.json({ limit: '10kb' });
    app.use((req, res, next) => (RUTA_FOTO_PRODUCTO.test(req.path) ? next() : jsonChico(req, res, next)));

    // --- Rutas públicas ---
    // Página de verificación: abrir http://<IP>:3000 en el navegador confirma que el servidor responde
    app.get('/', (req, res) => {
        res.type('text').send('✅ Servidor de TerryChat funcionando. Abre la app para usarlo.');
    });

    const limitador = crearLimitadorDeIntentos();
    // { usuario, password }. Sin usuario se entiende "dueno": la APK anterior (solo contraseña) sigue entrando.
    app.post('/api/login', async (req, res) => {
        const ip = req.ip;
        if (limitador.bloqueado(ip)) {
            return res.status(429).json({
                error: `Demasiados intentos fallidos (${MAX_INTENTOS}). Espera 15 minutos.`
            });
        }
        const nombre = req.body?.usuario || usuariosServicio.USUARIO_DUENO_INICIAL;
        const usuario = await usuarios.autenticar(db, nombre, req.body?.password);
        if (!usuario) {
            limitador.registrarFallo(ip);
            console.warn(`Intento de login fallido desde ${ip}`);
            return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
        }
        limitador.limpiar(ip);
        const { version_sesion: version, ...publico } = usuario;
        res.json({ token: crearToken(auth.secreto, { idUsuario: usuario.id_usuario, version }), usuario: publico });
    });

    // --- Todo lo demás exige sesión ---
    const conSesion = requiereSesion(auth.secreto, (id, version) => usuarios.buscarParaSesion(db, id, version));
    app.use('/api', conSesion, crearRutas({ db, bot, ia, secreto: auth.secreto }));
    app.use('/uploads', conSesion, express.static(carpetaUploads));

    // Ruta de la API (ya autenticada) que no existe
    app.use('/api', (req, res) => {
        res.status(404).json({ error: 'Ruta no encontrada' });
    });

    // Errores: los ErrorApi llevan su código y un mensaje apto para el usuario;
    // cualquier otro error se registra y se responde con un mensaje genérico.
    app.use((error, req, res, next) => {
        if (error instanceof ErrorApi) {
            return res.status(error.status).json({ error: error.message });
        }
        if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large') {
            return res.status(400).json({ error: 'Solicitud inválida' });
        }
        console.error(`Error no controlado en ${req.method} ${req.path}`, error);
        res.status(500).json({ error: 'Error interno' });
    });

    return app;
}

module.exports = { crearApp };
