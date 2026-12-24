# Facturas de Gmail → Presupuesto familiar

`facturas.gs` corre en tu cuenta de Google (script.google.com). Una vez al día lee
los correos con la etiqueta **Facturas** y deja cada factura en la app, en
**Gastos fijos → Por confirmar**. Nada se suma al presupuesto hasta que
la confirmas.

## Instalar (una sola vez)

1. Entra a https://script.google.com con la cuenta de Gmail donde llegan las facturas y toca **Nuevo proyecto**. Ponle de nombre "Facturas presupuesto".
2. Borra lo que trae `Código.gs` y pega todo `facturas.gs`.
3. En **Configuración del proyecto** (ícono de engranaje) marca **Mostrar el archivo de manifiesto "appsscript.json"**. Vuelve al editor, abre `appsscript.json`, borra lo que tiene y pega el `appsscript.json` de esta carpeta. Guarda.
4. Arriba elige la función `probarSinGuardar` y toca **Ejecutar**. Google pide permisos: **Revisar permisos**, eliges tu cuenta, sale "Google no verificó esta app" (es tu propio script): **Configuración avanzada → Ir a Facturas presupuesto** y **Permitir**.
5. Mira el registro de ejecución: muestra las facturas que encontró, sin guardar nada.
6. Si se ven bien, ejecuta `revisarFacturas` (las guarda en la app) y luego `instalarActivador` (deja la revisión diaria cerca de las 7 a. m.).

## De dónde saca el valor

1. Del XML de la factura electrónica que viene en el .zip (Claro, Acueducto).
2. Del código de barras de pago: el número que va debajo de las barras, con
   "(3900)" seguido del valor. Lo trae casi toda factura de servicios en Colombia.
3. Del texto del correo ("Valor a pagar", "Monto a pagar"...), como Sanitas.
4. Si el correo no lo trae, del PDF adjunto (Vanti). El script lee el texto del
   PDF ahí mismo; no lo guarda ni lo sube a ningún lado, y no pide permisos nuevos.

La fecha límite sale del XML, del código de barras, del texto ("fecha límite",
"pago oportuno"...) o, en el PDF, de la primera fecha que cae después del día
en que llegó el correo.

## Nómina

Los correos con la etiqueta **Nomina** también se leen, sin importar quién los
mande (sirve si reenvías uno a mano). Del PDF del desprendible saca el neto a
pagar y la fecha de pago, y lo deja en **Gastos fijos → Por confirmar** como
ingreso (por defecto "Ingreso #1 (Ricardo)"; al confirmar se puede cambiar).

Como el pago llega cerca del 1 del mes, un pago del 25 en adelante cuenta como
ingreso del mes siguiente (pagado el 30 de noviembre → diciembre). Si el
desprendible no trae fecha de pago, se usa el fin del periodo; si tampoco, la
fecha del correo. Si ya tenías el ingreso fijo en ese mes, la casilla
"reemplaza ese valor" viene marcada para que no quede doble.

Si el desprendible trae horas extras o recargos, salen aparte como un segundo
ingreso por confirmar ("Horas extras", en "Otros ingresos") en el mismo mes, y
al sueldo se le restan; los dos juntos dan el neto a pagar. Si un mes no trae
extras, solo sale el sueldo.

El nombre de la etiqueta y los ingresos se cambian en `CONFIG` (`ETIQUETA_NOMINA`,
`NOMINA_INGRESO`, `EXTRAS_INGRESO`; con `EXTRAS_INGRESO: ''` las extras quedan
dentro del sueldo). No necesita permisos nuevos.

## Coomeva (PDF con clave)

El extracto de Coomeva llega con un PDF con clave. El script lo busca solo por el
remitente (no hace falta etiquetarlo), ignora el adjunto "Boletín" y abre el
extracto con la clave que tú guardas, nunca escrita en el código:

1. En script.google.com, abre el proyecto → ⚙️ **Configuración del proyecto**.
2. Abajo, en **Propiedades del script**, toca **Agregar propiedad del script**.
3. Propiedad: `CLAVE_PDF_COOMEVA` · Valor: la clave del PDF. **Guardar**.
4. Ejecuta `probarClavePdf`: con el último extracto dice si la clave sirve y qué
   valor encontró, sin guardar nada.

El valor queda por confirmar en el rubro **Cooperativa** (Financiero), en el mes
de la fecha límite (o el mes que dice el asunto). Otro PDF con clave se agrega
igual, con otra propiedad que empiece por `CLAVE_PDF`.

## Cuadre con el extracto de Nu

Nu manda cada mes (hacia el día 6) un correo con el extracto de la Cuenta Nu en
PDF, con clave: tu número de cédula. El script lo lee solo, una vez, y deja las
salidas de dinero en la app. Allá, en **Gastos fijos**, la tarjeta morada
**Cuadre con tu Cuenta Nu** compara cada salida con lo que ya está anotado en ese
mes y muestra solo lo que falta:

