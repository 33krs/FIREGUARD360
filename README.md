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

Silo reemplaza a MinIO para el desarrollo local porque la imagen comunitaria
oficial de MinIO ya no está disponible para descarga anónima. Esta configuración
es para desarrollo local, no para producción.
