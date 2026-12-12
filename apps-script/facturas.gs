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
 *  2. Si no hay XML, del texto del correo ("Valor a pagar", "Monto a pagar"...).
 *  3. Si no lo encuentra (ej. Vanti, que lo trae solo en el PDF), la factura
 *     queda con el nombre y sin monto para que lo escribas al confirmar.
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
  DIAS: 40,                                // solo correos de los últimos N días
  HORA: 7,                                 // hora del activador diario (0-23)
};

// Empresas conocidas: nombre que se ve en la app y rubro sugerido.
// El rubro tiene que ser igual a uno de la app; al confirmar se puede cambiar.
const PROVEEDORES = [
  { de: /acueducto\.com\.co/i,      nombre: 'Acueducto',            rubro: 'Agua / Administración' },
  { de: /grupovanti\.com/i,         nombre: 'Gas Vanti',            rubro: 'Energía eléctrica' },
  { de: /enel\.com|codensa/i,       nombre: 'Luz Enel',             rubro: 'Energía eléctrica' },
  { de: /claro\.com\.co/i,          nombre: 'Claro hogar',          rubro: 'Internet' },
  { de: /epssanitas\.com/i,         nombre: 'Sanitas plan premium', rubro: 'Plan médico y medicamentos' },
];
const RUBRO_OTROS = 'Otros gastos';

// ── PROGRAMA ────────────────────────────────────────────────────────────────

/** Lo que corre el activador cada día. */
function revisarFacturas() {
  const items = buscarNuevas_();
  if (!items.length) { Logger.log('No hay facturas nuevas.'); return; }
  guardarItems_(items);
  items.forEach(it => Logger.log('Guardada: %s · %s · vence %s', it.prov, it.v ? '$' + it.v : 'sin monto', it.due || '?'));
}

/** Muestra en el registro lo que encontraría, sin guardar nada. */
function probarSinGuardar() {
  const items = buscarNuevas_();
  if (!items.length) Logger.log('No hay facturas nuevas.');
  items.forEach(it => Logger.log(JSON.stringify(it)));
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
  const q = 'label:"' + CONFIG.ETIQUETA + '" newer_than:' + CONFIG.DIAS + 'd';
  const res = Gmail.Users.Messages.list('me', { q: q, maxResults: 50 });
  const msgs = (res && res.messages) || [];
  const out = [];
  msgs.forEach(m => {
    const key = 'g' + m.id;
    if (ya[key]) return; // ya se cargó antes (confirmada, descartada o pendiente)
    try {
      const full = Gmail.Users.Messages.get('me', m.id, { format: 'full' });
      out.push(leerCorreo_(full));
    } catch (e) {
      Logger.log('No pude leer el correo %s: %s', m.id, e);
    }
  });
  return out;
}

function leerCorreo_(msg) {
  const headers = (msg.payload && msg.payload.headers) || [];
  const h = n => { const x = headers.find(z => z.name.toLowerCase() === n); return x ? x.value : ''; };
  const textos = [], xmls = [];
  recorrerPartes_(msg.payload, msg.id, textos, xmls);
  return armarItem({
    id: msg.id,
    from: h('from'),
    fecha: new Date(+msg.internalDate),
    texto: textos.join('\n'),
    xmls: xmls,
  });
}

function recorrerPartes_(p, msgId, textos, xmls) {
  if (!p) return;
  const nombre = (p.filename || '').toLowerCase();
  const mime = (p.mimeType || '').toLowerCase();
  if (nombre && p.body && p.body.attachmentId) {
    if (/\.zip$/.test(nombre) || /\.xml$/.test(nombre)) {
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
  (p.parts || []).forEach(q => recorrerPartes_(q, msgId, textos, xmls));
}

// El servicio de Gmail a veces entrega el contenido ya decodificado (bytes) y a veces en base64.
function bytes_(d) {
  if (typeof d !== 'string') return d;
  const b = d.replace(/-/g, '+').replace(/_/g, '/');
  return Utilities.base64Decode(b + '==='.slice((b.length + 3) % 4));
}

// ── FIRESTORE (REST, con tu propia cuenta de Google) ─────────────────────────
// Escribe en budget/facturas → { items: { g<idCorreo>: {...} } }.
// Solo agrega llaves nuevas; nunca toca lo que la app ya confirmó o descartó.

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

/** Valor a pagar escrito en el texto del correo. null si no aparece. */
function montoTexto(t) {
  const re = /(valor\s+a\s+pagar|total\s+a\s+pagar|monto\s+a\s+pagar|valor\s+total\s+a\s+pagar|total\s+factura)[^\d\n]{0,20}?([\d][\d.,]*)/gi;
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
  if ((m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s))) return iso_(m[3], m[2], m[1]);           // 15/12/2026
  if ((m = /(\d{4})-(\d{2})-(\d{2})/.exec(s))) return iso_(m[1], m[2], m[3]);                 // 2026-12-15
  if ((m = /([a-záé]{3})[a-z]*\.?\s*\/\s*(\d{1,2})\s*\/\s*(\d{4})/i.exec(s)) && MESES_[m[1].toLowerCase()])
    return iso_(m[3], MESES_[m[1].toLowerCase()], m[2]);                                       // DIC/15/2026
  if ((m = /([a-z]{3})[a-z]*\.?\s+(\d{1,2})\s*\/\s*(\d{2,4})/i.exec(s)) && MESES_[m[1].toLowerCase()])
    return iso_(m[3], MESES_[m[1].toLowerCase()], m[2]);                                       // Nov 23/26
  if ((m = /(\d{1,2})\s+(?:de\s+)?([a-z]{3})[a-z]*\.?\s+(?:de\s+)?(\d{4})/i.exec(s)) && MESES_[m[2].toLowerCase()])
    return iso_(m[3], MESES_[m[2].toLowerCase()], m[1]);                                       // 15 Dic. 2026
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

function proveedorDe(from) {
  const p = PROVEEDORES.find(x => x.de.test(from || ''));
  if (p) return { nombre: p.nombre, rubro: p.rubro };
  const nom = String(from || '').replace(/<.*>/, '').replace(/"/g, '').trim() || String(from || '').split('@')[0];
  return { nombre: nom.slice(0, 40) || 'Factura', rubro: RUBRO_OTROS };
}

/** Arma lo que se guarda en la app. Sin números de cuenta ni datos personales. */
function armarItem(c) {
  const p = proveedorDe(c.from);
  let v = null, due = '', src = '';
  (c.xmls || []).some(x => {
    const r = datosXml(x);
    if (r.v !== null) { v = r.v; due = r.due; src = 'xml'; return true; }
    return false;
  });
  if (v === null) { const t = montoTexto(c.texto); if (t !== null) { v = t; src = 'texto'; } }
  if (!due) due = fechaTexto(c.texto);
  const ref = due ? new Date(due + 'T12:00:00') : c.fecha;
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
function Utilities_iso_(d) { return d instanceof Date && !isNaN(d) ? d.toISOString() : ''; }
