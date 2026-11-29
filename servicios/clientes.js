// Clientes: calificación según su historial, notas del dueño y posibles compradores.
// La calificación es solo orientativa: no cambia nada del pedido ni lo que el bot responde.

const { noEncontrado, validacion } = require('../lib/errores');

const NOMBRE_POR_DEFECTO = 'Cliente Nuevo';
const LARGO_NOMBRE = 120;
const LARGO_NOTA = 500;
const DIAS_SIN_PAGAR = 3;      // un pedido "por pagar" más antiguo cuenta como abandonado
const DIAS_POSIBLES = 30;      // ventana para "escribieron y no pidieron" y "cancelaron sin pagar"
const DIAS_INACTIVO = 30;      // compró antes, pero no pide hace más de esto
const LIMITE_LISTA = 500;
const DIA_MS = 86_400_000;

const NIVELES = [
    { desde: 4.5, nivel: 'excelente', texto: 'Excelente' },
    { desde: 3.5, nivel: 'bueno', texto: 'Buen cliente' },
    { desde: 2.5, nivel: 'regular', texto: 'Regular' },
    { desde: 0, nivel: 'riesgoso', texto: 'Con problemas' },
];

const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/**
 * Calificación de 1 a 5 estrellas (de media en media) según el historial.
 * Suman los pedidos pagados; restan los pagos rechazados, los pedidos que el cliente canceló sin pagar y
 * los que dejó sin pagar más de DIAS_SIN_PAGAR días. Con pocos pedidos la nota queda cerca del medio
 * (suavizado de Laplace), así un solo pedido no define al cliente. Sin historial: «nuevo».
 */
function calificar({ pagados = 0, rechazados = 0, cancelados = 0, abandonados = 0 }) {
    const malos = rechazados + cancelados + abandonados;
    const motivos = [];
    if (pagados) motivos.push({ positivo: true, texto: plural(pagados, 'pedido pagado', 'pedidos pagados') });
    if (rechazados) motivos.push({ positivo: false, texto: plural(rechazados, 'pago rechazado', 'pagos rechazados') });
    if (cancelados) motivos.push({ positivo: false, texto: plural(cancelados, 'pedido cancelado sin pagar', 'pedidos cancelados sin pagar') });
    if (abandonados) {
        motivos.push({ positivo: false, texto: `${plural(abandonados, 'pedido', 'pedidos')} sin pagar hace más de ${DIAS_SIN_PAGAR} días` });
    }
    if (pagados + malos === 0) return { estrellas: null, nivel: 'nuevo', texto: 'Cliente nuevo', motivos };

    const confianza = (pagados + 1) / (pagados + malos + 2);
    const estrellas = Math.round((1 + 4 * confianza) * 2) / 2;
    const { nivel, texto } = NIVELES.find((n) => estrellas >= n.desde);
    return { estrellas, nivel, texto, motivos };
}

// Resumen por cliente. Los SUM de MySQL llegan como texto: se convierten en aCliente().
const CONSULTA = `
    SELECT c.id_cliente, c.telefono, c.nombre_completo AS nombre, c.nota, c.nombre_editado,
           c.fecha_registro, c.fecha_ultimo_mensaje,
           COUNT(p.id_pedido) AS pedidos,
           COALESCE(SUM(p.estado IN ('Aprobado', 'Entregado')), 0) AS pagados,
           COALESCE(SUM(p.estado = 'Rechazado'), 0) AS rechazados,
           COALESCE(SUM(p.estado = 'Cancelado' AND p.cancelado_por = 'cliente'), 0) AS cancelados,
           COALESCE(SUM(p.estado = 'PorPagar' AND p.fecha < ?), 0) AS abandonados,
           COALESCE(SUM(CASE WHEN p.estado IN ('Aprobado', 'Entregado') THEN p.total END), 0) AS total_comprado,
           MAX(p.fecha_aprobacion) AS ultima_compra,
           MAX(p.fecha) AS ultimo_pedido,
           MAX(CASE WHEN p.estado = 'PorPagar' THEN p.total END) AS total_por_pagar,
           (SELECT CONCAT(u.estado, ':', COALESCE(u.cancelado_por, '')) FROM Pedidos u
             WHERE u.id_cliente = c.id_cliente ORDER BY u.fecha DESC, u.id_pedido DESC LIMIT 1) AS ultimo_estado
    FROM Clientes c LEFT JOIN Pedidos p ON p.id_cliente = c.id_cliente`;

