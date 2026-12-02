// Crea o cambia la contraseña del DUEÑO y la guarda (como hash) en .env. Sirve también para recuperar el acceso:
// si la base ya tiene usuarios, cambia la contraseña del usuario "dueno" (y lo reactiva como dueño).
// Uso: npm run crear-password
// Cambiar la contraseña con este script también cierra todas las sesiones abiertas (de todos los usuarios).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { hashearPassword } = require('../lib/auth');

const RUTA_ENV = path.join(__dirname, '..', '.env');
const LARGO_MINIMO = 10;

/** Lee una línea desde la terminal sin mostrar lo que se escribe. */
function preguntarOcultoEnTerminal(pregunta) {
    return new Promise((resolve) => {
        process.stdout.write(pregunta);
        const entrada = process.stdin;
        entrada.setRawMode(true);
        entrada.resume();
        entrada.setEncoding('utf8');
        let texto = '';

        const alTeclear = (teclas) => {
            for (const tecla of teclas) {
                if (tecla === '\r' || tecla === '\n') {
                    entrada.setRawMode(false);
                    entrada.pause();
                    entrada.removeListener('data', alTeclear);
                    process.stdout.write('\n');
                    return resolve(texto);
                }
                if (tecla === '\u0003') { // Ctrl+C
                    entrada.setRawMode(false);
                    process.stdout.write('\nCancelado.\n');
                    process.exit(130);
                }
                if (tecla === '\u007f' || tecla === '\b') { // Borrar
                    texto = texto.slice(0, -1);
                } else if (tecla >= ' ') {
                    texto += tecla;
                }
            }
        };
        entrada.on('data', alTeclear);
    });
}

/** Sin terminal (entrada por tubería): lee las dos primeras líneas. */
async function leerDeTuberia() {
    const datos = fs.readFileSync(0, 'utf8').split(/\r?\n/);
    return [datos[0] || '', datos[1] || ''];
}

function fijarVariable(contenido, nombre, valor) {
    const linea = `${nombre}=${valor}`;
    const patron = new RegExp(`^${nombre}=.*$`, 'm');
    return patron.test(contenido) ? contenido.replace(patron, () => linea) : `${contenido.trimEnd()}\n${linea}\n`;
}

/** Si la base ya tiene usuarios, el usuario "dueno" toma esta contraseña (recuperar el acceso). */
async function actualizarDuenoEnLaBase(hash) {
    require('dotenv').config({ path: RUTA_ENV });
    let db;
    try {
        db = require('../config/db');
        const [r] = await db.query(
            `UPDATE Usuarios SET password_hash = ?, rol = 'dueno', activo = 1, version_sesion = version_sesion + 1
             WHERE usuario = 'dueno'`,
            [hash]
        );
        console.log(r.affectedRows
            ? 'El usuario "dueno" de la app tiene esta contraseña.'
            : 'Al iniciar, el servidor creará el usuario "dueno" con esta contraseña.');
    } catch (error) {
        // Base apagada o sin la tabla Usuarios: al arrancar, el servidor crea el dueño con la contraseña del .env
        console.log(`(No se actualizó la base ahora: ${error.code || error.message}. Al iniciar se usa la del .env.)`);
    } finally {
        await db?.end().catch(() => {});
    }
}

function fallar(mensaje) {
    console.error(mensaje);
    process.exit(1);
}

(async () => {
    if (!fs.existsSync(RUTA_ENV)) fallar('No existe .env. Primero: cp .env.example .env');

    let password;
    let confirmacion;
    if (process.stdin.isTTY) {
        password = await preguntarOcultoEnTerminal(`Nueva contraseña (mínimo ${LARGO_MINIMO} caracteres): `);
        confirmacion = await preguntarOcultoEnTerminal('Repite la contraseña: ');
    } else {
        [password, confirmacion] = await leerDeTuberia();
    }

    if (password.length < LARGO_MINIMO) fallar(`La contraseña debe tener al menos ${LARGO_MINIMO} caracteres.`);
    if (password !== confirmacion) fallar('Las contraseñas no coinciden. No se cambió nada.');

    let contenido = fs.readFileSync(RUTA_ENV, 'utf8');
    // Entre comillas simples: el hash contiene "$" y Docker Compose (que también lee .env)
    // lo interpretaría como variables. dotenv lee el valor igual, sin las comillas.
    const hash = hashearPassword(password);
    contenido = fijarVariable(contenido, 'ADMIN_PASSWORD_HASH', `'${hash}'`);
    // Un secreto nuevo invalida todos los tokens emitidos antes
    contenido = fijarVariable(contenido, 'TOKEN_SECRET', crypto.randomBytes(32).toString('base64url'));
    fs.writeFileSync(RUTA_ENV, contenido, { mode: 0o600 });
    fs.chmodSync(RUTA_ENV, 0o600);

    console.log('Contraseña guardada en .env. Las sesiones anteriores quedaron cerradas.');
    await actualizarDuenoEnLaBase(hash);
    console.log('Reinicia el servidor para aplicar el cambio.');
})();
