/**
 * Facturas de servicios → Presupuesto familiar
 *
 * Corre en TU cuenta de Gmail (script.google.com). Una vez al día lee los
 * correos con la etiqueta "Facturas", saca el valor a pagar y la fecha límite,
 * y deja cada factura en la app como "por confirmar" (pantalla Gastos fijos).
 * Nada se suma al presupuesto hasta que tú la confirmes en la app.
 *
 * De dónde saca el valor:
 *  1. Del XML de la factura electrónica (DIAN) que viene en el .zip adjunto
 *     (Claro, Acueducto y la mayoría de empresas en Colombia lo mandan).
 *  2. Si no hay XML, del código de barras de pago (el número que va debajo de
 *     las barras, "(3900)…") o del texto del correo ("Valor a pagar"...).
 *  3. Si el correo no lo trae, del PDF adjunto (ej. Vanti): el script lee el
 *     texto del PDF ahí mismo, sin guardarlo en ningún lado.
 *  4. Si nada de eso funciona, la factura queda con el nombre y sin monto
 *     para que lo escribas al confirmar.
 *
 * PDF con clave (ej. el extracto de Coomeva): el script lo abre con la clave
 * que tú guardas en Configuración del proyecto → Propiedades del script, con
 * un nombre que empiece por CLAVE_PDF (ej. CLAVE_PDF_COOMEVA). La clave nunca
 * va escrita en el código. Los adjuntos que se llaman "Boletín" se ignoran.
 * El extracto de Coomeva se busca por el remitente, no hace falta etiquetarlo.
 *
 * Nómina: los correos con la etiqueta "Nomina" se leen igual (no importa quién
 * los mande). Del PDF del desprendible saca el neto a pagar y la fecha de pago,
 * y lo deja en la app como ingreso por confirmar. Como el pago llega cerca del
 * 1 del mes, un pago del 25 en adelante cuenta como ingreso del mes siguiente.
 *
 * Extracto de la Cuenta Nu: una vez al mes llega el PDF con todos los
 * movimientos (se abre con la cédula, guardada como CLAVE_PDF_NU). El script
 * saca las salidas y las deja en la app; allá se comparan con lo que ya está
 * anotado ese mes y solo queda por confirmar lo que faltó. Prueba: probarExtractoNu().
 *
 * Bot de Telegram: le escribes "carne 25000, pañales 21000" y lo anota en el
 * mes actual. Pasos en LEEME.md ("Bot de Telegram"); empieza por conectarTelegram().
 *
 * Permisos: solo lectura de Gmail + escribir en tu Firestore. No borra, no
 * marca ni mueve correos.
 *
 * Primera vez: corre probarSinGuardar() (muestra lo que encontraría, sin
 * guardar), luego revisarFacturas() y por último instalarActivador().
 */

// ── CONFIGURACIÓN ───────────────────────────────────────────────────────────
const CONFIG = {
  PROJECT_ID: 'presupuesto-familiar-bf83b', // proyecto de Firebase de la app
  ETIQUETA: 'Facturas',                    // etiqueta de Gmail a revisar
  ETIQUETA_NOMINA: 'Nomina',               // etiqueta de Gmail con los desprendibles
  NOMINA_INGRESO: 'Ingreso #1 (Ricardo)',  // ingreso de la app donde se anota
  EXTRAS_INGRESO: 'Otros ingresos',        // ahí van las horas extras, aparte del sueldo ('' = no separarlas)
  NU_EXTRACTO: 'from:nu.com.co subject:"extracto de tu Cuenta Nu"', // correo mensual con el extracto de Nu
  REMITENTES: ['coomevaextracto.com', 'facturas.tigo.com.co', 'factura.tigo.com.co', 'mailc.movistar.co', 'clientescol.enel.com'], // además de la etiqueta, se leen los correos de estos remitentes
  DIAS: 40,                                // solo correos de los últimos N días
  HORA: 7,                                 // hora del activador diario (0-23)
};

// Empresas conocidas: nombre que se ve en la app y rubro sugerido.
// El rubro tiene que ser igual a uno de la app; al confirmar se puede cambiar.
const PROVEEDORES = [
  { de: /acueducto\.com\.co/i,      nombre: 'Acueducto',            rubro: 'Agua / Administración' },
  { de: /grupovanti\.com/i,         nombre: 'Gas Vanti',            rubro: 'Gas' },
  { de: /enel\.com|codensa/i,       nombre: 'Luz Enel',             rubro: 'Energía eléctrica' },
  { de: /claro\.com\.co/i,          nombre: 'Claro hogar',          rubro: 'Internet' },
  { de: /epssanitas\.com/i,         nombre: 'Sanitas plan premium', rubro: 'Plan médico y medicamentos' },
  { de: /coomeva/i,                 nombre: 'Coomeva',              rubro: 'Cooperativa' },
  { de: /factura?s?\.tigo\.com\.co/i, nombre: 'Tigo móvil',           rubro: 'Otros gastos' },
  { de: /movistar\.co/i,            nombre: 'Movistar (Tigo)',      rubro: 'Celular Ricardo' },
];
const RUBRO_OTROS = 'Otros gastos';

// ── PROGRAMA ────────────────────────────────────────────────────────────────

/** Lo que corre el activador cada día. */
function revisarFacturas() {
  const items = buscarNuevas_();
  if (!items.length) Logger.log('No hay facturas ni nómina nuevas.');
  else guardarItems_(items);
  items.forEach(it => {
    if (it.tipo === 'ing') {
      Logger.log('%s: %s · %s · pago %s · cuenta en %s/%s', it.rev ? 'Corregida' : 'Guardada', it.prov,
        it.v ? '$' + it.v : 'sin monto', it.pago || '?', it.m + 1, it.y);
      return;
    }
    Logger.log('%s: %s · %s · vence %s · llegó %s%s',
      it.rev ? 'Corregida' : 'Guardada', it.prov, it.v ? '$' + it.v : 'sin monto', it.due || '?',
      (it.recibido || '').slice(0, 10), it.st === 'cero' ? ' (en $0, no se muestra)' : it.st === 'dup' ? ' (no es factura, no se muestra)' : '');
  });
  pasarAKyuby_(false); // si Kyuby falla, el presupuesto ya quedó guardado
  try { cuadreNu_(false); } catch (e) { Logger.log('Extracto de Nu: %s', e); }
}

/** Muestra en el registro lo que encontraría, sin guardar nada. */
function probarSinGuardar() {
  const items = buscarNuevas_();
  if (!items.length) Logger.log('No hay facturas ni nómina nuevas.');
  items.forEach(it => Logger.log(JSON.stringify(it)));
}

/** Prueba la clave del PDF con el último extracto de Coomeva, sin guardar nada. */
function probarClavePdf() {
  if (!clavesPdf_().length) {
    Logger.log('No hay clave guardada. Ve a Configuración del proyecto → Propiedades del script, agrega ' +
      'CLAVE_PDF_COOMEVA con la clave del PDF y vuelve a correr esta función.');
    return;
  }
  const res = Gmail.Users.Messages.list('me', { q: 'from:coomevaextracto.com', maxResults: 1 });
  const m = res && res.messages && res.messages[0];
  if (!m) { Logger.log('No encontré ningún correo de Coomeva.'); return; }
  const it = leerCorreo_(Gmail.Users.Messages.get('me', m.id, { format: 'full' }));
  if (it.v) Logger.log('Listo, la clave sirve: Coomeva %s · vence %s · cuenta en %s/%s (prueba, no se guardó).',
    '$' + it.v, it.due || '?', it.m + 1, it.y);
  else if (!ultimoPdf_) Logger.log('No pude abrir el PDF: revisa que la clave guardada sea la correcta.');
  else {
    Logger.log('Abrí el PDF pero no encontré el valor a pagar. Copia estas líneas y pásaselas a Claude:');
    ultimoPdf_.split('\n').filter(l => /pagar|total|valor|fecha|l[ií]mite/i.test(l)).slice(0, 12).forEach(l => Logger.log(l));
  }
}

/** Crea el activador diario (borra uno anterior si lo había). */
function instalarActivador() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'revisarFacturas')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('revisarFacturas').timeBased().everyDays(1).atHour(CONFIG.HORA).create();
  Logger.log('Listo: revisarFacturas correrá todos los días cerca de las %s:00.', CONFIG.HORA);
}

function buscarNuevas_() {
  const ya = leerExistentes_();
  const antes = {};
  Object.keys(ya).forEach(k => { antes[k] = deFirestore(ya[k]); });
  const leidos = [];
  [[CONFIG.ETIQUETA, 'g', leerCorreo_], [CONFIG.ETIQUETA_NOMINA, 'n', leerNomina_]].forEach(([etq, pre, leer]) => {
    if (!etq) return;
    const de = pre === 'g' ? (CONFIG.REMITENTES || []).map(x => ' OR from:' + x).join('') : '';
    const q = (de ? '(label:"' + etq + '"' + de + ')' : 'label:"' + etq + '"') + ' newer_than:' + CONFIG.DIAS + 'd';
    let res;
    try { res = Gmail.Users.Messages.list('me', { q: q, maxResults: 50 }); }
    catch (e) { Logger.log('No pude buscar la etiqueta %s: %s', etq, e); return; }
    ((res && res.messages) || []).forEach(m => {
      const key = pre + m.id;
      // Ya cargada: solo se vuelve a leer si sigue pendiente, sin monto y sin tocar en la app.
      if (antes[key] && !reintentar(antes[key])) return;
      try {
        const full = Gmail.Users.Messages.get('me', m.id, { format: 'full' });
        [].concat(leer(full)).forEach(x => leidos.push(x)); // la nómina puede traer dos (sueldo y horas extras)
      } catch (e) {
        Logger.log('No pude leer el correo %s: %s', m.id, e);
      }
    });
  });
  return cambios(leidos, antes, Utilities_iso_(new Date()));
}

let ultimoPdf_ = ''; // texto del último PDF leído (para probarClavePdf)
function leerCorreo_(msg) {
  const headers = (msg.payload && msg.payload.headers) || [];
  const h = n => { const x = headers.find(z => z.name.toLowerCase() === n); return x ? x.value : ''; };
  const textos = [], xmls = [], pdfs = [];
  recorrerPartes_(msg.payload, msg.id, textos, xmls, pdfs);
  const c = {
    id: msg.id,
    from: h('from'),
    fecha: new Date(+msg.internalDate),
    texto: textos.join('\n'),
    xmls: xmls,
    pdf: '',
    asunto: h('subject'),
  };
  let it = armarItem(c);
  // El PDF solo se abre si con el XML y el correo no salió el monto o la fecha.
  if ((!it.src || !it.due) && pdfs.length) {
    let cerrado = false;
    c.pdf = pdfs.map(id => {
      try {
        const a = Gmail.Users.Messages.Attachments.get('me', msg.id, id);
        const t = textoPdf(bytes_(a.data), clavesPdf_());
        if (t === null) { cerrado = true; return ''; }
        return t;
      } catch (e) { Logger.log('No pude leer el PDF de %s: %s', msg.id, e); return ''; }
    }).join('\n');
    it = armarItem(c);
    ultimoPdf_ = c.pdf;
    if (cerrado && !it.src)
      Logger.log('El PDF de %s tiene clave y no la pude abrir. Guarda la clave en Configuración del proyecto → ' +
        'Propiedades del script, con el nombre CLAVE_PDF_%s, y vuelve a correr revisarFacturas.',
        it.prov, String(it.prov).toUpperCase().replace(/[^A-Z0-9]+/g, '_'));
  }
  return it;
}

/** Desprendible de nómina: el PDF siempre se abre (el correo no trae el neto). */
function leerNomina_(msg) {
  const headers = (msg.payload && msg.payload.headers) || [];
  const h = n => { const x = headers.find(z => z.name.toLowerCase() === n); return x ? x.value : ''; };
  const textos = [], pdfs = [];
  recorrerPartes_(msg.payload, msg.id, textos, null, pdfs);
  const pdf = pdfs.map(id => {
    try {
      const a = Gmail.Users.Messages.Attachments.get('me', msg.id, id);
      return textoPdf(bytes_(a.data));
    } catch (e) { Logger.log('No pude leer el PDF de %s: %s', msg.id, e); return ''; }
  }).join('\n');
  return partirNomina(armarNomina({ id: msg.id, from: h('from'), fecha: new Date(+msg.internalDate), texto: textos.join('\n'), pdf: pdf }));
}

function recorrerPartes_(p, msgId, textos, xmls, pdfs) {
  if (!p) return;
  const nombre = (p.filename || '').toLowerCase();
  const mime = (p.mimeType || '').toLowerCase();
  if (nombre && p.body && p.body.attachmentId) {
    if ((/\.pdf$/.test(nombre) || mime === 'application/pdf') && (p.body.size || 0) < 15e6) {
      if (pdfs && !/bolet[ií]n/.test(nombre)) pdfs.push(p.body.attachmentId); // el boletín es publicidad
    } else if (xmls && (/\.zip$/.test(nombre) || /\.xml$/.test(nombre))) {
      const a = Gmail.Users.Messages.Attachments.get('me', msgId, p.body.attachmentId);
      const blob = Utilities.newBlob(bytes_(a.data), 'application/octet-stream', nombre);
      if (/\.zip$/.test(nombre)) {
        try {
          Utilities.unzip(blob).forEach(b => {
            if (/\.xml$/i.test(b.getName())) xmls.push(b.getDataAsString('UTF-8'));
          });
        } catch (e) { Logger.log('No pude abrir %s: %s', nombre, e); }
      } else {
        xmls.push(blob.getDataAsString('UTF-8'));
      }
    }
  } else if (p.body && p.body.data && (mime === 'text/plain' || mime === 'text/html')) {
    const s = Utilities.newBlob(bytes_(p.body.data)).getDataAsString('UTF-8');
    textos.push(mime === 'text/html' ? quitarHtml(s) : s);
  }
  (p.parts || []).forEach(q => recorrerPartes_(q, msgId, textos, xmls, pdfs));
}

// El servicio de Gmail a veces entrega el contenido ya decodificado (bytes) y a veces en base64.
function bytes_(d) {
  if (typeof d !== 'string') return d;
  const b = d.replace(/-/g, '+').replace(/_/g, '/');
  return Utilities.base64Decode(b + '==='.slice((b.length + 3) % 4));
}

// ── FIRESTORE (REST, con tu propia cuenta de Google) ─────────────────────────
// Escribe en budget/facturas → { items: { g<idCorreo>: {...} } }.
// Agrega llaves nuevas y corrige las suyas que siguen pendientes sin monto;
// nunca toca lo que la app ya confirmó o descartó.

function urlDoc_() {
  return 'https://firestore.googleapis.com/v1/projects/' + CONFIG.PROJECT_ID +
    '/databases/(default)/documents/budget/facturas';
}
function pedir_(url, opts) {
  opts = opts || {};
  opts.muteHttpExceptions = true;
  opts.headers = {
    Authorization: 'Bearer ' + ScriptApp.getOAuthToken(),
    'X-Goog-User-Project': CONFIG.PROJECT_ID,
  };
  const r = UrlFetchApp.fetch(url, opts);
  return { code: r.getResponseCode(), body: r.getContentText() };
}
function leerExistentes_() {
  const r = pedir_(urlDoc_());
  if (r.code === 404) return {};
  if (r.code !== 200) throw new Error('Firestore (leer) ' + r.code + ': ' + r.body);
  const d = JSON.parse(r.body);
  const it = d.fields && d.fields.items && d.fields.items.mapValue && d.fields.items.mapValue.fields;
  return it || {};
}
function guardarItems_(items) {
  const fields = {};
  items.forEach(it => { fields[it.id] = aFirestore(it); });
  const mask = items.map(it => 'updateMask.fieldPaths=items.' + it.id).join('&');
  const r = pedir_(urlDoc_() + '?' + mask, {
    method: 'patch',
    contentType: 'application/json',
    payload: JSON.stringify({ fields: { items: { mapValue: { fields: fields } } } }),
  });
  if (r.code !== 200) throw new Error('Firestore (guardar) ' + r.code + ': ' + r.body);
}

// ── FUNCIONES PURAS (no usan servicios de Google, se pueden probar en node) ──

function aFirestore(v) {
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(aFirestore) } };
  const f = {};
  Object.keys(v).forEach(k => { f[k] = aFirestore(v[k]); });
  return { mapValue: { fields: f } };
}

function quitarHtml(s) {
  return String(s)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|td|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&#36;|&dollar;/gi, '$')
    .replace(/&[a-z]+;|&#\d+;/gi, ' ')
    .replace(/[ \t]+/g, ' ');
}

/** "113.149" → 113149 · "147919.91" → 147920 · "1.234.567,50" → 1234568 */
function numeroCOP(s) {
  s = String(s || '').replace(/[\s$]/g, '').replace(/[.,]+$/, '');
  if (!/\d/.test(s)) return 0;
  let n;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) n = parseFloat(s.replace(/\./g, '').replace(',', '.'));
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) n = parseFloat(s.replace(/,/g, ''));
  else if (/^\d+([.,]\d{1,2})?$/.test(s)) n = parseFloat(s.replace(',', '.'));
  else n = parseFloat(s.replace(/[.,]/g, ''));
  return isNaN(n) ? 0 : Math.round(n);
}

/** Valor a pagar y fecha límite del XML de la factura electrónica DIAN. */
function datosXml(xml) {
  const r = { v: null, due: '' };
  const m = /<(?:\w+:)?PayableAmount[^>]*>\s*([\d.,]+)\s*</.exec(xml);
  if (m) r.v = numeroCOP(m[1]);
  const d = /<(?:\w+:)?PaymentDueDate>\s*(\d{4}-\d{2}-\d{2})/.exec(xml) || /<(?:\w+:)?DueDate>\s*(\d{4}-\d{2}-\d{2})/.exec(xml);
  if (d) r.due = d[1];
  return r;
}

/** Valor a pagar escrito en el texto del correo. null si no aparece.
 *  Entre la etiqueta y el número puede haber un salto de línea ("Monto a pagar\n $ $ 59900"). */
