# FIREGUARD 360

Plataforma web para gestionar el inventario y el mantenimiento del material
crítico de cuerpos de bomberos y entidades similares: qué hay, dónde está, quién
lo tiene y cuándo toca revisarlo. Cada organización trabaja aislada de las
demás.

> **Estado:** en desarrollo, previo al piloto. Todavía no hay una versión
> publicada ni un despliegue de referencia.

## Contenido

- [Qué incluye](#qué-incluye)
- [Tecnologías](#tecnologías)
- [Estructura del repositorio](#estructura-del-repositorio)
- [Cómo empezar](#cómo-empezar)
- [Servicios locales](#servicios-locales), con la API y su configuración
- [Web](#web)
- [Aplicación móvil](#aplicación-móvil)
- [Despliegue del piloto](#despliegue-del-piloto), con respaldos y restauración
- [Comprobaciones de calidad](#comprobaciones-de-calidad)
- [Seguridad](#seguridad)
- [Contribuir](#contribuir)
- [Licencia](#licencia)

## Qué incluye

- **Inventario** de activos, con categorías, lugares, personas y fotografías, y
  su baja con motivo.
- **Códigos QR**: cada activo tiene el suyo. Se imprimen en etiquetas y se
  escanean con la cámara para abrir el activo.
- **Movimientos**: un activo se asigna a una persona, se devuelve y se traslada.
- **Importación desde Excel** del inventario.
- **Mantenciones e inspecciones**: planes, órdenes de trabajo y pautas de
  inspección por categoría.
- **Alertas**: cada día el servidor registra lo que vence, lo atrasado y las
  fallas críticas, y envía un resumen por correo al encargado de material.
  La web y la aplicación móvil las muestran en «Avisos».
- **Valorización**: cuánto vale hoy cada activo y el inventario, por depreciación
  lineal.
- **Cuentas y organizaciones**, con roles, invitaciones, sesiones y auditoría.

## Tecnologías

- **API:** NestJS, Prisma y PostgreSQL 17, con seguridad a nivel de fila (RLS)
  para aislar a cada organización.
- **Web:** React 19, Vite, Tailwind CSS y shadcn/ui.
- **Aplicación móvil:** Expo (React Native) y Expo Router.
- **Servicios locales:** Silo (almacenamiento compatible con S3, para las
  fotografías) y Mailpit (correo), con Docker Compose.
- **Pruebas:** `node --test`, Testcontainers y Playwright con Chromium.
- **Monorepo** con pnpm, sobre Node.js 24.

## Estructura del repositorio

- `apps/api`: la API, dividida en los módulos `auditoria`, `discrepancias`,
  `identidad`, `importacion`, `inventario`, `mantenciones`, `movimientos`, `organizaciones` y
  `reportes`.
- `apps/mobile`: la aplicación para iPhone y Android.
- `apps/web`: la web.
- `deploy`: el despliegue del piloto, sus respaldos y el simulacro.
- `packages/shared`: reglas puras compartidas, como la validación del RUT.
- `scripts`: la verificación de arquitectura, las pruebas de integración y las
  sondas de navegador.
- `test`: las pruebas unitarias.
- `odd`: el seguimiento de cada funcionalidad (especificaciones, tareas y
  bitácora).

## Cómo empezar

Requisitos: Node.js 24, Corepack, Docker y Docker Compose.

1. Levante PostgreSQL, Silo y Mailpit siguiendo
   [Servicios locales](#servicios-locales), que también explica las migraciones
   y el usuario de la API.
2. Arranque la API y la web como indica [En desarrollo](#en-desarrollo).
3. Compruebe sus cambios con [Comprobaciones de calidad](#comprobaciones-de-calidad).

## Servicios locales

Requisitos: Node.js 24, Corepack, Docker y Docker Compose.

Defina las variables `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`,
`MINIO_ROOT_USER` y `MINIO_ROOT_PASSWORD` en su entorno local antes de iniciar
los servicios. Use credenciales distintas y robustas; no las guarde en Git.
El archivo `.env` está excluido del repositorio y puede usarse localmente.

```sh
docker compose up -d
docker compose ps
```

PostgreSQL usa el puerto 5432; Silo, compatible con S3, usa 9000 y 9001;
Mailpit usa 1025 y 8025. Los puertos se publican solo en `127.0.0.1`.
Si alguno está ocupado, libérelo antes de iniciar los servicios.

Los comandos de Prisma que se conectan a PostgreSQL requieren `DATABASE_URL`
en el entorno. No incluya contraseñas ni URLs reales en archivos versionados;
la configuración actual no carga automáticamente el archivo `.env`.
Para generar el cliente local, ejecute
`corepack pnpm --filter @fireguard/api exec prisma generate`. Los archivos
generados no se incluyen en Git.

Hay dos conexiones. `DATABASE_URL` usa el usuario dueño de las tablas y es solo
para las migraciones y los comandos de operador. La API usa `APP_DATABASE_URL`,
con un usuario que pertenece al rol `fireguard_app`. Ese rol lo crea la
migración si todavía no existe en el servidor; en ese caso, quien la ejecute
necesita `CREATEROLE`. Si la migración falla por no tenerlo, otórguelo y márquela
como revertida antes de reintentar, con `corepack pnpm --filter @fireguard/api
exec prisma migrate resolve --rolled-back 9_row_level_security`.

La migración `9b_inventory_assets` se detiene sin cambiar nada si la tabla de
activos ya tiene filas, porque no tienen categoría, lugar ni estado. Retírelas,
márquela como revertida con `corepack pnpm --filter @fireguard/api exec prisma
migrate resolve --rolled-back 9b_inventory_assets` y vuelva a migrar.

La migración `9c_asset_qr_token` se aplica completa o no cambia nada. Si falla,
corrija la causa, que queda en el registro de PostgreSQL, márquela como revertida
con `corepack pnpm --filter @fireguard/api exec prisma migrate resolve
--rolled-back 9c_asset_qr_token` y vuelva a migrar. Mientras se ejecuta, una
versión anterior de la API no puede crear activos.

La migración `9d_asset_search_key` agrega la columna con que se buscan los
activos (código, nombre y número de serie, sin tildes ni mayúsculas) y la
escribe para los que ya existían, con las letras del español. Cualquier otra
letra con tilde se corrige la próxima vez que se guarde el activo. Se aplica
completa o no cambia nada; si falla, corrija la causa, márquela como revertida
con `corepack pnpm --filter @fireguard/api exec prisma migrate resolve
--rolled-back 9d_asset_search_key` y vuelva a migrar. Una versión anterior de la
API sigue funcionando mientras tanto, pero sus activos nuevos o editados solo se encuentran
por la búsqueda cuando se guardan otra vez con la versión nueva.

La migración `9e_asset_decommission` agrega el día y el motivo de la baja, exige
que los tenga todo activo `DE_BAJA` y hace que una fila `DE_BAJA` no pueda
cambiar. Se aplica completa o no cambia nada; si falla, corrija la causa,
márquela como revertida con `corepack pnpm --filter @fireguard/api exec prisma
migrate resolve --rolled-back 9e_asset_decommission` y vuelva a migrar. La API
nunca puso `DE_BAJA`, así que no se espera ninguna fila en ese estado; si
alguien escribió una a mano, la migración no se detiene, pero esa fila queda sin
día ni motivo y ya no puede cambiar. Una versión anterior de la API, mientras
tanto, responde 500 si se edita un activo `DE_BAJA`.

La migración `9n_person_erasure` permite eliminar los datos personales de una
persona. Se aplica completa o no cambia nada; si falla, corrija la causa,
márquela como revertida con `corepack pnpm --filter @fireguard/api exec prisma
migrate resolve --rolled-back 9n_person_erasure` y vuelva a migrar. Una vez
eliminada una persona, no vuelva a una versión anterior: la web anterior rechaza
la lista completa de personas cuando una no tiene RUT, y esa fila no se puede
cambiar.

Después de migrar, cree el usuario de la API una sola vez por servidor:

```sql
CREATE ROLE fireguard_api LOGIN PASSWORD '<contraseña>' IN ROLE fireguard_app;
```

Ejecútelo como un superusuario o como el usuario que creó `fireguard_app`: desde
PostgreSQL 16, `CREATEROLE` solo no permite otorgar un rol creado por otro.

No use el dueño, un superusuario ni un usuario con `BYPASSRLS` en
`APP_DATABASE_URL`: la base rechaza las operaciones de organización con ellos.

Al actualizar una instalación existente, migre, cree el usuario de la API y
configure `APP_DATABASE_URL` antes de reiniciar la API; sin ella el login queda
deshabilitado. Para volver a la versión anterior no hace falta revertir la
migración: esa versión se conecta con el dueño mediante `DATABASE_URL`, que no
está sujeto a las políticas.

El módulo de login se carga cuando están configuradas `APP_DATABASE_URL` y una
`APP_PUBLIC_URL` HTTPS válida. Si falta alguna, o si `APP_PUBLIC_URL` o
`TRUSTED_PROXIES` no son válidas, salud sigue disponible y el login permanece
deshabilitado. Salud no comprueba la conexión a PostgreSQL.

`POST /api/v1/login` es público. Requiere JSON y el origen de `APP_PUBLIC_URL`,
admite 10 solicitudes por minuto por dirección de cliente y bloquea durante 15
minutos un correo tras 5 fallos consecutivos; en ambos casos responde 429. El
contador por dirección se guarda en memoria, en cada instancia.

La API anota en la tabla `AccessEvent` cada ingreso (`login`), cada salida
(`logout`) y cada bloqueo por intentos fallidos (`lockout`), con la fecha y el
identificador de la cuenta. No guarda correos, direcciones IP ni datos del
dispositivo; el bloqueo de un correo sin cuenta queda sin identificador. Una
sesión que vence sola no cuenta como salida, ni aceptar una invitación con la
contraseña como ingreso. El servidor borra los registros de más de 12 meses al
iniciar y una vez al día; los de una cuenta eliminada se conservan hasta cumplir
ese plazo. No hay pantalla ni ruta para leerlos, y la API solo puede agregarlos.
Si un ingreso no se puede anotar, se rechaza; una salida o un bloqueo se aplican
igual, y el servidor avisa en su registro que no quedaron anotados.
El operador los consulta en la base, con el usuario dueño:

```sql
SELECT e."createdAt", e."kind", a."emailCanonical"
FROM "AccessEvent" e
LEFT JOIN "Account" a ON a."id" = e."accountId"
ORDER BY e."createdAt" DESC
LIMIT 100;
```

De forma predeterminada no se confía en ningún proxy: la dirección del cliente
es la de la conexión. Detrás de un proxy inverso, `TRUSTED_PROXIES` debe listar
sus direcciones o subredes separadas por comas (por ejemplo, `127.0.0.1` o
`10.0.0.0/8`); si no, todos los usuarios comparten el mismo cupo. No se aceptan
direcciones IPv6 con una parte IPv4 escrita con puntos. El proxy debe agregar a
`X-Forwarded-For` la dirección del cliente sin puerto; con el puerto, cada
conexión tendría su propio cupo. En IPv6 el cupo es por prefijo /64. La
aplicación sirve HTTP y la cookie de sesión exige HTTPS, así que el proxy también
debe terminar TLS.

`POST /api/v1/organizations/:organizationId/invitations` encola una invitación
con `email` y `role`. Requiere una sesión con el rol `Administrador` en esa
organización, JSON y el origen de `APP_PUBLIC_URL`. Responde 202 sin devolver el
token, 400 si el correo o el rol no son válidos y 409 si ya hay una invitación
vigente o la persona ya es miembro. Cada organización puede encolar hasta 50
invitaciones en 24 horas; al superar ese cupo responde 429. La ruta solo existe
con el login habilitado y `INVITATION_OUTBOX_ENCRYPTION_KEY` configurada con 32
bytes en base64 (por ejemplo, `openssl rand -base64 32`).

La API envía por correo las invitaciones encoladas cuando, además, están
configuradas `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` (`true` para TLS desde el
inicio, `false` para exigir STARTTLS), `SMTP_USER`, `SMTP_PASSWORD` y
`SMTP_FROM` (`correo@dominio` o `Nombre <correo@dominio>`). Si falta alguna, o
si `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` o `SMTP_FROM` no tienen una forma
válida, la aplicación la nombra en un aviso y no envía nada. La conexión exige
TLS con un certificado válido y siempre inicia sesión, así que el Mailpit del
Compose, sin esa configuración, no sirve para probar el envío. La cola se revisa
cada 5 segundos. Un envío fallido queda registrado sin direcciones ni tokens y
se reintenta con una espera creciente de hasta una hora, mientras la invitación
siga vigente. Al recibir `SIGTERM` o `SIGINT`, la API espera al envío en curso,
cierra las conexiones abiertas, incluidas las de solicitudes sin responder, y
sale. A los 25 segundos corta lo que siga en curso; las señales repetidas se
ignoran. El plazo de parada de quien la ejecuta debe ser mayor (Docker espera 10
segundos por defecto). Si un envío queda interrumpido, se reintenta a los 5
minutos, de modo que el mismo enlace puede llegar repetido. Una
invitación revocada mientras se está enviando llega con un enlace que ya no
sirve. El correo enlaza a `invitacion#token=…` bajo `APP_PUBLIC_URL`, así que
en esa dirección debe responder la API, directamente o a través del proxy que
publica la web.

Con la misma sesión de administrador, `GET` sobre esa ruta lista las
invitaciones vigentes (`id`, correo, rol y vencimiento) y
`DELETE .../invitations/:invitationId`, desde el origen de `APP_PUBLIC_URL`,
revoca una: vence en ese momento y su token deja de servir. Responde 409 si ya
fue aceptada y 404 si no está vigente en la organización. No necesitan la clave
anterior. Una invitación revocada sigue contando para el cupo de 24 horas.

`GET /api/v1/organizations/:organizationId/members` lista a los miembros (`id`,
correo y rol) y `DELETE .../members/:memberId`, desde ese mismo origen, quita a
uno: pierde el acceso en su siguiente solicitud, su cuenta se conserva y se
revocan las invitaciones vigentes que emitió o que van dirigidas a su correo.
Nadie puede quitarse a sí mismo (409), así que la organización no queda sin
administrador. Para volver hace falta una invitación nueva.

`PATCH .../members/:memberId`, con `{"role": "..."}` en JSON desde ese mismo
origen, cambia el rol de un miembro a uno de los cuatro (400 con otro valor).
Vale desde su siguiente solicitud, sin cerrar su sesión. Quien deja de ser
`Administrador` pierde las invitaciones vigentes que emitió o que van dirigidas
a su correo. Nadie puede cambiar su propio rol (409), así que la organización no
queda sin administrador. La auditoría registra el rol anterior y el nuevo; pedir
el rol que ya tiene no cambia ni registra nada.

Una invitación se acepta enviando JSON desde el origen de `APP_PUBLIC_URL`, y
estas rutas existen con el login habilitado, sin necesitar la clave anterior.
`POST /api/v1/invitations/accept-new` es pública: con `token` y `password` (de 8
a 128 caracteres) crea la cuenta del correo invitado, con el rol de la
invitación y sin iniciar sesión. Admite 5 solicitudes por minuto por dirección
de cliente, así que detrás de un proxy también necesita `TRUSTED_PROXIES`.
Para quien ya tiene cuenta está `POST /api/v1/invitations/accept-existing`,
también pública: con `token` y la contraseña de la cuenta del correo invitado
acepta sin iniciar sesión. Los fallos cuentan para el mismo bloqueo del login y
admite 5 solicitudes por minuto por dirección de cliente. Con una sesión ya
iniciada se puede usar `POST /api/v1/invitations/accept` con `token`. El token
vence a las 24 horas y sirve una sola vez.

El enlace del correo abre `GET /invitacion`, una página pública que la API sirve
cuando el login está habilitado. Lee el token que sigue a `#`, que el navegador
no envía al servidor, y permite crear la cuenta o, si ya existe, aceptar con su
contraseña; en ningún caso inicia sesión. Usa direcciones relativas, de modo
que funciona también si `APP_PUBLIC_URL` incluye una ruta que el proxy quita
antes de llegar a la API. No hay recuperación de contraseña.

`POST /api/v1/logout` termina la sesión de la solicitud y borra su cookie.
Requiere una sesión válida y el origen de `APP_PUBLIC_URL`; las demás sesiones
de la cuenta continúan.

La aplicación móvil inicia sesión con `POST /api/v1/login/token`: el mismo correo
y contraseña, sin origen que verificar. Responde `{ "token": "…" }` y no crea
cookie. Comparte con `POST /api/v1/login` el cupo por dirección y el bloqueo por
correo. El token se envía como `Authorization: Bearer <token>` y vence como la
sesión de la web: tras 30 días sin uso o 90 desde el inicio. El token de la
aplicación solo vale en `Authorization`, y el de la web solo en su cookie:
ninguno entra por la otra vía. Con el de la aplicación se lee lo que la cuenta
puede leer, y solo se puede cambiar esto, sin origen que verificar:

- cerrar su propia sesión, con `POST /api/v1/logout`;
- registrar una asignación o una devolución (nunca un traslado), con
  `POST /api/v1/organizations/:organizationId/assets/:assetId/movements`;
- registrar una inspección, con
  `POST /api/v1/organizations/:organizationId/maintenance/inspections`.

Las dos últimas exigen además el permiso del rol, como en la web. Toda otra ruta
con sesión que modifica datos responde 403 al token de la aplicación, se envíe o
no un origen. Las rutas públicas, como iniciar sesión o aceptar una invitación,
no miran el token. Si una solicitud trae un token en `Authorization`, la cookie
no cuenta.

Una ruta que exige sesión responde 403 cuando no hay una válida y 503 cuando no
pudo comprobarla (por ejemplo, sin conexión a la base de datos); en ese caso la
sesión sigue abierta.

`GET /api/v1/session` dice de quién es la sesión: `account` (`id` y `email`) y
`organizations` (`id`, `name` y `role` de cada una), ordenadas por nombre. Solo
requiere una sesión válida; sin organizaciones, la lista está vacía.

Las categorías y los lugares del inventario usan rutas bajo
`/api/v1/organizations/:organizationId/`, disponibles con el login habilitado.
Cualquier miembro puede leerlos. Crear y modificar exige el rol `Administrador`
o `EncargadoMaterial` (permiso `inventory:manage`), JSON y el origen de
`APP_PUBLIC_URL`; el rol se vuelve a comprobar al guardar, de modo que quien lo
pierde mientras tanto recibe 403. No hay rutas para eliminar. Un dato no válido
responde 400; un identificador que no existe en la organización responde 404. La
auditoría registra cada creación y cada cambio con el nombre, el grupo o el
lugar superior anteriores y nuevos; pedir lo que ya tiene no cambia ni registra
nada.

Los nombres se guardan en forma Unicode NFC, sin espacios en los extremos y con
cada serie de espacios interiores reducida a uno. Tienen de 1 a 100 caracteres,
en una sola línea, sin caracteres de control ni mitades sueltas de un carácter
(sustitutos UTF-16), y con al menos uno visible. Para saber si dos nombres son
el mismo se comparan en minúsculas.

`GET categories` lista las categorías (`id`, `group` y `name`) y
`POST categories`, con `group` y `name`, crea una. `PATCH categories/:categoryId`
cambia el nombre, el grupo o ambos. Los grupos son fijos: `MaterialMayor`
(Material Mayor), `MaterialMenor` (Material Menor) y `EppEra` (EPP y ERA). El
nombre es único en la organización sin distinguir mayúsculas (409). El grupo
no cambia bajo los carros: una categoría de carros que tienen contenido sigue
siendo `MaterialMayor`, y una categoría de activos que están dentro de un carro
no pasa a serlo (409 en ambos casos; lo eliminado no cuenta). Cada
organización parte con esta lista, que puede modificar:

- Material Mayor: Carro bomba, Carro escala, Unidad de rescate y Vehículo.
- Material Menor: Pitón, Manguera, Motobomba y Generador.
- EPP y ERA: ERA, Cilindro, Máscara, Casco y Uniforme estructural.

`GET places` devuelve el árbol de lugares como una lista (`id`, `parentId` y
`name`; `parentId` es `null` en los lugares raíz) y `POST places`, con `name` y,
opcionalmente, `parentId`, crea uno. `PATCH places/:placeId` cambia el nombre,
el lugar superior o ambos; `"parentId": null` lo convierte en raíz. El nombre es
único entre los lugares del mismo nivel, raíces incluidas, sin distinguir
mayúsculas (409). Un lugar no puede moverse dentro de sí mismo ni de uno que
contiene (409).

El registro de personas, las que reciben material tengan o no una cuenta, usa
la misma dirección base y las mismas condiciones de acceso. `GET people` lo
lista por nombre (`id`, `name`, `rut`, `active` y `userId`) con
`Cache-Control: no-store`, porque son datos personales. `POST people`, con
`name` y `rut` y, opcionalmente, `userId`, registra una persona, que queda
activa; cualquier otro campo se ignora.
`PATCH people/:personId` cambia solo lo enviado: `name`, `rut`, `active` y
`userId`, donde `"userId": null` quita el vínculo. El RUT se acepta con o sin
puntos, con su guion y su dígito verificador (módulo 11), y se guarda sin
puntos y con la K en mayúscula, como `12345678-5`; es único en la organización
(409). `userId` es el identificador de un miembro de la organización, y cada
miembro es una persona como máximo (404 si no es de la organización, 409 si ya
es otra persona). Una persona no se elimina: se deja inactiva con
`"active": false`, y conserva su historial. Al quitar a un miembro, su persona
queda y solo se borra el vínculo.

`POST people/:personId/erasure` elimina los datos personales de una persona
(Ley 21.719): el nombre pasa a «Persona eliminada», el RUT queda en `null`, la
persona queda inactiva y sus movimientos se conservan. Solo la pide un
`Administrador` y no se puede deshacer: ni la API ni la base permiten cambiar
después esa fila. Responde 409 si la persona tiene material asignado o está
vinculada a un miembro; repetirlo no cambia nada. No reescribe las notas ni los
motivos escritos a mano, que pueden contener nombres. La auditoría registra quién creó o cambió a
una persona y qué campos cambiaron, pero nunca su nombre ni su RUT: un registro
no se puede modificar y no podría anonimizarse después.

Los activos usan la misma dirección base, con las mismas condiciones de acceso.
`GET assets` lista los activos, del más reciente al más antiguo, y
`GET assets/:assetId` entrega uno; los eliminados no aparecen y responden 404.
`POST assets` crea uno y exige `code`,
`name`, `categoryId` y `state`, más `placeId` o `containerId`. `PATCH assets/:assetId` cambia solo
los campos enviados, y las reglas se aplican al activo que resulta. Los demás
campos son opcionales y `null` los vacía. La auditoría registra el activo
completo, antes y después de cada cambio.

- `code`: de 1 a 50 letras (de la `a` a la `z`, `á`, `é`, `í`, `ó`, `ú`, `ü` y
  `ñ`, en minúscula o mayúscula), números y `-`, `_`, `.` o `/`. Se guarda como
  se escribe, sin espacios en los extremos, y es único entre los activos no
  eliminados de la organización sin distinguir mayúsculas (409).
- `name`, `brand`, `model` y `serialNumber`: la regla de los nombres.
- `state`: `OPERATIVO` o `EN_MANTENCION`. `DE_BAJA` solo lo da la baja. Un activo
  está `EN_MANTENCION` solo mientras tiene una orden de trabajo abierta (ver
  «Mantenciones»): crearlo en `EN_MANTENCION` le abre una orden correctiva con el
  motivo «Activo registrado en mantención», y después `PATCH` no cambia el
  estado: enviar uno distinto responde 400 sin cambiar nada, y enviar el que ya
  tiene no cambia nada. Quien administra el inventario lo pasa a mantención
  abriendo una orden.
- `acquisitionDate` y `expiryDate`: una fecha real `AAAA-MM-DD`, de los años
  1000 a 9999.
- `cost` y `residualValue`: pesos enteros de 0 a 999999999999. El valor residual
  es 0 si no se indica, no supera el costo y sin costo debe ser 0.
- `usefulLifeMonths`: meses, un número entero mayor que 0.
- `placeId` y `containerId`: un activo está en un lugar o dentro de un carro,
  nunca en ambos ni en ninguno (400). Se piden al crearlo, uno solo de los dos;
  después `PATCH` no los cambia, y enviar cualquiera de ellos responde 400 sin
  cambiar nada: el activo se mueve con un traslado (ver más abajo). Un carro
  es un activo de una categoría de `MaterialMayor`, que está en un lugar y no
  está eliminado ni `DE_BAJA` (409 si no lo es; 404 si no existe, está eliminado
  o es de otra organización). Lo que va dentro de un carro no es `MaterialMayor`
  (409), de modo que un carro nunca está dentro de otro. Lo que está dentro no
  tiene lugar propio: está donde está el carro, y mover el carro lo mueve.

`GET assets` responde `{ "assets": [...], "containers": [...], "nextCursor": ... }` con hasta 50
activos por página. `nextCursor` es un texto opaco que se envía como `cursor`
para pedir la página siguiente, y es `null` en la última. El orden es fijo
(fecha de registro y luego identificador), de modo que ningún activo se repite
ni se omite entre páginas, aunque se agreguen o eliminen otros mientras tanto.
`containers` trae `id`, `code`, `name` y `placeId` de los carros de los activos
de la página, para decir dónde está cada uno. Todos los parámetros son
opcionales y se combinan:

- `q`: el texto que se busca en el código, el nombre y el número de serie, sin
  distinguir mayúsculas ni tildes (`piton` encuentra «Pitón»; `ñ` se busca como
  `n`). Se separa en palabras y el activo debe tenerlas todas, en cualquier
  orden. Hasta 100 caracteres y 8 palabras; `%` y `_` se buscan como caracteres.
- `categoryId`: la categoría.
- `placeId`: el lugar, e incluye los lugares que están dentro de él y lo que
  está dentro de los carros de esos lugares.
- `containerId`: lo que está dentro de ese carro.
- `state`: `OPERATIVO`, `EN_MANTENCION` o `DE_BAJA`. Sin este parámetro la lista
  no incluye los activos `DE_BAJA`.
- `acquiredFrom` y `acquiredTo`: adquiridos entre esos días (`AAAA-MM-DD`),
  ambos incluidos. Puede enviarse uno solo. Un activo sin esa fecha no aparece.
- `expiresFrom` y `expiresTo`: lo mismo con la fecha de vencimiento.
- `cursor`: el `nextCursor` de la página anterior.

Una consulta que no cumple estas reglas responde 400 y no lista nada.

Cada activo tiene un token para su código QR: 128 bits aleatorios en base64url
(22 caracteres), único entre todas las organizaciones. Lo genera la API, y la
migración `9c_asset_qr_token` asigna uno a cada activo que ya existía. Se guarda
tal cual, porque por sí solo no da acceso y la etiqueta debe poder imprimirse de
nuevo. `GET assets/:assetId` lo entrega como `qrToken` a cualquier miembro; la
lista, las respuestas de creación y de edición y la auditoría no lo incluyen, y
`POST assets` y `PATCH` ignoran el que se envíe. Las respuestas que incluyen el
token llevan `Cache-Control: no-store`.

Para una etiqueta perdida o dañada, `POST assets/:assetId/qr`, sin cuerpo, con
el permiso `inventory:manage` y desde el origen de `APP_PUBLIC_URL`, genera un
token nuevo y responde 200 con el activo y su `qrToken`. El anterior deja de
funcionar de inmediato. Un activo `DE_BAJA` responde 409. La auditoría registra
`asset.qr_regenerated` con el activo, sin ningún token.

Las planchas de etiquetas son un PDF A4 que genera `POST
/api/v1/organizations/:organizationId/labels`, con el permiso `inventory:manage`
y desde el origen de `APP_PUBLIC_URL`. El cuerpo lleva `size`, el lado del QR en
centímetros (2, 3 o 5), y una sola de estas selecciones:

- `assetIds`: los activos elegidos.
- `placeId`: los activos de ese lugar y de sus lugares interiores, incluido lo
  que está dentro de sus carros.
- `containerId`: lo que está dentro de ese carro, sin el carro.

Cada QR lleva solo la dirección de `APP_PUBLIC_URL` seguida de `q/{token}`, con
corrección de errores Q, y debajo van el código completo y el nombre del activo
(un nombre largo termina en puntos suspensivos). Las etiquetas salen ordenadas
por código, con líneas de corte: 35 por página de 2 cm, 20 de 3 cm y 9 de 5 cm,
para papel común o adhesivo de hoja completa. Imprima a tamaño real (100 %), sin
«ajustar a la página», o los QR saldrán de otro tamaño. Lo que se elige de un
lugar o de un carro no incluye activos `DE_BAJA` ni eliminados. La respuesta es
`etiquetas.pdf` con `Cache-Control: no-store`; generarla no cambia nada y no
queda en la auditoría. Los caracteres que la tipografía no tiene (emojis o escrituras como
la china o la árabe) salen como un recuadro; el QR no depende de ellos.

| Respuesta | Causa                                                                     |
| --------- | ------------------------------------------------------------------------- |
| 400       | Cuerpo que no cumple estas reglas.                                        |
| 404       | Activo, lugar o carro inexistente, eliminado o de otra organización.      |
| 409       | Un activo elegido está `DE_BAJA`, no hay activos o son más de 500.        |
| 503       | Ya se está generando otra plancha (con `Retry-After`), o falló generarla. |

La API genera una plancha a la vez, en un hilo aparte para seguir atendiendo: 500
etiquetas toman unos segundos y unos cientos de MB de memoria, que el proceso
puede seguir ocupando después.
El registro de la API anota `Label sheet failed: <detalle>`, sin tokens, cuando
no se puede generar.

La baja y la eliminación exigen el permiso `inventory:manage` (`Administrador` y
`EncargadoMaterial`) y el origen de `APP_PUBLIC_URL`, como el resto de los
cambios.

- `POST assets/:assetId/decommission` da de baja el activo: es definitiva. Pide
  `decommissionedOn`, un día real `AAAA-MM-DD` que no sea futuro (según el día UTC
  del servidor) ni anterior a la fecha de adquisición del activo, y
  `decommissionReason`, el motivo: de 1 a 500 caracteres, que pueden ser varias
  líneas. Responde 200 con el activo, que pasa a `DE_BAJA` y desde entonces
  lleva ambos campos al final (los demás activos no los tienen). Lo que no
  cumple estas reglas responde 400 y no cambia nada. El activo se conserva en el
  historial y en los listados que piden el estado `DE_BAJA`, y su código sigue
  ocupado. La auditoría registra `asset.decommissioned` con el estado anterior,
  el día y el motivo. Un carro con contenido no se da de baja hasta vaciarlo
  (409), ni un activo asignado hasta que vuelva (409), ni uno con una orden de
  trabajo abierta hasta que se cierre (409). La baja de lo que está dentro de un
  carro lo saca de él, al lugar del carro, en el mismo cambio, y la auditoría
  registra ambos.
- Un activo `DE_BAJA` no se edita (409), no recibe un QR nuevo (409), no se da
  de baja otra vez (409) ni se elimina (409). Su QR sigue leyéndose. La base de
  datos lo hace cumplir con un disparador: ninguna instrucción `UPDATE` puede
  cambiar una fila `DE_BAJA`, tampoco con el rol de la API, que además no puede
  borrarla ni desactivar el disparador. Por lo mismo, un `UPDATE` de toda la
  tabla falla completo si alcanza una fila `DE_BAJA`: debe excluirlas.
- `DELETE assets/:assetId`, sin cuerpo, elimina un activo registrado por error y
  responde 200 con `{ "deleted": true }`. Deja de aparecer en la lista, en su
  página y en la lectura de su QR (404), y su código puede usarse de nuevo. Una
  baja no es un error de registro, así que un activo `DE_BAJA` no se elimina.
  Tampoco un carro con contenido, hasta vaciarlo (409), ni un activo con algún
  movimiento (409), alguna orden de trabajo, abierta o cerrada (409), o alguna
  inspección (409), aunque no haya abierto una orden: queda en el historial, y la
  salida es darlo de baja. La auditoría registra
  `asset.deleted` con el activo tal como era.

Al actualizar, aplique la migración y reinicie la API: una versión anterior no
asigna tokens, así que desde esa migración ya no puede crear activos.

La migración `9g_asset_containers` agrega `containerId` y deja `placeId`
opcional; ningún activo existente cambia, porque todos están en un lugar. La
base de datos hace cumplir las reglas de los carros con restricciones y
disparadores (un lugar o un carro, un carro vivo de `MaterialMayor`, un carro
con contenido que no se da de baja, no se elimina ni cambia de grupo), de modo
que valen también para lo que llegue a la tabla por otra vía. Los disparadores
no bloquean: cuando dos cambios simultáneos pasan por la tabla sin la API, no
los ordenan. Eso lo hace el bloqueo de la organización, que toman todas las
rutas de la API. Una versión anterior de la API no entiende a un activo sin
lugar: aplique la migración y la API nueva juntas.

Los movimientos registran lo que se hace con un activo: se asigna a una persona,
se devuelve y se traslada. Usan la misma dirección base, JSON y el origen de
`APP_PUBLIC_URL`, y se registran con el permiso `movement:record`, que tienen
`Administrador`, `EncargadoMaterial` y `Operador` (distinto de
`inventory:manage`); el rol se vuelve a comprobar al guardar, de modo que quien lo
pierde mientras tanto recibe 403. Leer necesita `read`.

`POST assets/:assetId/movements` registra uno. El cuerpo lleva `operationId`, un
UUID que elige el cliente, y `kind`, que es `assignment`, `return` o `transfer`.
Responde 201 con `{ "movement": { ... } }`. La fecha es la del servidor y nunca
se envía, salvo en lo hecho sin señal (abajo); tampoco se responde quién lo
registró.

- `assignment`: pide `personId`, y admite `dueOn`, el día comprometido para
  devolverlo (`AAAA-MM-DD`, no anterior a hoy según el día UTC del servidor, lo
  que se exige solo a un movimiento nuevo), y
  `note`, de 1 a 500 caracteres como el motivo de una baja. El activo conserva
  su lugar. No se asigna un activo que no esté `OPERATIVO` (`EN_MANTENCION` o
  `DE_BAJA`), que ya esté asignado ni un carro, ni a una persona inactiva (409).
- `return`: cierra la asignación vigente (409 si el activo no está asignado) y
  admite `note` y, si se nombra dónde queda, `placeId` o `containerId`, uno solo.
  Sin ninguno, el activo vuelve al lugar o carro donde se quedó.
- `transfer`: pide exactamente uno, `placeId` o `containerId`, y mueve el activo
  con las reglas de los carros de arriba, de modo que lo que está dentro de un
  carro se mueve con él. No se traslada un activo asignado hasta que vuelva ni
  uno `DE_BAJA`, ni a donde ya está (409).

Un activo asignado no cambia a una categoría de `MaterialMayor` con `PATCH`
mientras no vuelva (409): un carro no se asigna. Cambiar a otra categoría, o
cambiar a `MaterialMayor` lo que nadie tiene, funciona como siempre.

Un cuerpo que no cumple estas reglas responde 400, y una persona, lugar o carro
que no existe, está eliminado o es de otra organización responde 404; en ambos
casos no cambia nada. Repetir una solicitud con el mismo `operationId` y el mismo
contenido responde 200 con el movimiento ya registrado y no registra nada, aunque
el día de devolución ya haya pasado; el mismo `operationId` con otro contenido
responde 409. Dos solicitudes simultáneas
con el mismo `operationId` registran un solo movimiento.

`GET assets/:assetId/movements` responde `{ "holder": ..., "movements": [...] }`:
`holder` es `{ personId, since, dueOn }` si el activo está asignado y `null` si
no, y `movements` trae todos los movimientos, del más reciente al más antiguo.
`GET people/:personId/holdings` responde `{ "holdings": [...] }`, lo que la
persona tiene asignado ahora (`assetId`, `code`, `name`, `since` y `dueOn`). Las
dos llevan `Cache-Control: no-store`. Un movimiento responde `id`, `operationId`
(el que envió quien lo registró), `kind`,
`assetId`, `personId`, `from` y `to` (cada uno `{ placeId, containerId }` o
`null`), `dueOn`, `note` y `recordedAt`.

`GET offline/assets` responde `{ "assets": [...] }` con lo que la aplicación
guarda para trabajar sin señal: cada activo no eliminado, como lo responde
`GET assets/:assetId` (incluido el token de su QR), más `holder` y
`lastOperationId`, el `operationId` de su último movimiento o `null`. Todo se
lee en un mismo instante. Lo puede pedir quien tiene permiso de lectura, que ya
puede leer lo mismo activo por activo, y lleva `Cache-Control: no-store`.

La bitácora no se modifica ni se borra: la base de datos lo hace cumplir con un
disparador, también en modo réplica, y el rol de la API solo puede agregar y
leer. Una asignación se cierra una sola vez: otro disparador impide reabrirla o
cerrarla con otro movimiento, también al rol de la API, que solo puede
completar la columna que la cierra. Un activo asignado a alguien tiene una sola asignación abierta, también
para quien escriba en la tabla sin pasar por la API. La auditoría registra
`movement.assigned`, `movement.returned` y `movement.transferred` solo con
identificadores: nunca la nota, que es texto libre y puede nombrar personas.

Lo que la app hace sin señal llega más tarde. En esos movimientos e
inspecciones el cuerpo lleva además `secondsAgo`, los segundos enteros que
pasaron desde que se hizo, como los cuenta el teléfono al enviar, hasta 30 días.
El servidor resta ese tiempo a su propio reloj, de modo que un teléfono con la
hora mal puesta no cambia nada, y guarda también cuándo llegó. Solo el token de
la app puede enviarlo; desde la web responde 400. Las fechas que se muestran
(`recordedAt`, `since`, `signedAt`, la pantalla, el PDF) son las de cuando
ocurrió, y el día de devolución se compara con el día en que se entregó.

Un movimiento hecho sin señal lleva también `after`: el `operationId` del último
movimiento del activo que el teléfono conocía, o `null` si no conocía ninguno.
Si el activo tiene otro movimiento después, no se aplica y responde 409
(`The asset has moved since`): se decidió sobre algo que ya no es así. No se
comparan relojes, solo cuál fue el último.

Lo que se hizo sin señal y el estado de las cosas rechaza (409, o 404 cuando lo
que nombra ya no está) no se pierde: se guarda para quien gestiona el
inventario, con lo pedido, quién, cuándo ocurrió y por qué no, y la respuesta lo
dice con `"kept": true`. No cambia nada más. Reenviarlo, también sin
`secondsAgo`, responde el mismo motivo y queda guardado una sola vez, aunque
para entonces pudiera aplicarse. No se
guarda lo que no se puede leer (400), lo que la cuenta no puede hacer (403) ni
lo rechazado al registrar en línea.

Una inspección hecha sin señal lleva además `items`, el texto de cada ítem que
mostró la app, en su orden (400 sin él). Si no son los de la pauta que tiene el
activo cuando llega, porque se reemplazó o porque el activo cambió de categoría,
se rechaza como pauta cambiada (`checklist_changed`), aunque la versión
coincida.

Con `inventory:manage` (`Administrador` y `EncargadoMaterial`):

- `GET discrepancies` responde `{ "discrepancies": [...] }`, las que no se han
  revisado, desde la que más espera, hasta 100. Cada una lleva `id`, `kind`
  (`assignment`, `return` o `inspection`), `asset`, `reason`, `occurredAt`,
  `receivedAt`, `by` (`name` de la persona vinculada a la cuenta, o `null`, y su
  `role`) y `asked` (`person`, `destination`, `dueOn`, `note` y `results`).
- `POST discrepancies/:discrepancyId/closure` la marca como revisada (solo desde
  la web) y responde 200, también si ya lo estaba. No registra nada más: lo que
  haya que corregir se registra a mano.

La auditoría registra `discrepancy.recorded` y `discrepancy.closed` con el
activo y el tipo, nunca lo pedido. La migración `9q_discrepancies` crea la tabla
con su seguridad a nivel de fila: el rol de la API no cambia ni borra lo
guardado, solo lo marca como revisado.

La migración `9p_action_time` agrega las columnas para ambas fechas; no cambia
datos existentes. Aplique la migración y la API nueva juntas.

La migración `9i_movements` crea las tablas `Movement` y `Assignment` con su
seguridad a nivel de fila; no cambia datos existentes. Se aplica completa o no
cambia nada; si falla, corrija la causa, márquela como revertida con
`corepack pnpm --filter @fireguard/api exec prisma migrate resolve --rolled-back
9i_movements` y vuelva a migrar. Aplique la migración y la API nueva juntas: una
API anterior acepta `placeId` y `containerId` en `PATCH` y movería activos sin
dejar movimiento.

La migración `9j_maintenance` crea las tablas `MaintenancePlan` y `WorkOrder` con
su seguridad a nivel de fila, y abre una orden correctiva para cada activo que
hoy está `EN_MANTENCION` y no está eliminado, con el motivo «Activo en
mantención antes de las órdenes de trabajo». La auditoría la registra como
`work_order.opened`, sin cuenta. Los activos no cambian. Se aplica completa o no
cambia nada: mientras corre, bloquea los cambios a la tabla de activos, y una API
que siga en marcha espera y encuentra después los estados y las órdenes juntos.
Si falla, corrija la causa, que queda en el registro de PostgreSQL, márquela
como revertida con `corepack pnpm --filter @fireguard/api exec prisma migrate
resolve --rolled-back 9j_maintenance` y vuelva a migrar. Aplique la migración y
la API nueva juntas: una API anterior sigue cambiando el estado de un activo sin
orden, y dejaría activos en mantención que no la tienen.

La migración `9k_inspections` crea las tablas `Checklist` e `Inspection` con su
seguridad a nivel de fila; no cambia datos existentes. Una pauta es una lista de
1 a 50 ítems por categoría y se reemplaza completa. Una inspección no se
modifica ni se borra: la base de datos lo hace cumplir con un disparador, también
en modo réplica, y el rol de la API solo puede agregar y leer. Se aplica completa
o no cambia nada; si falla, corrija la causa, márquela como revertida con
`corepack pnpm --filter @fireguard/api exec prisma migrate resolve --rolled-back
9k_inspections` y vuelva a migrar.

Las mantenciones se organizan en planes y órdenes de trabajo, bajo
`/api/v1/organizations/:organizationId/maintenance/`, con las mismas reglas de
JSON y de origen (`APP_PUBLIC_URL`) que el resto. Administrar planes y órdenes
exige el permiso `maintenance:manage` (`Administrador` y `EncargadoMaterial`), que
se vuelve a comprobar al guardar: quien lo pierde mientras tanto recibe 403.
Leer necesita `read`. Una solicitud que no cumple las reglas responde 400, y lo
que no existe, está eliminado o es de otra organización responde 404; en ambos
casos no cambia nada. Los rechazos por una regla de mantención responden 409 con
`message` y `reason`.

Un plan tiene un nombre y cubre una categoría (sus activos de hoy y los que
lleguen) o un activo puntual, no ambos; se repite cada cierto número de meses
(`intervalMonths`, de 1 a 1200) o de días (`intervalDays`, de 1 a 36500), uno solo
de los dos, y lleva `firstDate`, el día (`AAAA-MM-DD`) en que vence para un activo
al que nunca se le hizo. Las fechas son días de calendario en `America/Santiago`:
sumar meses se detiene a fin de mes, así que 31/01 más un mes es 28/02.

- `POST maintenance/plans` crea un plan con `name`, `categoryId` o `assetId`, un
  intervalo y `firstDate`; responde 201 con `{ "plan": { ... } }`. Una categoría o
  un activo que no existe (404) o un activo `DE_BAJA` (409, `asset_decommissioned`)
  no se cubre. Lo demás que se envíe se ignora.
- `PATCH maintenance/plans/:planId` cambia solo los campos enviados: `name`,
  `firstDate`, `active` y un intervalo (enviar uno deja el otro vacío). Lo que cubre
  un plan no cambia: enviar `categoryId` o `assetId` responde 400. Un plan
  archivado (`active: false`) deja de vencer y no recibe órdenes, y puede volver a
  activarse. Lo que ya tiene el plan no cambia nada ni deja auditoría.
- `GET maintenance/plans` responde `{ "plans": [...] }`, los de la organización,
  archivados incluidos, por nombre; `GET maintenance/plans/:planId` responde
  `{ "plan": { ... } }`. Ambas llevan `Cache-Control: no-store`. Un plan responde
  `id`, `name`, `categoryId`, `assetId`, `intervalMonths`, `intervalDays`,
  `firstDate`, `active` y `createdAt`.
- `GET maintenance/due` responde `{ "due": [...] }`, la lista de lo vencido y lo
  por vencer, calculada al consultar: nada se guarda ni se generan órdenes solas.
  Para cada plan activo y cada activo que cubre (no eliminado ni dado de baja; uno
  `EN_MANTENCION` sí), la próxima fecha `dueOn` es la de la última orden
  preventiva realizada de ese plan para ese activo más el intervalo, y la
  `firstDate` del plan si no hay ninguna. Cada elemento trae `planId`,
  `planName`, `assetId`, `assetCode`, `assetName`, `dueOn`, `lastDoneOn` y
  `overdue`, que es verdadero cuando `dueOn` es anterior a hoy en
  `America/Santiago` (hoy no está atrasado). Va ordenada de la fecha más
  próxima a la más lejana, y lleva `Cache-Control: no-store`.

Una orden de trabajo es de un activo y es preventiva, de un plan, o correctiva,
con un motivo. Queda abierta hasta que se marca realizada o anulada, y entonces es
definitiva: la base de datos no deja cambiarla. Mientras un activo tiene una orden
abierta está `EN_MANTENCION`, y al cerrar la última vuelve a `OPERATIVO`; quién lo
tiene asignado es independiente, así que un activo asignado puede entrar en
mantención sin que lo devuelvan.

- `POST maintenance/orders` abre una orden. El cuerpo lleva `kind` (`preventive` o
  `corrective`) y `assetId`; una preventiva lleva además `planId` y una correctiva
  `reason`, de 1 a 500 caracteres como el motivo de una baja. Responde 201 con
  `{ "order": { ... } }` y el activo pasa a `EN_MANTENCION`. Con `doneOn`, un día
  `AAAA-MM-DD` de hoy o anterior (según `America/Santiago`; uno futuro responde
  400), se registra directo como realizada, para la historia o para una mantención
  rápida como un cambio de aceite: el estado del activo no cambia, porque la orden
  nunca estuvo abierta. No hay orden para un activo `DE_BAJA` (409,
  `asset_decommissioned`), de un plan archivado (409, `plan_archived`) ni de un plan
  que no cubre el activo (409, `asset_not_covered`).
- `POST maintenance/orders/:orderId/complete` la marca realizada el día `doneOn`
  del cuerpo, o hoy en `America/Santiago` si no se envía; no puede ser futuro
  (400). Una orden preventiva realizada mueve la próxima fecha de su plan para ese
  activo. Una orden ya cerrada responde 409 (`order_closed`).
- `POST maintenance/orders/:orderId/cancel`, sin cuerpo, la anula: no mueve la
  próxima fecha de ningún plan. Una orden ya cerrada responde 409
  (`order_closed`).
- `GET maintenance/orders` responde `{ "orders": [...], "nextCursor": ... }`, de a
  50, de la más reciente a la más antigua. Filtra por `status` (`open`, `done` o
  `cancelled`), `assetId` y `planId`; `cursor` es el `nextCursor` de la página
  anterior, y `null` indica la última. `GET maintenance/orders/:orderId` responde
  `{ "order": { ... } }`. Ambas llevan `Cache-Control: no-store`. Una orden responde
  `id`, `kind`, `status`, `assetId`, `assetCode`, `assetName`, `planId`,
  `planName`, `reason`, `doneOn`, `openedAt` y `closedAt`; quién la abrió y quién
  la cerró se guarda y se audita, pero no se responde.

Cada categoría puede tener una pauta de inspección: una lista de 1 a 50 ítems,
en el orden en que se revisan, cada uno con su texto (hasta 200 caracteres) y si
es crítico.

- `GET maintenance/checklists/:categoryId` responde `{ "checklist": { ... } }`, con
  `categoryId`, `version`, `items` (cada uno `text` y `critical`) y `updatedAt`, o
  `{ "checklist": null }` si la categoría no tiene pauta. Lleva
  `Cache-Control: no-store`. Una categoría que no es de la organización responde 404.
- `PUT maintenance/checklists/:categoryId` fija la pauta con `items` y reemplaza la
  anterior completa; exige `maintenance:manage`. La primera vez es la versión 1 y
  cada reemplazo suma uno. Reemplazarla no cambia ninguna inspección ya hecha,
  porque cada una guarda su propia copia de los ítems.

Una inspección es de un activo y se hace contra la pauta de su categoría. La
registra quien tiene `inspection:record` (`Administrador`, `EncargadoMaterial` y
`Operador`), y el permiso se vuelve a comprobar al guardar. No se inspecciona un
activo `DE_BAJA` (409, `asset_decommissioned`) ni uno cuya categoría no tiene pauta
(409, `no_checklist`).

- `POST maintenance/inspections` registra una inspección. El cuerpo lleva
  `operationId` (un UUID del cliente: reenviarlo no repite la inspección, y otro
  activo u otra cuenta con el mismo responde 409, `operation_reused`), `assetId`,
  `version` (la de la pauta que se leyó; si cambió responde 409,
  `checklist_changed`) y `results`, uno por ítem y en el mismo orden, cada uno con
  `answer` (`CUMPLE`, `NO_CUMPLE` o `NO_APLICA`) y `note` (hasta 500 caracteres;
  obligatoria si no cumple). Responde 201 con `{ "inspection": { ... } }`. Si un
  ítem crítico no cumple, la inspección queda `REPROBADA` y, en la misma
  operación, el activo pasa a `EN_MANTENCION` y se abre una orden correctiva que
  nombra los ítems fallidos (`correctiveOrderId`); si el activo ya estaba en
  mantención, se abre igual. Un ítem no crítico que no cumple queda en los
  resultados y no abre nada.
- `GET maintenance/inspections` responde `{ "inspections": [...], "nextCursor": ... }`,
  de a 50, de la más reciente a la más antigua; filtra por `assetId` y `cursor` es
  el `nextCursor` anterior. `GET maintenance/inspections/:inspectionId` responde
  `{ "inspection": { ... } }`. Ambas llevan `Cache-Control: no-store`.

Una inspección responde `id`, `assetId`, `assetCode`, `assetName`, `outcome`
(`APROBADA` o `REPROBADA`), `results` (una copia de los ítems de ese día, con
`text`, `critical`, `answer` y `note`), `correctiveOrderId` y `signature`: el rol
que tenía la cuenta al firmar, la hora del servidor (`signedAt`) y el nombre de la
persona vinculada a la cuenta (`name`), que se lee al responder y no se copia en
la inspección, de modo que puede anonimizarse; si no hay persona vinculada, es
`null`. Una inspección no se modifica ni se borra, ni siquiera con el rol de la
API. La firma manuscrita en pantalla queda para la fase 3.

La auditoría registra `checklist.replaced` con la categoría, la versión y cuántos
ítems hay y cuántos son críticos, y `inspection.recorded` con el activo, el
resultado y la orden que abrió, nunca los textos ni las notas, que son texto
libre; la orden correctiva se registra como `work_order.opened`.

La auditoría registra `maintenance_plan.created` y `maintenance_plan.updated`
con lo que cubre el plan, el intervalo, la fecha y si está activo, nunca su
nombre, que es texto libre; `changed` nombra los campos que cambiaron. Para las
órdenes registra `work_order.opened`, `work_order.done` y `work_order.cancelled`
con el activo, el tipo, el plan y el estado en que quedó el activo, nunca el
motivo; una orden registrada ya realizada solo tiene `work_order.done`.

`GET /api/v1/qr/:token` resuelve un token escaneado. La dirección no lleva la
organización: exige una sesión válida y responde `organizationId` y `assetId`
cuando la cuenta puede leer la organización del activo. Un token desconocido,
mal escrito, reemplazado, de un activo eliminado o de una organización ajena
responde el mismo 404, de modo que la respuesta no revela si existe. Sin sesión
responde 403 y, si no puede comprobar la sesión o la membresía, 503. Cuando la
búsqueda falla, el registro de la API indica el tipo de error y sus códigos, sin
el token ni el mensaje de la base.

### Almacenamiento de fotografías

Las fotografías de los activos se guardan en un servidor compatible con S3
(Silo, en desarrollo local). La API las sube, las muestra y las quita, y la web
lo hace desde la página de cada activo (ver «Inventario», en «Web»).

La API lee estos ajustes del entorno. Si falta uno o es inválido, arranca de
todos modos sin las rutas de fotografías (responden 404) y avisa en el registro
`Photos disabled: …`, que nombra el ajuste y nunca su valor:

| Ajuste                 | Qué es                                                                                                                                                   |
| :--------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `S3_ENDPOINT`          | Dirección que usa la API, por ejemplo `http://127.0.0.1:9000`. Solo el origen: sin ruta, parámetros ni credenciales.                                     |
| `S3_PUBLIC_ENDPOINT`   | Dirección que alcanza el navegador: la firma de una dirección cubre su host. Debe ser HTTPS, salvo que sea de este equipo (ver abajo).                   |
| `S3_BUCKET`            | Nombre del bucket. La API no lo crea: en local, créelo desde la consola de Silo (`http://127.0.0.1:9001`) con `MINIO_ROOT_USER` y `MINIO_ROOT_PASSWORD`. |
| `S3_ACCESS_KEY_ID`     | Clave de acceso. En producción, una con permiso solo sobre el bucket.                                                                                    |
| `S3_SECRET_ACCESS_KEY` | Clave secreta.                                                                                                                                           |
| `S3_REGION`            | Opcional; por defecto, `us-east-1`.                                                                                                                      |

`S3_PUBLIC_ENDPOINT` puede omitirse solo si `S3_ENDPOINT` es HTTPS o de este
equipo (`localhost`, `127.0.0.1` o `[::1]`); en ese caso toma su valor. Ningún
ajuste admite espacios ni caracteres de control en una dirección o en una clave,
las direcciones no admiten el puerto 0, y el bucket no puede tener forma de
dirección IP ni usar los prefijos y sufijos que S3 reserva (`xn--`, `sthree-`,
`-s3alias`).

Una fotografía solo llega al almacenamiento después de pasar por `sharp`, que
la dibuja de nuevo como WebP: no copia nada de la original, de modo que se
pierden el EXIF (incluidas las coordenadas GPS), el XMP, el IPTC y el perfil de
color, y la original no se guarda en ningún lado. Antes aplica la orientación
que registró la cámara y reduce la imagen a 1600 px por lado como máximo, sin
agrandarla. Acepta JPEG, PNG y WebP, y lo decide por los primeros bytes del
archivo, no por su nombre ni por el tipo que declare: SVG, GIF, TIFF, PDF y HEIC
se rechazan sin llegar a un decodificador.

Rechaza también un archivo de más de 10 MB, una imagen de más de 50 millones de
píxeles o con un lado de más de 16.384, y un archivo que no puede decodificar
(por ejemplo, uno cortado a la mitad), sin intentar repararlo. Los límites se
comprueban antes de decodificar, porque un PNG de pocos KB puede ocultar millones
de píxeles y decodificarlos es lo que consume memoria; por la misma razón
procesa como máximo dos imágenes a la vez y las demás esperan su turno. `sharp`
recibe además un límite de 20 segundos por imagen; no se ha comprobado que ese
límite interrumpa todas las etapas de la decodificación. Un daño
que el decodificador tolera (un PNG sin su marca final, algunos bytes alterados
en un JPEG) no se detecta: la imagen se acepta y se dibuja de nuevo. De una
imagen animada queda solo el primer cuadro.

Las direcciones que muestran una fotografía están firmadas y duran cinco
minutos. Una clave del almacenamiento solo admite segmentos de letras, dígitos,
punto, guion y guion bajo: sin `..`, partes vacías ni barra inicial. La de una
fotografía se forma solo con identificadores
(`organizations/…/assets/…/….webp`), así que la base de datos no guarda
direcciones. Cada escritura o borrado tiene 30 segundos como máximo, reintentos
incluidos.

#### Rutas de fotografías

Bajo `/api/v1/organizations/:organizationId/assets/:assetId/photos`. Verlas
exige el permiso `read` (todos los roles) y cambiarlas, `inventory:manage`
(`Administrador` y `EncargadoMaterial`) y el origen de `APP_PUBLIC_URL`.

- `GET` responde `{ "photos": [{ "id", "main", "url" }] }`, de la más antigua a
  la más nueva. Cada `url` es una dirección firmada: quien la tenga ve la
  fotografía hasta que venza. Firmarla no llama al almacenamiento.
- `POST` agrega una. El cuerpo es `multipart/form-data` con un solo archivo en
  el campo `photo` y ningún otro campo; responde 201 con `{ "photo": … }`. La
  primera fotografía de un activo es la principal.
- `POST :photoId/main`, sin cuerpo, elige la principal y responde 200 con
  `{ "photo": … }`. Elegir la que ya lo es no cambia nada.
- `DELETE :photoId`, sin cuerpo, la quita y responde 200 con
  `{ "deleted": true }`. Si era la principal, pasa a serlo la más antigua de las
  que quedan.

Un activo tiene cinco fotografías como máximo y una sola principal; la base de
datos lo hace cumplir (cada una ocupa un lugar del 0 al 4, único por activo). Un
activo `DE_BAJA` conserva y muestra sus fotografías, pero no se agregan, eligen
ni quitan (409). Un activo eliminado o de otra organización responde 404; las
fotografías de un activo eliminado quedan en el almacenamiento, porque todavía
no se ha definido cuándo borrarlas. La auditoría registra `asset.photo_added`,
`asset.photo_removed` y `asset.main_photo_changed` con el activo y los
identificadores de las fotografías, nunca la imagen.

| Respuesta | Cuándo                                                                                      |
| :-------- | :------------------------------------------------------------------------------------------ |
| 400       | No llega un solo archivo en `photo`, o la imagen no se puede decodificar.                   |
| 409       | El activo ya tiene cinco fotografías o está `DE_BAJA`.                                      |
| 413       | El archivo pasa de 10 MB, o la imagen, de los límites de píxeles.                           |
| 415       | El cuerpo no es `multipart/form-data`, o el archivo no es JPEG, PNG ni WebP.                |
| 429       | La cuenta ya tiene tres subidas en curso.                                                   |
| 503       | Hay demasiadas subidas a la vez, o falló el almacenamiento o el procesamiento en el equipo. |

La API recibe como máximo 8 subidas a la vez por proceso, porque cada una
mantiene hasta 10 MB en memoria mientras espera su turno. La siguiente se
rechaza antes de leer su cuerpo, con 503 y `Retry-After: 5`. El lugar se libera
cuando termina el trabajo, aunque el cliente se haya ido antes. Un cliente que
envía muy despacio ocupa el suyo mientras su solicitud siga abierta; por eso una
misma cuenta tiene como máximo 3 de esos lugares, y la siguiente se rechaza con
429 y `Retry-After: 5`.

El objeto se escribe antes que su fila y se borra si la fila no se guarda. Al
quitar una fotografía se borra primero la fila; si el objeto no se puede borrar,
la solicitud responde 200 igualmente. El adaptador del almacenamiento solo
informa el código del fallo (`NoSuchBucket`, `AccessDenied`, `ECONNREFUSED`), sin
el texto que respondió el servidor, y son estas rutas las que lo anotan:

- `Photo storage failed: <código>` cuando el fallo impide terminar la solicitud
  (responde 503).
- `Photo object may be left in the storage: <clave> (<código>)` cuando puede
  haber quedado un objeto sin fila. Nada lo borra automáticamente.
- `Photo processing failed: <detalle>` cuando el equipo no pudo procesar la
  imagen (memoria, disco temporal o tiempo; responde 503).
- `Photo refused: <detalle>` (advertencia) cuando la imagen no se pudo
  decodificar: sirve para reconocer un fallo del equipo que se presente como un
  archivo dañado.

El detalle es el del decodificador, en una línea y recortado; el cliente nunca lo
recibe.

La migración `9h_asset_photos` crea la tabla de fotografías con su seguridad a
nivel de fila; no cambia datos existentes. Se aplica completa o no cambia nada;
si falla, corrija la causa, márquela como revertida con `corepack pnpm --filter
@fireguard/api exec prisma migrate resolve --rolled-back 9h_asset_photos` y
vuelva a migrar.

Silo reemplaza a MinIO para el desarrollo local porque la imagen comunitaria
oficial de MinIO ya no está disponible para descarga anónima. Esta configuración
es para desarrollo local, no para producción.

### Importación del inventario desde Excel

Bajo `/api/v1/organizations/:organizationId/imports`, con el permiso
`inventory:manage` (`Administrador` y `EncargadoMaterial`). Los dos `POST` exigen
además el origen de `APP_PUBLIC_URL`. La importación solo crea activos: un código
que ya existe es un error de su fila. No crea categorías, lugares ni personas.

- `GET template` descarga `plantilla-inventario.xlsx`: una hoja con los quince
  encabezados y ninguna fila. Responde con `Cache-Control: no-store`.
- `POST review` revisa un archivo y no guarda nada. El cuerpo es
  `multipart/form-data` con un solo archivo en el campo `file` y ningún otro
  campo. Responde 200 con
  `{ "summary": { "assets", "assignments", "inCarts" }, "errors": [...] }`.
  `summary` cuenta las filas sin errores.
- `POST` (sin `review`) importa el mismo cuerpo: vuelve a validar y guarda todo o
  nada. Responde 201 con `{ "summary": … }`, o 409 con `{ "message", "errors" }`
  si alguna fila tiene errores, y entonces no guarda nada.

Se lee la primera hoja. La fila 1 tiene los encabezados, en cualquier orden y sin
distinguir mayúsculas ni espacios alrededor; las filas en blanco se saltan sin
cambiar el número de las demás. `codigo`, `nombre`, `categoria` y `estado` deben
estar; las otras columnas pueden faltar.

| Columna              | Obligatoria               | Contenido                                                       |
| :------------------- | :------------------------ | :-------------------------------------------------------------- |
| `codigo`             | Sí                        | El código del activo, con las reglas de la pantalla.            |
| `nombre`             | Sí                        | El nombre.                                                      |
| `categoria`          | Sí                        | El nombre de una categoría existente.                           |
| `ubicacion`          | Salvo que haya contenedor | La ruta completa del lugar: `Cuartel Central > Sala > Estante`. |
| `marca`              | No                        |                                                                 |
| `modelo`             | No                        |                                                                 |
| `numero_serie`       | No                        |                                                                 |
| `estado`             | Sí                        | `OPERATIVO` o `EN_MANTENCION`, escrito así. `DE_BAJA` no entra. |
| `fecha_adquisicion`  | No                        | Texto `DD/MM/AAAA` o una celda de fecha.                        |
| `costo_clp`          | No                        | Pesos enteros: un número o dígitos sin separadores.             |
| `vida_util_meses`    | No                        | Meses enteros.                                                  |
| `valor_residual_clp` | No (0)                    | Pesos enteros, no más que el costo.                             |
| `fecha_vencimiento`  | No                        | Como `fecha_adquisicion`.                                       |
| `asignado_a_rut`     | No                        | El RUT de una persona activa: registra su asignación.           |
| `contenedor_codigo`  | En vez de `ubicacion`     | El código de un carro que existe o de otra fila del archivo.    |

Las categorías y los lugares se reconocen por su nombre y las personas por su
RUT, con las mismas equivalencias que en las pantallas; los códigos, sin
distinguir mayúsculas. Un activo eliminado no ocupa su código. Cada activo
cumple las reglas de uno creado en la pantalla, y cada asignación, las de una
hecha a mano, sin fecha de devolución ni nota; en particular, un activo con
`estado` `EN_MANTENCION` recibe una orden correctiva abierta, con el motivo
«Activo registrado en mantención». Un código que sea un número se lee
como sus dígitos; para conservar ceros iniciales, la celda debe ser de texto.

Las fórmulas no se calculan: se lee el resultado que el archivo trae guardado.
Una celda sin un valor que leer, porque su fórmula dio error (`#N/A`,
`#DIV/0!`) o se guardó sin resultado, es `invalid`, nunca una celda vacía, y su
fila no cuenta como en blanco. En un encabezado, el archivo se rechaza con
`unknown_columns` y la letra de la columna. Una fórmula cuyo resultado es un texto
vacío sí es una celda vacía. Un valor con caracteres de control tampoco se
guarda: es `invalid`.

`errors` trae todos los errores de todas las filas, ordenados por fila y por
columna, como `{ "row", "column", "reason" }`; `row` es el número de la fila en la
hoja.

| `reason`             | Qué pasa                                                           |
| :------------------- | :----------------------------------------------------------------- |
| `required`           | Falta un dato obligatorio.                                         |
| `invalid`            | El valor no se puede guardar.                                      |
| `code_taken`         | Un activo que no está eliminado ya tiene ese código.               |
| `code_repeated`      | El código ya está en una fila anterior del archivo.                |
| `unknown_category`   | No existe una categoría con ese nombre.                            |
| `unknown_place`      | No existe un lugar con esa ruta completa.                          |
| `unknown_cart`       | No hay un activo ni una fila con ese código.                       |
| `not_a_cart`         | No es un carro: de `MaterialMayor`, en un lugar y sin dar de baja. |
| `cannot_be_inside`   | Un activo de `MaterialMayor` no va dentro de un carro.             |
| `two_locations`      | La fila tiene `ubicacion` y `contenedor_codigo`.                   |
| `unknown_person`     | No hay una persona con ese RUT.                                    |
| `inactive_person`    | La persona está inactiva.                                          |
| `cannot_be_assigned` | El activo no está `OPERATIVO` o es un carro.                       |
| `decommissioned`     | El estado es `DE_BAJA`.                                            |

Un archivo que no se puede tomar responde 400 con
`{ "message", "reason", "columns"? }` y no se miran sus filas.

| `reason`           | Qué pasa                                                                      |
| :----------------- | :---------------------------------------------------------------------------- |
| `unreadable`       | No es un `.xlsx` legible, está cifrado o tardó más de 20 segundos en leerse.  |
| `expands_too_much` | Sus partes XML pasan de 20 MB, o leerlo pide más de 256 MB de memoria.        |
| `missing_columns`  | Falta una columna obligatoria (`columns` dice cuáles).                        |
| `unknown_columns`  | Hay un encabezado desconocido o sin valor, o datos sin encabezado (su letra). |
| `repeated_columns` | Un encabezado está dos veces.                                                 |
| `empty`            | No hay filas con datos.                                                       |
| `too_many_rows`    | Hay más de 1.000 filas con datos.                                             |

Además, un archivo de más de 2 MB responde 413 y un cuerpo que no es
`multipart/form-data`, 415. La API recibe a la vez como máximo 2 archivos por
proceso y uno por cuenta, entre revisar e importar: lo demás se rechaza antes de
leer su cuerpo, con 429 (la cuenta) o 503 (el proceso) y `Retry-After: 5`.

Cada archivo se lee en un proceso aparte, sin las variables de entorno de la API
y con límites de tiempo y memoria; un archivo hostil solo termina ese proceso. En
un equipo con volcados de memoria activados, puede quedar uno de ese proceso.

La importación escribe en una sola transacción, con la organización bloqueada y
el rol comprobado de nuevo. La auditoría registra `asset.created` por cada activo
y `movement.assigned` por cada asignación, como al hacerlo en la pantalla. Si no
llega la respuesta, repetir la importación no duplica nada: si ya se había
guardado, responde 409 con `code_taken` en cada fila. No hay migración nueva.

Un archivo de 1.000 filas tarda varios segundos, con la organización bloqueada.
Mientras tanto, los demás cambios de esa organización (activos, movimientos,
categorías, lugares, personas, miembros e invitaciones) esperan su turno, hasta
60 segundos, en vez de fallar.

### Exportación del inventario a Excel

`GET /api/v1/organizations/{id}/exports/inventory` responde `inventario.xlsx` con
todos los activos que `GET assets` lista para los mismos parámetros, sin
`cursor`: no solo la primera página. Exige el permiso `inventory:manage`, no
cambia nada y no queda en la auditoría.

Las columnas son las de la plantilla de importación, más `valor_actual_clp`, que
dice «Sin datos» cuando falta alguno para calcularlo y queda vacío en un activo
`DE_BAJA`. Para volver a importar el archivo hay que quitar esa columna, que la
importación no acepta. Los textos se guardan como texto, así que un nombre que
empieza con `=` no se ejecuta como fórmula. Una fecha anterior al 1 de marzo de
1900, que Excel no tiene bien, va escrita como `DD/MM/AAAA`.

`write-excel-file` lleva un parche en `patches/`: sin él, un texto como
`constructor` deja el archivo ilegible.

| Respuesta | Causa                                                  |
| --------- | ------------------------------------------------------ |
| 400       | Parámetros que la lista no acepta, o `cursor`.         |
| 403       | Sin sesión, o sin permiso para administrar inventario. |
| 404       | Organización inexistente o ajena.                      |
| 503       | Ya se está generando otra (con `Retry-After`).         |

### Hoja de cargo e historial de un activo

`GET /api/v1/organizations/{id}/people/{personId}/holdings/sheet` responde
`hoja-de-cargo.pdf`: la persona, su RUT, los activos que tiene ahora con la fecha
desde la que los tiene y la de devolución, cuántos son y las líneas para firmar.

`GET /api/v1/organizations/{id}/assets/{assetId}/history` responde
`historial-del-activo.pdf`: qué activo es y en qué estado está, y lo más
reciente primero sus movimientos, sus órdenes de trabajo, sus inspecciones con
cada ítem y, si está dado de baja, cuándo y por qué. No incluye el vencimiento,
la ubicación actual, el costo ni las fotografías. Un activo eliminado no tiene
historial.

Ambos exigen el permiso `inventory:manage`, no cambian nada y no quedan en la
auditoría. Se genera un documento a la vez por organización y tres en total.

| Respuesta | Causa                                                                                                    |
| --------- | -------------------------------------------------------------------------------------------------------- |
| 403       | Sin sesión, o sin permiso para administrar inventario.                                                   |
| 404       | Persona, activo u organización inexistente o ajena.                                                      |
| 503       | Ya se está generando otro documento de la organización o hay tres en curso (con `Retry-After`), o falló. |

### Alertas

El servidor, con el inicio de sesión configurado, registra una vez al día las
alertas de cada organización desde las 07:00 de Santiago. Si a esa hora estaba
apagado, las registra al levantar ese mismo día; un día que no estuvo encendido
no se recupera, pero los avisos por vencer son franjas y el siguiente los
alcanza. Varias instancias a la vez no repiten nada.
Si una organización falla, se registra con su identificador y se reintenta cada
minuto; las demás siguen.

| Qué avisa                        | Cuándo                                                              |
| -------------------------------- | ------------------------------------------------------------------- |
| Mantención por vencer            | 30 a 16, 15 a 8 y 7 a 0 días antes                                  |
| Activo por vencer (`expiryDate`) | las mismas franjas                                                  |
| Mantención o activo vencido      | desde el día siguiente a la fecha                                   |
| Préstamo no devuelto             | desde el día siguiente a la fecha comprometida                      |
| Inspección con falla crítica     | en la corrida siguiente, aunque su orden correctiva ya esté cerrada |

Una falla resuelta antes de la corrida se avisa si la inspección es posterior a
la corrida anterior (en la primera corrida de una organización, desde ayer). Cada
causa avisa una sola vez por etapa. Los activos eliminados o dados de baja no
avisan.

La web y la aplicación móvil muestran en «Avisos», a cualquier integrante, lo que
sigue vigente hoy:
`GET /api/v1/organizations/{id}/alerts` lo calcula al consultarlo, con las reglas
de arriba, así que un aviso desaparece al devolver el activo, hacer la
mantención, cambiar la fecha de vencimiento o cerrar la orden correctiva. Una
falla ya resuelta no aparece ahí, solo en el correo. No hay marca de leído.

Con la configuración SMTP completa (la de las invitaciones), cada corrida que
deja avisos nuevos envía un solo correo por persona y organización con todos ellos: a
los encargados de material con cuenta y, si no hay ninguno, a los administradores.
Quien deja la organización no recibe nada. Un envío fallido se reintenta con
esperas crecientes, desde un minuto hasta una hora, durante dos días. Cada
sección del correo lista hasta 50 avisos y cuenta el resto. Sin SMTP la API
registra `Alert email disabled` y los avisos se guardan igual.

La migración `9l_alerts` crea las tablas `Alert` y `AlertRun` con su seguridad a
nivel de fila, y la función `organizations_due_for_alerts`, que solo responde qué
organizaciones faltan en el día. La migración `9m_alert_emails` crea la tabla
`AlertEmail` y la función `claim_due_alert_email`, que toma un envío pendiente y
responde solo su organización. Ninguna cambia datos existentes. Cada una se
aplica completa o no cambia nada; si falla, corrija la causa, márquela como
revertida con
`corepack pnpm --filter @fireguard/api exec prisma migrate resolve --rolled-back
9l_alerts` (o `9m_alert_emails`) y vuelva a migrar.

### Valorización

`GET /api/v1/organizations/{id}/valuation` responde el valor actual del
inventario (`total`), cuántos activos suma (`valued`) y cuántos deja afuera por
falta de datos (`withoutData`). `GET .../assets/{id}/valuation` responde el de un
activo (`currentValue`). Los lee cualquier integrante.

El valor es `max(residual, costo × (1 − meses / vida útil))`, en pesos enteros, y
se calcula al consultarlo con el día de Santiago. Un mes cuenta cuando se cumple
su día, o el último día de un mes más corto. Sin costo, fecha de adquisición o
vida útil no hay valor: `currentValue` es `null` y la web dice «Sin datos». Un
activo adquirido después de hoy vale su costo. Los activos `DE_BAJA` no tienen
valor ni entran en el total, y los eliminados tampoco.

## Web

La web (`apps/web`) usa React, Vite, Tailwind CSS y shadcn/ui. Permite ingresar,
elegir una organización cuando la cuenta pertenece a varias, administrar su
inventario, abrir un activo por su código QR y cerrar la sesión. La web y la API
comparten un mismo origen, porque la API solo acepta cambios que vengan de
`APP_PUBLIC_URL`.

### Instalar en el teléfono

La web se puede instalar como una aplicación desde su dirección `https:`. En
Android, con Chrome, desde el menú del navegador; en iPhone, con Safari, desde el
botón de compartir, agregándola a la pantalla de inicio. Instalada se abre sin la
barra del navegador, pero sigue necesitando conexión: no hay uso sin conexión.

El manifiesto y los íconos están en `apps/web/public`. Los PNG se generan desde
`icons/icon.svg`, un dibujo provisorio que se puede reemplazar por el emblema del
cuerpo de bomberos.

### Inventario

Dentro de una organización, la página de inicio es la lista de activos. Las
direcciones siguientes parten de `/organizaciones/:organizationId`:

- Activos: la lista en la raíz; `activos/nuevo`, `activos/importar`,
  `activos/:assetId` y `activos/:assetId/editar`.
- Categorías, por grupo: `categorias`, `categorias/nueva` y
  `categorias/:categoryId/editar`.
- Lugares, en árbol: `lugares`, `lugares/nuevo` y `lugares/:placeId/editar`.
- Personas, las que reciben material: `personas`, `personas/nueva` y
  `personas/:personId/editar`.
- Mantenciones: `mantenciones` (lo pendiente), `mantenciones/ordenes`,
  `mantenciones/planes`, `mantenciones/planes/nuevo`,
  `mantenciones/planes/:planId/editar`, `mantenciones/pautas` y
  `mantenciones/pautas/:categoryId`.
- Avisos: `avisos` (lo que sigue vigente).
- Reportes: `reportes` (el valor actual del inventario).

La lista muestra 50 activos por vez, los más recientes primero, y «Cargar más»
trae los siguientes. Se busca por código, nombre o número de serie, sin
distinguir mayúsculas ni tildes, y se filtra por categoría, lugar (que incluye
los lugares que contiene), estado y rangos de fecha de adquisición y de
vencimiento; sin filtro de estado no aparecen los activos `DE_BAJA`. Lo que se pide queda en la dirección, por ejemplo
`?buscar=pitón&categoria=…&lugar=…&estado=de-baja` (`operativo`,
`en-mantencion` o `de-baja`), más `adquirido-desde`, `adquirido-hasta`,
`vence-desde` y `vence-hasta` (`AAAA-MM-DD`), así que puede guardarse, compartirse y volver
atrás. Lo que la dirección diga y no pueda pedirse, como un identificador
inválido o un estado desconocido, se ignora; una búsqueda de más de 100
caracteres o de más de 8 palabras distintas, o un rango de fechas al revés, se
avisa y no se envía.

«Exportar a Excel» genera `inventario.xlsx` con todos los activos de la lista que
se está viendo, con sus filtros y no solo los que se muestran. Aparece solo para
quien administra el inventario.

En la página de una persona con material asignado, quien administra el
inventario tiene «Hoja de cargo (PDF)», para imprimirla y firmarla. La ficha de un
activo tiene, para los mismos, «Historial completo (PDF)».

La lista de personas muestra a todas, también a las inactivas, que llevan la
marca «Inactiva», y las busca por nombre o por RUT mientras se escribe, sin
distinguir mayúsculas ni tildes y con el RUT escrito con o sin puntos. Una
búsqueda que no parece un RUT, como «kevin», solo se compara con los nombres,
y lo escrito queda en la dirección (`?q=`). El RUT se muestra con puntos y
guion (`12.345.678-5`) y se envía como la API lo guarda; el formulario avisa
antes de enviar si no es válido. Solo el `Administrador` puede leer a los
miembros de la organización, así que solo a él se le ofrece vincular la cuenta
de un miembro; las cuentas ya vinculadas a otra persona aparecen
deshabilitadas, y editar a una persona sin ese campo no cambia su vínculo.

Solo `Administrador` y `EncargadoMaterial` ven las acciones para crear y editar,
y la API rechaza de todos modos los cambios de los demás roles. Un activo
`DE_BAJA` no se puede editar. Las fechas son días de calendario, sin zona
horaria, y se muestran como `DD-MM-AAAA`; los montos son pesos chilenos enteros.
La web no guarda datos de la sesión ni del inventario en `localStorage` ni
`sessionStorage`.

En la página de un activo, quien administra el inventario puede darlo de baja o
eliminarlo; ambas acciones piden confirmación en la misma página. La baja pide
la fecha (de hoy hacia atrás, y no antes de la adquisición) y el motivo (hasta
500 caracteres, con al menos uno visible); es definitiva, y después la página
muestra la fecha y el motivo y ya no ofrece editar, generar otro código ni
eliminar. La eliminación es para un activo registrado por error: lo quita de los
listados y de la página, y su código puede volver a usarse. Mientras una de las
dos está en curso, la página del activo no ofrece la otra. La fecha de hoy es la
del reloj del navegador, y el servidor compara con la suya (UTC): si la
diferencia hace que la rechace, la web avisa que el servidor no aceptó la fecha.

Un activo está en un lugar o dentro de un carro. Al crearlo, el formulario ofrece
«En un lugar» o «Dentro de un carro» y envía solo lo elegido (la API vacía lo otro);
al editarlo ya no ofrece ni envía dónde está, y dice que para cambiarlo se use
«Trasladar» en la ficha del activo (ver «Movimientos»); tampoco ofrece ni envía
el estado, que desde entonces cambian las órdenes de trabajo, no el formulario;
los carros que ofrece son los activos de categorías de Material Mayor que no
están dados de baja, y sin ninguno la opción aparece deshabilitada. En la lista
y en la página, lo que está dentro de un carro muestra el carro y su lugar
(«Carro B-1 · Sala de máquinas»), y filtrar por un lugar trae también lo que
está en los carros de ese lugar. La página de un activo de Material Mayor que
no está dado de baja lista su contenido, de a 50 por vez, y la de lo que está
dentro enlaza al carro. Los rechazos de la API sobre carros se distinguen por
su razón: dar de baja o eliminar un carro con contenido (hay que vaciarlo
antes), poner Material Mayor dentro de un carro, y cambiar el grupo de una
categoría cuyos carros tienen contenido, o cuyos activos están dentro de carros.
Una prueba lee esas razones del código de la API, para que una redacción
distinta no las confunda. La web y la API de los carros se publican juntas: la
web anterior descarta la lista completa si un activo está dentro de un carro.

Antes de cada guardado, la web comprueba que la sesión siga siendo de la cuenta
que muestra la pantalla, porque otra ventana del navegador puede haberla
cambiado. Si cambió, no envía nada, descarta lo escrito y lo avisa.

La página de un activo muestra sus fotografías a todos los roles, con la
principal marcada. Quien administra el inventario puede agregar una (de a una por
vez), elegir la principal y quitarlas, con confirmación; en un activo `DE_BAJA`
solo se ven. El formulario declara únicamente JPEG, PNG y WebP, para que un
iPhone entregue JPEG y no HEIC; eso debe comprobarse en un teléfono real. Un
archivo de más de 10 MB se rechaza sin enviarlo, y una subida espera hasta cinco
minutos. Cuando la API está ocupada (429 o 503) la web lo dice y no reintenta
sola; si no llega respuesta, avisa que no se pudo confirmar, porque reenviar
podría agregar la misma fotografía dos veces. Donde la API no tiene
almacenamiento, la sección dice que las fotografías no están disponibles.

El navegador carga las imágenes directamente desde `S3_PUBLIC_ENDPOINT`. Como la
web va por HTTPS, esa dirección debe ser HTTPS para cualquier otro equipo; una
dirección HTTP solo sirve en el mismo equipo del almacenamiento. Si hay un proxy
delante de la API, su límite de tamaño de solicitud debe admitir archivos de
10 MB.

### Importar desde Excel

«Importar desde Excel», en la lista de activos, abre `activos/importar`. Solo
`Administrador` y `EncargadoMaterial` ven el enlace; con otro rol, esa dirección
muestra «Sin permiso», como las demás pantallas de cambios.

«Obtener plantilla» pide el archivo con los encabezados y lo ofrece como un
enlace para descargar (`plantilla-inventario.xlsx`). Lo que admite cada columna
está en [Importación del inventario desde Excel](#importación-del-inventario-desde-excel).

Se elige un archivo `.xlsx`, de hasta 2 MB y 1.000 filas, y se pulsa «Revisar».
Uno de más de 2 MB se rechaza sin enviarlo. La revisión no guarda nada y muestra
todos los errores, por fila, columna y motivo, o cuántos activos, activos dentro
de carros y asignaciones se crearían. «Importar» aparece solo después de una
revisión sin errores de ese mismo archivo; elegir otro, o volver a abrir el
selector, empieza de nuevo. Si el archivo cambió en el equipo después de
elegirlo, el navegador no deja leerlo: la web no envía nada y pide elegirlo otra
vez (comprobado en Chromium).

Al importar, la API vuelve a validar y guarda todo o nada. Si algo cambió desde
la revisión, la web muestra los errores y no se crea nada; si se guardó, dice qué
se creó y el inventario se vuelve a leer. Cuando la API está ocupada (429 o 503),
la revisión sigue valiendo y se puede pulsar «Importar» de nuevo; la web no
reintenta sola. Si no llega respuesta, avisa que no se pudo confirmar: revisar
otra vez el mismo archivo lo aclara, porque si se importó, cada fila dirá que su
código ya existe. Repetir no duplica nada. Revisar e importar esperan hasta cinco
minutos. Una prueba lee del código de la API los motivos de rechazo, para que
cada uno tenga su texto.

### Movimientos

La ficha de un activo tiene la sección «Movimientos», para todos los roles que
pueden leer: dice a quién está asignado el activo («Asignado a Ana Pérez desde el
05-12-2026. Debe volver el 10-12-2026.») o que no lo está, y lista su historial,
del más reciente al más antiguo, con la fecha y la hora del navegador, a quién se
asignó, de dónde a dónde se trasladó y la nota. Solo `Administrador`,
`EncargadoMaterial` y `Operador` (permiso `movement:record`) ven los botones para
registrar; `Consulta` no los ve. El `Operador` registra movimientos pero no
edita, y la API comprueba el rol de nuevo al guardar. Cada botón aparece solo si
la API lo aceptaría:

- «Asignar»: un activo `OPERATIVO`, que no sea un carro y no esté asignado. Pide
  la persona (solo las activas), la fecha de devolución, que es opcional y no
  puede ser anterior a hoy, y una nota opcional de hasta 500 caracteres. El
  activo conserva su lugar.
- «Devolver»: un activo asignado. Por omisión vuelve donde estaba («Donde
  estaba»); también puede dejarse en otro lugar o dentro de un carro.
- «Trasladar»: un activo que no esté asignado ni `DE_BAJA`, a un lugar o dentro de
  un carro (un carro solo va a un lugar, y lo que tiene dentro va con él).

Los tres formularios dicen antes de enviar lo que falta y llevan el foco al
primer campo marcado. Cada envío lleva un `operationId` que genera el navegador;
si no llega respuesta, la web avisa que no se pudo confirmar y que puede enviarlo
de nuevo sin cambiar nada: el mismo envío conserva su `operationId` y la API lo
registra una sola vez. Cambiar algo del formulario es otra solicitud y usa otro.
Un doble clic envía una sola vez. Los rechazos de la API se distinguen por su
razón (por ejemplo, que el activo ya está asignado, que la persona está inactiva
o que ya está en ese lugar), y lo escrito se conserva. Después de cada intento la
ficha, el historial y lo que tiene la persona se leen de nuevo. Una prueba lee
las razones del código de la API, para que una redacción distinta no las confunda.

Un activo asignado no se traslada, no se da de baja ni se elimina hasta que
vuelva, y uno con movimientos no se elimina: se da de baja. Quien tiene un
activo asignado se ve en la página de la persona (`personas/:personId`, a la que
lleva su nombre en la lista), en «Material asignado», con un enlace a cada activo
y los días en que se asignó y debe volver. La web y la API de los movimientos se
publican juntas: la web anterior sigue enviando el lugar al editar un activo, que
la API nueva rechaza.

### Por revisar

Quien gestiona el inventario tiene además «Por revisar»: lo que se registró sin
señal y no se pudo aplicar (por ejemplo, una entrega de un activo que mientras
tanto se asignó a otra persona), con quién lo hizo, cuándo, qué pidió y por qué
no. No se corrige solo: se registra a mano lo que haga falta y se marca como
revisada.

### Mantenciones

«Mantenciones», en el menú del inventario, abre `mantenciones`, con tres pantallas
que se alternan arriba: «Pendientes», «Órdenes» y «Planes». Todos los roles que
pueden leer las ven; solo `Administrador` y `EncargadoMaterial` (permiso
`maintenance:manage`) ven «Nuevo plan», «Editar», los botones que cambian
órdenes y una cuarta pantalla, «Pautas», y con otro rol las direcciones de los
formularios muestran «Sin permiso». La API comprueba el rol de nuevo al guardar.

«Pendientes» tiene las «Órdenes abiertas» y, debajo, lo que vence: en «Vencidas»
y «Por vencer», cada activo de cada plan activo con el día en que vence y cuándo
se hizo por última vez, con un enlace al activo. La API lo calcula al pedirlo: no
se guarda nada ni se abren órdenes solas, y un activo dado de baja no aparece.
«Planes» lista todos, también los archivados.

Un plan lleva nombre, lo que cubre, cada cuánto se repite (de 1 a 1.200 meses o
de 1 a 36.500 días) y la «Primera fecha», el día en que vence para un activo al
que nunca se le hizo; puede ser pasada, y así se carga lo ya hecho. Cubre una
categoría, que se elige en el formulario, o un activo puntual, al que se llega con
`mantenciones/planes/nuevo?activo=<id>` y que el formulario nombra; un activo de
baja o inexistente no tiene formulario. Lo que cubre un plan no se edita, como en
la API. Editar envía solo lo que cambió, y avisa si no cambió nada. Desmarcar
«Plan activo» lo archiva: deja de vencer y puede volver a activarse. Los
formularios dicen antes de enviar lo que falta y llevan el foco al primer campo
marcado, y los rechazos de la API se dicen con su razón; una prueba lee del código
de la API la razón del activo dado de baja y las reglas de un plan.

Una orden es preventiva, de un plan, o correctiva, con el motivo por el que se
necesitó. Está abierta hasta que se marca realizada o se anula, y entonces queda
cerrada para siempre. Un activo está «En mantención» solo mientras tiene una
orden abierta: al cerrar la última vuelve a «Operativo». El estado se elige solo
al crear un activo (uno creado «En mantención» recibe su orden) y la edición ya
no lo cambia. En «Pendientes» y en la ficha de cada activo, quien
administra las mantenciones ve en cada orden abierta «Marcar realizada», que pide
el día en que se hizo (hoy por omisión, nunca uno futuro), y «Anular», que
pregunta antes. «Órdenes» es el historial, de la más reciente a la más antigua,
con «Cargar más» cada 50 y el filtro «Estado» (`?estado=abiertas`, `realizadas` o
`anuladas`); `?activo=<id>` lo limita a un activo, y lo que la dirección diga y
no pueda pedirse se ignora. Cada formulario de un cambio dice cómo terminó; si la
orden se cerró en otro lado mientras tanto, lo dice la lista, porque la orden ya
no está en ella.

La ficha de un activo tiene la sección «Mantención» con sus órdenes abiertas y,
para quien administra las mantenciones y mientras el activo no esté de baja:

- «Enviar a mantención»: abre una orden correctiva con el motivo (hasta 500
  caracteres) y el activo queda en mantención.
- «Registrar mantención realizada»: para algo que ya se hizo, de uno de los planes
  activos que cubren al activo, con el día en que se hizo. La orden nace cerrada,
  mueve la próxima fecha del plan solo para ese activo y no lo pasa a mantención.
  Solo aparece si algún plan activo lo cubre.
- «Crear un plan para este activo» lleva al formulario de un plan que lo cubre.

Enviar el mismo formulario dos veces abre dos órdenes: la API no tiene un
`operationId` para ellas, así que, si no llega respuesta, la web avisa que no pudo
confirmarlo y pide revisar las órdenes antes de enviarla otra vez. Una prueba lee
del código de la API los motivos de rechazo, y otra el lector de órdenes, para
que lo que envían los formularios sea lo que la API lee.

Cada categoría puede tener una pauta de inspección: de 1 a 50 ítems, en el orden
en que se revisan, cada uno con su texto (hasta 200 caracteres) y si es crítico.
«Pautas» lista las categorías por grupo y cada una abre su pauta, donde quien
administra las mantenciones agrega, sube, baja y quita ítems y los marca como
críticos; guardar la reemplaza completa y suma una versión, y no cambia ninguna
inspección ya hecha, porque cada una guarda su propia copia de los ítems. Una
categoría sin pauta lo dice, y su pauta se crea ahí mismo.

La ficha de un activo tiene además la sección «Inspecciones». Quien puede firmar
una inspección (`inspection:record`: `Administrador`, `EncargadoMaterial` y
`Operador`) ve «Inspeccionar» mientras el activo no esté de baja. El formulario
muestra los ítems de la pauta de su categoría; cada uno se responde «Cumple»,
«No cumple» o «No aplica», sin que nada venga elegido, y «No cumple» exige una
nota. Antes de enviar, la web dice qué ítem falta y lleva el foco a él. Una
inspección se envía una sola vez bajo su propio `operationId`: si no llega
respuesta y se envía lo mismo otra vez, la API no la registra dos veces. Si la
pauta cambió mientras se completaba, la API lo rechaza, la web carga la nueva y
las respuestas empiezan de cero; si la categoría ya no tiene pauta, lo dice.

Si un ítem crítico no cumple, la inspección queda reprobada y, en la misma
operación, el activo pasa a «En mantención» y se abre una orden correctiva que
nombra los ítems fallidos; la web lo dice al terminar y vuelve a leer el activo y
sus órdenes. Un ítem que no es crítico y no cumple queda en los resultados y no
abre nada, y también lo dice. El historial de cada activo lista sus inspecciones,
de la más reciente a la más antigua y con «Cargar más» cada 50, y cada una
despliega su resultado, quién la firmó y qué se encontró ítem por ítem. La firma
es la cuenta, el rol que tenía y la hora del servidor; el nombre es el de la
persona vinculada a la cuenta, y si no la hay se dice solo el rol. La firma
manuscrita en pantalla queda para la fase 3. Quien solo lee ve el historial y
nada para cambiar.

### Códigos QR

La ficha de un activo muestra su QR a todos los roles, también si está
`DE_BAJA`. El QR contiene solo la dirección pública de la aplicación seguida de
`/q/{token}`. La web toma esa dirección del navegador: es el origen de
`APP_PUBLIC_URL`, el único desde el que la API acepta ingresar. Por eso la web
debe publicarse en la raíz del dominio; no admite una ruta en
`APP_PUBLIC_URL`.

`Administrador` y `EncargadoMaterial` pueden generar un código nuevo, salvo en
un activo `DE_BAJA`. La web pide confirmarlo, porque la etiqueta anterior deja
de funcionar de inmediato. Mientras la solicitud está en curso, la web no dibuja
el código ni permite pedir otro, aunque se salga de la ficha y se vuelva a entrar
sin recargar la página. Salvo que el servidor la rechace, después muestra el
vigente solo tras volver a leerlo; si no puede confirmar que se generó, lo dice. Un código reemplazado desde otro
dispositivo puede seguir a la vista hasta que la ficha se vuelva a leer.

`/q/{token}` abre la ficha del activo y la reemplaza en el historial. Si el
código no se puede abrir, el mensaje es el mismo exista o no; ante un fallo
temporal, ofrece volver a cargar sin cerrar la sesión.

Quien no tiene sesión ingresa y vuelve a la dirección escaneada. Solo se vuelve
a una dirección `/q/` de la propia aplicación, guardada en la entrada del
historial y no en la dirección, de modo que un enlace externo no puede fijarla;
cualquier otro ingreso lleva donde siempre. Si la sesión terminó en esa
dirección y quien ingresa es otra cuenta, tampoco la sigue, salvo que antes se
haya recargado la página, porque entonces ya no se sabe de quién era la sesión.

#### Imprimir etiquetas

`Administrador` y `EncargadoMaterial` generan las planchas desde tres partes, con
un QR de 2, 3 (por defecto) o 5 cm:

- la lista de activos: se marcan uno a uno, o todos los que se muestran;
- los lugares: «Etiquetas» imprime todo lo que hay en un lugar, con sus lugares
  interiores y sus carros;
- la ficha de un carro con contenido: imprime lo que hay dentro, no el carro.

La selección de la lista vale solo para la búsqueda que se ve: al cambiarla se
empieza de nuevo. Con más de 500 elegidos la web lo avisa y no pide nada.

El PDF se ofrece como un enlace para descargar (`etiquetas.pdf`); no se abre ni
se descarga solo. Al cambiar el tamaño o la selección deja de ofrecerse y hay que
generarlo otra vez. Debe imprimirse a tamaño real (100 %), sin «ajustar a la
página», o los QR saldrían de otro tamaño.

#### Escanear con la cámara

«Escanear código QR», en el encabezado de la organización y en la elección de
organización, abre `/escanear`: usa la cámara trasera y, al leer el código de un
activo, abre su ficha. La imagen se procesa en el navegador y no se envía ni se
guarda. La cámara se libera al leer el código de un activo, al salir de la
pantalla o si la lectura falla.

Solo se sigue un código que diga exactamente la dirección de la propia
aplicación seguida de `/q/{token}`; cualquier otro se informa y no se abre. Un
permiso denegado, la falta de cámara, una cámara que se interrumpe o un
navegador que no la ofrece se explican en pantalla, y queda siempre la opción de
leer la etiqueta con la cámara del teléfono.

El navegador solo entrega la cámara en una dirección segura: HTTPS, o
`localhost` en desarrollo. No hay funcionamiento sin conexión en esta entrega. La lectura usa `jsqr`, que se descarga recién al abrir la cámara;
si no llega a cargar, la pantalla pide recargar la página.

### En desarrollo

1. Configure en la API `APP_DATABASE_URL` y
   `APP_PUBLIC_URL=https://localhost:5173/`, y arránquela con
   `corepack pnpm --filter @fireguard/api build` y
   `corepack pnpm --filter @fireguard/api start`. Escucha en
   `http://127.0.0.1:3000` (`HOST` y `PORT` lo cambian).
2. En otra terminal, ejecute `corepack pnpm --filter @fireguard/web dev`.
3. Abra `https://localhost:5173`, escrito igual que en `APP_PUBLIC_URL`: la API
   rechaza el ingreso desde cualquier otra dirección.

La API solo habilita el login con una dirección `https:`, así que el servidor de
desarrollo usa HTTPS con un certificado autofirmado que genera él mismo. El
navegador advertirá que no es de confianza: acepte la excepción solo para esa
dirección local.

El servidor usa el puerto 5173 y no arranca si está ocupado, porque otro puerto
sería otro origen. Reenvía a la API lo que empieza por `/api` y por
`/invitacion`, de modo que los enlaces de invitación también funcionan. Si la API
está en otra dirección, indíquela con `API_PROXY_TARGET`, por ejemplo
`API_PROXY_TARGET=http://127.0.0.1:3001`.

### Compilación y producción

`corepack pnpm --filter @fireguard/web build` genera los archivos estáticos en
`apps/web/dist`. En producción, Caddy los sirve en la raíz del dominio de
`APP_PUBLIC_URL`, reenvía a la API lo que empieza por `/api` y la página de
invitación con sus archivos, y responde `index.html` en las demás direcciones, como `/ingresar`,
`/organizaciones` o `/q/{token}`, que es la que llevan las etiquetas (ver
[Despliegue del piloto](#despliegue-del-piloto)).

## Aplicación móvil

`apps/mobile` es la aplicación para iPhone y Android. Por ahora permite iniciar
sesión, elegir la organización, escanear la etiqueta QR de un activo, ver su
ficha y, según el rol y el estado del activo, asignarlo a una persona, registrar
su devolución e inspeccionarlo con la pauta de su categoría, también sin señal.
«Avisos», en cada organización, muestra los avisos vigentes como la web, y cada
uno abre la ficha de su activo; no envía notificaciones push.
Los traslados, las fotos, el historial y el resto de las mantenciones
siguen en la web, igual que crear o editar fichas.

Al abrir una organización con señal, la aplicación guarda en el teléfono una
copia de sus activos (con quién tiene cada uno y el código de su etiqueta),
categorías, lugares, personas (con su RUT), pautas y avisos, y la renueva al volver a
esa pantalla y después de cada registro. Sin respuesta del servidor, la
aplicación se abre con la última sesión conocida, y las etiquetas, las fichas y
los formularios se leen de la copia, con un aviso de cuándo se guardó; el valor
actual no se guarda. Cerrar sesión, o que el servidor dé la sesión por
terminada, borra la copia, y dejar de pertenecer a una organización borra la
suya cuando la aplicación vuelve a preguntarle al servidor. Mientras no haya señal, el teléfono no puede saber
que a la cuenta se le quitó el acceso. En Android la aplicación queda fuera de
las copias de seguridad; en un iPhone la copia puede entrar en el respaldo del
teléfono. Sin señal, «Avisos» es el de la copia: devolver un activo no quita su
aviso hasta la siguiente. Si los avisos no se pueden leer, la copia se guarda sin
ellos.

En «Avisos», «Recordar en este teléfono» programa notificaciones en el propio
teléfono, sin servidor de push ni cuenta de Apple: 30, 15 y 7 días antes del
vencimiento de un activo y al día siguiente, y al día siguiente del plazo de un
préstamo, a las 09:00 (en Android pueden llegar algo más tarde). Salen de la
copia, así que cuentan lo registrado sin señal pero no lo que otros hicieron
después de guardarla, y no incluyen inspecciones ni mantenciones. Se eligen por
organización y por cuenta; cerrar sesión las quita del teléfono, también las que
ya habían llegado. El teléfono guarda las 64 más próximas.

Lo que se registra sin respuesta del servidor (o con una respuesta 408, 429 o
5xx, o una que la aplicación no puede leer) queda guardado en el teléfono, y la copia lo muestra como hecho. Se envía
en el orden en que se hizo cuando el servidor vuelve a responder, al abrir la
aplicación o al volver a ella, o con «Enviar ahora». Lo que el servidor no
acepta, o deja para revisión en la web, queda en «Registros del teléfono», con
el motivo, hasta que se descarta. Si el servidor falla con un registro (un error
500, o una respuesta que la aplicación no puede leer), los de otros activos se
envían igual y los del mismo activo esperan detrás; el que falla se vuelve a
intentar, lo dice en la lista y se puede descartar, con una confirmación; si un
intento queda sin respuesta, vuelve a ser uno que espera. El resto de lo que
espera no se puede descartar. El
servidor no recibe nada hecho hace más de 30 días. Lo que espera es de la cuenta
que lo hizo: cerrar sesión avisa cuánto queda sin enviar, lo conserva y solo esa
cuenta lo envía.

La cámara se usa solo para leer etiquetas. De lo que lee, la aplicación toma
únicamente el código del activo y lo consulta en su propio servidor: nunca abre
la dirección escrita en la etiqueta.

### Probarla en el teléfono

Necesita la aplicación **Expo Go** en el teléfono, y el teléfono en la misma red
que el computador. En un iPhone, Expo exige además una cuenta gratuita de
[expo.dev](https://expo.dev/signup), la misma en el computador y en Expo Go.

1. `corepack pnpm mobile:demo` levanta una base de datos descartable (necesita
   Docker), una cuenta de prueba en dos organizaciones, tres activos con sus
   etiquetas, una persona a quien asignarlos, una pauta para inspeccionar el
   equipo de respiración, un activo vencido para «Avisos» y la API en el puerto 3000, abierta a la red local.
   Muestra el correo, la contraseña y la ruta del PDF de etiquetas. Ctrl+C
   detiene todo y borra los datos.
2. En otra terminal, `corepack pnpm --filter @fireguard/mobile start`. Para un
   iPhone, inicie antes la sesión de Expo una sola vez, con
   `corepack pnpm --filter @fireguard/mobile exec expo login`.
3. Escanee el código QR con la cámara (iPhone) o desde Expo Go (Android).
4. Abra el PDF de etiquetas en la pantalla del computador y, desde la
   aplicación, elija «Escanear código QR» y apunte a una de ellas. Los activos
   son de la primera organización.

Si el computador tiene cortafuegos, permita los puertos 3000 y 8081 desde la red
local. Con ufw, usando el rango de su red:

```sh
sudo ufw allow from 192.168.1.0/24 to any port 3000,8081 proto tcp
```

Mientras se desarrolla, la contraseña viaja sin cifrar por la red local: use la
demostración solo en una red de confianza.

### Dirección del servidor

En desarrollo, la aplicación usa el puerto 3000 del computador que le entrega el
código. Para usar otra dirección, defina `EXPO_PUBLIC_API_URL` al arrancarla.
Fuera de desarrollo es obligatoria y debe ser `https`.

## Despliegue del piloto

El piloto corre en un solo servidor con Docker Compose (`deploy/compose.yml`):
PostgreSQL, el almacenamiento de fotografías, la API, la web detrás de Caddy y
los respaldos. Caddy obtiene y renueva el certificado HTTPS, y la web, la API y
las fotografías comparten un mismo dominio.

Se necesita:

- un servidor con Docker y Docker Compose, con los puertos 80 y 443 abiertos;
- un dominio que apunte a él;
- una cuenta SMTP para enviar las invitaciones;
- almacenamiento compatible con S3 **de otro proveedor** para los respaldos, con
  el bucket ya creado.

### Instalar

Clone el repositorio en el servidor, copie `deploy/settings.example` a
`deploy/settings`, complételo y restrinja su lectura con `chmod 600`. Ese archivo
no se versiona: guarde una copia fuera del servidor, porque sin
`RESTIC_PASSWORD` no se puede abrir ningún respaldo. Las contraseñas de la base
van dentro de una dirección, así que genérelas como indica el ejemplo.

```bash
fireguard() { docker compose -f deploy/compose.yml --env-file deploy/settings "$@"; }
fireguard up --detach --build
fireguard ps
```

Al arrancar se aplican las migraciones y se crean el usuario restringido de la
API, el bucket de fotografías y la clave que solo llega a él. Después, cree la
organización y su primer administrador:

```bash
fireguard run --rm operator node dist/cli/create-organization.js
```

Los otros comandos de operador (`bootstrap-administrator.js` y
`erase-account.js`) se ejecutan igual. Para actualizar, haga antes un respaldo
con `fireguard exec backup backup.sh`, traiga los cambios y repita
`fireguard up --detach --build`.

### Respaldos

El servicio `backup` hace un respaldo al arrancar y luego uno al día: la base y
las fotografías, cifradas con restic antes de salir del servidor. Conserva los de
los últimos 30 días. Si uno falla, lo intenta otra vez en una hora; si pasan 26
horas sin ninguno, `fireguard ps` muestra el servicio como `unhealthy`. **Nadie
recibe un aviso**: hay que mirarlo. Ante la pérdida del servidor se puede perder
hasta un día de trabajo. Mientras no haya ninguna organización no se guarda nada,
para que un servidor recién instalado nunca sea el último respaldo. Si una copia
se interrumpe, por un reinicio o un corte, la siguiente quita sola el candado que
haya dejado, a más tardar en el intento de una hora después.

```bash
fireguard logs backup
fireguard exec backup backup.sh          # uno ahora
fireguard exec backup restic snapshots   # los que hay
```

### Restaurar en un servidor nuevo

Con el repositorio (la misma versión o una posterior), la copia de
`deploy/settings` y sin haber arrancado nada:

```bash
fireguard run --rm --build restore       # el último respaldo
fireguard up --detach --build
```

Para elegir otro respaldo, búsquelo con
`fireguard run --rm --build --entrypoint restic restore snapshots` y agregue su
identificador después de `restore`. Restaurar cierra todas las sesiones, así que
cada persona vuelve a ingresar. La restauración se niega si la base o las fotografías ya tienen datos. Si se
interrumpe, borre los volúmenes **de ese servidor nuevo** con
`fireguard down --volumes` y empiece de nuevo. Al terminar, apunte el dominio al
servidor nuevo.

### Repetir las eliminaciones

Lo que se eliminó o se quitó después de un respaldo vuelve al restaurarlo:
revise los miembros y las invitaciones. Por eso, además, cada vez que elimine
datos personales, anote fuera del servidor la fecha y el
identificador: el de la cuenta y los de las invitaciones los muestra
`erase-account.js`, y el de una persona eliminada se obtiene en la base
(`fireguard exec postgres psql -U fireguard -d fireguard`):

```sql
SELECT "createdAt", "entityId" FROM "AuditEvent"
WHERE "action" = 'person.erased' ORDER BY "createdAt" DESC;
```

Después de restaurar, y antes de avisar a los usuarios, repita las eliminaciones
posteriores al respaldo. Si la cuenta volvió como miembro de una organización,
`erase-account.js` se niega: un `Administrador` debe quitarla primero. Los
identificadores llevan de vuelta a cada dato:

```sql
-- Cuenta, o correo invitado que nunca aceptó: luego, erase-account.js.
SELECT "emailCanonical" FROM "Account" WHERE "id" = '<identificador>';
SELECT "emailCanonical" FROM "Invitation" WHERE "id" = '<identificador>';
-- Persona: luego, un Administrador la elimina desde su ficha en la web.
SELECT "name", "rut" FROM "Person" WHERE "id" = '<identificador>';
```

### Simulacro

`deploy/drill.sh` ensaya en su equipo la pérdida del servidor: instala todo en
un proyecto aparte (puertos 18080 y 18443), respalda, borra los datos, los
restaura y comprueba que volvieron. Borra lo que crea y tarda unos minutos.
Necesita Docker, `curl` y `openssl`. Hágalo después de cambiar el despliegue.

### Ensayar sin servidor

Mientras no haya servidor ni dominio, `deploy/rehearsal.sh` corre el mismo
despliegue en su computadora y [Tailscale](https://tailscale.com/) lo sirve por
HTTPS a los teléfonos de su red privada. Nada queda abierto hacia la red local
ni hacia Internet. Necesita Docker, Tailscale, `jq` y `openssl`.

1. Instale Tailscale en la computadora y en los teléfonos, con la misma cuenta.
2. En la consola de Tailscale, sección DNS, active MagicDNS y **Enable HTTPS**.
   El nombre de la computadora queda en un registro público de certificados.
3. Levante el sistema y publíquelo en su red. Si `tailscale` niega el permiso,
   aquí o al terminar, repita ese comando con `sudo`:

```bash
deploy/rehearsal.sh up --detach --build
tailscale serve --bg localhost:8080
```

4. Cree la organización y, con el identificador que muestra, la cuenta del
   administrador:

```bash
deploy/rehearsal.sh run --rm operator node dist/cli/create-organization.js
deploy/rehearsal.sh run --rm operator node dist/cli/bootstrap-administrator.js
```

`tailscale serve status` muestra la dirección para los teléfonos. Para terminar,
`tailscale serve --https=443 off` y `deploy/rehearsal.sh down`: los datos se
conservan, y `down --volumes` los borra.

Tenga presente:

- Las etiquetas impresas llevan esta dirección: sirven solo para el ensayo.
- Para invitar a otros usuarios hace falta una cuenta SMTP en
  `deploy/settings.rehearsal`, que se crea en el primer arranque.
- El servidor ve a todos los teléfonos como uno solo: comparten el límite de
  intentos de ingreso por minuto.
- No permite la prueba M-03, y nada de lo que resulte reemplaza las pruebas en el
  servidor del piloto.

## Comprobaciones de calidad

Antes del piloto, además, se hacen las [pruebas manuales](docs/manual-tests.md)
con teléfonos y bomberos reales.

Ejecute `corepack pnpm install --frozen-lockfile` y luego `corepack pnpm lint`,
`corepack pnpm format:check`, `corepack pnpm typecheck`,
`corepack pnpm architecture`, `corepack pnpm test`,
`corepack pnpm --filter @fireguard/web build` y `corepack pnpm audit`. `lint`,
`format:check`, `typecheck` y `architecture` incluyen la web.

`corepack pnpm test:integration --browser` agrega las pruebas con Chromium, entre
ellas los recorridos de ingreso, de inventario y de códigos QR de la web.
Instale antes el navegador con
`PLAYWRIGHT_BROWSERS_PATH="$PWD/node_modules/.cache/ms-playwright" corepack pnpm
exec playwright install chromium`.

La API (`apps/api/src`) se divide en `common/`, con lo compartido, y `modules/`,
con `auditoria`, `identidad`, `inventario` y `organizaciones`. Cada módulo usa
las capas que
necesite (`dominio`, `aplicacion`, `infraestructura` y `http`) y ofrece al resto
del código solo lo que exporta su `index.ts`. La verificación arquitectónica
rechaza los ciclos, las importaciones de archivos internos de otro módulo y las
dependencias de `common/` hacia un módulo, de `identidad` hacia `organizaciones`,
de `identidad` y `organizaciones` hacia `inventario`
y de `auditoria` hacia cualquier otro módulo. `dominio` solo puede importar
otros archivos de `dominio`, `common/email`, `common/display-name` y los
módulos propios de Node.
ESLint rechaza además que `dominio` lea el reloj (`new Date()`, `Date()` o
`Date.now`): la hora se recibe como argumento.
`main.ts`, `app.ts` y `cli/` son los puntos de entrada. La separación es de
ubicación y de dependencias: `aplicacion` todavía usa Prisma directamente.

Para verificar la migración inicial (I-13), ejecute
`corepack pnpm test:integration`. Requiere Docker local mediante
`/var/run/docker.sock` y las imágenes `postgres:17.11` y
`pgsty/silo:RELEASE.2026-10-18T00-00-00Z` descargadas previamente (CI las baja
antes de la prueba). La prueba usa Testcontainers para crear una base
desechable y un servidor S3, ambos con credenciales aleatorias, publica sus
puertos solo en loopback y elimina los contenedores al terminar; no usa la base
de desarrollo. Ryuk está deshabilitado para evitar
iniciar un contenedor auxiliar con acceso al socket Docker. Si el proceso se
interrumpe abruptamente, puede ser necesario retirar el contenedor de prueba
y su volumen anónimo manualmente.
El comando inicia la prueba en un proceso con entorno y directorio HOME
temporales, sin heredar credenciales o configuraciones Docker del usuario.
La restricción a loopback utiliza la configuración interna de la versión fijada
de Testcontainers y falla de forma segura si cambia su estructura; revise esta
protección al actualizar esa dependencia.

Hay autenticación por sesión. La API lee y modifica los datos de cada
organización dentro de una transacción que declara cuál es
(`app.organization_id`). La seguridad a nivel de fila (RLS) de PostgreSQL
limita a esa organización todo lo que lee y escribe, incluidas las consultas
SQL directas, y una extensión de Prisma filtra además miembros, invitaciones,
activos, sus fotografías, categorías, lugares y auditoría. Solo cuatro funciones de la base leen
fuera de una organización: la que encuentra la organización de una invitación
por su token, la que encuentra la de un activo no eliminado por el token de su
QR, la que toma el próximo correo pendiente y la que da los identificadores de
las organizaciones de una cuenta. Las cuentas, las sesiones y los intentos de
login no pertenecen a ninguna organización: la API los alcanza sin ese límite. Los identificadores de cuentas y organizaciones no pueden
cambiarse. La política protege contra consultas que olvidan filtrar, no contra
quien pueda ejecutar SQL arbitrario con el usuario de la API, que podría
declarar otra organización. Los comandos de operador usan el dueño y no están
sujetos a estas políticas.

Las organizaciones se crean desde el servidor; no hay una ruta para hacerlo. Un
operador con acceso administrativo ejecuta `corepack pnpm --filter
@fireguard/api build` y luego `corepack pnpm --filter @fireguard/api
create:organization` en una terminal interactiva, con `DATABASE_URL` y la misma
`INVITATION_OUTBOX_ENCRYPTION_KEY` que la API. Con el identificador vacío, pide
el nombre (de 1 a 100 caracteres, en una sola línea; puede repetirse) y el
correo del administrador. En un solo paso crea la organización e invita a esa
persona con el rol `Administrador`, sin crear su cuenta, y muestra el
identificador. La organización recibe además la lista inicial de categorías.
La API envía el correo si tiene SMTP configurado, y la persona
acepta en `GET /invitacion` eligiendo su propia contraseña, que el operador
nunca conoce.

Antes de guardar, el comando muestra lo que va a hacer y pide escribir `yes`
(sin distinguir mayúsculas); cualquier otra respuesta cancela sin guardar nada. Revise el correo: quien reciba
la invitación puede quedar como administrador y el comando no puede cancelarla.
Si no puede confirmar que se guardó (por ejemplo, la conexión se corta al final),
lo dice y muestra el identificador; al ejecutarlo de nuevo con ese identificador,
responde que la organización no existe (no se guardó) o que hay una invitación
vigente (sí se guardó). Si la conexión se cortó mientras se guardaba, espere un
momento antes de comprobarlo. Al reinvitar, si no se había guardado, esa segunda
ejecución invita en el momento.

Si la invitación vence, el mismo comando con el identificador de la
organización invita de nuevo, mientras la organización no tenga administrador ni
una invitación vigente para uno. La auditoría registra ambas acciones sin autor.

Si no hay correo disponible, para crear el primer administrador de una
organización existente, el operador puede ejecutar `corepack pnpm --filter
@fireguard/api bootstrap:administrator` en una terminal interactiva segura, con
`DATABASE_URL` configurada en el entorno. El comando solicita el identificador
de organización,
correo y contraseña sin mostrar esta última. No admite argumentos ni entrada
redirigida. Si la cuenta ya existe, debe introducirse su contraseña actual; esta
no se modifica. El comando rechaza cuentas sin contraseña y organizaciones que
ya tienen un administrador. Proteja el acceso al servidor y a la variable de
conexión; este comando no sustituye la autenticación de la aplicación.
Las pruebas de terminal del comando requieren Python 3 y una plataforma con
soporte de pseudoterminales POSIX.

Quitar a un miembro no borra su cuenta. Para eliminarla a pedido de la persona,
el operador ejecuta `corepack pnpm --filter @fireguard/api erase:account` en una
terminal interactiva, con `DATABASE_URL`. El comando pide el correo y escribir
`yes`, y **no se puede deshacer**. Elimina la cuenta, su contraseña, sus sesiones
y el registro de intentos fallidos; en las invitaciones reemplaza el correo por
«Persona eliminada» y revoca las que estaban pendientes. También sirve para un
correo que fue invitado y nunca aceptó. Se niega mientras la cuenta pertenezca a
alguna organización. No elimina el nombre ni el RUT del registro de personas,
que elimina un `Administrador` desde la ficha de la persona.

El comando muestra el identificador de la cuenta y los de las invitaciones que
tenían el correo. Anótelos fuera de la base: si se restaura un respaldo anterior,
el correo vuelve, y con esos identificadores se encuentra para eliminarlo otra
vez.

Las sustituciones acotadas de `minimatch` mitigan GHSA-g3hv-75wg-m249. Usan una
versión mayor fuera de los rangos declarados por sus dependientes: deben
revisarse y retirarse cuando estos publiquen una versión compatible y corregida.
La sustitución `archiver-utils@5.0.2>glob` fija `glob` 14.0.6 para mitigar
GHSA-3g3m-2fjr-6pw4, GHSA-g3hv-75wg-m249 y GHSA-qxr8-q827-836c. También está
fuera del rango de dependencia declarado; una prueba comprueba la expansión de
archivos y debe retirarse cuando el upstream permita una versión corregida
compatible.
La sustitución `cross-spawn` fija 7.1.2 para mitigar GHSA-ghv9-86vm-4v8m y
GHSA-w3gc-668g-rf8f, que solo afectan a Windows. Está dentro del rango que
declaran sus dependientes.
La sustitución `prisma>mysql2` fija 3.25.0 para mitigar GHSA-f763-mv98-7rv9.
`prisma` declara 3.24.4 exacta, por lo que también queda fuera del rango: debe
retirarse cuando publique una versión corregida. El proyecto usa PostgreSQL y no
abre conexiones MySQL.

## Seguridad

Cada organización solo ve sus datos: la API los lee y escribe dentro de una
transacción que declara cuál es, y PostgreSQL limita con seguridad a nivel de
fila todo lo que lee y escribe (el detalle está en
[Comprobaciones de calidad](#comprobaciones-de-calidad)). Las credenciales no se
versionan: se entregan por el entorno y el archivo `.env` está excluido del
repositorio.

Si encuentra una vulnerabilidad, no abra un issue público: repórtela en privado
desde la pestaña **Security** del repositorio, con «Report a vulnerability».
Indique los pasos para reproducirla y la versión o el commit afectado.

## Contribuir

Por ahora el proyecto no acepta contribuciones externas: el código es de uso
reservado (ver [Licencia](#licencia)). Quienes ya trabajan en el repositorio
siguen estas normas:

1. Instale las dependencias con `corepack pnpm install --frozen-lockfile`; eso
   instala también los hooks de Git (Husky).
2. Haga cambios pequeños y enfocados, con sus pruebas y su documentación en el
   mismo cambio. Una pull request debería poder revisarse en menos de una hora;
   como referencia, hasta unas 400 líneas modificadas.
3. Escriba los commits con
   [Conventional Commits](https://www.conventionalcommits.org/), por ejemplo
   `feat(web): …`; commitlint los valida en cada commit.
4. Escriba el código, los comentarios y los mensajes de commit en inglés. El
   README y los textos de la interfaz van en español.
5. Antes de abrir la pull request, ejecute las comprobaciones de
   [Comprobaciones de calidad](#comprobaciones-de-calidad). El CI de GitHub
   Actions las repite en cada pull request y en `main`.

## Licencia

Copyright © 2026 33krs. Todos los derechos reservados.

El código se publica para que pueda leerse. No se concede ninguna licencia para
usarlo, copiarlo, modificarlo, distribuirlo ni venderlo, en todo o en parte, sin
la autorización previa y por escrito de quien tiene los derechos. Los Términos
de servicio de GitHub permiten ver el repositorio y hacer un fork dentro de
GitHub, y nada más. El texto completo está en [LICENSE](LICENSE).
