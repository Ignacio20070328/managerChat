-- Clientes: calificación, notas del dueño y posibles compradores (bases creadas antes del 2026-11-29).
-- Aplicar UNA vez, como root:
--   npm run respaldo        ← primero, siempre
--   docker exec -i mysql-gestor-mvp sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' < db/migraciones/2026-11-29-clientes.sql
--
-- - nota: lo que el dueño anota del cliente ("paga siempre a tiempo", "no retiró").
-- - nombre_editado: el dueño cambió el nombre; el nombre de perfil de WhatsApp ya no lo reemplaza.
-- - fecha_ultimo_mensaje: última vez que el cliente interactuó con el bot (para "escribieron y no pidieron").

ALTER TABLE Clientes
    ADD COLUMN nota VARCHAR(500) NULL AFTER nombre_completo,
    ADD COLUMN nombre_editado TINYINT(1) NOT NULL DEFAULT 0 AFTER nota,
    ADD COLUMN fecha_ultimo_mensaje DATETIME NULL AFTER fecha_registro,
    ADD INDEX idx_clientes_ultimo_mensaje (fecha_ultimo_mensaje);
