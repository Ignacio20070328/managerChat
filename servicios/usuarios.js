// Usuarios de la app, sus roles y permisos, y el registro de quién hizo cada acción sobre un pedido.

const { hashearPassword, verificarPassword } = require('../lib/auth');
const { conflicto, noEncontrado, validacion } = require('../lib/errores');

const ROLES = ['dueno', 'encargado', 'ayudante'];

/**
 * Qué puede hacer cada rol. El dueño puede todo. Las rutas exigen un permiso (rutas/index.js: puede()) y la app
 * oculta lo que el usuario no puede usar.
 */
const PERMISOS = {
    dueno: ['ver_pedidos', 'entregar', 'decidir_pagos', 'ver_clientes', 'editar_clientes', 'ver_productos',
        'editar_productos', 'ajustes', 'usuarios'],
    encargado: ['ver_pedidos', 'entregar', 'decidir_pagos', 'ver_clientes', 'editar_clientes', 'ver_productos'],
    ayudante: ['ver_pedidos', 'entregar', 'ver_productos'],
};

const USUARIO_DUENO_INICIAL = 'dueno';
const LARGO_MINIMO_PASSWORD = 10;
const LARGO_MAXIMO_PASSWORD = 200;
// Para que un usuario inexistente tarde lo mismo que una contraseña incorrecta (no revela qué usuarios existen)
const HASH_FALSO = hashearPassword('contraseña-que-no-existe-en-ningún-usuario');

const COLUMNAS = 'id_usuario, usuario, nombre, rol, activo, fecha_creacion, ultimo_acceso';
const aUsuario = (fila) => ({ ...fila, activo: Boolean(fila.activo), permisos: PERMISOS[fila.rol] ?? [] });

/** "Ana.Perez " → "ana.perez". Letras sin tildes, números, punto, guion y guion bajo; 3 a 40. */
function normalizarNombreDeUsuario(texto) {
    const usuario = typeof texto === 'string' ? texto.trim().toLowerCase() : '';
    if (!/^[a-z0-9._-]{3,40}$/.test(usuario)) {
        throw validacion('El usuario debe tener de 3 a 40 caracteres: letras sin tildes, números, punto o guion');
    }
    return usuario;
}

function validarPassword(password) {
    if (typeof password !== 'string' || password.length < LARGO_MINIMO_PASSWORD) {
        throw validacion(`La contraseña debe tener al menos ${LARGO_MINIMO_PASSWORD} caracteres`);
    }
    if (password.length > LARGO_MAXIMO_PASSWORD) throw validacion('La contraseña es demasiado larga');
}

function validarNombre(nombre) {
    const limpio = typeof nombre === 'string' ? nombre.trim() : '';
    if (limpio.length < 2 || limpio.length > 80) throw validacion('El nombre debe tener entre 2 y 80 caracteres');
    return limpio;
}

function validarRol(rol) {
    if (!ROLES.includes(rol)) throw validacion(`Rol inválido. Usa: ${ROLES.join(', ')}`);
    return rol;
}

/**
 * Al arrancar: si no hay ningún dueño activo, crea (o reactiva) el usuario "dueno" con la contraseña de
 * ADMIN_PASSWORD_HASH. Así, al pasar a usuarios, se sigue entrando con la misma contraseña de antes.
 * @returns {Promise<boolean>} true si lo creó o reactivó
 */
async function asegurarDueno(db, passwordHash) {
    const [[{ duenos }]] = await db.query("SELECT COUNT(*) AS duenos FROM Usuarios WHERE rol = 'dueno' AND activo = 1");
    if (Number(duenos) > 0) return false;
    await db.query(
        `INSERT INTO Usuarios (usuario, nombre, password_hash, rol) VALUES (?, 'Dueño', ?, 'dueno') AS nuevo
         ON DUPLICATE KEY UPDATE rol = 'dueno', activo = 1, password_hash = nuevo.password_hash,
                                 version_sesion = Usuarios.version_sesion + 1`,
        [USUARIO_DUENO_INICIAL, passwordHash]
    );
    return true;
}

/** Usuario y contraseña → el usuario (activo), o null. */
async function autenticar(db, usuario, password) {
    let nombre;
    try {
        nombre = normalizarNombreDeUsuario(usuario);
    } catch {
        verificarPassword(String(password ?? ''), HASH_FALSO);
        return null;
    }
    const [filas] = await db.query(
        `SELECT ${COLUMNAS}, password_hash, version_sesion FROM Usuarios WHERE usuario = ?`, [nombre]
    );
    const fila = filas[0];
    const correcta = verificarPassword(password, fila?.password_hash ?? HASH_FALSO);
    if (!fila || !correcta || !fila.activo) return null;
    await db.query('UPDATE Usuarios SET ultimo_acceso = NOW() WHERE id_usuario = ?', [fila.id_usuario]);
    const { password_hash: _hash, ...resto } = fila;
    return aUsuario(resto);
}

/** Usuario de una sesión: debe seguir activo y con la misma versión de sesión del token. */
async function buscarParaSesion(db, idUsuario, version) {
    const [filas] = await db.query(
        `SELECT ${COLUMNAS}, version_sesion FROM Usuarios WHERE id_usuario = ? AND activo = 1`, [idUsuario]
    );
    const fila = filas[0];
    if (!fila || fila.version_sesion !== version) return null;
    return aUsuario(fila);
}

async function listar(db) {
    const [filas] = await db.query(
        `SELECT ${COLUMNAS} FROM Usuarios ORDER BY activo DESC, FIELD(rol, 'dueno', 'encargado', 'ayudante'), nombre`
    );
    return filas.map(aUsuario);
}

