# Pruebas manuales antes del piloto (M-01 a M-05)

Se hacen sobre el [servidor desplegado](../README.md#despliegue-del-piloto), con
teléfonos y bomberos reales. Cada prueba tiene sus pasos y una planilla: cópiela
o imprímala, y anote lo que pasó, no lo que debería haber pasado.

Si todavía no hay servidor, puede
[ensayarlas en su computadora](../README.md#ensayar-sin-servidor); lo que
resulte allí no cuenta como resultado.

Los criterios marcados como **propuestos** no vienen del plan: acéptelos o
cámbielos antes de empezar, no después de ver el resultado.

## Preparación

- El servidor instalado, con su organización y un administrador.
- Un usuario de cada rol que vaya a usarse.
- Unas pocas personas en el registro, un lugar, un carro y al menos diez activos,
  todos de prueba.
- Un iPhone y un teléfono Android. Anote modelo, sistema y navegador.

No anote nombres ni RUT de quienes participan: basta con el rol.

## M-01. Escaneo de etiquetas impresas

1. En la web, genere etiquetas de 2, 3 y 5 cm e imprímalas a tamaño real
   (100 %), en el papel o adhesivo que se vaya a usar.
2. Péguelas en material real. Prepare de cada tamaño una limpia, una sucia
   (barro, hollín o grasa) y una rayada.
3. Escanee cada una, con cada teléfono, de dos formas: con «Escanear código QR»
   dentro de la web y con la cámara del teléfono. Pruebe también con poca luz.

Criterio **propuesto**: todas las limpias abren la ficha correcta al primer
intento. Las sucias y rayadas se anotan, para decidir el tamaño de etiqueta.

| Tamaño | Estado | Teléfono | Con la web | Con la cámara | Observaciones |
| ------ | ------ | -------- | ---------- | ------------- | ------------- |
|        |        |          |            |               |               |

## M-02. Instalación y cámara

1. Android: abra la dirección en Chrome e instale la aplicación desde el menú.
2. iPhone: ábrala en Safari, pulse compartir y agréguela a la pantalla de inicio.
3. Abra la aplicación instalada e ingrese. En iPhone puede pedir ingresar otra
   vez aunque Safari ya tenga la sesión.
4. Pulse «Escanear código QR»: acepte el permiso y lea una etiqueta.
5. Repita negando el permiso, y bloqueando el teléfono con la cámara abierta.

Se cumple si tiene su ícono, abre sin la barra del navegador, usa la cámara
trasera, al negar el permiso explica qué pasó y la cámara se apaga al salir.
Sin conexión no funciona, y no se espera que lo haga.

| Teléfono | Instala | Ingresa | Cámara | Permiso negado | Observaciones |
| -------- | ------- | ------- | ------ | -------------- | ------------- |
|          |         |         |        |                |               |

## M-03. Recuperación ante la pérdida del servidor

Objetivo del plan: un servidor nuevo funcionando en **menos de 4 horas**.

1. Antes, baje el TTL del registro DNS y anote cuántos activos y personas hay.
2. Anote la hora. Sin usar el servidor anterior, prepare uno nuevo con solo la
   copia guardada de `deploy/settings` y el repositorio.
3. Siga [Restaurar en un servidor nuevo](../README.md#restaurar-en-un-servidor-nuevo)
   y [Repetir las eliminaciones](../README.md#repetir-las-eliminaciones).
4. Apunte el dominio al servidor nuevo e ingrese desde un teléfono.
5. Anote la hora. Compare activos y personas, abra una fotografía y compruebe
   con `fireguard ps` que el respaldo del servidor nuevo quede `healthy`.

Se cumple si todo eso toma menos de 4 horas y no falta nada anterior al último
respaldo.

| Inicio | Fin | Respaldo usado | Activos antes / después | Fotos | Observaciones |
| ------ | --- | -------------- | ----------------------- | ----- | ------------- |
|        |     |                |                         |       |               |

## M-04. Asignación con mala señal

1. En un lugar con señal débil, o con el teléfono limitado a una red lenta,
   abra la ficha de un activo y pulse «Asignar».
2. Envíe el formulario y anote cuánto tarda en responder.
3. Con otro activo, active el modo avión justo después de enviar. La web debe
   avisar que no pudo confirmar.
4. Vuelva a tener señal y envíe otra vez **sin cambiar nada**.
5. Mire el historial del activo.

Se cumple si cada asignación queda registrada una sola vez y la persona nunca
quedó sin saber si tenía que reintentar.

| Intento | Red | Demora | Mensaje visto | Veces en el historial | Observaciones |
| ------- | --- | ------ | ------------- | --------------------- | ------------- |
|         |     |        |               |                       |               |

## M-05. Uso sin ayuda

Un bombero que no haya usado el sistema opera 30 minutos con su usuario. Quien
observa no explica ni corrige: solo anota. Entregue las tareas por escrito:

1. Ingresar.
2. Encontrar un activo por su nombre y otro escaneando su etiqueta.
3. Asignar un activo a una persona y devolverlo.
4. Trasladar un activo a otro lugar.
5. Ver qué material tiene asignado una persona.

Criterio **propuesto**: completa las cinco tareas sin ayuda. Cada duda, error o
pantalla que no entendió queda anotada, aunque después la haya resuelto.

| Minuto | Tarea | Qué intentó | Qué pasó | Lo resolvió solo |
| ------ | ----- | ----------- | -------- | ---------------- |
|        |       |             |          |                  |

## Resultado

| Prueba | Fecha | Cumple | Pendiente |
| ------ | ----- | ------ | --------- |
| M-01   |       |        |           |
| M-02   |       |        |           |
| M-03   |       |        |           |
| M-04   |       |        |           |
| M-05   |       |        |           |