function aCliente(fila) {
    const n = (valor) => Number(valor ?? 0);
    const [estado, canceladoPor] = (fila.ultimo_estado ?? ':').split(':');
    const historial = {
        pedidos: n(fila.pedidos), pagados: n(fila.pagados), rechazados: n(fila.rechazados),
        cancelados: n(fila.cancelados), abandonados: n(fila.abandonados),
    };
    return {
        id_cliente: fila.id_cliente,
        telefono: fila.telefono,
        nombre: fila.nombre,
        nota: fila.nota,
        fecha_registro: fila.fecha_registro,
        fecha_ultimo_mensaje: fila.fecha_ultimo_mensaje,
        ...historial,
        total_comprado: n(fila.total_comprado),
        ultima_compra: fila.ultima_compra,
        ultimo_pedido: fila.ultimo_pedido,
        total_por_pagar: fila.total_por_pagar == null ? null : n(fila.total_por_pagar),
        ultimo_estado: estado || null,
        ultimo_cancelado_por: canceladoPor || null,
        calificacion: calificar(historial),
    };
}

/** Todos los clientes con su calificación, primero los de actividad más reciente. */
async function listar(db, ahora = new Date()) {
    const [filas] = await db.query(
        `${CONSULTA} GROUP BY c.id_cliente
         ORDER BY GREATEST(COALESCE(MAX(p.fecha), c.fecha_registro), COALESCE(c.fecha_ultimo_mensaje, c.fecha_registro),
                           c.fecha_registro) DESC
         LIMIT ${LIMITE_LISTA}`,
        [new Date(ahora.getTime() - DIAS_SIN_PAGAR * DIA_MS)]
    );
    return filas.map(aCliente);
}

/** Un cliente con su calificación y sus últimos pedidos. */
async function obtener(db, idCliente, ahora = new Date()) {
    const [filas] = await db.query(
        `${CONSULTA} WHERE c.id_cliente = ? GROUP BY c.id_cliente`,
        [new Date(ahora.getTime() - DIAS_SIN_PAGAR * DIA_MS), idCliente]
    );
    if (filas.length === 0) throw noEncontrado('El cliente no existe');
    const [pedidos] = await db.query(
        `SELECT id_pedido, estado, total, fecha, cancelado_por FROM Pedidos
         WHERE id_cliente = ? ORDER BY fecha DESC, id_pedido DESC LIMIT 20`,
        [idCliente]
    );
    return { ...aCliente(filas[0]), ultimos_pedidos: pedidos };
}

/**
 * Reparte a los clientes en tres grupos de posibles compradores (cada cliente en uno solo):
 * - sinPagar: tiene un pedido por pagar, o su último pedido lo canceló él mismo sin pagar (hace ≤ 30 días).
 * - sinPedido: escribió al bot en los últimos 30 días pero nunca hizo un pedido.
 * - inactivos: compró antes, pero su último pedido es de hace más de 30 días.
 */