function montoTexto(t) {
  const re = /(valor\s+a\s+pagar|total\s+a\s+pagar|monto\s+a\s+pagar|valor\s+total\s+a\s+pagar|total\s+factura|pago\s+total|total\s+a\s+cancelar|valor\s+a\s+cancelar)(?:[^\d\n]|\n(?=[\s$:*]*\d)){0,40}?(\d[\d.,]*)/gi;
  let m;
  while ((m = re.exec(String(t || '')))) {
    const v = numeroCOP(m[2]);
    if (v >= 0 && /\d/.test(m[2])) return v;
  }
  return null;
}

const MESES_ = { ene: 1, jan: 1, feb: 2, mar: 3, abr: 4, apr: 4, may: 5, jun: 6, jul: 7, ago: 8, aug: 8,
  sep: 9, set: 9, oct: 10, nov: 11, dic: 12, dec: 12 };
function iso_(y, m, d) {
  y = +y; m = +m; d = +d;
  if (y < 100) y += 2000;
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31 && y > 2000)) return '';
  return y + '-' + String(m).padStart(2, '0') + '-' + String(d).padStart(2, '0');
}
function unaFecha_(s) {
  let m;
  if ((m = /(\d{4})([-\/])(\d{1,2})\2(\d{1,2})/.exec(s))) return iso_(m[1], m[3], m[4]);      // 2026-12-15, 2026/12/15
  if ((m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s))) return iso_(m[3], m[2], m[1]);           // 15/12/2026
  if ((m = /([a-záé]{3})[a-z]*\.?\s*\/\s*(\d{1,2})\s*\/\s*(\d{4})/i.exec(s)) && MESES_[m[1].toLowerCase()])
    return iso_(m[3], MESES_[m[1].toLowerCase()], m[2]);                                       // DIC/15/2026
  if ((m = /([a-z]{3})[a-z]*\.?\s+(\d{1,2})\s*\/\s*(\d{2,4})/i.exec(s)) && MESES_[m[1].toLowerCase()])
    return iso_(m[3], MESES_[m[1].toLowerCase()], m[2]);                                       // Nov 23/26
  if ((m = /(\d{1,2})\s+(?:de\s+)?([a-z]{3})[a-z]*\.?\s+(?:de\s+)?(\d{4})/i.exec(s)) && MESES_[m[2].toLowerCase()])
    return iso_(m[3], MESES_[m[2].toLowerCase()], m[1]);                                       // 15 Dic. 2026
  if ((m = /(\d{1,2})\s*\/\s*([a-z]{3})[a-z]*\.?\s*\/\s*(\d{4})/i.exec(s)) && MESES_[m[2].toLowerCase()])
    return iso_(m[3], MESES_[m[2].toLowerCase()], m[1]);                                       // 22 / diciembre / 2026
  return '';
}
/** Fecha límite de pago escrita en el texto del correo ('' si no aparece). */
function fechaTexto(t) {
  const re = /(fecha\s+l[ií]mite(\s+de\s+pago)?|pago\s+oportuno(\s+es)?|fecha\s+de\s+pago|p[aá]guese\s+hasta|vence|vencimiento)/gi;
  let m;
  t = String(t || '');
  while ((m = re.exec(t))) {
    const f = unaFecha_(t.substr(m.index + m[0].length, 45));
    if (f) return f;
  }
  return '';
}

/** Mes escrito en el asunto, ej. "Tu Extracto Coomeva - Fecha: Noviembre 2026" → {y:2026, m:10}. */
function mesAsunto(a) {
  const m = /fecha\s*:?\s*([a-záéíóú]{3,})\.?\s+(?:de\s+)?(\d{4})/i.exec(String(a || ''));
  const n = m && MESES_[m[1].slice(0, 3).toLowerCase()];
  return n ? { y: +m[2], m: n - 1 } : null;
}

function proveedorDe(from) {
  const p = PROVEEDORES.find(x => x.de.test(from || ''));
  if (p) return { nombre: p.nombre, rubro: p.rubro };
  const nom = String(from || '').replace(/<.*>/, '').replace(/"/g, '').trim() || String(from || '').split('@')[0];
  return { nombre: nom.slice(0, 40) || 'Factura', rubro: RUBRO_OTROS };
}

/** Arma lo que se guarda en la app. Sin números de cuenta ni datos personales. */
function armarItem(c) {
  const p = proveedorDe(c.from);
  const pdf = c.pdf || '';
  let v = null, due = '', src = '';
  (c.xmls || []).some(x => {
    const r = datosXml(x);
    if (r.v !== null) { v = r.v; due = r.due; src = 'xml'; return true; }
    return false;
  });
  if (v === null) {
    const b = codigoPago(c.texto) || codigoPago(pdf);
    if (b) { v = b.v; src = 'codigo'; if (!due) due = b.due; }
  }
  if (v === null) { const t = montoTexto(c.texto); if (t !== null) { v = t; src = 'texto'; } }
  if (v === null) { const t = montoTexto(pdf); if (t !== null) { v = t; src = 'pdf'; } }
  const ma = mesAsunto(c.asunto);
  if (!due) due = fechaTexto(c.texto) || fechaTexto(pdf) || (ma ? '' : primeraFechaDespues(pdf, c.fecha));
  const ref = due ? new Date(due + 'T12:00:00') : ma ? new Date(ma.y, ma.m, 15, 12) : c.fecha;
  const correo = (/<([^>]+)>/.exec(c.from || '') || [null, c.from || ''])[1].trim().toLowerCase();
  return {
    id: 'g' + c.id,
    prov: p.nombre,
    rubro: p.rubro,
    v: v === null ? 0 : v,
    due: due,
    y: ref.getFullYear(),
    m: ref.getMonth(),
    de: correo,
    recibido: Utilities_iso_(c.fecha),
    src: src,
    st: v === 0 ? 'cero' : 'pend', // "$0 a pagar" no se muestra
    at: Utilities_iso_(new Date()),
  };
}

// ── NÓMINA ──────────────────────────────────────────────────────────────────

/** Neto a pagar de un desprendible. null si no aparece.
 *  Si también están el total devengado y las deducciones, se escoge el número
 *  que cuadra (devengado − deducciones = neto); así sirve aunque los títulos
 *  vayan en una fila y los valores en la de abajo. */
function netoNomina(t) {
  t = String(t || '');
  const num = /\$?\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d{4,}(?:[.,]\d{1,2})?)/g;
  const lista = re => {
    const m = re.exec(t);
    if (!m) return [];
    const ven = t.substr(m.index + m[0].length, 140), out = [];
    num.lastIndex = 0;
    let x;
    while ((x = num.exec(ven)) && out.length < 4) {
      const antes = ven.slice(0, x.index), luego = ven.slice(x.index + x[0].length);
      if (/^\s*[\/\-]\s*\d/.test(luego) || /\d\s*[\/\-]\s*$/.test(antes)) continue; // es una fecha
      const v = numeroCOP(x[1]);
      if (v >= 1000) out.push(v);
    }
    return out;
  };
  const ns = lista(/neto\s+(?:a\s+)?(?:pagar|pagado|recibir)|total\s+neto|valor\s+neto|neto\s+del\s+pago|total\s+a\s+pagar|neto\b/i);
  const dv = lista(/total\s+(?:devengad[oa]s?|devengos|ingresos)/i), dd = lista(/total\s+(?:de\s+)?deducci(?:o|ó)n(?:es)?|total\s+descuentos/i);
  // Si cuadran dos (neto y deducciones se pueden cambiar), el neto es el mayor.
  const cuadran = ns.filter(n => dv.some(a => dd.some(b => b > 0 && a - b === n)));
  if (cuadran.length) return Math.max.apply(null, cuadran);
  if (!ns.length && dv.length && dd.length && dv[0] > dd[0]) {
    const r = dv[0] - dd[0];
    if ((t.match(num) || []).some(s => numeroCOP(s.replace(/^\$?\s*/, '')) === r)) return r;
  }
  return ns.length ? ns[0] : null;
}

/** Fecha en un texto, también en inglés ("December 1, 2026") y con mes y año solos. */
function fechaNomina_(s) {
  s = String(s || '');
  const f = unaFecha_(s);
  if (f) return f;
  let m;
  if ((m = /([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})/i.exec(s)) && MESES_[m[1].toLowerCase()])
    return iso_(m[3], MESES_[m[1].toLowerCase()], m[2]);
  return '';
}

/** Fecha de pago: la escrita en el desprendible, si no el fin del periodo, si no la del correo reenviado. */
function pagoNomina(pdf, texto) {
  const buscar = (t, re, l) => { const m = re.exec(t); return m ? fechaNomina_(t.substr(m.index + m[0].length, l)) : ''; };
  for (const t of [pdf, texto]) {
    const f = buscar(String(t || ''), /fecha\s+(?:de\s+)?pago|pagado\s+el|fecha\s+de\s+consignaci[oó]n/i, 45);
    if (f) return f;
  }
  for (const t of [pdf, texto]) {
    const m = /per[ií]odo/i.exec(String(t || ''));
    if (!m) continue;
    const ven = String(t).substr(m.index, 120);
    const fs = [];
    const re = /\d{1,2}\/\d{1,2}\/\d{4}|\d{4}[-\/]\d{1,2}[-\/]\d{1,2}|\d{1,2}\s+(?:de\s+)?[a-z]{3,}\.?\s+(?:de\s+)?\d{4}/gi;
    let x;
    while ((x = re.exec(ven))) { const f = fechaNomina_(x[0]); if (f) fs.push(f); }
    if (fs.length) return fs[fs.length - 1];
    const mm = /([a-z]{3,})\s+(?:de\s+)?(\d{4})/i.exec(ven.slice(7));
    if (mm && MESES_[mm[1].slice(0, 3).toLowerCase()]) {
      const mes = MESES_[mm[1].slice(0, 3).toLowerCase()];
      return iso_(mm[2], mes, new Date(+mm[2], mes, 0).getDate()); // último día de ese mes
    }
  }
  // Reenviado a mano: la fecha del correo original va en el texto ("Enviado: ...").
  const r = /(?:^|\n)\s*(?:enviado(?:\s+el)?|sent|date|fecha)\s*:\s*([^\n]{5,80})/i.exec(String(texto || ''));
  return r ? fechaNomina_(r[1]) : '';
}

/** Mes del presupuesto en que cuenta un pago: del 25 en adelante, el mes siguiente. */
function mesIngreso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || '');
  if (!m) return null;
  let y = +m[1], mes = +m[2] - 1;
  if (+m[3] >= 25) { mes++; if (mes > 11) { mes = 0; y++; } }
  return { y: y, m: mes };
}

/** Arma el ingreso por confirmar. Sin datos del empleador ni del empleado. */
function armarNomina(c) {
  const pdf = c.pdf || '';
  let v = netoNomina(pdf), src = 'pdf', ex = v === null ? 0 : extrasNomina(pdf);
  if (v === null) { v = netoNomina(c.texto); src = v === null ? '' : 'texto'; ex = v === null ? 0 : extrasNomina(c.texto); }
  const pago = pagoNomina(pdf, c.texto) || (Utilities_iso_(c.fecha) || '').slice(0, 10);
  const mi = mesIngreso(pago) || { y: c.fecha.getFullYear(), m: c.fecha.getMonth() };
  return {
    id: 'n' + c.id,
    tipo: 'ing',
    prov: 'Nómina',
    rubro: CONFIG.NOMINA_INGRESO,
    v: v === null ? 0 : v,
    due: '',
    pago: pago,
    y: mi.y,
    m: mi.m,
    de: 'nomina',
    recibido: Utilities_iso_(c.fecha),
    src: src,
    extras: ex,
    st: 'pend',
    at: Utilities_iso_(new Date()),
  };
}

/**
 * Horas extras y recargos del desprendible: suma de los valores que van después
 * de cada renglón "Horas extras ..." / "Recargo ...". 0 si no trae.
 */
function extrasNomina(t) {
  t = String(t || '');
  const rot = /horas?\s+extras?|recargos?\b/gi, num = /\$?\s*(\d{1,3}(?:[.,]\d{3})+(?:[.,]\d{1,2})?|\d{4,}(?:[.,]\d{1,2})?)(?!\s*%|\d)/g;
  const pos = [];
  let m;
  while ((m = rot.exec(t))) pos.push([m.index, m.index + m[0].length]);
  let suma = 0;
  pos.forEach(([ini, fin], k) => {
    const hasta = Math.min(k + 1 < pos.length ? pos[k + 1][0] : t.length, fin + 140);
    const ven = t.slice(fin, hasta);
    num.lastIndex = 0;
    let x;
    while ((x = num.exec(ven))) {
      const luego = ven.slice(x.index + x[0].length);
      if (/^\s*[\/\-]\s*\d/.test(luego)) continue; // fecha
      const v = numeroCOP(x[1]);
      if (v >= 1000) { suma += v; break; }
    }
  });
  return suma;
}

/** Sueldo y horas extras en dos ingresos: al sueldo se le resta lo de extras (el total sigue siendo el neto). */
function partirNomina(it) {
  if (!CONFIG.EXTRAS_INGRESO || !(it.v > 0) || !(it.extras > 0) || it.extras >= it.v) { delete it.extras; return [it]; }
  const ex = it.extras;
  delete it.extras;
  const sueldo = Object.assign({}, it, { v: it.v - ex, aparte: ex });
  const extras = Object.assign({}, it, { id: it.id + 'x', prov: 'Horas extras', rubro: CONFIG.EXTRAS_INGRESO, v: ex });
  return [sueldo, extras];
}

/**
 * Código de barras de pago de servicios públicos (estándar GS1 que usan las
 * empresas en Colombia). Debajo de las barras va algo como
 * "(415)7700000000000(8020)12345678(3900)00000000050000(96)20261215":
 * (390n) es el valor a pagar con n decimales y (96) la fecha límite, si viene.
 */
function codigoPago(t) {
  const m = /\(415\)\s*\d{13}[\s\S]{0,80}?\(390(\d)\)\s*(\d{1,15})(?:\s*\(96\)\s*(\d{8}))?/.exec(String(t || ''));
  if (!m) return null;
  const v = Math.round(parseInt(m[2], 10) / Math.pow(10, +m[1]));
  const f = m[3] ? iso_(m[3].slice(0, 4), m[3].slice(4, 6), m[3].slice(6, 8)) : '';
  return { v: v, due: f };
}

/** La primera fecha del texto que cae entre el día que llegó el correo y 60 días después. */
function primeraFechaDespues(t, desde) {
  t = String(t || '');
  if (!t || !desde || typeof desde.getTime !== 'function' || isNaN(desde.getTime())) return '';
  const ini = Utilities_iso_(desde).slice(0, 10);
  const fin = Utilities_iso_(new Date(desde.getTime() + 60 * 864e5)).slice(0, 10);
  const re = /\d{1,2}\/\d{1,2}\/\d{4}|\d{4}[-\/]\d{1,2}[-\/]\d{1,2}|\d{1,2}\s+(?:de\s+)?[a-z]{3}[a-z]*\.?\s+(?:de\s+)?\d{4}/gi;
  let m, mejor = '';
  while ((m = re.exec(t))) {
    const f = unaFecha_(m[0]);
    if (f && f >= ini && f <= fin && (!mejor || f < mejor)) mejor = f;
  }
  return mejor;
}

// ── LEER EL TEXTO DE UN PDF ─────────────────────────────────────────────────
// Apps Script no trae cómo abrir PDFs, así que esto saca el texto a mano:
// descomprime las partes del PDF (formato "Flate"), sigue lo que se escribe en
// la página (Tj, TJ) y, si la letra trae su tabla de caracteres (ToUnicode),
// la usa para traducir el texto. Sirve para PDFs con texto (los que genera la
// empresa), no para PDFs escaneados.

/** Texto de un PDF (bytes con o sin signo). '' si no se puede. */
/** Texto de un PDF. Si el PDF tiene clave se prueba sin clave y con las de `claves`;
 *  si ninguna sirve devuelve null. */
function textoPdf(bytes, claves) {
  const u = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) u[i] = bytes[i] & 255;
  let s = '';
  for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192));
  if (s.slice(0, 5) !== '%PDF-') return '';
  let llave = null;
  if (/\/Encrypt\s*(\d+\s+\d+\s+R|<<)/.test(s)) {
    llave = llavePdf_(s, [''].concat(claves || []));
    if (!llave) return null;
  }
  // Con clave, cada parte del PDF se descifra con su propia llave antes de leerla
  const abrir = (ini, fin, dic, num, gen) => {
    if (!llave) return { b: u, ini: ini, fin: fin };
    const L = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dic);
    let f = L ? Math.min(fin, ini + +L[1]) : fin;
    if (!L) while (f > ini && (u[f - 1] === 10 || u[f - 1] === 13)) f--;
    const d = rc4_(llaveObjeto_(llave, +num, +gen), u.subarray(ini, f));
    return { b: d, ini: 0, fin: d.length };
  };
  const paginas = [], cmaps = {};
  const re = /stream\r?\n/g;
  let m, total = 0;
  while ((m = re.exec(s))) {
    if (s.slice(m.index - 3, m.index) === 'end') continue;
    const ini = Math.max(0, s.lastIndexOf('obj', m.index));
    const dic = s.slice(ini, m.index);
    const fin = s.indexOf('endstream', m.index + m[0].length);
    if (fin < 0) break;
    re.lastIndex = fin + 9;
    const nm = /(\d+)\s+(\d+)\s+$/.exec(s.slice(Math.max(0, ini - 20), ini)) || [];
    const num = nm[1];
    if (llave && !num) continue; // sin número de objeto no se puede descifrar
    if (dic.indexOf('/FlateDecode') < 0) {
      // Tabla de caracteres guardada sin comprimir (así la deja wkhtmltopdf, el de Siigo)
      if (dic.indexOf('/Filter') < 0 && num) {
        const a = abrir(m.index + m[0].length, fin, dic, num, nm[2]);
        let crudo = '';
        for (let i = a.ini; i < a.fin; i += 8192) crudo += String.fromCharCode.apply(null, a.b.subarray(i, Math.min(a.fin, i + 8192)));
        if (crudo.indexOf('begincmap') >= 0) { const cm = leerCMap_(crudo); if (cm) cmaps[num] = cm; }
      }
      continue;
    }
    if (/\/Subtype|\/Length[123]|\/DecodeParms|\/Type\s*\/(XObject|ObjStm|XRef|Metadata|EmbeddedFile|Font)/.test(dic)) continue;
    try {
      const a = abrir(m.index + m[0].length, fin, dic, num, nm[2]);
      const datos = inflar_(a.b, a.ini + 2, a.fin); // +2: cabecera zlib
      total += datos.length;
      if (total > 5e6) break;
      let c = '';
      for (let i = 0; i < datos.length; i += 8192) c += String.fromCharCode.apply(null, datos.slice(i, i + 8192));
      if (c.indexOf('begincmap') >= 0) { const cm = leerCMap_(c); if (cm && num) cmaps[num] = cm; continue; }
      if (c.indexOf('BT') < 0) continue;
      paginas.push(c.replace(/\bBI\b[\s\S]*?\bID\s[\s\S]*?\sEI\b/g, ' ')); // sin imágenes pegadas
    } catch (e) { /* esa parte no se pudo, se sigue con las demás */ }
  }
  const letras = letrasPdf_(s, cmaps);
  const todas = Object.keys(cmaps).map(k => cmaps[k]);
  return paginas.map(c => textoPagina_(c, letras, todas)).join('\n');
}

