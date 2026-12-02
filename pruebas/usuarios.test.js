// Usuarios y roles: permisos por ruta, sesiones que se cierran y reglas para no quedarse sin dueño.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const usuarios = require('../servicios/usuarios');
const { conApp, SECRETO } = require('./ayuda-app');

// Cada caso: [método, ruta, roles que NO pueden]. Se espera 403 antes de tocar la base (db = null).
const PROHIBIDAS = [
    ['PUT', '/api/pedidos/1/aprobar', ['ayudante']],
    ['PUT', '/api/pedidos/1/rechazar', ['ayudante']],
    ['PUT', '/api/pedidos/1/cancelar', ['ayudante']],
    ['POST', '/api/pedidos/1/analizar', ['ayudante']],
    ['GET', '/api/clientes', ['ayudante']],
    ['GET', '/api/clientes/posibles', ['ayudante']],
    ['PUT', '/api/clientes/1', ['ayudante']],
    ['POST', '/api/productos', ['encargado', 'ayudante']],
    ['PUT', '/api/productos/1', ['encargado', 'ayudante']],
    ['DELETE', '/api/productos/1/foto', ['encargado', 'ayudante']],
    ['PUT', '/api/configuracion', ['encargado', 'ayudante']],
    ['POST', '/api/whatsapp/conectar', ['encargado', 'ayudante']],
    ['POST', '/api/whatsapp/desvincular', ['encargado', 'ayudante']],
    ['GET', '/api/usuarios', ['encargado', 'ayudante']],
    ['POST', '/api/usuarios', ['encargado', 'ayudante']],
    ['PUT', '/api/usuarios/1', ['encargado', 'ayudante']],
];

test('cada rol solo puede usar las rutas de sus permisos (403 con mensaje claro)', async () => {
    await conApp({}, async ({ pedir }) => {
        for (const [metodo, ruta, roles] of PROHIBIDAS) {
            for (const rol of roles) {
                const r = await pedir(ruta, { rol, metodo, cuerpo: metodo === 'GET' ? undefined : {} });
                assert.equal(r.status, 403, `${rol} no debería poder ${metodo} ${ruta}`);
                assert.match((await r.json()).error, /no tiene permiso/);
            }
        }
    });
});

test('la subida de fotos revisa el permiso antes de leer el cuerpo grande', async () => {
    await conApp({}, async ({ pedir }) => {
        const grande = JSON.stringify({ imagen: 'A'.repeat(2_000_000) });
        const r = await pedir('/api/productos/1/foto', { rol: 'ayudante', metodo: 'PUT', cuerpo: grande });
        assert.equal(r.status, 403);
    });
});

test('/yo entrega el usuario de la sesión con sus permisos', async () => {
    await conApp({}, async ({ pedir }) => {
        const yo = await (await pedir('/api/yo', { rol: 'encargado' })).json();
        assert.equal(yo.rol, 'encargado');
        assert.deepEqual(yo.permisos, usuarios.PERMISOS.encargado);
        assert.equal(yo.version_sesion, undefined);
    });
});

test('al cambiar la versión de sesión o desactivar al usuario, su token deja de servir', async () => {
    await conApp({}, async ({ pedir, tokenDe, usuarios: falsos }) => {
        const token = tokenDe('ayudante');
        const conToken = () => pedir('/api/yo', { cabeceras: { Authorization: `Bearer ${token}` } });
        assert.equal((await conToken()).status, 200);
        falsos.lista[2].version_sesion += 1; // p. ej. el dueño le cambió la contraseña
        assert.equal((await conToken()).status, 401);
        const nuevo = tokenDe('ayudante');
        falsos.lista[2].activo = false;
        assert.equal((await pedir('/api/yo', { cabeceras: { Authorization: `Bearer ${nuevo}` } })).status, 401);
    });
});

test('los tokens del formato anterior (sin usuario) ya no sirven', async () => {
    const carga = Buffer.from(JSON.stringify({ v: 1, exp: Date.now() + 60_000 })).toString('base64url');
    const firma = crypto.createHmac('sha256', SECRETO).update(carga).digest('base64url');
    await conApp({}, async ({ pedir }) => {
        assert.equal((await pedir('/api/yo', { cabeceras: { Authorization: `Bearer ${carga}.${firma}` } })).status, 401);
    });
});