function clasificarPosibles(clientes, ahora = new Date()) {
    const hace = (dias) => ahora.getTime() - dias * DIA_MS;
    const despuesDe = (fecha, limite) => fecha != null && new Date(fecha).getTime() >= limite;
    const grupos = { sinPagar: [], sinPedido: [], inactivos: [] };
    for (const c of clientes) {
        const canceloSinPagar = c.ultimo_estado === 'Cancelado' && c.ultimo_cancelado_por === 'cliente'
            && despuesDe(c.ultimo_pedido, hace(DIAS_POSIBLES));
        if (c.total_por_pagar != null || canceloSinPagar) grupos.sinPagar.push(c);
        else if (c.pedidos === 0 && despuesDe(c.fecha_ultimo_mensaje, hace(DIAS_POSIBLES))) grupos.sinPedido.push(c);
        else if (c.pagados > 0 && !despuesDe(c.ultimo_pedido, hace(DIAS_INACTIVO))) grupos.inactivos.push(c);
    }
    const porFecha = (campo) => (a, b) => new Date(b[campo] ?? 0) - new Date(a[campo] ?? 0);
    grupos.sinPagar.sort(porFecha('ultimo_pedido'));
    grupos.sinPedido.sort(porFecha('fecha_ultimo_mensaje'));
    grupos.inactivos.sort(porFecha('ultima_compra'));
    return grupos;
}

async function posiblesCompradores(db, ahora = new Date()) {
    return { ...clasificarPosibles(await listar(db, ahora), ahora), dias: DIAS_POSIBLES, diasInactivo: DIAS_INACTIVO };
}

/** El dueño cambia el nombre o la nota de un cliente. */
async function actualizar(db, idCliente, datos) {
    const cambios = [];
    const valores = [];
    if (datos.nombre !== undefined) {
        const nombre = typeof datos.nombre === 'string' ? datos.nombre.trim() : '';
        if (!nombre) throw validacion('Escribe un nombre');
        if (nombre.length > LARGO_NOMBRE) throw validacion(`El nombre puede tener hasta ${LARGO_NOMBRE} caracteres`);
        cambios.push('nombre_completo = ?', 'nombre_editado = 1');
        valores.push(nombre);
    }
    if (datos.nota !== undefined) {
        if (datos.nota !== null && typeof datos.nota !== 'string') throw validacion('Nota inválida');
        const nota = (datos.nota ?? '').trim();
        if (nota.length > LARGO_NOTA) throw validacion(`La nota puede tener hasta ${LARGO_NOTA} caracteres`);
        cambios.push('nota = ?');
        valores.push(nota || null);
    }
    if (cambios.length === 0) throw validacion('No hay nada que cambiar');
    const [r] = await db.query(`UPDATE Clientes SET ${cambios.join(', ')} WHERE id_cliente = ?`, [...valores, idCliente]);
    if (r.affectedRows === 0) throw noEncontrado('El cliente no existe');
    return obtener(db, idCliente);
}

/** Limpia el nombre de perfil de WhatsApp (lo escribe el propio cliente): sin saltos ni caracteres de control. */
function limpiarNombre(nombre) {
    if (typeof nombre !== 'string') return null;
    const limpio = nombre.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, LARGO_NOMBRE);
    return limpio || null;
}

/**
 * Registra que el cliente interactuó con el bot (mensaje al que el bot respondió o comprobante).
 * Guarda su nombre de perfil de WhatsApp, salvo que el dueño haya puesto otro.
 * Solo se llama cuando el bot atendió el mensaje: los chats personales que el bot ignora no se guardan.
 */
async function registrarContacto(db, telefono, nombreWhatsapp) {
    const nombre = limpiarNombre(nombreWhatsapp);
    await db.query(
        `INSERT INTO Clientes (telefono, nombre_completo, fecha_ultimo_mensaje) VALUES (?, ?, NOW()) AS nuevo
         ON DUPLICATE KEY UPDATE
             fecha_ultimo_mensaje = NOW(),
             nombre_completo = IF(Clientes.nombre_editado = 0 AND ? IS NOT NULL, nuevo.nombre_completo, Clientes.nombre_completo)`,
        [telefono, nombre ?? NOMBRE_POR_DEFECTO, nombre]
    );
}

module.exports = {
    DIAS_INACTIVO,
    DIAS_POSIBLES,
    DIAS_SIN_PAGAR,
    actualizar,
    calificar,
    clasificarPosibles,
    limpiarNombre,
    listar,
    obtener,
    posiblesCompradores,
    registrarContacto,
};