// ── PDF CON CLAVE ───────────────────────────────────────────────────────────
// Cifrado estándar de PDF con RC4 (revisiones 2 y 3, de 40 a 128 bits), el que
// usa el extracto de Coomeva. La clave se toma de las propiedades del script.

const PAD_PDF_ = [0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08,
  0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80, 0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A];

/** Claves guardadas en Propiedades del script con nombre CLAVE_PDF… (nunca en el código). */
function clavesPdf_() {
  try {
    const p = PropertiesService.getScriptProperties().getProperties();
    return Object.keys(p).filter(k => /^CLAVE_PDF/i.test(k)).map(k => String(p[k]).trim()).filter(Boolean);
  } catch (e) { Logger.log('No pude leer las propiedades del script: %s', e); return []; }
}

function md5_(a) {
  const d = Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, Array.from(a, x => (x & 255) > 127 ? (x & 255) - 256 : x & 255));
  return Array.from(d, x => x & 255);
}
function rc4_(llave, datos) {
  const S = new Uint8Array(256);
  for (let i = 0; i < 256; i++) S[i] = i;
  for (let i = 0, j = 0; i < 256; i++) {
    j = (j + S[i] + llave[i % llave.length]) & 255;
    const t = S[i]; S[i] = S[j]; S[j] = t;
  }
  const out = new Uint8Array(datos.length);
  for (let k = 0, i = 0, j = 0; k < datos.length; k++) {
    i = (i + 1) & 255; j = (j + S[i]) & 255;
    const t = S[i]; S[i] = S[j]; S[j] = t;
    out[k] = datos[k] ^ S[(S[i] + S[j]) & 255];
  }
  return out;
}
/** Cadena del diccionario: <hex> o (literal con escapes) → bytes. */
function cadenaPdf_(dic, nombre) {
  const i = dic.search(new RegExp('/' + nombre + '\\s*[<(]'));
  if (i < 0) return [];
  let k = dic.indexOf(nombre, i) + nombre.length;
  while (/\s/.test(dic[k])) k++;
  const out = [];
  if (dic[k] === '<') {
    const h = dic.slice(k + 1, dic.indexOf('>', k)).replace(/\s+/g, '');
    for (let j = 0; j + 1 < h.length; j += 2) out.push(parseInt(h.substr(j, 2), 16));
    return out;
  }
  let prof = 0;
  for (k++; k < dic.length; k++) {
    let c = dic[k];
    if (c === '\\') {
      c = dic[++k];
      const esc = { n: 10, r: 13, t: 9, b: 8, f: 12 };
      if (esc[c] !== undefined) out.push(esc[c]);
      else if (/[0-7]/.test(c)) { let o = c; while (o.length < 3 && /[0-7]/.test(dic[k + 1])) o += dic[++k]; out.push(parseInt(o, 8) & 255); }
      else if (c === '\r' || c === '\n') { if (c === '\r' && dic[k + 1] === '\n') k++; }
      else out.push(c.charCodeAt(0) & 255);
      continue;
    }
    if (c === '(') prof++;
    if (c === ')') { if (!prof) break; prof--; }
    out.push(c.charCodeAt(0) & 255);
  }
  return out;
}
/** Llave del PDF si alguna de las claves sirve; null si no (o si usa otro cifrado, ej. AES). */
function llavePdf_(s, claves) {
  const ref = /\/Encrypt\s+(\d+)\s+(\d+)\s+R/.exec(s);
  let dic = '';
  if (ref) {
    const o = new RegExp('(^|[^\\d])' + ref[1] + '\\s+' + ref[2] + '\\s+obj([\\s\\S]*?)endobj').exec(s);
    dic = o ? o[2] : '';
  } else {
    const d = /\/Encrypt\s*(<<[\s\S]*?>>)/.exec(s);
    dic = d ? d[1] : '';
  }
  const num = k => { const m = new RegExp('/' + k + '\\s+(-?\\d+)').exec(dic); return m ? +m[1] : null; };
  const R = num('R'), V = num('V') || 0, P = num('P') || 0;
  if (!/\/Standard/.test(dic) || !(R === 2 || R === 3) || V > 2) return null;
  const n = R === 2 ? 5 : Math.max(5, Math.min(16, Math.floor((num('Length') || 40) / 8)));
  const O = cadenaPdf_(dic, 'O'), U = cadenaPdf_(dic, 'U');
  const idm = /\/ID\s*\[\s*<([0-9A-Fa-f\s]*)>/.exec(s);
  const ID = [];
  if (idm) { const h = idm[1].replace(/\s+/g, ''); for (let j = 0; j + 1 < h.length; j += 2) ID.push(parseInt(h.substr(j, 2), 16)); }
  const pB = [P & 255, (P >> 8) & 255, (P >> 16) & 255, (P >>> 24) & 255];
  const iguales = (a, b, l) => { for (let j = 0; j < l; j++) if (a[j] !== b[j]) return false; return true; };
  for (const clave of claves) {
    const pw = [];
    for (let j = 0; j < String(clave).length && pw.length < 32; j++) pw.push(String(clave).charCodeAt(j) & 255);
    let h = md5_(pw.concat(PAD_PDF_).slice(0, 32).concat(O.slice(0, 32), pB, ID));
    if (R >= 3) for (let j = 0; j < 50; j++) h = md5_(h.slice(0, n));
    const llave = h.slice(0, n);
    if (R === 2) {
      if (iguales(Array.from(rc4_(llave, PAD_PDF_)), U, 32)) return llave;
    } else {
      let x = rc4_(llave, md5_(PAD_PDF_.concat(ID)));
      for (let j = 1; j <= 19; j++) x = rc4_(llave.map(b => b ^ j), x);
      if (iguales(Array.from(x), U, 16)) return llave;
    }
  }
  return null;
}
function llaveObjeto_(llave, num, gen) {
  const h = md5_(llave.concat([num & 255, (num >> 8) & 255, (num >> 16) & 255, gen & 255, (gen >> 8) & 255]));
  return h.slice(0, Math.min(llave.length + 5, 16));
}

/** Nombre de letra en la página (/F1) → su tabla de caracteres, cuando se puede saber. */
function letrasPdf_(s, cmaps) {
  const deObj = {};
  s.split('endobj').forEach(o => {
    const n = /(\d+)\s+\d+\s+obj/.exec(o), t = /\/ToUnicode\s+(\d+)\s+\d+\s+R/.exec(o);
    if (n && t && cmaps[t[1]]) deObj[n[1]] = cmaps[t[1]];
  });
  const out = {};
  const re = /\/Font\s*<<([^>]*)>>/g;
  let m;
  while ((m = re.exec(s))) {
    const r = /\/([^\s\/<>\[\]()]+)\s+(\d+)\s+\d+\s+R/g;
    let x;
    while ((x = r.exec(m[1]))) if (deObj[x[2]] && !out[x[1]]) out[x[1]] = deObj[x[2]];
  }
  return out;
}

/** Tabla ToUnicode: { n: bytes por carácter, map: { 'hex': 'texto' } }. */
function leerCMap_(t) {
  const map = {};
  let n = 0;
  const uni = h => { let r = ''; for (let i = 0; i + 4 <= h.length; i += 4) r += String.fromCharCode(parseInt(h.substr(i, 4), 16)); return h.length < 4 ? String.fromCharCode(parseInt(h, 16)) : r; };
  const hx = (v, l) => v.toString(16).padStart(l, '0');
  let m;
  const bc = /beginbfchar([\s\S]*?)endbfchar/g;
  while ((m = bc.exec(t))) {
    const r = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g; let x;
    while ((x = r.exec(m[1]))) { map[x[1].toLowerCase()] = uni(x[2]); n = x[1].length / 2; }
  }
  const br = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((m = br.exec(t))) {
    const r = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(<[0-9a-fA-F]*>|\[[^\]]*\])/g; let x;
    while ((x = r.exec(m[1]))) {
      const a = parseInt(x[1], 16), z = parseInt(x[2], 16), l = x[1].length;
      n = l / 2;
      if (x[3][0] === '[') {
        const vs = x[3].match(/<[0-9a-fA-F]*>/g) || [];
        for (let k = a; k <= z && k - a < vs.length; k++) map[hx(k, l)] = uni(vs[k - a].slice(1, -1));
      } else {
        const base = x[3].slice(1, -1), pre = base.slice(0, -4), b0 = parseInt(base.slice(-4) || '0', 16);
        for (let k = a; k <= z && k - a < 5000; k++) map[hx(k, l)] = uni(pre + hx(b0 + k - a, 4));
      }
    }
  }
  return n ? { n: n, map: map } : null;
}

/** Traduce los bytes de un texto con la tabla de su letra; sin tabla queda igual. */
function decodificar_(b, cm, todas) {
  const con = c => {
    let out = '', ok = 0, tot = 0;
    for (let i = 0; i + c.n <= b.length; i += c.n) {
      let h = '';
      for (let k = 0; k < c.n; k++) h += (b.charCodeAt(i + k) & 255).toString(16).padStart(2, '0');
      tot++;
      if (h in c.map) { out += c.map[h]; ok++; }
    }
    return { t: out, r: tot ? ok / tot : 0 };
  };
  if (cm) { const r = con(cm); if (r.r >= 0.5) return r.t; }
  // Letra desconocida: si el texto no se ve como texto normal, se prueba con las tablas que haya.
  if (!cm && todas.length && /[\x00-\x08\x0e-\x1f]/.test(b)) {
    let mejor = null;
    todas.forEach(c => { const r = con(c); if (r.r >= 0.9 && (!mejor || r.r > mejor.r)) mejor = r; });
    if (mejor) return mejor.t;
  }
  return b.replace(/[\t\r\f]/g, ' ').replace(/\x08/g, '');
}

/** Texto de una parte de página: una línea por cada vez que se escribe (Tj, TJ, ', "). */
function textoPagina_(c, letras, todas) {
  const lineas = [];
  let cur = '', enArr = false, cm = null, nombre = '', i = 0, sep = false, nums = [];
  const L = c.length;
  const corta = () => { if (cur) lineas.push(cur); cur = ''; sep = false; };
  // Texto seguido: dos Tj sin moverse en medio son piezas aparte (sep); un Td solo
  // horizontal es la misma línea (wkhtmltopdf, el de Siigo, pone letra por letra así).
  const pegar = t => { if (sep) corta(); cur += t; };
  while (i < L) {
    const ch = c[i];
    if (ch === '(') {
      let n = 1, j = i + 1, t = '';
      while (j < L && n > 0) {
        const x = c[j];
        if (x === '\\') {
          const y = c[j + 1];
          if (/[0-7]/.test(y)) { const o = /^[0-7]{1,3}/.exec(c.slice(j + 1, j + 4))[0]; t += String.fromCharCode(parseInt(o, 8)); j += 1 + o.length; continue; }
          // Cada escape vale su byte tal cual: en letras de 2 bytes (las del extracto
          // de Nu) \t, \r o \f son la mitad de un número, no un espacio.
          if (y === '\r' || y === '\n') { j += y === '\r' && c[j + 2] === '\n' ? 3 : 2; continue; } // sigue en la otra línea
          const esc = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };
          t += y in esc ? esc[y] : y;
          j += 2; continue;
        }
        if (x === '(') n++;
        else if (x === ')' && --n === 0) break;
        t += x; j++;
      }
      pegar(decodificar_(t, cm, todas));
      i = j + 1; continue;
    }
    if (ch === '<') {
      if (c[i + 1] === '<') { i += 2; continue; }
      const f = c.indexOf('>', i);
      if (f < 0) break;
      const h = c.slice(i + 1, f).replace(/[^0-9a-fA-F]/g, '');
      let t = '';
      for (let k = 0; k + 1 < h.length; k += 2) t += String.fromCharCode(parseInt(h.substr(k, 2), 16));
      pegar(decodificar_(t, cm, todas));
      i = f + 1; continue;
    }
    if (ch === '>') { i++; continue; }
    if (ch === '[') { enArr = true; i++; continue; }
    if (ch === ']') { enArr = false; i++; continue; }
    if (ch === '/') { const m = /^\/[^\s\/\[\]()<>{}%]*/.exec(c.slice(i, i + 80)); nombre = m[0].slice(1); i += m[0].length; continue; }
    if (ch === '%') { const f = c.indexOf('\n', i); i = f < 0 ? L : f + 1; continue; }
    if (/[-+.\d]/.test(ch)) {
      const m = /^[-+]?\d*\.?\d+/.exec(c.slice(i, i + 24));
      if (m) {
        if (enArr && parseFloat(m[0]) < -250 && cur && !/\s$/.test(cur)) cur += ' ';
        if (!enArr) { nums.push(parseFloat(m[0])); if (nums.length > 6) nums.shift(); }
        i += m[0].length; continue;
      }
      i++; continue;
    }
    if (/[A-Za-z'"*]/.test(ch)) {
      const op = /^[A-Za-z'"*0-9]+/.exec(c.slice(i, i + 8))[0];
      i += op.length;
      if (enArr) continue;
      const ty = nums.length >= 2 ? nums[nums.length - 1] : 1;
      nums = [];
      if (op === 'Tf') { cm = letras[nombre] || null; continue; }
      if (op === 'Tj' || op === 'TJ') { sep = true; continue; }
      if (op === 'Td' || op === 'TD') { if (ty !== 0) corta(); else sep = false; continue; }
      if (op === "'" || op === '"' || op === 'ET' || op === 'BT' || op === 'Tm' || op === 'T*') corta();
      continue;
    }
    i++;
  }
  corta();
  return lineas.join('\n');
}

/** Descomprime datos "deflate" (RFC 1951) de src[ini..fin). Devuelve un arreglo de bytes. */
function inflar_(src, ini, fin) {
  let pos = ini, buf = 0, cnt = 0;
  const out = [];
  const bits = n => {
    while (cnt < n) { if (pos >= fin) throw new Error('fin de datos'); buf |= src[pos++] << cnt; cnt += 8; }
    const v = buf & ((1 << n) - 1); buf >>>= n; cnt -= n; return v;
  };
  const tabla = largos => {
    const count = new Array(16).fill(0), offs = new Array(16).fill(0);
    largos.forEach(l => { count[l]++; });
    count[0] = 0;
    for (let i = 1; i < 15; i++) offs[i + 1] = offs[i] + count[i];
    const symbol = [];
    largos.forEach((l, sym) => { if (l) symbol[offs[l]++] = sym; });
    return { count: count, symbol: symbol };
  };
  const leer = h => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const c = h.count[len];
      if (code - c < first) return h.symbol[index + (code - first)];
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw new Error('código inválido');
  };
  const LB = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
  const LE = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
  const DB = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
  const DE = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
  const bloque = (lc, dc) => {
    for (;;) {
      let sym = leer(lc);
      if (sym < 256) { out.push(sym); continue; }
      if (sym === 256) return;
      sym -= 257;
      if (sym >= 29) throw new Error('largo inválido');
      const len = LB[sym] + bits(LE[sym]);
      const d = leer(dc);
      if (d >= 30) throw new Error('distancia inválida');
      const dist = DB[d] + bits(DE[d]);
      if (dist > out.length) throw new Error('distancia muy lejos');
      for (let k = 0; k < len; k++) out.push(out[out.length - dist]);
    }
  };
  let fijoL = null, fijoD = null, ultimo;
  do {
    ultimo = bits(1);
    const tipo = bits(2);
    if (tipo === 0) {
      buf = 0; cnt = 0;
      if (pos + 4 > fin) throw new Error('fin de datos');
      const len = src[pos] | (src[pos + 1] << 8);
      pos += 4;
      if (pos + len > fin) throw new Error('fin de datos');
      for (let k = 0; k < len; k++) out.push(src[pos++]);
    } else if (tipo === 1) {
      if (!fijoL) {
        const l = [];
        for (let k = 0; k < 288; k++) l[k] = k < 144 ? 8 : k < 256 ? 9 : k < 280 ? 7 : 8;
        fijoL = tabla(l); fijoD = tabla(new Array(30).fill(5));
      }
      bloque(fijoL, fijoD);
    } else if (tipo === 2) {
      const nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4;
      const orden = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
      const cl = new Array(19).fill(0);
      for (let k = 0; k < ncode; k++) cl[orden[k]] = bits(3);
      const hc = tabla(cl), l = [];
      while (l.length < nlen + ndist) {
        const sym = leer(hc);
        if (sym < 16) l.push(sym);
        else if (sym === 16) { if (!l.length) throw new Error('repetición inválida'); const r = 3 + bits(2), prev = l[l.length - 1]; for (let k = 0; k < r; k++) l.push(prev); }
        else { const r = sym === 17 ? 3 + bits(3) : 11 + bits(7); for (let k = 0; k < r; k++) l.push(0); }
      }
      bloque(tabla(l.slice(0, nlen)), tabla(l.slice(nlen, nlen + ndist)));
    } else throw new Error('bloque inválido');
  } while (!ultimo);
  return out;
}