- Ya cuadra (no sale): un gasto anotado con el mismo valor ese mes (o a pocos días
  si lo anotaste en el mes de al lado), una factura que entró sola de la misma
  empresa (Sanitas, Coomeva, Vanti...) o que está por confirmar, y un rubro que
  vale justo eso aparte de lo anotado (por ejemplo el arriendo puesto como fijo).
- No se cuentan las entradas, lo que mandas a tus cajitas o a un CDT, lo que te
  envías a ti mismo ni los rendimientos.
- Cada una sale con un rubro sugerido por el comercio. **Anotar** la suma en ese
  mes; **No es gasto** la quita (por ejemplo una plata que le pasaste a alguien y
  te devolvió). Si cambias el rubro, la próxima vez ese comercio sale con el tuyo.

La clave se guarda una vez, como la de Coomeva:

1. ⚙️ **Configuración del proyecto** → **Propiedades del script** → **Agregar
   propiedad del script**.
2. Propiedad: `CLAVE_PDF_NU` · Valor: tu número de cédula, sin puntos. **Guardar**.
   (Si la clave de Coomeva ya es tu cédula, no hace falta: el script prueba todas
   las `CLAVE_PDF…`.)
3. Ejecuta `probarExtractoNu`: mes por mes dice cuántos gastos leyó, si cuadran
   con lo que el extracto dice que salió de tu cuenta y muestra los más grandes,
   sin guardar nada. Si algo no cuadra, copia el registro y pásaselo a Claude (las
   líneas del resumen van con los números tapados y sin tus datos personales).

Solo ve lo que pasó por la Cuenta Nu: el efectivo y otras tarjetas no salen.

### Los meses pasados

Para traer de una vez todos los extractos que tengas en el correo, ejecuta
`cargarExtractosNu` (los que ya estaban no se repiten). Si después de un arreglo
del lector un mes se lee distinto, volver a ejecutarlo lo corrige: la app quita lo
que había anotado de ese extracto y lo vuelve a hacer. Luego abre la app:

- En un mes donde no anotaste nada a mano (solo fijos y facturas que entraron
  solas), lo que falta se anota solo, con el rubro sugerido.
- En un mes donde ya anotaste gastos a mano, sale la tarjeta de cuadre para que
  decidas tú, así nada se cuenta dos veces. Las tarjetas viejas salen cerradas:
  toca **Ver uno por uno** para abrirlas.

Lo que se anotó solo se puede corregir o borrar como cualquier gasto.

## Kyuby

Las mismas facturas pasan solas a Kyuby, así el correo se lee una sola vez. Cada
vez que corre `revisarFacturas`, por cada empresa toma la factura más reciente y
le pone a ese servicio en Kyuby el valor y la fecha de pago. Si el servicio no
existe en Kyuby, lo crea (por ejemplo "Agua"). La nómina nunca va a Kyuby.

- Una factura sin monto todavía no pasa; pasa cuando el script logre leerlo.
- Las que descartes en el presupuesto, las de $0 y las repetidas no pasan.
- Tigo no trae fecha de pago en el correo: si ya está en Kyuby se le cambia solo
  el valor; si no está, el registro te dice que lo agregues una vez con su fecha.
- No pide permisos nuevos. La cuenta de Google del script tiene que ser la dueña
  del proyecto de Kyuby en Firebase (`KYUBY.PROJECT_ID`). Si tienes más de un
  hogar en Kyuby, pon el id del tuyo en `KYUBY.HOGAR`.
- `probarKyuby` muestra en el registro lo que pasaría, sin guardar nada.
- Si Kyuby falla, el presupuesto igual queda guardado y el registro dice por qué.
- Para no pasar nada a Kyuby, deja `KYUBY.PROJECT_ID: ''`.

## Bot de Telegram (anotar gastos escribiendo)

Le escribes al bot como en WhatsApp y queda anotado en el presupuesto del mes
actual, en el rubro que la app sugeriría (mismas palabras clave y lo que ya han
anotado antes). Corre en este mismo script, gratis, sin servidor aparte.

- `carne 25000, pañales 21000` → anota los dos y te dice en qué rubro quedó cada uno.
- `taxi 15 mil`, `25000 mercado D1`, varias líneas o un mensaje copiado de WhatsApp: igual que "Escribir varios de una" en la app.
- `borrar el último` → quita lo último que anotaste por el bot (si lo repites, va quitando los anteriores).
- `cuánto llevo en mercado` → lo que va este mes en ese rubro. `cuánto llevo` → el total del mes.
- `cambiar cava 73` → te vuelve a preguntar el rubro de ese gasto (el más reciente con ese nombre, de este mes o el anterior). `cambiar` solo → lo de tu último mensaje.

Lo que no supo clasificar queda en "Otros gastos" y el bot te pregunta con
botones en qué rubro va. Lo que elijas lo mueve y lo aprende: la próxima vez que
escribas ese nombre, va ahí solo. Si eliges "Dejar en Otros gastos", no vuelve a
preguntar por ese nombre. En la app, lo anotado por el bot también se puede
quitar con la ✕.

### Ponerlo a andar (una sola vez)

