-- Usuarios con roles y registro de quién hizo cada acción (bases creadas antes del 2026-12-02).
-- Aplicar UNA vez, como root:
--   npm run respaldo        ← primero, siempre
--   docker exec -i mysql-gestor-mvp sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"' < db/migraciones/2026-12-02-usuarios.sql
--
-- Al arrancar, si no hay ningún dueño activo, el servidor crea el usuario "dueno" con la contraseña de
-- ADMIN_PASSWORD_HASH (.env): se sigue entrando con la misma contraseña.

CREATE TABLE IF NOT EXISTS Usuarios (
    id_usuario      INT UNSIGNED  NOT NULL AUTO_INCREMENT,
    usuario         VARCHAR(40)   NOT NULL,
    nombre          VARCHAR(80)   NOT NULL,
    password_hash   VARCHAR(255)  NOT NULL,
    rol             ENUM('dueno', 'encargado', 'ayudante') NOT NULL,
    activo          TINYINT(1)    NOT NULL DEFAULT 1,
    -- Sube al cambiar contraseña, rol o al desactivar: invalida las sesiones abiertas de ese usuario
    version_sesion  INT UNSIGNED  NOT NULL DEFAULT 0,
    fecha_creacion  DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ultimo_acceso   DATETIME      NULL,
    PRIMARY KEY (id_usuario),
    UNIQUE KEY uq_usuarios_usuario (usuario)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS RegistroAcciones (
    id_registro     BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    id_usuario      INT UNSIGNED  NULL,
    id_pedido       INT UNSIGNED  NULL,
    accion          VARCHAR(40)   NOT NULL,
    fecha           DATETIME      NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id_registro),
    INDEX idx_registro_pedido (id_pedido),
    CONSTRAINT fk_registro_usuario FOREIGN KEY (id_usuario) REFERENCES Usuarios (id_usuario) ON DELETE SET NULL,
    CONSTRAINT fk_registro_pedido FOREIGN KEY (id_pedido) REFERENCES Pedidos (id_pedido) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