/** Lo contrario de aFirestore (para leer lo que ya está guardado). */
function deFirestore(f) {
  if (!f || typeof f !== 'object') return null;
  if ('nullValue' in f) return null;
  if ('booleanValue' in f) return f.booleanValue;
  if ('integerValue' in f) return Number(f.integerValue);
  if ('doubleValue' in f) return f.doubleValue;
  if ('stringValue' in f) return f.stringValue;
  if ('timestampValue' in f) return f.timestampValue;
  if ('arrayValue' in f) return ((f.arrayValue && f.arrayValue.values) || []).map(deFirestore);
  if ('mapValue' in f) {
    const o = {}, x = (f.mapValue && f.mapValue.fields) || {};
    Object.keys(x).forEach(k => { o[k] = deFirestore(x[k]); });
    return o;
  }
  return null;
}

/** ¿Vale la pena volver a leer una factura que ya se había cargado? */
function reintentar(a) {
  return !!a && a.st === 'pend' && !(+a.v > 0) && !a.hecho;
}

/**
 * Decide qué se guarda: las nuevas, y las ya cargadas que ahora salen distinto.
 * Un correo sin monto ni fecha de una empresa que en otro correo sí los trae
 * no es una factura (aviso, recordatorio...): queda como 'dup' y no se muestra.
 * Igual si la misma empresa vuelve a mandar la misma factura (mismo valor y vencimiento, ej. Movistar).
 */
function cambios(leidos, antes, ahora) {
  const todos = Object.keys(antes || {}).map(k => antes[k]).filter(Boolean);
  const conDatos = de => leidos.concat(todos).some(o => o && o.de === de && (+o.v > 0 || o.due));
  const vistas = {}; // empresa + valor + vencimiento → id del primer correo con esa factura
  const llave = o => o && o.tipo !== 'ing' && o.de && +o.v > 0 && o.due && o.st !== 'dup' ? [o.de, +o.v, o.due].join('|') : '';
  todos.forEach(o => { const k = llave(o); if (k && !vistas[k]) vistas[k] = o.id; });
  leidos.slice().sort((a, b) => String(a.recibido || '').localeCompare(String(b.recibido || '')))
    .forEach(o => { const k = llave(o); if (k && !vistas[k]) vistas[k] = o.id; });
  const out = [];
  leidos.forEach(it => {
    const k = llave(it);
    if (k && it.st === 'pend' && vistas[k] !== it.id && !(antes && antes[it.id])) it.st = 'dup';
    if (it.tipo !== 'ing' && it.st === 'pend' && !it.v && !it.due && it.de && conDatos(it.de)) it.st = 'dup';
    const a = antes && antes[it.id];
    if (!a) { out.push(it); return; }
    if (+a.v === +it.v && (a.due || '') === it.due && a.st === it.st && String(a.m) === String(it.m) && String(a.y) === String(it.y)) return; // igual que antes
    it.at = a.at || it.at;
    it.rev = ahora;
    out.push(it);
  });
  return out;
}

function Utilities_iso_(d) { return d && typeof d.getTime === 'function' && !isNaN(d.getTime()) ? d.toISOString() : ''; }

// ── EXTRACTO DE LA CUENTA NU (cuadre del mes) ───────────────────────────────
// Nu manda cada mes un correo con el extracto en PDF (con clave: la cédula).
// El script lee las salidas de dinero y las guarda en budget/facturas →
// extractos: { x<idCorreo>: { y, m, movs:[{f,d,v,r}], ... } }. La app las
// compara con lo anotado ese mes y deja por confirmar solo lo que falta.
// No se guardan saldos ni números de cuenta.

/**
 * Lee TODOS los extractos de Nu del correo y muestra, mes por mes, cuánto salió, si cuadra con el
 * total del extracto y los gastos más grandes. No guarda nada. Copia el registro y pásaselo a Claude.
 */
function probarExtractoNu() { cuadreNu_(true, true); }

/**
 * Trae a la app todos los extractos de la Cuenta Nu que haya en tu correo (los meses pasados).
 * Si ya estaban y ahora se leen distinto (por un arreglo del lector), los reemplaza y la app
 * rehace ese mes sola. En los meses donde no anotaste nada a mano, la app los anota sola;
 * en los demás salen en la tarjeta de cuadre.
 */
function cargarExtractosNu() {
  const n = cuadreNu_(false, true) || { nuevos: 0, cambiados: 0 };
  Logger.log('Listo: %s extractos nuevos y %s corregidos. Abre la app: en los meses donde no anotaste nada a mano ' +
    'los gastos se anotan solos; en los demás salen en la tarjeta morada para revisarlos.', String(n.nuevos), String(n.cambiados));
}

const NOMBRE_MES_NU_ = m => MESES_NOMBRE_[m.m] + ' ' + m.y;
/** Para comparar lo leído antes con lo leído ahora. */
const firmaMovsNu_ = movs => JSON.stringify((movs || []).map(x => [x.f, x.d, Math.round(+x.v * 100), x.r]));

function cuadreNu_(soloMirar, todos) {
  const q = CONFIG.NU_EXTRACTO + (todos ? '' : ' newer_than:' + (soloMirar ? 70 : CONFIG.DIAS) + 'd');
  const res = Gmail.Users.Messages.list('me', { q: q, maxResults: todos ? 60 : soloMirar ? 1 : 3 });
  const msgs = (res && res.messages) || [];
  const n = { nuevos: 0, cambiados: 0 };
  if (!msgs.length) { if (soloMirar || todos) Logger.log('No encontré extractos de la Cuenta Nu.'); return n; }
  const ya = soloMirar ? {} : leerExtractos_();
  let resumenMostrado = false;
  msgs.forEach(m => {
    const key = 'x' + m.id;
    if (ya[key] && !todos) return; // ya está en la app
    const msg = Gmail.Users.Messages.get('me', m.id, { format: 'full' });
    const pdf = pdfDe_(msg.payload);
    if (!pdf) { Logger.log('El correo del extracto de Nu no trae el PDF.'); return; }
    const a = Gmail.Users.Messages.Attachments.get('me', m.id, pdf.id);
    const texto = textoPdf(bytes_(a.data), clavesPdf_());
    if (texto === null) {
      Logger.log('No pude abrir el extracto de Nu: tiene clave (tu número de cédula). Guárdala en Configuración ' +
        'del proyecto → Propiedades del script, con el nombre CLAVE_PDF_NU, y vuelve a correr probarExtractoNu.');
      return;
    }
    const mes = mesExtractoNu(pdf.nombre, textoCorreo_(msg.payload), new Date(+msg.internalDate));
    const propio = nombrePropioNu_(texto, msg.payload, textoCorreo_(msg.payload));
    const r = movsExtractoNu(texto, mes.y, propio);
    const ext = {
      y: mes.y, m: mes.m,
      movs: r.movs.map(x => ({ f: x.f, d: x.d, v: x.v, r: x.r })),
      total: r.total, cuadra: r.cuadra, otros: r.otros,
      recibido: Utilities_iso_(new Date(+msg.internalDate)), at: Utilities_iso_(new Date()),
    };
    const suma = ext.movs.reduce((s, x) => s + x.v, 0);
    const nombreMes = NOMBRE_MES_NU_(mes);
    const estado = r.cuadra === true ? 'cuadra con el total del extracto'
      : r.cuadra === false ? 'OJO: el extracto dice que salieron $' + String(r.total) + ' y yo sumé $' + String(r.sumaSalidas)
      : 'no encontré el total del extracto';
    if (soloMirar) {
      Logger.log('%s: %s gastos por $%s; %s.', nombreMes, String(ext.movs.length), String(suma), estado);
      if (r.aMi) Logger.log('   No cuento %s envíos a tu propio nombre.', String(r.aMi));
      if (r.otros - r.aMi > 0) Logger.log('   No cuento %s movimientos a cajitas, CDT o rendimientos.', String(r.otros - r.aMi));
      if (r.quitados.length) {
        Logger.log('   Quité %s compras que te reembolsaron (con su 4x1000):', String(r.quitados.length));
        r.quitados.forEach(x => Logger.log('     - %s · %s · $%s', x.f, x.d, String(x.v)));
      }
      if (r.sinCompra.length) Logger.log('   %s reembolsos de compras de otro mes ($%s): no quité nada.',
        String(r.sinCompra.length), String(r.sinCompra.reduce((a, x) => a + x.v, 0)));
      if (r.cuadra === false) Logger.log('   Sin el 4x1000 de cada movimiento ($%s) sumé $%s; diferencia: $%s.',
        String(Math.round(r.cargosMov)), String(Math.round(r.sumaSalidas - r.cargosMov)),
        String(Math.round(r.sumaSalidas - r.cargosMov - r.total)));
      ext.movs.slice().sort((p, q2) => q2.v - p.v).slice(0, 5)
        .forEach(x => Logger.log('   %s · %s · $%s · %s', x.f, x.d, String(x.v), x.r));
      if (r.cuadra !== true && !resumenMostrado) {
        resumenMostrado = true;
        Logger.log('   Resumen de ese extracto (números tapados con 9, sin tus datos personales):');
        resumenTapadoNu(texto).forEach(l => Logger.log('   | ' + l));
        if (!ext.movs.length || r.cuadra === false) tapadoExtractoNu(texto).forEach(l => Logger.log('   | ' + l));
      }
      return;
    }
    const antes = ya[key] ? deFirestore(ya[key]) : null;
    if (antes) {
      if (firmaMovsNu_(antes.movs) === firmaMovsNu_(ext.movs)) return; // se lee igual: no se toca
      // Se lee distinto que antes: se reemplaza y la app rehace ese mes (ver rev en la app).
      ext.rev = ext.at;
      guardarExtracto_(key, ext);
      n.cambiados++;
      Logger.log('Extracto de Nu de %s corregido: ahora %s gastos por $%s; %s.', nombreMes, String(ext.movs.length), String(suma), estado);
      r.quitados.forEach(x => Logger.log('   Quité por reembolso: %s · %s · $%s', x.f, x.d, String(x.v)));
      return;
    }
    if (!ext.movs.length) {
      Logger.log('Extracto de Nu de %s: no tiene gastos (%s).', nombreMes, estado);
      return;
    }
    guardarExtracto_(key, ext);
    n.nuevos++;
    Logger.log('Extracto de Nu de %s: %s gastos por $%s; %s.', nombreMes, String(ext.movs.length), String(suma), estado);
  });
  return n;
}

function pdfDe_(p) {
  if (!p) return null;
  const n = p.filename || '';
  if (n && p.body && p.body.attachmentId && (/\.pdf$/i.test(n) || /pdf/i.test(p.mimeType || ''))) return { id: p.body.attachmentId, nombre: n };
  for (const q of p.parts || []) { const r = pdfDe_(q); if (r) return r; }
  return null;
}
function textoCorreo_(p) {
  const t = [];
  (function ir(x) {
    if (!x) return;
    const mime = (x.mimeType || '').toLowerCase();
    if (!x.filename && x.body && x.body.data && /text\/(plain|html)/.test(mime)) {
      const s = Utilities.newBlob(bytes_(x.body.data)).getDataAsString('UTF-8');
      t.push(mime === 'text/html' ? quitarHtml(s) : s);
    }
    (x.parts || []).forEach(ir);
  })(p);
  return t.join('\n');
}
function urlFacturasCampo_(campo) { return urlDoc_() + '?mask.fieldPaths=' + campo; }
function leerExtractos_() {
  const r = pedir_(urlFacturasCampo_('extractos'));
  if (r.code === 404) return {};
  if (r.code !== 200) throw new Error('Firestore (leer extractos) ' + r.code + ': ' + r.body);
  const d = JSON.parse(r.body);
  return (d.fields && d.fields.extractos && d.fields.extractos.mapValue && d.fields.extractos.mapValue.fields) || {};
}
function guardarExtracto_(key, ext) {
  const r = pedir_(urlDoc_() + '?updateMask.fieldPaths=extractos.' + key, {
    method: 'patch',
    contentType: 'application/json',
    payload: JSON.stringify({ fields: { extractos: { mapValue: { fields: { [key]: aFirestore(ext) } } } } }),
  });
  if (r.code !== 200) throw new Error('Firestore (guardar extracto) ' + r.code + ': ' + r.body);
}

// Funciones puras del extracto (se prueban en node).

const MESES_NOMBRE_ = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
/** Mes del extracto: del nombre del PDF (…_2026-11.pdf), si no del correo ("extracto de noviembre del 2026"), si no el mes anterior al correo. */
function mesExtractoNu(nombre, texto, fecha) {
  let m = /(20\d{2})[-_](\d{2})\.pdf$/i.exec(nombre || '');
  if (m && +m[2] >= 1 && +m[2] <= 12) return { y: +m[1], m: +m[2] - 1 };
  m = /extracto\s+de\s+([a-zé]+)\s+(?:del?\s+)?(20\d{2})/i.exec(texto || '');
  if (m && MESES_NOMBRE_.indexOf(m[1].toLowerCase()) >= 0) return { y: +m[2], m: MESES_NOMBRE_.indexOf(m[1].toLowerCase()) };
  const d = fecha || new Date();
  return d.getMonth() ? { y: d.getFullYear(), m: d.getMonth() - 1 } : { y: d.getFullYear() - 1, m: 11 };
}

// Rubro sugerido según el comercio. Tiene que ser el nombre de un rubro de la app.
const RUBROS_NU = [
  [/mercado ?pago|mercadopago|payu|wompi|epayco|placetopay/i, RUBRO_OTROS], // pasarelas: no se sabe qué fue
  [/uber|didi|cabify|indriver|in driver|taxi|transmilenio|tullave|sitp|picap|beat\b/i, 'Transporte público y taxis'],
  [/terpel|primax|texaco|esso|biomax|mobil|gasolin|peaje|parqueadero|parking|soat/i, 'Auto (gasolina, mantenimiento, seguro)'],
  [/rappi|ifood|domicilio|restaurante|crepes|frisby|kfc|mcdonald|burger|el corral|pizza|wok|sushi|presto|juan valdez|starbucks|tostao|oma\b/i, 'Restaurantes'],
  [/[eé]xito|carulla|\bd1\b|\bara\b|ol[ií]mpica|jumbo|makro|surtimax|alkosto|mercado|supermerc|fruver|panader|carnic|tiendas? |minimercado|isimo|justo y bueno|colsubsidio merc/i, 'Alimentos hogar'],
  [/droguer|farmac|cruz verde|farmatodo|locatel|sanitas|eps\b|colsanitas|m[eé]dic|cl[ií]nica|laborator/i, 'Plan médico y medicamentos'],
  [/netflix|spotify|disney|hbo|\bmax\b|prime video|amazon prime|youtube|google one|apple\.com|icloud|paramount|crunchyroll|deezer/i, 'Cable / Streaming'],
  [/coomeva|bancoomeva/i, 'Cooperativa'],
  [/enel|codensa/i, 'Energía eléctrica'],
  [/vanti|gas natural/i, 'Gas'],
  [/acueducto|eaab/i, 'Agua / Administración'],
  [/comcel|comunicaci[oó]n celular|celular|postpago|prepago|recarga/i, 'Celular Ricardo'],
  [/claro|etb|movistar|tigo|wom\b|une\b/i, 'Internet'],
  [/cine|cinemark|procinal|royal films|teatro|boleta|tuboleta|eticket/i, 'Entretenimiento (cine, paseos, etc.)'],
  [/falabella|zara|h&m|koaj|arturo calle|studio f|tennis|adidas|nike|bata\b|zapat|ropa/i, 'Ropa y calzado'],
  [/peluquer|barber|spa\b|gimnasio|smart ?fit|bodytech|spinning/i, 'Cuidado personal (salón, gimnasio)'],
  [/homecenter|ferreter|easy\b|constructor/i, 'Mantenimiento del hogar'],
  [/gmf|4x1000|4 x 1000|cuota de manejo|comisi[oó]n|impuesto/i, 'Gastos bancarios'],
  [/colegio|universidad|matr[ií]cula|pensi[oó]n escolar|papeler|librer/i, 'Otros gastos educativos'],
];
function rubroNu(d) {
  const x = RUBROS_NU.find(r => r[0].test(d || ''));
  return x ? x[1] : RUBRO_OTROS;
}

const MES3_ = 'ene|feb|mar|abr|may|jun|jul|ago|sep|set|oct|nov|dic|jan|apr|aug|dec';
/** Fecha al comienzo de una línea: "05 NOV 2026", "05 nov", "5 de noviembre de 2026", "05/11/2026". */
function fechaInicioNu_(l, y) {
  let m = new RegExp('^(\\d{1,2})\\s+(?:de\\s+)?(' + MES3_ + ')[a-zé]*\\.?(?:\\s+(?:de\\s+|del\\s+)?(20\\d{2}))?(?![\\d.,])', 'i').exec(l);
  if (m) return { f: iso_(m[3] || y, MESES_[m[2].toLowerCase()], m[1]), resto: l.slice(m[0].length).trim() };
  m = /^(\d{1,2})[\/-](\d{1,2})[\/-](20\d{2}|\d{2})\b/.exec(l);
  if (m) return { f: iso_(m[3], m[2], m[1]), resto: l.slice(m[0].length).trim() };
  m = /^(20\d{2})-(\d{2})-(\d{2})\b/.exec(l);
  if (m) return { f: iso_(m[1], m[2], m[3]), resto: l.slice(m[0].length).trim() };
  return null;
}
/** Valor al final de una línea: "$ 61.300,00", "-$61.300,00", "- 61.300", "+ $ 1.000,50". */
function valorFinNu_(l) {
  const m = /([+\-−–]?)\s*\$?\s*([+\-−–]?)\s*\$?\s*(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+,\d{2}|\d{1,3}(?:,\d{3})+\.\d{2})\s*(COP)?\s*$/i.exec(l);
  if (!m) return null;
  const signo = m[1] || m[2];
  return { v: numeroCOP(m[3]), signo: signo ? (signo === '+' ? '+' : '-') : '', resto: l.slice(0, m.index).trim() };
}
const BASURA_NU_ = /p[aá]gina|^\d+\s*(de|\/)\s*\d+$|nu\.com\.co|nu colombia|vigilad|superintendencia|^extracto|cuenta nu$|^saldo|^fecha|^descripci[oó]n|^valor|^movimientos?$|^detalle|^concepto|^monto|^tipo de|^\W*$|^(entradas|salidas)$/i;
const ENTRADA_NU_ = /recib|dep[oó]sit|abono|consignaci|devoluci|reembols|reverso|n[oó]mina|transferencia de |te enviaron|entrada|ingreso/i;
const SALIDA_NU_ = /compra|pag(o|aste)|envi|transferencia|retiro|d[eé]bito|cobro|impuesto|gmf|4x1000|comisi|cuota|pse|recarga|salida/i;
const PROPIO_NU_ = /cajita|guardaste|guardado|bolsillo|ahorro programado|rendimiento|inter[eé]s(es)? ganad|\bcdt\b|inversi[oó]n/i;