1. **Crear el bot.** En Telegram busca **@BotFather** (el que tiene el chulito azul),
   mándale `/newbot`, ponle un nombre (ej. "Presupuesto casa") y un usuario que
   termine en `bot` (ej. `presupuesto_richie_bot`). Te responde con un **token**
   (una clave larga con dos puntos). Cópialo y no se lo mandes a nadie.
2. **Pegar el script nuevo.** En script.google.com abre el proyecto, borra todo
   `Código.gs`, pega `facturas.gs` y guarda. `appsscript.json` no hace falta tocarlo.
3. **Guardar el token.** ⚙️ **Configuración del proyecto** → **Propiedades del script**
   → **Agregar propiedad del script**: Propiedad `TELEGRAM_TOKEN`, Valor el token. **Guardar**.
4. **Publicar la app web.** Arriba a la derecha: **Implementar → Nueva implementación**.
   En el engranaje de "Seleccionar tipo" elige **Aplicación web**. Ejecutar como: **Yo**.
   Quién tiene acceso: **Cualquier usuario**. **Implementar** (si pide permisos, los mismos
   pasos de siempre). Copia la **URL de la aplicación web** (termina en `/exec`).
5. **Guardar esa dirección.** Otra vez en **Propiedades del script**, agrega
   `TELEGRAM_URL` con la URL que copiaste. **Guardar**.
6. **Conectarte.** En el editor elige la función `conectarTelegram` y **Ejecutar**.
   El registro muestra un enlace `https://t.me/...?start=123456`. Ábrelo en el
   celular y toca **Iniciar**. El bot te contesta "Listo, ya quedaste conectado".
   El código sirve 30 minutos y una sola vez.
7. Prueba: mándale `carne 25000, pañales 21000` y míralo en la app.

Para que Jeraldine también lo use: ejecuta `codigoTelegram` y que ella abra el
enlace nuevo desde su celular. Los gastos quedan con el nombre de quien los anotó,
y cada uno solo puede borrar lo suyo.

### Seguridad

- El token vive solo en Propiedades del script, nunca en el código ni en GitHub.
- La app web queda abierta a "cualquier usuario" porque Telegram no tiene cuenta de
  Google, pero la dirección que se le da a Telegram lleva una clave secreta y el
  bot solo atiende los chats que se conectaron con el código; a cualquier otro no
  le contesta nada.
- Solo escribe en el documento del presupuesto (`budget/rgj`), en el año del
  gasto, y si alguien cambió el presupuesto al mismo tiempo lo vuelve a leer antes
  de guardar, así no se pisa con la app.

### Si no contesta

- Ejecuta `revisarTelegram`: dice si está escuchando, cuántos mensajes hay en
  espera y el último error que vio Telegram.
- Si sigue sin contestar, ejecuta `usarTelegramSinWebhook` (plan B): el script lee
  los mensajes cada minuto, sin app web. Contesta con hasta un minuto de demora.
  Para volver al modo normal, ejecuta otra vez `conectarTelegram`.

### Cuando cambie el script

El bot corre la versión **publicada**, no la que está en el editor. Después de pegar
un `facturas.gs` nuevo: **Implementar → Gestionar implementaciones** → lápiz ✏️ →
Versión: **Nueva versión** → **Implementar**. La dirección sigue siendo la misma.
(En el plan B no hace falta: usa siempre lo último que pegaste.)

Si usas el webhook (no el plan B) y el script nuevo trae botones por primera vez,
después de la nueva versión ejecuta otra vez `conectarTelegram` para que Telegram
le mande al bot los toques de los botones. Ignora el enlace que muestra.

## Permisos que pide

- Leer Gmail (solo lectura: no borra, no marca, no mueve correos).
- Ver y editar tu Firestore: escribe en `budget/facturas` del presupuesto (facturas,
  nómina y extractos de Nu) y, en
  Kyuby, en los servicios y en `gmailImports` de tu hogar.
- Conectarse a servicios externos (para hablar con Firestore).
- Crear el activador diario.
- El bot de Telegram no pide permisos nuevos: usa los mismos de arriba.

## Agregar otra empresa

En `PROVEEDORES` agrega una línea con parte del correo de quien envía, el nombre
que quieres ver y el rubro de la app (el nombre de fábrica; si le cambias el nombre
al rubro en la app, igual lo encuentra).
Si no está en la lista, igual se carga con el nombre del remitente en "Otros gastos".
Si la empresa no etiqueta sus correos, agrega su dominio en `CONFIG.REMITENTES`
(así se leen Coomeva, Tigo, Movistar y Enel). Para que también llegue a Kyuby, agrégala en
`KYUBY_PROV` con el mismo nombre de proveedor que usa Kyuby.

## Actualizar el script

Cuando cambie `facturas.gs`: abre el proyecto en script.google.com, borra todo
`Código.gs`, pega el nuevo, guarda y ejecuta `revisarFacturas` una vez. Las
facturas que habían quedado pendientes sin monto se vuelven a leer y se corrigen
solas (en el registro salen como "Corregida"). Las que ya confirmaste o
descartaste en la app no se tocan. El activador diario sigue igual.
