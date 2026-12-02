-- Foto de cada producto (bases creadas antes del 2026-12-02). Aplicar UNA vez, como root:
--   npm run respaldo        ← primero, siempre
--   docker exec -i mysql-gestor-mvp sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' < db/migraciones/2026-12-02-fotos-productos.sql
--
-- foto: nombre del archivo en public/uploads/productos/ (aleatorio). El bot la envía con el menú.

ALTER TABLE Productos ADD COLUMN foto VARCHAR(120) NULL AFTER precio;