/**
 * Salidas de dinero del texto del extracto.
 * Devuelve { movs:[{f,d,v,r}], total, sumaSalidas, cuadra, otros, quitados, sinCompra }:
 *  quitados: compras que se quitaron porque llegó un "Reembolso realizado" del mismo valor,
 *  sinCompra: reembolsos cuya compra no está en este extracto (no se quita nada),
 *  total: el total de salidas que trae el extracto (null si no trae),
 *  cuadra: si lo leído suma lo mismo que ese total (null si no se puede saber),
 *  otros: salidas a cajitas propias, rendimientos o envíos a tu propio nombre (no son gasto, no se guardan),
 *  aMi: cuántas de esas fueron envíos a tu propio nombre.
 * propio(d): si la descripción es un envío a ti mismo (ver nombrePropioNu_).
 */
function movsExtractoNu(texto, y, propio) {
  const lineas = String(texto || '').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const movs = [];
  let fecha = '', sec = '', buf = [], totales = [], cargos = [], sumaSalidas = 0, nSal = 0, devuelto = 0, devueltos = 0, otros = 0, aMi = 0, empezo = false, totPend = '';
  // Cobros de cada movimiento (4x1000, costo del retiro): "Lo que salió" no los incluye
  let cargosMov = 0, impDevuelto = 0, ultima = null, impPend = null;
  const quitados = [], sinCompra = [];
  const impDe = new Map(); // compra -> su 4x1000
  const esCargoMov = d => /^(impuesto|gmf|4\s*x\s*1000|costos? (?:por|de)|comisi|cuota de manejo)/i.test(d);
  lineas.forEach(l0 => {
    let l = l0;
    const fi = fechaInicioNu_(l, y);
    // Total con el valor en la línea siguiente ("Salidas" y abajo "-$1.234,00")
    if (totPend) {
      const pv = fi ? null : valorFinNu_(l);
      const pend = totPend; totPend = '';
      if (pv && !pv.resto) { if (pend === '-') totales.push(pv.v); else if (pend === 'c') cargos.push(pv.v); return; }
    }
    // Cargos del resumen (4x1000, retiros): pueden ir aparte del total de salidas
    if (!empezo && /^(impuesto|gmf|costos? por|comisi)/i.test(l)) {
      const cv = valorFinNu_(l.replace(/4\s*x\s*1000/ig, ''));
      if (cv && cv.resto) cargos.push(cv.v); else totPend = 'c';
      return;
    }
    if (fi && fi.f) { fecha = fi.f; empezo = true; buf = []; l = fi.resto; if (!l) return; }
    const tot = /total\s+(?:de\s+)?(entradas|salidas|ingresos|egresos|dinero que (?:entr|sali))/i.exec(l)
      || /^(entradas|salidas|ingresos|egresos)\b/i.exec(l)
      || /^lo que (entr|sali)[oó] (?:a|de) tu cuenta/i.exec(l);
    if (tot) {
      sec = /entr|ingres/i.test(tot[1]) ? '+' : '-';
      const tv = valorFinNu_(l);
      if (tv && sec === '-') totales.push(tv.v);
      if (!tv) totPend = sec;
      buf = [];
      return;
    }
    if (/^saldo|saldo (inicial|final|anterior|disponible)/i.test(l)) { buf = []; return; }
    const val = valorFinNu_(l);
    if (!val) { if (!BASURA_NU_.test(l)) buf.push(l); return; }
    if (!empezo || !fecha) { buf = []; return; }
    const partes = buf.slice(-2);
    if (val.resto && !BASURA_NU_.test(val.resto)) partes.push(val.resto);
    buf = [];
    const d = partes.join(' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    let signo = val.signo || sec;
    if (!signo) signo = ENTRADA_NU_.test(d) ? '+' : SALIDA_NU_.test(d) ? '-' : '';
    // Reembolso de una compra: se quita esa compra (la última del mismo valor) y, si llega su 4x1000
    // devuelto justo después, también ese 4x1000. Un 4x1000 devuelto sin su compra no quita nada.
    if (signo === '+' && val.v > 0 && esCargoMov(d)) {
      impDevuelto += val.v;
      if (impPend && Math.round(impPend.v) === Math.round(val.v)) {
        const j = movs.indexOf(impPend);
        if (j >= 0) { movs.splice(j, 1); devuelto += val.v; }
      }
      impPend = null; ultima = null;
      return;
    }
    impPend = null;
    if (signo === '+' && val.v > 0 && /reembols|devoluci|reverso/i.test(d) && !/^(recib|te envi)/i.test(d)) {
      ultima = null;
      for (let j = movs.length - 1; j >= 0; j--) {
        const mj = movs[j];
        if (Math.round(mj.v) !== Math.round(val.v) || esCargoMov(mj.d) || /^(enviaste|env[ií]o|transfer)/i.test(mj.d)) continue;
        movs.splice(j, 1); devuelto += val.v; devueltos++;
        quitados.push({ f: mj.f, d: mj.d, v: mj.v });
        impPend = impDe.get(mj) || null;
        return;
      }
      sinCompra.push({ f: fecha, v: val.v }); // la compra era de otro mes
      return;
    }
    if (signo !== '-' || !(val.v > 0)) { ultima = null; return; }
    nSal++;
    sumaSalidas += val.v;
    const cargo = esCargoMov(d);
    if (cargo) cargosMov += val.v;
    if (!cargo && PROPIO_NU_.test(d)) { otros++; ultima = null; return; }
    if (!cargo && propio && propio(d)) { otros++; aMi++; ultima = null; return; }
    const mv = { f: fecha, d: d || 'Movimiento Nu', v: val.v, r: rubroNu(d) };
    movs.push(mv);
    if (cargo) { if (ultima && !impDe.has(ultima)) impDe.set(ultima, mv); ultima = null; } else ultima = mv;
  });
  // El extracto puede traer el total del mes, el de cada día o los dos (y el del mes ya suma los días).
  const c = x => Math.round(x * 100);
  const todos = totales.reduce((a, b) => a + b, 0), carg = cargos.reduce((a, b) => a + b, 0);
  // Cada valor del extracto viene con centavos y aquí se redondea a pesos: se acepta esa diferencia.
  const tol = c(0.5 * (nSal + cargos.length + totales.length) + 1);
  const cerca = (a, b) => Math.abs(c(a) - c(b)) <= tol;
  // "Lo que salió" = todo lo que salió sin el 4x1000 de cada movimiento (las compras reembolsadas sí cuentan).
  const sinCargos = sumaSalidas - cargosMov;
  const iguales = t => cerca(t, sinCargos) || [sumaSalidas, sumaSalidas - devuelto].some(su =>
    cerca(t, su) || (carg > 0 && (cerca(t - carg, su) || cerca(t + carg, su))));
  const cuadra = !totales.length ? null
    : iguales(todos) || cerca(todos, 2 * sumaSalidas) || totales.some(iguales);
  const total = !totales.length ? null : cuadra ? sumaSalidas : Math.max.apply(null, totales);
  return { movs: movs, total: total, sumaSalidas: sumaSalidas, cuadra: cuadra, otros: otros, aMi: aMi,
    cargos: carg, devueltos: devueltos, quitados: quitados, sinCompra: sinCompra, cargosMov: cargosMov,
    impDevuelto: impDevuelto };
}

const sinTildesNu_ = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Para saber si "Enviaste a FULANO" es plata que te mandas a ti mismo (a otra cuenta tuya).
 * Tu nombre se saca solo: del encabezado del extracto (lo que va antes del primer movimiento),
 * del destinatario y el saludo del correo ("Hola …"), y de tu dirección de Gmail. Se toma como tuyo si
 * el destinatario tiene al menos dos palabras y todas están en tu nombre.
 */
function nombrePropioNu_(texto, payload, cuerpo) {
  // Del correo solo el saludo ("Hola Ricardo"), no el resto del texto
  const hola = /\bhola,?\s+([^\s,!.<]+(?:\s+[^\s,!.<]+)?)/i.exec(String(cuerpo || ''));
  const fuentes = [encabezadoNu_(texto).join(' '), hola ? hola[1] : ''];
  const pegados = [];
  try {
    ((payload && payload.headers) || []).forEach(h => { if (/^(to|delivered-to)$/i.test(h.name)) fuentes.push(h.value || ''); });
  } catch (e) { /* sin encabezados */ }
  try { pegados.push(Gmail.Users.getProfile('me').emailAddress || ''); } catch (e) { /* sin perfil */ }
  return esEnvioPropioNu(fuentes, pegados);
}
/** Devuelve la función que decide si una descripción es un envío a tu propio nombre.
 *  textos: donde aparece tu nombre en palabras; pegados: correos (ricardoperez28@…). */
function esEnvioPropioNu(textos, pegados) {
  const palabras = {};
  textos.forEach(t => sinTildesNu_(t).split(/[^a-zñ]+/).forEach(w => { if (w.length >= 3) palabras[w] = 1; }));
  const juntos = pegados.map(c => sinTildesNu_(String(c).split('@')[0]).replace(/[^a-zñ]/g, '')).filter(Boolean);
  return d => {
    const m = /^(?:enviaste a|env[ií]o a|transferencia a|transferiste a)\s+(.+)$/i.exec(String(d || '').trim());
    if (!m) return false;
    const ws = sinTildesNu_(m[1]).split(/[^a-zñ]+/).filter(w => w.length >= 3);
    if (ws.length < 2) return false;
    return ws.every(w => palabras[w] || (w.length >= 4 && juntos.some(j => j.indexOf(w) >= 0)));
  };
}
/** Líneas antes del primer movimiento con fecha (el encabezado y el resumen del extracto). */
function encabezadoNu_(texto) {
  const l = String(texto || '').split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const i = l.findIndex(x => fechaInicioNu_(x, 2000));
  return l.slice(0, i < 0 ? Math.min(40, l.length) : Math.min(i, 60));
}
/** Líneas con datos personales (dirección, cédula, placa, cuenta) y la línea que sigue a sus títulos. */
const PERSONAL_NU_ = /calle|carrera|\bcra\b|\bcl\b|\bkr\b|avenida|\bav\b|diagonal|transversal|apto|apartamento|edificio|torre|port[oó]n|barrio|conjunto|llamar|\bcc\b|cc-|c\.c|c[eé]dula|placa|n[uú]mero de cuenta|\bnit\b|^hola\b|celular|tel[eé]fono|@/i;
function sinPersonalesNu_(l) {
  const out = [];
  let saltar = false;
  l.forEach(x => {
    if (saltar) { saltar = false; return; }
    if (PERSONAL_NU_.test(x)) { saltar = /placa|n[uú]mero de cuenta|c[eé]dula|^nit\b/i.test(x) && x.split(' ').length <= 4; return; }
    out.push(x);
  });
  return out;
}
/** El resumen del extracto con los números tapados: solo los títulos de totales, entradas, salidas,
 *  saldos y cargos con su valor (si va en la línea de abajo). Sin encabezado ni datos personales. */
function resumenTapadoNu(texto) {
  const l = sinPersonalesNu_(String(texto || '').split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean));
  const out = [];
  l.forEach((x, i) => {
    if (out.length >= 40 || !/total|entrad|salid|saldo|sali[oó]|entr[oó]|impuesto|costo|comisi/i.test(x)) return;
    out.push(x);
    if (!/\$/.test(x) && l[i + 1] && /^[+\-−–]?\s*\$/.test(l[i + 1])) out.push(l[i + 1]);
  });
  return out.map(x => x.replace(/\d/g, '9').slice(0, 120));
}

/** Las líneas del extracto con los números tapados (para ajustar el lector sin ver cifras). */
function tapadoExtractoNu(texto) {
  const l = sinPersonalesNu_(String(texto || '').split('\n').map(x => x.replace(/\s+/g, ' ').trim()).filter(Boolean));
  const i = l.findIndex(x => new RegExp('^\\d{1,2}\\s+(?:de\\s+)?(' + MES3_ + ')|^\\d{1,2}[\\/-]\\d{1,2}[\\/-]\\d{2}', 'i').test(x));
  return l.slice(Math.max(0, i - 5), Math.max(0, i - 5) + 60).map(x => x.replace(/\d/g, '9').slice(0, 120));
}

// ── KYUBY ───────────────────────────────────────────────────────────────────
// Las mismas facturas pasan a Kyuby (la app de vencimientos), para que el correo
// se lea una sola vez. Por cada empresa se toma la factura más reciente y se le
// pone a su servicio en Kyuby el valor y la fecha de pago (si Kyuby no lo tiene,
// se crea). Queda anotada en gmailImports con el id del correo, igual que cuando
// se confirmaba a mano en Kyuby, así nada sale dos veces. La nómina nunca va.
// Escribe en el Firestore de Kyuby con tu propia cuenta (la dueña del proyecto).

const KYUBY = {
  PROJECT_ID: 'kuyby-11789', // proyecto de Firebase de Kyuby ('' = no pasar nada a Kyuby)
  HOGAR: '',                 // id del hogar; '' = el único hogar que haya
};

// Empresa en Kyuby: el nombre de proveedor tiene que ser el mismo que usa Kyuby.
const KYUBY_PROV = [
  { de: /claro\.com\.co/i,                  prov: 'Claro',                    nombre: 'Claro Hogar',          tipo: 'servicio' },
  { de: /grupovanti\.com/i,                 prov: 'Vanti',                    nombre: 'Gas Vanti',            tipo: 'servicio' },
  { de: /tigo\.com\.co/i,                   prov: 'Tigo',                     nombre: 'Tigo móvil',           tipo: 'servicio' },
  { de: /enel\.com|codensa/i,               prov: 'Enel',                     nombre: 'Energía Enel',         tipo: 'servicio' },
  { de: /etb\.com\.co/i,                    prov: 'ETB',                      nombre: 'Internet ETB',         tipo: 'servicio' },
  { de: /movistar\.co|telefonica\.com/i,       prov: 'Movistar',               nombre: 'Movistar',             tipo: 'servicio' },
  { de: /acueducto\.com\.co/i,              prov: 'Acueducto de Bogotá',      nombre: 'Agua',                 tipo: 'servicio' },
  { de: /epssanitas\.com/i,                 prov: 'EPS Sanitas Plan Premium', nombre: 'Sanitas Plan Premium', tipo: 'otro' },
  { de: /coomeva/i,                         prov: 'Coomeva',                  nombre: 'Coomeva',              tipo: 'otro' },
];

/** Muestra lo que pasaría a Kyuby, sin guardar nada. */
function probarKyuby() { pasarAKyuby_(true); }

function pasarAKyuby_(soloMirar) {
  if (!KYUBY.PROJECT_ID) return;
  try {
    const ya = leerExistentes_();
    const facturas = Object.keys(ya).map(k => deFirestore(ya[k]));
    const hogar = hogarKyuby_();
    if (!hogar) return;
    const base = 'households/' + hogar;
    const items = listarKyuby_(base + '/items').map(d => Object.assign({ id: d.id }, d.data));
    const hechos = {};
    listarKyuby_(base + '/gmailImports').forEach(d => { hechos[d.id] = true; });
    const plan = planKyuby(facturas, items, hechos);
    plan.log.forEach(l => Logger.log('Kyuby: ' + l));
    if (!plan.escrituras.length) { if (!plan.log.length) Logger.log('Kyuby: nada nuevo.'); return; }
    if (soloMirar) { Logger.log('Kyuby (prueba, no se guardó): %s cambios.', plan.escrituras.length); return; }
    commitKyuby_(plan.escrituras.map(e => escrituraKyuby_(base, e)));
  } catch (e) {
    Logger.log('Kyuby: no pude pasar las facturas (%s). El presupuesto sí quedó guardado.', e);
  }
}

function urlKyuby_(ruta) {
  return 'https://firestore.googleapis.com/v1/projects/' + KYUBY.PROJECT_ID + '/databases/(default)/documents' +
    (ruta ? '/' + ruta : '');
}
function pedirKyuby_(url, opts) {
  opts = opts || {};
  opts.muteHttpExceptions = true;
  opts.headers = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Goog-User-Project': KYUBY.PROJECT_ID };
  const r = UrlFetchApp.fetch(url, opts);
  if (r.getResponseCode() === 403)
    throw new Error('sin permiso en el proyecto ' + KYUBY.PROJECT_ID + ': esta cuenta de Google tiene que ser dueña del proyecto de Kyuby en Firebase');
  if (r.getResponseCode() !== 200) throw new Error('Firestore de Kyuby ' + r.getResponseCode() + ': ' + r.getContentText());
  return JSON.parse(r.getContentText() || '{}');
}
/** Documentos de una colección: [{ id, data }]. */
function listarKyuby_(ruta) {
  const out = [];
  let tok = '';
  do {
    const d = pedirKyuby_(urlKyuby_(ruta) + '?pageSize=300' + (tok ? '&pageToken=' + encodeURIComponent(tok) : ''));
    (d.documents || []).forEach(x => {
      const data = {};
      Object.keys(x.fields || {}).forEach(k => { data[k] = deFirestore(x.fields[k]); });
      out.push({ id: x.name.split('/').pop(), data: data });
    });
    tok = d.nextPageToken || '';
  } while (tok);
  return out;
}
function hogarKyuby_() {
  if (KYUBY.HOGAR) return KYUBY.HOGAR;
  const h = listarKyuby_('households');
  if (h.length === 1) return h[0].id;
  Logger.log(h.length ? 'Kyuby: hay %s hogares; pon el id del tuyo en KYUBY.HOGAR.' : 'Kyuby: no encontré ningún hogar.', h.length);
  return '';
}
function escrituraKyuby_(base, e) {
  const fields = {};
  Object.keys(e.data).forEach(k => { fields[k] = aFirestore(e.data[k]); });
  const id = e.id || Utilities.getUuid().replace(/-/g, '').slice(0, 20);
  const w = { update: { name: 'projects/' + KYUBY.PROJECT_ID + '/databases/(default)/documents/' + base + '/' + e.col + '/' + id, fields: fields } };
  if (e.modo === 'unir') w.updateMask = { fieldPaths: Object.keys(e.data) };
  if (e.modo === 'nuevo') w.currentDocument = { exists: false };
  if (e.hora) w.updateTransforms = [{ fieldPath: e.hora, setToServerValue: 'REQUEST_TIME' }];
  return w;
}
function commitKyuby_(writes) {
  for (let i = 0; i < writes.length; i += 400) {
    pedirKyuby_(urlKyuby_('') + ':commit', {
      method: 'post', contentType: 'application/json', payload: JSON.stringify({ writes: writes.slice(i, i + 400) }),
    });
  }
}

