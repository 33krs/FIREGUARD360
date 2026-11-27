# FIREGUARD 360

## Servicios locales

Requisitos: Node.js 24, Corepack, Docker y Docker Compose.

Definí las variables `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`,
`MINIO_ROOT_USER` y `MINIO_ROOT_PASSWORD` en tu entorno local antes de iniciar
los servicios. Usá credenciales distintas y robustas; no las guardes en Git.
El archivo `.env` está excluido del repositorio y puede usarse localmente.

```sh
docker compose up -d
docker compose ps
```

PostgreSQL usa el puerto 5432; Silo, compatible con S3, usa 9000 y 9001;
Mailpit usa 1025 y 8025. Los puertos se publican solo en `127.0.0.1`.
Si alguno está ocupado, liberalo antes de iniciar los servicios.

Los comandos de Prisma que se conectan a PostgreSQL requieren `DATABASE_URL`
en el entorno. No incluya contraseñas ni URLs reales en archivos versionados;
la configuración actual no carga automáticamente el archivo `.env`.
Para generar el cliente local, ejecute
`corepack pnpm --filter @fireguard/api exec prisma generate`. Los archivos
generados no se incluyen en Git.

El módulo de login se carga cuando están configuradas `DATABASE_URL` y una
`APP_PUBLIC_URL` HTTPS válida. Si falta alguna o la URL no es válida, salud sigue
disponible y el login permanece deshabilitado. La guardia global mantiene
bloqueada la ruta de login; salud no comprueba la conexión a PostgreSQL.

`POST /api/v1/logout` termina la sesión de la solicitud y borra su cookie.
Requiere una sesión válida y el origen de `APP_PUBLIC_URL`; las demás sesiones
de la cuenta continúan.

Silo reemplaza a MinIO para el desarrollo local porque la imagen comunitaria
oficial de MinIO ya no está disponible para descarga anónima. Esta configuración
es para desarrollo local, no para producción.

## Comprobaciones de calidad

Ejecutá `corepack pnpm install --frozen-lockfile` y luego `corepack pnpm lint`,
`corepack pnpm format:check`, `corepack pnpm typecheck`,
`corepack pnpm architecture`, `corepack pnpm test` y `corepack pnpm audit`.
La verificación arquitectónica detecta ciclos; las reglas entre módulos se
incorporarán cuando existan esos módulos.

Para verificar la migración inicial (I-13), ejecute
`corepack pnpm test:integration`. Requiere Docker local mediante
`/var/run/docker.sock` y la imagen `postgres:17.11` descargada previamente.
La prueba usa Testcontainers para crear una base desechable con credenciales
aleatorias, publica su puerto solo en loopback y elimina el contenedor al
terminar; no usa la base de desarrollo. Ryuk está deshabilitado para evitar
iniciar un contenedor auxiliar con acceso al socket Docker. Si el proceso se
interrumpe abruptamente, puede ser necesario retirar el contenedor de prueba
y su volumen anónimo manualmente.
El comando inicia la prueba en un proceso con entorno y directorio HOME
temporales, sin heredar credenciales o configuraciones Docker del usuario.
La restricción a loopback utiliza la configuración interna de la versión fijada
de Testcontainers y falla de forma segura si cambia su estructura; revise esta
protección al actualizar esa dependencia.

El esquema inicial incluye la organización en usuarios y activos, pero todavía
no implementa autenticación, aislamiento automático de consultas ni RLS. No
debe utilizarse como garantía de aislamiento multiinquilino en producción.

Para crear el primer administrador de una organización existente, un operador
con acceso administrativo al servidor puede ejecutar `corepack pnpm --filter
@fireguard/api build` y luego `corepack pnpm --filter @fireguard/api
bootstrap:administrator` en una terminal interactiva segura, con `DATABASE_URL`
configurada en el entorno. El comando solicita el identificador de organización,
correo y contraseña sin mostrar esta última. No admite argumentos ni entrada
redirigida. Si la cuenta ya existe, debe introducirse su contraseña actual; esta
no se modifica. El comando rechaza cuentas sin contraseña y organizaciones que
ya tienen un administrador. Proteja el acceso al servidor y a la variable de
conexión; este comando no sustituye la autenticación de la aplicación.
Las pruebas de terminal del comando requieren Python 3 y una plataforma con
soporte de pseudoterminales POSIX.

Las sustituciones acotadas de `minimatch` mitigan GHSA-g3hv-75wg-m249. Usan una
versión mayor fuera de los rangos declarados por sus dependientes: deben
revisarse y retirarse cuando estos publiquen una versión compatible y corregida.
La sustitución `archiver-utils@5.0.2>glob` fija `glob` 14.0.2 para mitigar
GHSA-3g3m-2fjr-6pw4 y GHSA-g3hv-75wg-m249. También está fuera del rango de
dependencia declarado; una prueba comprueba la expansión de archivos y debe
retirarse cuando el upstream permita una versión corregida compatible.
