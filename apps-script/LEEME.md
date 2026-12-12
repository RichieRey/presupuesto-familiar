# Facturas de Gmail → Presupuesto familiar

`facturas.gs` corre en tu cuenta de Google (script.google.com). Una vez al día lee
los correos con la etiqueta **Facturas** y deja cada factura en la app, en
**Gastos fijos → Facturas por confirmar**. Nada se suma al presupuesto hasta que
la confirmas.

## Instalar (una sola vez)

1. Entra a https://script.google.com con la cuenta de Gmail donde llegan las facturas y toca **Nuevo proyecto**. Ponle de nombre "Facturas presupuesto".
2. Borra lo que trae `Código.gs` y pega todo `facturas.gs`.
3. En **Configuración del proyecto** (ícono de engranaje) marca **Mostrar el archivo de manifiesto "appsscript.json"**. Vuelve al editor, abre `appsscript.json`, borra lo que tiene y pega el `appsscript.json` de esta carpeta. Guarda.
4. Arriba elige la función `probarSinGuardar` y toca **Ejecutar**. Google pide permisos: **Revisar permisos**, eliges tu cuenta, sale "Google no verificó esta app" (es tu propio script): **Configuración avanzada → Ir a Facturas presupuesto** y **Permitir**.
5. Mira el registro de ejecución: muestra las facturas que encontró, sin guardar nada.
6. Si se ven bien, ejecuta `revisarFacturas` (las guarda en la app) y luego `instalarActivador` (deja la revisión diaria cerca de las 7 a. m.).

## Permisos que pide

- Leer Gmail (solo lectura: no borra, no marca, no mueve correos).
- Ver y editar tu base de Firestore (solo escribe en `budget/facturas`).
- Conectarse a servicios externos (para hablar con Firestore).
- Crear el activador diario.

## Agregar otra empresa

En `PROVEEDORES` agrega una línea con parte del correo de quien envía, el nombre
que quieres ver y el rubro de la app (tiene que estar escrito igual que en la app).
Si no está en la lista, igual se carga con el nombre del remitente en "Otros gastos".

## Actualizar el script

Cuando cambie `facturas.gs`: abre el proyecto en script.google.com, borra todo
`Código.gs`, pega el nuevo, guarda y ejecuta `revisarFacturas` una vez. Las
facturas que habían quedado pendientes sin monto se vuelven a leer y se corrigen
solas (en el registro salen como "Corregida"). Las que ya confirmaste o
descartaste en la app no se tocan. El activador diario sigue igual.