/** Qué escribir en Kyuby (función pura). facturas: items de budget/facturas; items: los de Kyuby;
 *  hechos: { idCorreo: true } de gmailImports. Devuelve { escrituras, log }. */
function planKyuby(facturas, items, hechos) {
  const escrituras = [], log = [];
  const grupos = {};
  (facturas || []).forEach(f => {
    if (!f || f.tipo === 'ing' || !/^g/.test(f.id || '')) return; // la nómina no va
    if (f.st !== 'pend' && f.st !== 'ok') return;                // descartada, en $0 o repetida
    if (!(+f.v > 0)) return;                                     // sin monto todavía: se pasa cuando lo tenga
    const p = KYUBY_PROV.find(x => x.de.test(f.de || ''));
    if (!p) return;
    (grupos[p.prov] = grupos[p.prov] || { p: p, fs: [] }).fs.push(f);
  });
  Object.keys(grupos).forEach(k => {
    const p = grupos[k].p;
    const fs = grupos[k].fs.sort((a, b) => String(b.recibido || '').localeCompare(String(a.recibido || '')));
    const ult = fs[0], idU = ult.id.slice(1);
    const viejas = fs.slice(1).map(f => f.id.slice(1)).filter(id => !hechos[id]);
    let anotar = !hechos[idU];
    if (anotar) {
      const pv = p.prov.toLowerCase();
      const it = (items || []).find(x => String(x.proveedor || '').toLowerCase() === pv) ||
        (items || []).find(x => String(x.name || '').toLowerCase().indexOf(pv) >= 0) || null;
      if (it) {
        const data = { amount: +ult.v, proveedor: it.proveedor || p.prov };
        if (ult.due) data.vencimiento = ult.due;
        escrituras.push({ col: 'items', id: it.id, modo: 'unir', data: data });
        log.push(it.name + ': $' + ult.v + (ult.due ? ', vence ' + ult.due : ', la fecha sigue igual'));
      } else if (ult.due) {
        escrituras.push({ col: 'items', modo: 'nuevo', hora: 'createdAt', data: {
          name: p.nombre, tipo: p.tipo, proveedor: p.prov, amount: +ult.v, periodicidad: 'mensual',
          vencimiento: ult.due, notes: 'Agregado desde Gmail', active: true } });
        log.push(p.nombre + ' (nuevo): $' + ult.v + ', vence ' + ult.due);
      } else {
        anotar = false;
        log.push(p.nombre + ': no está en Kyuby y la factura no trae fecha de pago. Agrégalo en Kyuby con su fecha y desde la próxima factura se llena solo.');
      }
    }
    if (anotar) escrituras.push({ col: 'gmailImports', id: idU, hora: 'at',
      data: { status: 'confirmed', proveedor: p.prov, valor: +ult.v, origen: 'script' } });
    viejas.forEach(id => escrituras.push({ col: 'gmailImports', id: id, hora: 'at',
      data: { status: 'superseded', proveedor: p.prov, origen: 'script' } }));
  });
  return { escrituras: escrituras, log: log };
}

// ── BOT DE TELEGRAM (anotar gastos escribiéndole al bot) ────────────────────
// Le escribes al bot "carne 25000, pañales 21000" y queda anotado en el mes
// actual, en el rubro que la app sugeriría (mismas palabras clave y lo que ya
// han anotado antes). "borrar el último" lo deshace; "cuánto llevo en mercado"
// dice lo que va en ese rubro este mes. Si no sabe el rubro de un gasto, lo
// deja en Otros gastos y pregunta con botones; lo que elijas lo aprende para la
// próxima vez. "cambiar cava 73" vuelve a preguntar el rubro de ese gasto.
// El token del bot va en Propiedades del script (TELEGRAM_TOKEN), nunca en el
// código. Solo atiende los chats que se conectaron con el código que da
// conectarTelegram(); a cualquier otro chat no le contesta nada.
// Escribe en el mismo documento que la app (budget/rgj), solo en el año que
// cambia, y solo si nadie lo cambió mientras tanto (si sí, lo vuelve a leer).

const TG = {
  DESHACER: 10,     // cuántos mensajes se pueden deshacer, uno por uno
  CODIGO_MIN: 30,   // minutos que sirve el código para conectar un chat
};

/**
 * Primera vez (y cada vez que quieras conectar otro celular): deja el bot
 * escuchando y muestra en el registro el enlace con el código para conectarte.
 */
function conectarTelegram() {
  const bot = botTelegram_();
  if (!bot) return;
  const p = PropertiesService.getScriptProperties();
  let url = String(p.getProperty('TELEGRAM_URL') || '').trim();
  if (!url) { try { url = ScriptApp.getService().getUrl() || ''; } catch (e) { url = ''; } }
  if (!/^https:\/\/script\.google(usercontent)?\.com\/.+\/exec$/.test(url)) {
    Logger.log('Falta la dirección de la app web. Haz Implementar → Nueva implementación → Aplicación web ' +
      '(Ejecutar como: yo · Acceso: cualquier persona), copia la dirección que termina en /exec y guárdala en ' +
      'Propiedades del script como TELEGRAM_URL. Luego vuelve a correr conectarTelegram.');
    return;
  }
  let secreto = p.getProperty('TG_SECRETO');
  if (!secreto) { secreto = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); p.setProperty('TG_SECRETO', secreto); }
  borrarActivadorTelegram_();
  const r = tg_('setWebhook', { url: url + '?k=' + secreto, allowed_updates: ['message', 'callback_query'], drop_pending_updates: true });
  if (!r.ok) { Logger.log('Telegram no aceptó la dirección: %s', r.description || 'sin detalle'); return; }
  mostrarCodigo_(bot);
}

/** Muestra un código nuevo para conectar otro celular (ej. el de tu esposa). */
function codigoTelegram() {
  const bot = botTelegram_();
  if (bot) mostrarCodigo_(bot);
}

/** Dice si el bot está recibiendo bien los mensajes y quién está conectado. */
function revisarTelegram() {
  const bot = botTelegram_();
  if (!bot) return;
  const chats = chatsTelegram_();
  const nombres = Object.keys(chats).map(k => chats[k]);
  Logger.log('Bot: @%s · chats conectados: %s', bot, nombres.length ? nombres.join(', ') : 'ninguno');
  const poll = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'leerTelegram');
  const r = tg_('getWebhookInfo', {});
  const w = (r && r.result) || {};
  if (!w.url) {
    Logger.log(poll ? 'Modo sin webhook: lee los mensajes cada minuto.' : 'El bot no está escuchando: corre conectarTelegram.');
    return;
  }
  Logger.log('Escuchando por webhook · mensajes en espera: %s', w.pending_update_count || 0);
  if (w.last_error_message) {
    Logger.log('Último error de Telegram (%s): %s', w.last_error_date ? new Date(w.last_error_date * 1000) : '?', w.last_error_message);
    Logger.log('Si el error se repite y el bot no contesta, corre usarTelegramSinWebhook (plan B: lee cada minuto).');
  } else Logger.log('Sin errores.');
}

/** Plan B si el webhook da problemas: el script lee los mensajes cada minuto. */
function usarTelegramSinWebhook() {
  const bot = botTelegram_();
  if (!bot) return;
  tg_('deleteWebhook', { drop_pending_updates: false });
  borrarActivadorTelegram_();
  ScriptApp.newTrigger('leerTelegram').timeBased().everyMinutes(1).create();
  Logger.log('Listo: el bot revisa los mensajes cada minuto (puede tardar hasta un minuto en contestar).');
  if (!Object.keys(chatsTelegram_()).length) mostrarCodigo_(bot);
}

/** Lo corre el activador del plan B. */
function leerTelegram() {
  const p = PropertiesService.getScriptProperties();
  const r = tg_('getUpdates', { offset: (+p.getProperty('TG_ULTIMO') || 0) + 1, timeout: 0, allowed_updates: ['message', 'callback_query'] });
  if (r && r.ok && r.result && r.result.length) procesarTelegram_(r.result);
}

/** Telegram manda aquí cada mensaje (app web). */
function doPost(e) {
  try {
    const secreto = PropertiesService.getScriptProperties().getProperty('TG_SECRETO');
    const k = e && e.parameter && e.parameter.k;
    if (secreto && k === secreto && e.postData && e.postData.contents) procesarTelegram_([JSON.parse(e.postData.contents)]);
  } catch (err) {
    console.error(sinToken_(String((err && err.stack) || err)));
  }
  // HtmlService contesta 200 directo; ContentService hace una redirección que Telegram toma como error
  return HtmlService.createHtmlOutput('ok');
}

function procesarTelegram_(updates) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return;
  try {
    const p = PropertiesService.getScriptProperties();
    updates.sort((a, b) => a.update_id - b.update_id).forEach(u => {
      const ultimo = +p.getProperty('TG_ULTIMO') || 0;
      if (!u || !(u.update_id > ultimo)) return; // repetido (Telegram reintenta)
      p.setProperty('TG_ULTIMO', String(u.update_id));
      const de = u.message || (u.callback_query && u.callback_query.message);
      const chat = de && de.chat && de.chat.id;
      try { if (u.callback_query) atenderBotonTelegram_(u.callback_query); else atenderTelegram_(u); }
      catch (err) {
        console.error(sinToken_(String((err && err.stack) || err)));
        if (chat && chatsTelegram_()[String(chat)]) enviarTelegram_(chat, 'Algo falló y no sé si quedó anotado. Revisa la app antes de repetirlo.');
      }
    });
  } finally { lock.releaseLock(); }
}

function atenderTelegram_(u) {
  const msg = u.message;
  if (!msg || !msg.chat) return;
  const chat = String(msg.chat.id);
  const texto = String(msg.text || '').trim();
  const p = PropertiesService.getScriptProperties();
  const chats = chatsTelegram_();
  const orden = ordenTelegram(texto);
  if (!chats[chat]) {
    if (orden.tipo !== 'start' || !codigoValido_(orden.arg)) return; // desconocido: silencio
    chats[chat] = String((msg.from && msg.from.first_name) || 'Telegram').slice(0, 40);
    p.setProperty('TG_CHATS', JSON.stringify(chats));
    p.deleteProperty('TG_CODIGO');
    enviarTelegram_(chat, 'Listo, ' + chats[chat] + ', ya quedaste conectado al presupuesto.\n\n' + AYUDA_TG);
    return;
  }
  const quien = chats[chat];
  if (!texto) { enviarTelegram_(chat, 'Por ahora solo entiendo texto. Escríbeme algo como: carne 25000, pañales 21000'); return; }
  if (orden.tipo === 'start' || orden.tipo === 'ayuda') { enviarTelegram_(chat, AYUDA_TG); return; }
  const hoy = mesHoyTg_();

  if (orden.tipo === 'cuanto') {
    const r = leerPresupuesto_();
    enviarTelegram_(chat, r ? textoCuanto(r.data, hoy.y, hoy.m, orden.arg) : SIN_DOC_TG);
    return;
  }

  if (orden.tipo === 'cambiar') {
    const r = leerPresupuesto_();
    if (!r) { enviarTelegram_(chat, SIN_DOC_TG); return; }
    const pila = (JSON.parse(p.getProperty('TG_HECHOS') || '{}')[chat]) || [];
    const halla = buscarParaCambiar(r.data, hoy.y, hoy.m, orden.arg, pila[pila.length - 1]);
    if (!halla.length) {
      enviarTelegram_(chat, orden.arg ? 'No encontré "' + orden.arg + '" en lo anotado de este mes ni del anterior. Escribe el nombre como salió, por ejemplo: cambiar cava 73'
        : 'No tengo nada tuyo reciente. Escribe "cambiar" y el nombre del gasto, por ejemplo: cambiar cava 73');
      return;
    }
    halla.forEach(h => preguntarRubro_(chat, r.data, h.y, h.m, h.mov));
    return;
  }

  if (orden.tipo === 'borrar') {
    const hechos = JSON.parse(p.getProperty('TG_HECHOS') || '{}');
    const pila = hechos[chat] || [];
    const ult = pila[pila.length - 1];
    if (!ult) { enviarTelegram_(chat, 'No tengo nada tuyo reciente para borrar.'); return; }
    const res = cambiarPresupuesto_(data => ({ y: ult.y, quitados: quitarMovsTg(data, ult.y, ult.m, ult.ids) }), r => !r.quitados.length);
    if (!res) { enviarTelegram_(chat, SIN_DOC_TG); return; }
    pila.pop(); hechos[chat] = pila; p.setProperty('TG_HECHOS', JSON.stringify(hechos));
    enviarTelegram_(chat, textoBorrados(res.quitados, ult.m));
    return;
  }

  const otrosOk = otrosOkTg_();
  let datos = null;
  const res = cambiarPresupuesto_(data => {
    datos = data;
    const plan = planGastos(data, texto, hoy.y, hoy.m, 'tg' + u.update_id, quien, new Date().toISOString(), otrosOk);
    aplicarMovsTg(data, hoy.y, hoy.m, plan.movs);
    return { y: hoy.y, plan: plan };
  }, r => !r.plan.movs.length);
  if (!res) { enviarTelegram_(chat, SIN_DOC_TG); return; }
  if (res.plan.movs.length) {
    const hechos = JSON.parse(p.getProperty('TG_HECHOS') || '{}');
    const pila = (hechos[chat] || []).concat([{ y: hoy.y, m: hoy.m, ids: res.plan.movs.map(x => x.id) }]).slice(-TG.DESHACER);
    hechos[chat] = pila; p.setProperty('TG_HECHOS', JSON.stringify(hechos));
  }
  enviarTelegram_(chat, textoAnotados(res.plan, hoy.m));
  // Lo que quedó en Otros gastos sin saber: pregunta el rubro con botones
  res.plan.movs.filter(x => res.plan.dudosos.indexOf(x.n) >= 0).slice(0, 5)
    .forEach(x => preguntarRubro_(chat, datos, hoy.y, hoy.m, x));
}

// ── Preguntar el rubro con botones ──
function preguntarRubro_(chat, data, y, m, mov) {
  const kb = tecladoRubros(data, y, m, mov.id, false);
  if (!kb) return;
  const r = tg_('sendMessage', { chat_id: chat, text: textoPregunta(mov), reply_markup: { inline_keyboard: kb } });
  if (!r.ok) console.error('Telegram no envió la pregunta: ' + (r.description || '?'));
}

/** Alguien tocó un botón de "¿En qué rubro va…?". */
function atenderBotonTelegram_(cq) {
  const chat = cq.message && cq.message.chat && String(cq.message.chat.id);
  const contestar = t => tg_('answerCallbackQuery', t ? { callback_query_id: cq.id, text: t } : { callback_query_id: cq.id });
  if (!chat || !chatsTelegram_()[chat]) { contestar(); return; } // desconocido: nada
  const b = leerBotonTg(cq.data);
  const editar = (texto, kb) => tg_('editMessageText', { chat_id: chat, message_id: cq.message.message_id, text: texto,
    reply_markup: { inline_keyboard: kb || [] } });
  if (!b) { contestar(); return; }
  if (b.tipo === 'mas') {
    const r = leerPresupuesto_();
    const kb = r && tecladoRubros(r.data, b.y, b.m, b.id, true);
    if (kb) tg_('editMessageReplyMarkup', { chat_id: chat, message_id: cq.message.message_id, reply_markup: { inline_keyboard: kb } });
    contestar();
    return;
  }
  const res = cambiarPresupuesto_(data => {
    const R = rubrosTg(data.rubros);
    const dest = R.lista.find(x => x.k === b.k && !x.off);
    const mv = dest ? moverMovTg(data, b.y, b.m, b.id, b.k) : null;
    return { y: b.y, mv: mv, rubro: dest ? dest.l : '', otros: catIdxTg(R, 'Otros gastos') };
  }, r => !r.mv || r.mv.igual);
  if (!res) { contestar(); editar(SIN_DOC_TG); return; }
  if (!res.mv) { contestar(); editar('Ese gasto ya no está en el presupuesto (lo borraron o cambiaron desde la app).'); return; }
  recordarOtrosOk_(res.mv.mov.n, b.k === res.otros);
  contestar('Listo');
  editar(textoMovido(res.mv.mov, res.rubro, b.y, b.m, b.k === res.otros));
}

// Notas que alguien dejó a propósito en Otros gastos (para no volver a preguntar)
function otrosOkTg_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('TG_OTROS_OK') || '[]') || []; } catch (e) { return []; }
}
function recordarOtrosOk_(nota, si) {
  const k = normTxt(nota);
  let l = otrosOkTg_().filter(x => x !== k);
  if (si) l.push(k);
  PropertiesService.getScriptProperties().setProperty('TG_OTROS_OK', JSON.stringify(l.slice(-200)));
}

const SIN_DOC_TG = 'No encontré el presupuesto en la nube. Abre la app una vez con tu cuenta conectada y vuelve a intentar.';
const AYUDA_TG = 'Escríbeme tus gastos y los anoto en el presupuesto de este mes:\n' +
  '• carne 25000, pañales 21000\n• taxi 15 mil\n• 25000 mercado D1\n\n' +
  'También entiendo:\n• borrar el último: quita lo último que anoté\n' +
  '• cambiar cava 73: te pregunto otra vez el rubro de ese gasto\n' +
  '• cuánto llevo en mercado: lo que va este mes en ese rubro\n• cuánto llevo: el total del mes\n\n' +
  'Si no sé el rubro de algo, te pregunto con botones y la próxima vez ya lo sé.';

