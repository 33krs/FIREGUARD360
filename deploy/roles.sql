-- The user the API connects with. Run by the owner of the tables with
-- -v password=...; safe to run again.
\set ON_ERROR_STOP on
SELECT 'CREATE ROLE fireguard_app NOLOGIN'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'fireguard_app') \gexec
SELECT 'CREATE ROLE fireguard_api LOGIN'
WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'fireguard_api') \gexec
ALTER ROLE fireguard_api PASSWORD :'password';
GRANT fireguard_app TO fireguard_api;