async function obtener(db, idUsuario) {
    const [filas] = await db.query(`SELECT ${COLUMNAS} FROM Usuarios WHERE id_usuario = ?`, [idUsuario]);
    if (filas.length === 0) throw noEncontrado('El usuario no existe');
    return aUsuario(filas[0]);
}

async function crear(db, datos) {
    const usuario = normalizarNombreDeUsuario(datos.usuario);
    const nombre = validarNombre(datos.nombre);
    const rol = validarRol(datos.rol);
    validarPassword(datos.password);
    try {
        const [r] = await db.query(
            'INSERT INTO Usuarios (usuario, nombre, password_hash, rol) VALUES (?, ?, ?, ?)',
            [usuario, nombre, hashearPassword(datos.password), rol]
        );
        return obtener(db, r.insertId);
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') throw conflicto('Ya existe un usuario con ese nombre de usuario');
        throw error;
    }
}

/**
 * El dueño cambia nombre, rol, si está activo o la contraseña de un usuario. Cambiar rol, contraseña o
 * desactivarlo cierra sus sesiones abiertas. Nadie se desactiva ni se quita el rol de dueño a sí mismo, y
 * siempre queda al menos un dueño activo.
 */
async function actualizar(db, idUsuario, datos, idActor) {
    const actual = await obtener(db, idUsuario);
    const cambios = {};
    if (datos.nombre !== undefined) cambios.nombre = validarNombre(datos.nombre);
    if (datos.rol !== undefined) cambios.rol = validarRol(datos.rol);
    if (datos.activo !== undefined) {
        if (typeof datos.activo !== 'boolean') throw validacion('"activo" debe ser verdadero o falso');
        cambios.activo = datos.activo ? 1 : 0;
    }
    if (datos.password !== undefined) {
        validarPassword(datos.password);
        cambios.password_hash = hashearPassword(datos.password);
    }
    if (Object.keys(cambios).length === 0) throw validacion('No hay cambios que guardar');

    const dejaDeSerDuenoActivo = actual.rol === 'dueno' && actual.activo
        && ((cambios.rol && cambios.rol !== 'dueno') || cambios.activo === 0);
    if (dejaDeSerDuenoActivo && idUsuario === idActor) {
        throw conflicto('No puedes desactivarte ni quitarte el rol de dueño a ti mismo');
    }
    if (dejaDeSerDuenoActivo) {
        const [[{ otros }]] = await db.query(
            "SELECT COUNT(*) AS otros FROM Usuarios WHERE rol = 'dueno' AND activo = 1 AND id_usuario <> ?", [idUsuario]
        );
        if (Number(otros) === 0) throw conflicto('Debe quedar al menos un dueño activo');
    }

    const cierraSesiones = cambios.password_hash || (cambios.rol && cambios.rol !== actual.rol) || cambios.activo === 0;
    const sets = Object.keys(cambios).map((c) => `${c} = ?`);
    if (cierraSesiones) sets.push('version_sesion = version_sesion + 1');
    await db.query(`UPDATE Usuarios SET ${sets.join(', ')} WHERE id_usuario = ?`, [...Object.values(cambios), idUsuario]);
    return obtener(db, idUsuario);
}

/**
 * Cada usuario cambia su propia contraseña (pide la actual). Cierra sus otras sesiones.
 * @returns el usuario con su nueva versión de sesión (para emitir un token nuevo)
 */
async function cambiarPasswordPropia(db, idUsuario, actual, nueva) {
    const [filas] = await db.query('SELECT password_hash FROM Usuarios WHERE id_usuario = ? AND activo = 1', [idUsuario]);
    if (filas.length === 0) throw noEncontrado('El usuario no existe');
    if (!verificarPassword(actual, filas[0].password_hash)) throw validacion('La contraseña actual no es correcta');
    validarPassword(nueva);
    await db.query(
        'UPDATE Usuarios SET password_hash = ?, version_sesion = version_sesion + 1 WHERE id_usuario = ?',
        [hashearPassword(nueva), idUsuario]
    );
    const [[{ version_sesion: version }]] = await db.query('SELECT version_sesion FROM Usuarios WHERE id_usuario = ?', [idUsuario]);
    return { ...(await obtener(db, idUsuario)), version_sesion: version };
}

/** Deja constancia de quién hizo una acción sobre un pedido. Nunca interrumpe la acción si falla. */
async function registrarAccion(db, idUsuario, idPedido, accion) {
    await db.query('INSERT INTO RegistroAcciones (id_usuario, id_pedido, accion) VALUES (?, ?, ?)', [idUsuario, idPedido, accion])
        .catch((error) => console.warn('No se pudo registrar la acción:', error.message));
}

/** Historial de un pedido: qué se hizo, quién y cuándo (más antiguo primero). */
async function accionesDePedido(db, idPedido) {
    const [filas] = await db.query(
        `SELECT r.accion, r.fecha, u.nombre AS usuario FROM RegistroAcciones r
         LEFT JOIN Usuarios u ON u.id_usuario = r.id_usuario
         WHERE r.id_pedido = ? ORDER BY r.fecha, r.id_registro`,
        [idPedido]
    );
    return filas;
}

module.exports = {
    LARGO_MINIMO_PASSWORD,
    PERMISOS,
    ROLES,
    USUARIO_DUENO_INICIAL,
    accionesDePedido,
    actualizar,
    asegurarDueno,
    autenticar,
    buscarParaSesion,
    cambiarPasswordPropia,
    crear,
    listar,
    normalizarNombreDeUsuario,
    registrarAccion,
};