// Lee el presupuesto, aplica el cambio y lo guarda solo si nadie lo tocó en el
// medio (si alguien sí, vuelve a empezar). nada(r) = true: no hay que guardar.
function cambiarPresupuesto_(fn, nada) {
  for (let intento = 0; intento < 4; intento++) {
    const r = leerPresupuesto_();
    if (!r) return null;
    const res = fn(r.data);
    if (nada && nada(res)) return res;
    const c = campoAnioTg(r.data, res.y);
    if (guardarCampoPresupuesto_(c.ruta, c.clave, c.valor, r.updateTime)) return res;
    Utilities.sleep(300 + 400 * intento);
  }
  throw new Error('El presupuesto cambió varias veces seguidas; no se pudo guardar.');
}
function urlPresupuesto_() {
  return 'https://firestore.googleapis.com/v1/projects/' + CONFIG.PROJECT_ID + '/databases/(default)/documents/budget/rgj';
}
function leerPresupuesto_() {
  const r = pedir_(urlPresupuesto_());
  if (r.code === 404) return null;
  if (r.code !== 200) throw new Error('Firestore (leer presupuesto) ' + r.code + ': ' + r.body);
  const d = JSON.parse(r.body);
  const data = {};
  Object.keys(d.fields || {}).forEach(k => { data[k] = deFirestore(d.fields[k]); });
  return { data: data, updateTime: d.updateTime };
}
// ruta 'months' o 'years'; clave: el año dentro de years. false = alguien lo cambió primero.
function guardarCampoPresupuesto_(ruta, clave, valor, updateTime) {
  const campo = clave ? ruta + '.`' + clave + '`' : ruta;
  const fields = clave ? { [ruta]: { mapValue: { fields: { [clave]: aFirestore(valor) } } } } : { [ruta]: aFirestore(valor) };
  const r = pedir_(urlPresupuesto_() + '?updateMask.fieldPaths=' + encodeURIComponent(campo) +
    '&currentDocument.updateTime=' + encodeURIComponent(updateTime), {
    method: 'patch', contentType: 'application/json', payload: JSON.stringify({ fields: fields }),
  });
  if (r.code === 200) return true;
  if (r.code === 409 || /FAILED_PRECONDITION|ABORTED/.test(r.body)) return false;
  throw new Error('Firestore (guardar presupuesto) ' + r.code + ': ' + r.body);
}

function tg_(metodo, datos) {
  const token = PropertiesService.getScriptProperties().getProperty('TELEGRAM_TOKEN');
  if (!token) throw new Error('Falta TELEGRAM_TOKEN en Propiedades del script.');
  try {
    const r = UrlFetchApp.fetch('https://api.telegram.org/bot' + token.trim() + '/' + metodo, {
      method: 'post', contentType: 'application/json', payload: JSON.stringify(datos || {}), muteHttpExceptions: true,
    });
    return JSON.parse(r.getContentText() || '{}');
  } catch (e) {
    throw new Error(sinToken_(String(e && e.message || e)));
  }
}
function enviarTelegram_(chat, texto) {
  const r = tg_('sendMessage', { chat_id: chat, text: String(texto).slice(0, 4000) });
  if (!r.ok) console.error('Telegram no envió: ' + (r.description || '?'));
}
function sinToken_(s) {
  const t = PropertiesService.getScriptProperties().getProperty('TELEGRAM_TOKEN');
  return t ? String(s).split(t.trim()).join('***') : String(s);
}
function botTelegram_() {
  if (!PropertiesService.getScriptProperties().getProperty('TELEGRAM_TOKEN')) {
    Logger.log('Falta el token. Ve a ⚙️ Configuración del proyecto → Propiedades del script → Agregar propiedad: ' +
      'TELEGRAM_TOKEN y de valor el token que te dio BotFather. Guarda y vuelve a correr esta función.');
    return '';
  }
  const r = tg_('getMe', {});
  if (!r.ok) { Logger.log('Telegram no reconoce el token guardado en TELEGRAM_TOKEN. Revísalo (sin espacios) y vuelve a correr.'); return ''; }
  return r.result.username;
}
function chatsTelegram_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('TG_CHATS') || '{}') || {}; } catch (e) { return {}; }
}
function mostrarCodigo_(bot) {
  let c = '';
  for (let i = 0; i < 6; i++) c += Math.floor(Math.random() * 10);
  PropertiesService.getScriptProperties().setProperty('TG_CODIGO', c + '|' + (Date.now() + TG.CODIGO_MIN * 60000));
  Logger.log('Listo. Desde el celular abre https://t.me/%s?start=%s y toca INICIAR (o búscalo en Telegram como @%s y mándale: /start %s). El código sirve %s minutos.',
    bot, c, bot, c, TG.CODIGO_MIN);
}
function codigoValido_(c) {
  const g = String(PropertiesService.getScriptProperties().getProperty('TG_CODIGO') || '').split('|');
  return !!c && g.length === 2 && c === g[0] && Date.now() < +g[1];
}
function borrarActivadorTelegram_() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'leerTelegram').forEach(t => ScriptApp.deleteTrigger(t));
}
function mesHoyTg_() {
  const s = Utilities.formatDate(new Date(), 'America/Bogota', 'yyyy-MM').split('-');
  return { y: +s[0], m: +s[1] - 1 };
}

// ── Funciones puras del bot (se prueban en node) ──

/** Qué pide el mensaje: start, ayuda, cambiar, borrar, cuanto o gastos. */
function ordenTelegram(texto) {
  const t = normTxt(texto).replace(/^[¿¡"'\s]+/, '');
  const st = t.match(/^\/start(?:@\w+)?(?:\s+(\S+))?$/);
  if (st) return { tipo: 'start', arg: st[1] || '' };
  const cb = t.match(/^\/?(?:cambiar|cambia|cambiale|corregir|corrige|mover|mueve|rubro)\b(.*)$/);
  // "cambiar llantas 200000" es un gasto: con un valor de 4 cifras o "mil" no es la orden
  if (cb && !/\d{4}|\d[.,]\d{3}|\d\s*(?:mil|k|lucas|millon|millones|palo|palos)\b/.test(cb[1])) {
    const arg = cb[1].replace(/[?¿!.]/g, ' ')
      .replace(/^\s*(?:(?:el|la|lo|de)\b)?\s*(?:rubro\b)?\s*(?:(?:de|del|a)\b)?\s*/, '')
      .replace(/^(?:el |lo |la )?ultim[oa]s?\b\s*/, '').trim();
    return { tipo: 'cambiar', arg: arg };
  }
  if (/\d/.test(t)) return { tipo: 'gastos' };
  if (!t || /^\/?(ayuda|help|hola|buenas|buenos dias|buenas tardes|buenas noches|\?+|que haces|como funciona)\b/.test(t)) return { tipo: 'ayuda' };
  if (/^\/?(borra|borrar|deshace|deshacer|deshaz|quita|quitar|elimina|eliminar)\b/.test(t)) return { tipo: 'borrar' };
  const c = t.match(/^\/?(?:cuanto|cuantos|cuanta|total|resumen)\b(.*)$/);
  if (c) {
    const arg = c[1].replace(/[?¿!.]/g, ' ')
      .replace(/^\s*(?:llevo|llevamos|llevan|lleva|van|va|vamos|he gastado|hemos gastado|gastado|gaste|gastamos|se ha ido|se fue|se van)?\s*(?:en|de|del|con)?\s*/, '')
      .replace(/\s*(?:este|en este|en el|del|el)?\s*mes\s*$/, '').trim();
    return { tipo: 'cuanto', arg: arg };
  }
  return { tipo: 'gastos' };
}

// Rubros de fábrica, en el mismo orden que la app (index.html, EG). La casilla
// (k) es la posición en los arreglos guardados; Gas y Cooperativa la tienen fija.
const RUBROS_TG = [
  ['Vivienda', ['Alquiler de vivienda']],
  ['Servicios', ['Agua / Administración', 'Energía eléctrica', ['Gas', 25], 'Celular Ricardo', 'Celular Jeraldine', 'Internet', 'Cable / Streaming']],
  ['Transporte', ['Transporte público y taxis', 'Auto (gasolina, mantenimiento, seguro)']],
  ['Alimentos', ['Alimentos hogar', 'Alimentos en horas laborables']],
  ['Educación', ['Mensualidad escolar y pensiones', 'Otros gastos educativos']],
  ['Domésticos', ['Mantenimiento del hogar', 'Vigilancia']],
  ['Vestido/Higiene', ['Higiene personal', 'Ropa y calzado', 'Cuidado personal (salón, gimnasio)']],
  ['Salud', ['Plan médico y medicamentos']],
  ['Entretenimiento', ['Entretenimiento (cine, paseos, etc.)', 'Restaurantes']],
  ['Financiero', ['Gastos bancarios', 'Inversión / Ahorro programado', ['Cooperativa', 26]]],
  ['Otros', ['Rubro personalizado', 'Otros gastos']],
];
/** Rubros con los cambios hechos en la app (D.rubros): [{k,g,l,l0,off}] y EC (casillas). */
function rubrosTg(r) {
  r = r && typeof r === 'object' ? r : {};
  const nom = r.nom && typeof r.nom === 'object' ? r.nom : {};
  const off = (Array.isArray(r.off) ? r.off : []).map(Number);
  const lista = [];
  let n = 0;
  RUBROS_TG.forEach(g => g[1].forEach(it => {
    const l0 = Array.isArray(it) ? it[0] : it, k = Array.isArray(it) ? it[1] : n++;
    const l = String(nom[k] == null ? '' : nom[k]).replace(/\s+/g, ' ').trim() || l0;
    lista.push({ k: k, g: g[0], l: l, l0: l0, off: off.indexOf(k) >= 0 });
  }));
  const usadas = new Set(lista.map(x => x.k));
  (Array.isArray(r.nue) ? r.nue : []).forEach(x => {
    const k = x && +x.k, l = x && String(x.l == null ? '' : x.l).replace(/\s+/g, ' ').trim();
    if (!Number.isInteger(k) || k < 0 || k > 999 || usadas.has(k) || !l) return;
    usadas.add(k);
    lista.push({ k: k, g: String(x.g || ''), l: l, l0: l, off: off.indexOf(k) >= 0 });
  });
  const EC = lista.reduce((m, x) => Math.max(m, x.k + 1), 0);
  return { lista: lista, EC: EC };
}
function catIdxTg(R, label) {
  const orden = R.lista.filter(x => !x.off).concat(R.lista.filter(x => x.off));
  for (const x of orden) if (x.l === label) return x.k;
  for (const x of orden) if (x.l0 === label) return x.k;
  return -1;
}
function nombreRubroTg(R, k) {
  const x = R.lista.find(r => r.k === +k);
  return x ? x.l : 'Rubro ' + k;
}

// Separar el texto: copia de la app (index.html → "VARIOS GASTOS DE UNA").
// Si cambias algo allá, cámbialo aquí igual (la prueba test-telegram compara las dos).
function normTxt(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim(); }
const MULT = { k: 1e3, mil: 1e3, miles: 1e3, luca: 1e3, lucas: 1e3, barra: 1e3, barras: 1e3,
  millon: 1e6, millones: 1e6, palo: 1e6, palos: 1e6 };
function numTok(s) {
  s = String(s);
  const parts = s.split(/[.,]/);
  if (parts.length === 1) return +s;
  const last = parts[parts.length - 1];
  if (parts.slice(1).every(p => p.length === 3) && parts[0].length <= 3) return +parts.join('');
  return +(parts.slice(0, -1).join('') + '.' + last);
}
const AMT_RE = /(?<![a-zÀ-ɏ\d/:])\$?\s?(\d+(?:[.,]\d+)*)(?:\s?(k|mil(?:es)?|lucas?|barras?|millones|millon|millón|palos?))?(?![a-zÀ-ɏ\d/:])/gi;
function findAmts(seg) {
  const out = []; let mt;
  AMT_RE.lastIndex = 0;
  while ((mt = AMT_RE.exec(seg))) {
    const u = mt[2] ? normTxt(mt[2]) : '';
    let v = numTok(mt[1]);
    if (u) v *= MULT[u] || 1;
    out.push({ v: Math.round(v), start: mt.index, end: mt.index + mt[0].length, mult: !!u });
  }
  return out;
}
const FILL_START = /^(?:(?:y|e|mas|más|en|de|del|por|para|gaste|gasté|compre|compré|pague|pagué|pago|gasto|pesos|cop)(?:\s+|$)|[+\-:=$.,]\s*)+/i;
const FILL_END = /(?:(?:^|\s+)(?:y|e|en|de|del|por|para|pesos|cop)|\s*[.:;,\-=+$])+$/i;
function cleanDesc(s) {
  let t = String(s).replace(/\s+/g, ' ').trim();
  let prev;
  do { prev = t; t = t.replace(FILL_START, '').replace(FILL_END, '').trim(); } while (t !== prev);
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}
function stripWa(line) {
  return line
    .replace(/^\s*\[[^\]]{4,40}\]\s*[^:\n]{1,40}:\s*/, '')
    .replace(/^\s*\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}[^-\n]{0,15}-\s*[^:\n]{1,40}:\s*/, '');
}
function splitExpenses(text) {
  const items = [];
  const lines = String(text || '').split(/\r?\n/).map(stripWa);
  const segs = [];
  lines.forEach(l => l.split(/;|(?<!\d),|,(?!\d)|\s\+\s|•/).forEach(s => { s = s.replace(/^\s*[-*]\s+/, '').trim(); if (s) segs.push(s); }));
  let pend = [], prevAmtFirst = false;
  segs.forEach(seg => {
    let am = findAmts(seg);
    if (am.length > 1 && am.some(a => a.v >= 100)) am = am.filter(a => a.v >= 100 || a.mult);
    if (!am.length) {
      const n = cleanDesc(seg); if (!n) return;
      if (prevAmtFirst && !pend.length && items.length) { const it = items[items.length - 1]; it.n = it.n ? it.n + ', ' + n.toLowerCase() : n; return; }
      pend.push(n); return;
    }
    if (am.length === 1 && !am[0].mult && am[0].v > 0 && am[0].v < 100) am[0].v *= 1000;
    const pieces = []; let p = 0;
    am.forEach(a => { pieces.push(seg.slice(p, a.start)); p = a.end; });
    const tail = seg.slice(p);
    const first = cleanDesc(pieces[0]);
    const out = [];
    if (!first) {
      am.forEach((a, k) => out.push({ n: cleanDesc(k + 1 < am.length ? pieces[k + 1] : tail), v: a.v }));
      prevAmtFirst = true;
    } else {
      am.forEach((a, k) => {
        let n = cleanDesc(pieces[k]);
        if (k === am.length - 1) { const t = cleanDesc(tail); if (t) n = n ? n + ' ' + t.charAt(0).toLowerCase() + t.slice(1) : t; }
        out.push({ n: n, v: a.v });
      });
      prevAmtFirst = false;
    }
    if (pend.length) {
      const pre = pend.join(', '); pend = [];
      out[0].n = out[0].n ? pre + ', ' + out[0].n.charAt(0).toLowerCase() + out[0].n.slice(1) : pre;
    }
    items.push.apply(items, out);
  });
  pend.forEach(n => items.push({ n: n, v: 0 }));
  return items.filter(x => x.n || x.v);
}
// Palabras clave → rubro: copia de CAT_KW de la app.
const CAT_KW_TG = [
  ['Alimentos en horas laborables', ['almuerzo', 'corrientazo', 'desayuno', 'onces', 'tinto', 'merienda']],
  ['Restaurantes', ['restaurante', 'domicilio', 'rappi', 'ifood', 'pizza', 'hamburguesa', 'perro caliente', 'comida rapida', 'helado', 'cena', 'asadero', 'frisby', 'kfc', 'mcdonald', 'crepes', 'sushi']],
  ['Alimentos hogar', ['mercado', 'carne', 'pollo', 'pescado', 'cerdo', 'res', 'arroz', 'leche', 'huevo', 'pan', 'fruta', 'verdura', 'queso', 'papa', 'aceite', 'azucar', 'cafe', 'granos', 'frijol', 'lenteja', 'pasta', 'atun', 'salchicha', 'jamon', 'yogur', 'avena', 'cereal', 'mecato', 'galleta', 'gaseosa', 'jugo', 'tomate', 'cebolla', 'platano', 'fruver', 'plaza', 'tienda', 'd1', 'ara', 'exito', 'olimpica', 'jumbo', 'carulla', 'makro', 'isimo', 'surtimax', 'colsubsidio', 'justo y bueno', 'carniceria', 'panaderia', 'abarrotes', 'viveres', 'compras']],
  ['Transporte público y taxis', ['taxi', 'uber', 'didi', 'cabify', 'indriver', 'indrive', 'picap', 'bus', 'buseta', 'transmilenio', 'tm', 'sitp', 'pasaje', 'tullave', 'metro', 'colectivo']],
  ['Auto (gasolina, mantenimiento, seguro)', ['gasolina', 'tanqueo', 'tanqueada', 'acpm', 'parqueadero', 'parqueo', 'peaje', 'soat', 'tecnomecanica', 'mecanico', 'llanta', 'lavado carro', 'lavada carro', 'moto']],
  ['Higiene personal', ['panal', 'pañal', 'papel higienico', 'jabon', 'shampoo', 'champu', 'crema dental', 'pasta dental', 'cepillo de dientes', 'desodorante', 'toalla higienica', 'toallas higienicas', 'toallitas', 'panitos', 'pañitos', 'crema', 'talco', 'afeitar', 'cuchilla', 'protector']],
  ['Mantenimiento del hogar', ['detergente', 'suavizante', 'cloro', 'limpido', 'varsol', 'jabon loza', 'lavaloza', 'escoba', 'trapero', 'bombillo', 'ferreteria', 'plomero', 'arreglo', 'reparacion', 'aseo']],
  ['Ropa y calzado', ['ropa', 'zapato', 'tenis', 'camisa', 'camiseta', 'pantalon', 'jean', 'vestido', 'media', 'chaqueta', 'buzo', 'pijama', 'sandalia', 'bota']],
  ['Cuidado personal (salón, gimnasio)', ['peluqueria', 'corte de pelo', 'motilada', 'barberia', 'salon', 'manicure', 'pedicure', 'unas', 'uñas', 'gimnasio', 'gym', 'spa', 'depilacion']],
  ['Plan médico y medicamentos', ['drogueria', 'farmacia', 'medicamento', 'medicina', 'remedio', 'pastilla', 'acetaminofen', 'ibuprofeno', 'jarabe', 'cita medica', 'eps', 'copago', 'consulta', 'odontologo', 'dentista', 'laboratorio', 'examen', 'vacuna', 'pediatra', 'medico', 'cruz verde', 'farmatodo', 'la rebaja']],
  ['Mensualidad escolar y pensiones', ['pension', 'colegio', 'jardin', 'matricula', 'mensualidad']],
  ['Otros gastos educativos', ['utiles', 'cuaderno', 'libro', 'fotocopia', 'impresion', 'curso', 'papeleria', 'uniforme']],
  ['Cable / Streaming', ['netflix', 'spotify', 'disney', 'hbo', 'max', 'prime video', 'amazon prime', 'youtube premium', 'streaming', 'directv', 'paramount', 'crunchyroll', 'apple tv']],
  ['Entretenimiento (cine, paseos, etc.)', ['cine', 'paseo', 'parque', 'piscina', 'concierto', 'boleta', 'juguete', 'cerveza', 'trago', 'fiesta', 'bolos', 'teatro', 'salida']],
  ['Internet', ['internet', 'wifi']],
  ['Energía eléctrica', ['luz', 'energia', 'enel', 'codensa']],
  ['Gas', ['gas', 'gas natural', 'recibo del gas', 'vanti', 'pipeta', 'cilindro']],
  ['Agua / Administración', ['administracion', 'acueducto', 'recibo agua', 'recibo del agua']],
  ['Alquiler de vivienda', ['arriendo', 'alquiler']],
  ['Gastos bancarios', ['cuota de manejo', 'comision', '4x1000', '4 x mil', 'gmf', 'banco']],
  ['Inversión / Ahorro programado', ['ahorro', 'inversion', 'cdt']],
  ['Otros gastos', ['regalo', 'mascota', 'perro', 'gato', 'veterinario', 'concentrado', 'donacion', 'propina']],
];
// Igual que la app: las palabras clave apuntan al rubro de fábrica (aunque le cambien el nombre)
const CAT_KW_K = (() => { const R = rubrosTg(null); return CAT_KW_TG.map(a => [catIdxTg(R, a[0]), a[1].map(normTxt)]).filter(a => a[0] >= 0); })();
function kwCat(nn) {
  const words = nn.split(/[^a-z0-9ñ]+/).filter(Boolean);
  let best = -1, bestLen = 0;
  CAT_KW_K.forEach(([i, ws]) => ws.forEach(w => {
    let hit;
    if (w.includes(' ')) hit = (' ' + nn + ' ').includes(' ' + w + ' ') || (' ' + nn).includes(' ' + w);
    else hit = words.some(x => x === w || (w.length >= 4 && x.startsWith(w)) || (x.length >= 4 && w.startsWith(x) && x.length >= w.length - 2));
    if (hit && w.length > bestLen) { best = i; bestLen = w.length; }
  }));
  return best;
}
function noteHistory(data, EC) {
  const cnt = {};
  const take = ms => {
    if (ms && typeof ms === 'object') for (let m = 0; m < 12; m++) {
      const mo = ms[m]; if (mo && Array.isArray(mo.mov)) mo.mov.forEach(x => {
        if (!x || x.t !== 'gas' || !x.n) return; const i = +x.i; if (!(i >= 0 && i < EC)) return;
        const k = normTxt(x.n); (cnt[k] || (cnt[k] = {}))[i] = (cnt[k][i] || 0) + 1;
      });
    }
  };
  if (data) { take(data.months); if (data.years && typeof data.years === 'object') Object.keys(data.years).forEach(y => data.years[y] && take(data.years[y].months)); }
  const h = {};
  Object.keys(cnt).forEach(k => { h[k] = +Object.keys(cnt[k]).map(i => [i, cnt[k][i]]).sort((a, b) => b[1] - a[1])[0][0]; });
  return h;
}
function guessCat(n, hist, R) {
  const nn = normTxt(n);
  if (nn && hist && hist[nn] !== undefined) return { i: hist[nn], sure: true };
  const k = kwCat(nn);
  if (k >= 0) return { i: k, sure: true };
  if (hist) {
    const ws = nn.split(' ').filter(w => w.length >= 3);
    for (const hk of Object.keys(hist)) { if (hk.split(' ').some(w => ws.includes(w))) return { i: hist[hk], sure: true }; }
  }
  return { i: catIdxTg(R, 'Otros gastos'), sure: false };
}