test('nombre de usuario: en minúsculas, sin espacios ni tildes', () => {
    assert.equal(usuarios.normalizarNombreDeUsuario('  Luis.Perez '), 'luis.perez');
    for (const malo of ['lu', 'luis perez', 'josé', 'a'.repeat(41), '', null]) {
        assert.throws(() => usuarios.normalizarNombreDeUsuario(malo), /3 a 40 caracteres/);
    }
});

/** Base falsa: responde según el SQL y registra las consultas. */
function dbFalsa(respuestas) {
    const consultas = [];
    return {
        consultas,
        async query(sql, valores) {
            consultas.push({ sql, valores });
            for (const [patron, respuesta] of respuestas) if (patron.test(sql)) return typeof respuesta === 'function' ? respuesta(valores) : respuesta;
            return [{ affectedRows: 1 }];
        },
    };
}

const fila = (datos) => ({ id_usuario: 1, usuario: 'dueno', nombre: 'Dueño', rol: 'dueno', activo: 1, fecha_creacion: null, ultimo_acceso: null, ...datos });

test('crear usuario: valida todo antes de tocar la base', async () => {
    const db = dbFalsa([]);
    await assert.rejects(usuarios.crear(db, { usuario: 'luis', nombre: 'Luis', rol: 'jefe', password: 'x'.repeat(12) }), /Rol inválido/);
    await assert.rejects(usuarios.crear(db, { usuario: 'luis', nombre: 'Luis', rol: 'ayudante', password: 'corta' }), /al menos 10/);
    await assert.rejects(usuarios.crear(db, { usuario: 'l', nombre: 'Luis', rol: 'ayudante', password: 'x'.repeat(12) }), /3 a 40/);
    assert.equal(db.consultas.length, 0);
});

test('nadie se quita a sí mismo el rol de dueño ni se desactiva', async () => {
    const db = dbFalsa([[/FROM Usuarios WHERE id_usuario = \?$/, [[fila({})]]]]);
    await assert.rejects(usuarios.actualizar(db, 1, { rol: 'ayudante' }, 1), /a ti mismo/);
    await assert.rejects(usuarios.actualizar(db, 1, { activo: false }, 1), /a ti mismo/);
});

test('siempre queda al menos un dueño activo', async () => {
    const db = dbFalsa([
        [/FROM Usuarios WHERE id_usuario = \?$/, [[fila({ id_usuario: 2, usuario: 'otro' })]]],
        [/COUNT\(\*\) AS otros/, [[{ otros: 0 }]]],
    ]);
    await assert.rejects(usuarios.actualizar(db, 2, { activo: false }, 1), /al menos un dueño/);
});

test('cambiar rol o contraseña cierra las sesiones de ese usuario; cambiar solo el nombre, no', async () => {
    const db = dbFalsa([[/FROM Usuarios WHERE id_usuario = \?$/, [[fila({ id_usuario: 3, usuario: 'luis', rol: 'ayudante' })]]]]);
    await usuarios.actualizar(db, 3, { nombre: 'Luis P.' }, 1);
    await usuarios.actualizar(db, 3, { rol: 'encargado' }, 1);
    await usuarios.actualizar(db, 3, { password: 'nueva-clave-123' }, 1);
    const updates = db.consultas.filter((c) => /^UPDATE Usuarios/.test(c.sql)).map((c) => c.sql);
    assert.equal(updates.length, 3);
    assert.ok(!updates[0].includes('version_sesion'));
    assert.ok(updates[1].includes('version_sesion = version_sesion + 1'));
    assert.ok(updates[2].includes('version_sesion = version_sesion + 1'));
});

test('autenticar: un usuario que no existe responde igual que una contraseña incorrecta', async () => {
    const db = dbFalsa([[/WHERE usuario = \?/, [[]]]]);
    assert.equal(await usuarios.autenticar(db, 'nadie', 'lo-que-sea-123'), null);
    assert.equal(await usuarios.autenticar(db, 'nombre inválido', 'x'), null);
});