/** Del texto salen los gastos para anotar: {movs, sinMonto, dudosos}. */
function planGastos(data, texto, y, m, base, quien, at, otrosOk) {
  const R = rubrosTg(data && data.rubros);
  const hist = noteHistory(data, R.EC);
  const otros = catIdxTg(R, 'Otros gastos');
  const movs = [], sinMonto = [], dudosos = [];
  splitExpenses(texto).forEach((x, k) => {
    if (!(x.v > 0)) { if (x.n) sinMonto.push(x.n); return; }
    let g = guessCat(x.n, hist, R);
    const r = R.lista.find(z => z.k === g.i);
    if (!r || r.off) g = { i: otros, sure: false }; // rubro escondido en la app
    // Otros gastos solo por lo anotado antes (no por una palabra clave): pregunta,
    // salvo que alguien ya haya dicho que eso va en Otros gastos
    else if (g.i === otros && g.sure && kwCat(normTxt(x.n)) !== otros && (otrosOk || []).indexOf(normTxt(x.n)) < 0) g = { i: otros, sure: false };
    const n = String(x.n || 'Gasto').trim().slice(0, 80);
    if (!g.sure) dudosos.push(n);
    movs.push({ id: base + '_' + k, t: 'gas', i: g.i, v: x.v, n: n, by: quien, at: at });
  });
  return { movs: movs, sinMonto: sinMonto, dudosos: dudosos, rubros: R };
}

function emptyMonthTg(EC) { return { ing: [0, 0, 0], gas: new Array(EC).fill(0), deu: [0, 0, 0, 0, 0], mov: [] }; }
function normMonthTg(mo, EC) {
  const e = emptyMonthTg(EC);
  if (!mo || typeof mo !== 'object') return e;
  ['ing', 'gas', 'deu'].forEach(k => {
    if (!Array.isArray(mo[k])) mo[k] = e[k];
    else for (let i = 0; i < e[k].length; i++) if (!(typeof mo[k][i] === 'number')) mo[k][i] = +mo[k][i] || 0;
  });
  if (!Array.isArray(mo.mov)) mo.mov = [];
  return mo;
}
// El año visible en la app vive en data.months; los demás en data.years["AAAA"].
function esAnioActivoTg(data, y) { return !data.year || +data.year === +y; }
function mesTg(data, y, m) {
  const EC = rubrosTg(data.rubros).EC;
  let ms;
  if (esAnioActivoTg(data, y)) ms = data.months = data.months && typeof data.months === 'object' ? data.months : {};
  else {
    if (!data.years || typeof data.years !== 'object') data.years = {};
    const k = String(y);
    if (!data.years[k] || typeof data.years[k] !== 'object') {
      const months = {}; for (let i = 0; i < 12; i++) months[i] = emptyMonthTg(EC);
      data.years[k] = { ai: 0, months: months, fixed: { ing: [0, 0, 0], gas: new Array(EC).fill(0), deu: [0, 0, 0, 0, 0] } };
    }
    if (!data.years[k].months || typeof data.years[k].months !== 'object') data.years[k].months = {};
    ms = data.years[k].months;
  }
  ms[m] = normMonthTg(ms[m], EC);
  return ms[m];
}
function campoAnioTg(data, y) {
  if (esAnioActivoTg(data, y)) return { ruta: 'months', clave: '', valor: data.months };
  return { ruta: 'years', clave: String(y), valor: data.years[String(y)] };
}
// Igual que addMov / removeMov de la app (un id repetido no suma dos veces)
function aplicarMovsTg(data, y, m, movs) {
  if (!movs.length) return 0;
  const mo = mesTg(data, y, m);
  let n = 0;
  movs.forEach(mov => {
    if (mo.mov.some(x => x && x.id === mov.id)) return;
    const base = +mo[mov.t][mov.i] || 0;
    mo[mov.t][mov.i] = base - Math.min(base, +mov.r || 0) + (+mov.v || 0);
    mo.mov.push(mov); n++;
  });
  return n;
}
function quitarMovsTg(data, y, m, ids) {
  const mo = mesTg(data, y, m);
  const out = [];
  ids.forEach(id => {
    const k = mo.mov.findIndex(x => x && x.id === id);
    if (k < 0) return;
    const x = mo.mov[k];
    mo[x.t][x.i] = Math.max(0, (+mo[x.t][x.i] || 0) - (+x.v || 0)) + (+x.r || 0);
    mo.mov.splice(k, 1);
    out.push(x);
  });
  return out;
}

function pesosTg(v) {
  const n = Math.round(Math.abs(+v || 0)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (v < 0 ? '-$' : '$') + n;
}
function textoAnotados(plan, m) {
  const R = plan.rubros, mes = MESES_NOMBRE_[m];
  if (!plan.movs.length) {
    return plan.sinMonto.length
      ? 'No vi el valor de: ' + plan.sinMonto.join(', ') + '. Escríbelo con el número, por ejemplo: carne 25000'
      : 'No entendí. Escríbeme algo como: carne 25000, pañales 21000';
  }
  const dud = new Set(plan.dudosos);
  const lineas = plan.movs.map(x => '• ' + x.n + ' ' + pesosTg(x.v) + ' → ' + nombreRubroTg(R, x.i) + (dud.has(x.n) ? ' (no supe el rubro, te pregunto abajo)' : ''));
  let t = 'Anotado en ' + mes + ':\n' + lineas.join('\n');
  if (plan.movs.length > 1) t += '\nTotal: ' + pesosTg(plan.movs.reduce((s, x) => s + x.v, 0));
  if (plan.sinMonto.length) t += '\n\nNo vi el valor de: ' + plan.sinMonto.join(', ') + '. Eso no lo anoté.';
  t += '\n\nSi algo quedó mal, escribe "borrar el último", o "cambiar" y el nombre para cambiarle el rubro.';
  return t;
}
function textoBorrados(quitados, m) {
  if (!quitados.length) return 'Eso ya no estaba en el presupuesto (lo cambiaron o borraron desde la app).';
  return 'Borré de ' + MESES_NOMBRE_[m] + ':\n' + quitados.map(x => '• ' + x.n + ' ' + pesosTg(x.v)).join('\n');
}
// Mueve un gasto anotado a otro rubro (como quitarlo y volverlo a poner). null si ya no está.
function moverMovTg(data, y, m, id, k) {
  const mo = mesTg(data, y, m);
  const x = mo.mov.find(z => z && z.id === id);
  if (!x || x.t !== 'gas') return null;
  if (+x.i === +k) return { mov: x, igual: true };
  const de = +x.i;
  mo.gas[de] = Math.max(0, (+mo.gas[de] || 0) - (+x.v || 0)) + (+x.r || 0);
  const base = +mo.gas[k] || 0;
  mo.gas[k] = base - Math.min(base, +x.r || 0) + (+x.v || 0);
  x.i = +k;
  return { mov: x, de: de, igual: false };
}
// Botones: "r|año|mes|id|casilla" elige; "m|año|mes|id" muestra todos los rubros.
function datoBotonTg(tipo, y, m, id, k) {
  const d = tipo + '|' + y + '|' + m + '|' + id + (k === undefined ? '' : '|' + k);
  return /^[A-Za-z0-9_-]+$/.test(String(id)) && d.length <= 64 ? d : '';
}
function leerBotonTg(s) {
  const a = String(s || '').split('|');
  const y = +a[1], m = +a[2], id = a[3], k = +a[4];
  if (!(y >= 2000 && y < 3000 && m >= 0 && m < 12 && id && /^[A-Za-z0-9_-]+$/.test(id))) return null;
  if (a[0] === 'm' && a.length === 4) return { tipo: 'mas', y: y, m: m, id: id };
  if (a[0] === 'r' && a.length === 5 && Number.isInteger(k) && k >= 0) return { tipo: 'rubro', y: y, m: m, id: id, k: k };
  return null;
}
// Los rubros que más usan primero (8), o todos; al final "dejar en Otros gastos".
function tecladoRubros(data, y, m, id, todos) {
  const R = rubrosTg(data && data.rubros);
  const otros = catIdxTg(R, 'Otros gastos');
  const vis = R.lista.filter(x => !x.off && x.k !== otros);
  let lista;
  if (todos) lista = vis;
  else {
    const cnt = {};
    const take = ms => { if (ms && typeof ms === 'object') for (let i = 0; i < 12; i++) { const mo = ms[i];
      if (mo && Array.isArray(mo.mov)) mo.mov.forEach(x => { if (x && x.t === 'gas' && +x.i !== otros) cnt[+x.i] = (cnt[+x.i] || 0) + 1; }); } };
    if (data) { take(data.months); if (data.years && typeof data.years === 'object') Object.keys(data.years).forEach(k => data.years[k] && take(data.years[k].months)); }
    const pref = ['Alimentos hogar', 'Restaurantes', 'Alimentos en horas laborables', 'Higiene personal', 'Mantenimiento del hogar',
      'Transporte público y taxis', 'Plan médico y medicamentos', 'Entretenimiento (cine, paseos, etc.)', 'Ropa y calzado'].map(l => catIdxTg(R, l));
    const rango = x => { const p = pref.indexOf(x.k); return p < 0 ? 99 : p; };
    lista = vis.slice().sort((a, b) => (cnt[b.k] || 0) - (cnt[a.k] || 0) || rango(a) - rango(b) || a.k - b.k).slice(0, 8);
  }
  const btn = x => ({ text: x.l, callback_data: datoBotonTg('r', y, m, id, x.k) });
  const filas = [];
  for (let i = 0; i < lista.length; i += 2) filas.push(lista.slice(i, i + 2).map(btn));
  const fin = [];
  if (otros >= 0) fin.push({ text: 'Dejar en Otros gastos', callback_data: datoBotonTg('r', y, m, id, otros) });
  if (!todos && vis.length > lista.length) fin.push({ text: 'Más rubros…', callback_data: datoBotonTg('m', y, m, id) });
  if (fin.length) filas.push(fin);
  if (filas.some(f => f.some(b => !b.callback_data))) return null; // id muy largo para Telegram
  return filas;
}
function textoPregunta(mov) {
  return '¿En qué rubro va ' + mov.n + ' ' + pesosTg(mov.v) + '?';
}
function textoMovido(mov, rubro, y, m, otros) {
  if (otros) return '✓ ' + mov.n + ' ' + pesosTg(mov.v) + ' se queda en Otros gastos. No te vuelvo a preguntar por eso.';
  return '✓ ' + mov.n + ' ' + pesosTg(mov.v) + ' → ' + rubro + ' (' + MESES_NOMBRE_[m] + ').\nLa próxima vez lo pongo ahí solo.';
}
// "cambiar cava 73": el gasto más reciente con ese nombre (este mes o el anterior);
// sin nombre, lo de tu último mensaje.
function buscarParaCambiar(data, y, m, arg, ult) {
  const mesDe = (yy, mm) => { const d = esAnioActivoTg(data, yy) ? data : (data.years && data.years[String(yy)]);
    const mo = d && d.months && d.months[mm]; return mo && Array.isArray(mo.mov) ? mo.mov : []; };
  if (!arg) {
    if (!ult) return [];
    const movs = mesDe(ult.y, ult.m);
    return ult.ids.map(id => movs.find(x => x && x.id === id)).filter(x => x && x.t === 'gas').map(x => ({ y: ult.y, m: ult.m, mov: x }));
  }
  const q = normTxt(arg);
  const meses = [[y, m], m > 0 ? [y, m - 1] : [y - 1, 11]];
  for (const [yy, mm] of meses) {
    const movs = mesDe(yy, mm).filter(x => x && x.t === 'gas' && x.n);
    const x = movs.slice().reverse().find(z => normTxt(z.n) === q) || movs.slice().reverse().find(z => normTxt(z.n).indexOf(q) >= 0);
    if (x) return [{ y: yy, m: mm, mov: x }];
  }
  return [];
}

/** "cuánto llevo en mercado" → lo que va en ese rubro; sin rubro → total del mes. */
function textoCuanto(data, y, m, arg) {
  const R = rubrosTg(data && data.rubros);
  const yy = esAnioActivoTg(data, y) ? data : (data.years && data.years[String(y)]);
  const mo = yy && yy.months && yy.months[m];
  const gas = mo && Array.isArray(mo.gas) ? mo.gas : [];
  const val = k => +gas[k] || 0;
  const mes = MESES_NOMBRE_[m];
  if (!arg) {
    const total = R.lista.reduce((s, x) => s + val(x.k), 0);
    const top = R.lista.filter(x => val(x.k) > 0).sort((a, b) => val(b.k) - val(a.k)).slice(0, 5);
    return 'En ' + mes + ' llevan ' + pesosTg(total) + ' en gastos.' +
      (top.length ? '\nLo más alto:\n' + top.map(x => '• ' + x.l + ': ' + pesosTg(val(x.k))).join('\n') : '');
  }
  const q = normTxt(arg);
  let r = R.lista.find(x => normTxt(x.l) === q) ||
    R.lista.find(x => !x.off && (normTxt(x.l).indexOf(q) >= 0 || (q.length >= 4 && q.indexOf(normTxt(x.l)) >= 0)));
  if (!r) {
    const g = guessCat(arg, noteHistory(data, R.EC), R);
    if (g.sure) r = R.lista.find(x => x.k === g.i);
  }
  if (!r) return 'No encontré un rubro para "' + arg + '". Prueba con el nombre como sale en la app, por ejemplo: cuánto llevo en restaurantes';
  const notas = ((mo && mo.mov) || []).filter(x => x && x.t === 'gas' && +x.i === r.k).length;
  return 'En ' + r.l + ' llevan ' + pesosTg(val(r.k)) + ' en ' + mes + (notas ? ' (' + notas + (notas === 1 ? ' gasto anotado)' : ' gastos anotados)') : '') + '.';
}
