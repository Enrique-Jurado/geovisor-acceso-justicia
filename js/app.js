'use strict';

(function initGeovisorApp() {
  // ===== Referencias DOM y estado visual inicial (antes de validar dependencias) =====
  const $ = (id) => document.getElementById(id);
  const DOM = {
    appStatus: $('appStatus'),
    statusCard: $('statusCard'),
    statusTitle: $('statusTitle'),
    statusMsg: $('statusMsg'),
    retryLoad: $('retryLoad'),
    appSubtitle: $('appSubtitle'),
    appTitle: $('appTitle'),
    side: $('side'),
    scopeSide: $('scopeSide'),
    scopeMap: $('scopeMap'),
    kpiGrid: $('kpiGrid'),
    dep: $('dep'),
    clearDep: $('clearDep'),
    find: $('find'),
    suggest: $('suggest'),
    clear: $('clear'),
    typeChecks: $('typeChecks'),
    meta: $('meta'),
    mobileOverlay: $('mobileOverlay'),
    baseLight: $('baseLight'),
    baseSat: $('baseSat'),
    nearMeBtn: $('nearMeBtn'),
    nearbyPanel: $('nearbyPanel'),
    nearbySubtitle: $('nearbySubtitle'),
    nearbyBody: $('nearbyBody'),
    closeNearby: $('closeNearby'),
    embedMenu: $('embedMenu'),
    embedReset: $('embedReset'),
    embedFull: $('embedFull'),
    menu: $('menu'),
    closeSide: $('closeSide'),
    reset: $('reset'),
    full: $('full'),
    tableBtn: $('tableBtn'),
    detail: $('detail'),
    detailEyebrow: $('detailEyebrow'),
    detailTitle: $('detailTitle'),
    detailDivipola: $('detailDivipola'),
    detailBody: $('detailBody'),
    closeDetail: $('closeDetail'),
    tablePanel: $('tablePanel'),
    tableSearch: $('tableSearch'),
    excelExport: $('excelExport'),
    closeTable: $('closeTable'),
    tableNotice: $('tableNotice'),
    tbody: $('tbody'),
    count: $('count'),
    page: $('page'),
    prev: $('prev'),
    next: $('next')
  };

  function showLoading() {
    if (!DOM.statusCard || !DOM.statusTitle || !DOM.statusMsg || !DOM.appStatus) return;
    DOM.statusCard.classList.remove('is-error');
    DOM.statusTitle.textContent = 'Cargando Geovisor…';
    DOM.statusMsg.textContent = 'Obteniendo información territorial actualizada de acceso a la justicia.';
    if (DOM.retryLoad) DOM.retryLoad.classList.add('hidden');
    DOM.appStatus.classList.remove('hidden');
  }

  function hideLoading() {
    if (DOM.appStatus) DOM.appStatus.classList.add('hidden');
  }

  function showLoadError() {
    if (!DOM.statusCard || !DOM.statusTitle || !DOM.statusMsg || !DOM.appStatus) return;
    DOM.statusCard.classList.add('is-error');
    DOM.statusTitle.textContent = 'No fue posible cargar la información';
    DOM.statusMsg.textContent =
      'Ocurrió un inconveniente al consultar los datos del Geovisor. Por favor, intente nuevamente en unos momentos.';
    if (DOM.retryLoad) DOM.retryLoad.classList.remove('hidden');
    DOM.appStatus.classList.remove('hidden');
  }

  // Validación temprana de dependencias críticas antes de inicializar la app
  if (
    !window.GEOVISOR_CONFIG ||
    typeof window.GEOVISOR_CONFIG.resolveAppConfig !== 'function' ||
    typeof window.L === 'undefined' ||
    typeof window.L.markerClusterGroup !== 'function'
  ) {
    console.error('Error técnico: dependencias requeridas (GEOVISOR_CONFIG, Leaflet o MarkerCluster) no disponibles.');
    showLoadError();
    if (DOM.retryLoad) {
      DOM.retryLoad.addEventListener('click', () => window.location.reload());
    }
    return;
  }

  const { TYPE_MAP, resolveAppConfig } = window.GEOVISOR_CONFIG;
  const CONFIG = resolveAppConfig(window.location.search);
  const IS_EQUIDAD_ONLY = CONFIG.allowedSedeTypes.length === 0 && CONFIG.allowCE;

  const COLOMBIA_BOUNDS = [[-4.35, -81.85], [13.45, -66.85]];
  const COLOMBIA_FIT_OPTIONS = { padding: [20, 20], maxZoom: 6.2 };
  const DATA_URL = './data/presencia.json';
  const XLSX_LOCAL_URL = './vendor/sheetjs/xlsx.full.min.js';
  const PAGE_SIZE = 15;
  const FETCH_TIMEOUT_MS = 20000;

  const PRECISION_ALLOWED = new Set(['ALTA', 'MEDIA', 'BAJA']);

  const DAY_ORDER = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  const DAY_ALIAS = {
    LUNES: 'Lun',
    LUN: 'Lun',
    MARTES: 'Mar',
    MAR: 'Mar',
    MIERCOLES: 'Mié',
    MIE: 'Mié',
    JUEVES: 'Jue',
    JUE: 'Jue',
    VIERNES: 'Vie',
    VIE: 'Vie',
    SABADO: 'Sáb',
    SAB: 'Sáb',
    DOMINGO: 'Dom',
    DOM: 'Dom'
  };

  // ===== Estado de la aplicación =====
  const STATE = {
    dep: '',
    code: '',
    on: new Set(CONFIG.allowedTypes.map((t) => t.key)),
    q: '',
    page: 1,
    basemap: 'light',
    userPos: null,
    selectedSedeId: ''
  };

  const STORE = {
    metadata: {},
    catalogoMunicipios: [], // Catálogo nacional de municipios (1,104 o respaldo)
    catalogoByCode: new Map(), // DIVIPOLA -> entrada del catálogo municipal
    municipios: [], // Solo poblado si CE está habilitado en el perfil
    munRef: new Map(), // Referencia DIVIPOLA -> info territorial (para títulos/región)
    munActive: new Map(), // DIVIPOLA -> municipio con CE (solo si CE está habilitado)
    sedes: [], // Estrictamente filtrado al perfil activo
    sedesByCode: new Map(),
    sedeById: new Map(),
    maxConciliadores: 1,
    markersById: new Map()
  };

  // ===== Utilidades =====
  function debounce(fn, wait = 150) {
    let timer = null;
    return function debounced(...args) {
      clearTimeout(timer);
      timer = setTimeout(() => fn.apply(this, args), wait);
    };
  }

  function norm(value) {
    return String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
  }

  function normDep(value) {
    const n = norm(value);
    if (n.startsWith('BOGOTA')) return 'BOGOTÁ, D.C.';
    if (n.includes('SANANDRESPROVIDENCIAYSANTACATALINA')) {
      return 'SAN ANDRÉS, PROVIDENCIA Y SANTA CATALINA';
    }
    return String(value ?? '').toUpperCase().trim();
  }

  function fmtNum(value) {
    return new Intl.NumberFormat('es-CO').format(value || 0);
  }

  function escHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  }

  function territoryKey(item) {
    const m = norm(item?.municipio || '');
    const d = norm(item?.departamento || '');
    if (m === 'SANANDRES' && d.includes('SANANDRES')) return 'SANANDRESISLAS';
    return `${d}|${m}`;
  }

  function formatTerritoryName(mun, dep) {
    const m = String(mun || '').trim();
    const d = String(dep || '').trim();
    if (!d || norm(m) === norm(d)) return m || d;
    return `${m}, ${d}`;
  }

  function isValidCoord(lat, lng) {
    return (
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 &&
      lat <= 90 &&
      lng >= -180 &&
      lng <= 180 &&
      !(lat === 0 && lng === 0)
    );
  }

  function haversineKm(lat1, lng1, lat2, lng2) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const R = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function fmtDistance(km) {
    if (km < 1) return `${Math.round(km * 1000)} m`;
    const decimals = km < 10 ? 1 : 0;
    return `${new Intl.NumberFormat('es-CO', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    }).format(km)} km`;
  }

  function fmtApproxKm(km) {
    if (!Number.isFinite(km)) return '';
    const decimals = km < 10 ? 1 : 0;
    return `~${new Intl.NumberFormat('es-CO', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals
    }).format(km)} km`;
  }

  function normalizePrecision(sede) {
    let p = String(sede.nivel_precision || '').trim().toUpperCase();
    if (!PRECISION_ALLOWED.has(p)) {
      p = sede.coordenada_representativa === true ? 'BAJA' : 'MEDIA';
    }
    sede.nivel_precision = p;
    sede.coordenada_representativa = p === 'BAJA' || sede.coordenada_representativa === true;
    sede.validada_visualmente = sede.validada_visualmente === true;
    return sede;
  }

  function renderPrecisionHtml(sede) {
    if (sede && sede.validada_visualmente === true) {
      return '<span class="precisionBadge precisionVerified" aria-label="Ubicación verificada">✓ Ubicación verificada</span>';
    }
    return (
      '<span class="precisionBadge precisionReferenced" aria-label="Ubicación referenciada">Ubicación referenciada</span>' +
      '<span class="precisionMessage">Verifica la dirección antes de desplazarte.</span>'
    );
  }

  function normalizeUrl(raw) {
    const clean = String(raw || '').trim();
    if (!clean) return '';
    const candidate = /^https?:\/\//i.test(clean) ? clean : `https://${clean}`;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
      if (parsed.username || parsed.password) return '';
      if (!parsed.hostname || !parsed.hostname.includes('.')) return '';
      return parsed.href;
    } catch {
      return '';
    }
  }

  const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

  /**
   * Limpia y valida correos institucionales para enlaces `mailto:` seguros,
   * evitando inyección de encabezados y soportando múltiples correos.
   */
  function formatEmailLinks(rawEmail) {
    const raw = String(rawEmail || '').trim();
    if (!raw) return '';

    const parts = raw
      .split(/\s*[;,/]\s*|\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (!parts.length) return '';

    return parts
      .map((part) => {
        const clean = part.replace(/^mailto:/i, '').trim();
        if (!EMAIL_REGEX.test(clean)) {
          return `<span>${escHtml(part)}</span>`;
        }
        const safe = escHtml(clean);
        return `<a href="mailto:${safe}">${safe}</a>`;
      })
      .join('<span class="telSep">·</span>');
  }

  /**
   * Neutraliza celdas de texto que puedan interpretarse como fórmulas en Excel/Calc
   * (prevención de CSV/XLSX Formula Injection).
   */
  function sanitizeExcelCell(val) {
    if (val === null || val === undefined) return '';
    if (typeof val === 'number') return val;
    const str = String(val);
    if (/^[\t\r\n ]*[=+\-@]|^[\t\r]/.test(str)) {
      return `'${str}`;
    }
    return str;
  }

  /**
   * Formatea números telefónicos colombianos en enlaces `tel:` limpios,
   * separando extensiones (ext., extensión) y múltiples líneas para no dañar la marcación móvil.
   */
  function formatPhoneLinks(rawPhone) {
    const raw = String(rawPhone || '').trim();
    if (!raw) return '';

    // Separar posibles múltiples teléfonos por coma/punto y coma/barra cuando NO preceden a una extensión
    const parts = raw
      .split(/\s*(?:;|\/|,(?!\s*(?:ext\.?|extensi[oó]n))|\s*-\s*(?=cel(?:ular)?\.?\s*\d))\s*/i)
      .map((s) => s.trim())
      .filter(Boolean);

    const rendered = parts.map((segment) => {
      // Detectar extensión al final del segmento
      const extMatch = segment.match(/(?:,?\s*(?:ext\.?|extensi[oó]n)\s*:?\s*)(.+)$/i);
      const mainText = extMatch ? segment.slice(0, extMatch.index).trim() : segment;
      const extText = extMatch ? extMatch[1].trim() : '';

      // Preservar '+' inicial si existe y extraer dígitos limpios para href="tel:"
      const hasPlus = mainText.trim().startsWith('+');
      const digits = mainText.replace(/\D+/g, '');

      if (digits.length < 5) {
        return `<span>${escHtml(segment)}</span>`;
      }

      const telHref = `${hasPlus ? '+' : ''}${digits}`;
      const extHtml = extText ? ` <span class="telExt">ext. ${escHtml(extText)}</span>` : '';
      return `<a href="tel:${escHtml(telHref)}">${escHtml(mainText)}</a>${extHtml}`;
    });

    return rendered.join('<span class="telSep">·</span>');
  }

  /**
   * Formateador inteligente de horarios:
   * Agrupa días consecutivos con el mismo horario (ej. "Lun–Vie: 8:00 a.m. – 5:00 p.m.")
   * dentro de un bloque compacto desplegable <details>.
   */
  function formatScheduleHtml(rawSchedule) {
    const raw = String(rawSchedule || '').trim();
    if (!raw) return '';

    if (raw.includes('|')) {
      const entries = [];
      for (const seg of raw.split('|')) {
        const part = seg.trim();
        if (!part) continue;
        const colonIdx = part.indexOf(':');
        if (colonIdx === -1) {
          entries.push({ day: '', hours: part });
          continue;
        }
        const dayRaw = part.slice(0, colonIdx).trim();
        const hours = part.slice(colonIdx + 1).trim();
        const dayKey = norm(dayRaw);
        const shortDay = DAY_ALIAS[dayKey] || dayRaw;
        entries.push({ day: shortDay, hours });
      }

      if (entries.length > 0 && entries.every((e) => e.day)) {
        // Agrupar días consecutivos con el mismo horario normalizado
        const groups = [];
        for (const entry of entries) {
          const normHours = entry.hours.replace(/\s+/g, ' ').trim();
          const prev = groups[groups.length - 1];
          const prevEndIdx = prev ? DAY_ORDER.indexOf(prev.endDay) : -1;
          const currIdx = DAY_ORDER.indexOf(entry.day);
          const isConsecutive = prev && prevEndIdx !== -1 && currIdx === prevEndIdx + 1;

          if (prev && isConsecutive && prev.normHours.toLowerCase() === normHours.toLowerCase()) {
            prev.endDay = entry.day;
          } else {
            groups.push({
              startDay: entry.day,
              endDay: entry.day,
              hours: normHours,
              normHours
            });
          }
        }

        const formattedGroups = groups.map((g) => {
          const range = g.startDay === g.endDay ? g.startDay : `${g.startDay}–${g.endDay}`;
          const isClosed = /^cerrado$/i.test(g.hours);
          return { range, hours: g.hours, isClosed };
        });

        const openGroups = formattedGroups.filter((g) => !g.isClosed);
        const summarySource = openGroups.length ? openGroups : formattedGroups;
        const summaryText = summarySource.map((g) => `${g.range}: ${g.hours}`).join(' · ');
        const rowsHtml = formattedGroups
          .map(
            (g) =>
              `<li><span class="scheduleDays">${escHtml(g.range)}</span><span class="scheduleHours${g.isClosed ? ' closed' : ''}">${escHtml(g.hours)}</span></li>`
          )
          .join('');

        return `
          <details class="scheduleDetails">
            <summary><span class="scheduleSummaryText">🕒 ${escHtml(summaryText)}</span></summary>
            <ul class="scheduleList">${rowsHtml}</ul>
          </details>
        `;
      }
    }

    // Horarios en texto libre (sin '|')
    if (raw.length > 52) {
      const preview = `${raw.slice(0, 48).trim()}…`;
      return `
        <details class="scheduleDetails">
          <summary><span class="scheduleSummaryText">🕒 ${escHtml(preview)}</span></summary>
          <div class="scheduleList"><span>${escHtml(raw)}</span></div>
        </details>
      `;
    }

    return `
      <details class="scheduleDetails">
        <summary><span class="scheduleSummaryText">🕒 ${escHtml(raw)}</span></summary>
        <div class="scheduleList"><span>${escHtml(raw)}</span></div>
      </details>
    `;
  }

  async function copyToClipboard(text) {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return;
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.className = 'clipboardHelper';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    if (!ok) throw new Error('No se pudo copiar al portapapeles.');
  }

  function flashButton(btn, tempText) {
    if (!btn) return;
    if (!btn.dataset.origText) btn.dataset.origText = btn.textContent;
    btn.textContent = tempText;
    btn.classList.add('copied');
    clearTimeout(btn._copyTimer);
    btn._copyTimer = setTimeout(() => {
      btn.textContent = btn.dataset.origText;
      btn.classList.remove('copied');
    }, 2000);
  }

  function buildShareUrl(sedeId) {
    const url = new URL(window.location.href);
    url.searchParams.delete('divipola');
    url.searchParams.delete('embed');
    url.searchParams.delete('titulo');
    if (CONFIG.rawPerfil) {
      url.searchParams.set('perfil', CONFIG.rawPerfil);
    } else if (CONFIG.perfilSlug !== 'completo') {
      url.searchParams.set('perfil', CONFIG.perfilSlug);
    } else {
      url.searchParams.delete('perfil');
    }
    if (CONFIG.rawTipos) url.searchParams.set('tipos', CONFIG.rawTipos);
    url.searchParams.set('sede', sedeId);
    return url.toString();
  }

  // ===== Carga dinámica de SheetJS local (solo bajo demanda al exportar Excel) =====
  let sheetJsPromise = null;
  function loadSheetJS() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    if (sheetJsPromise) return sheetJsPromise;

    sheetJsPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = XLSX_LOCAL_URL;
      script.async = true;
      script.onload = () => {
        if (window.XLSX) {
          resolve(window.XLSX);
        } else {
          sheetJsPromise = null;
          console.error('Error técnico: window.XLSX no se inicializó tras cargar', XLSX_LOCAL_URL);
          reject(new Error('No fue posible preparar la exportación a Excel en este momento.'));
        }
      };
      script.onerror = () => {
        sheetJsPromise = null;
        console.error('Error técnico: no se pudo cargar la librería local de exportación:', XLSX_LOCAL_URL);
        reject(new Error('No fue posible preparar la exportación a Excel en este momento. Intente nuevamente.'));
      };
      document.head.appendChild(script);
    });
    return sheetJsPromise;
  }

  // ===== Configuración inicial de interfaz según perfil URL =====
  function applyProfileChrome() {
    DOM.appSubtitle.textContent = CONFIG.subtitulo;
    DOM.appTitle.textContent = CONFIG.titulo;
    document.title = `${CONFIG.titulo} — MinJusticia`;
    document.body.classList.toggle('is-embed', CONFIG.isEmbed);

    // Construir tarjetas KPI laterales estrictamente según tipos permitidos
    const kpiCards = [];
    if (CONFIG.allowCE) {
      kpiCards.push({ id: 'kConc', label: 'Conciliadores' });
      kpiCards.push({ id: 'kMun', label: 'Municipios con conciliadores' });
    }
    if (CONFIG.allowedSedeTypes.length > 1) {
      kpiCards.push({ id: 'kTotal', label: 'Total sedes' });
    } else if (CONFIG.allowedSedeTypes.length === 1 && !CONFIG.allowCE) {
      kpiCards.push({ id: 'kTotal', label: 'Total sedes' });
      kpiCards.push({ id: 'kMunPres', label: 'Municipios con presencia' });
    }
    CONFIG.allowedSedeTypes.forEach((t) => {
      if (CONFIG.allowedSedeTypes.length === 1 && !CONFIG.allowCE) return;
      kpiCards.push({ id: `k_${t.shortId}`, label: t.kpiLabel });
    });

    DOM.kpiGrid.innerHTML = kpiCards
      .map((item) => `<div class="kpi"><b id="${item.id}">0</b><span>${escHtml(item.label)}</span></div>`)
      .join('');

    // Construir filtros de tipo de presencia estrictamente según tipos permitidos
    const checksHtml = [];
    if (CONFIG.allowedTypes.length > 1) {
      checksHtml.push(
        `<label class="checkAll"><input id="allTypes" type="checkbox" checked><i></i><span>Todas las presencias</span><b></b></label>`
      );
    }
    CONFIG.allowedTypes.forEach((t) => {
      checksHtml.push(
        `<label>` +
          `<input class="typeCheck" value="${escHtml(t.key)}" type="checkbox" checked>` +
          `<i class="dot type-${escHtml(t.shortId)}"></i>` +
          `<span>${escHtml(t.label)}</span>` +
          `<b id="c_${t.shortId}" class="badge">0</b>` +
        `</label>`
      );
    });
    DOM.typeChecks.innerHTML = checksHtml.join('');
  }

  // ===== Inicialización del mapa Leaflet (costo $0, sin API keys) =====
  const map = L.map('map', {
    minZoom: 4,
    maxZoom: 19,
    zoomSnap: 0.25,
    zoomDelta: 0.5,
    boxZoom: false,
    keyboard: true
  });
  map.fitBounds(COLOMBIA_BOUNDS, COLOMBIA_FIT_OPTIONS);

  const basemapLight = L.tileLayer(
    'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors'
    }
  );

  const basemapSatImagery = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    {
      maxNativeZoom: 17,
      maxZoom: 19,
      attribution: 'Imágenes satelitales &copy; Esri — Source: Esri, Maxar, Earthstar Geographics'
    }
  );

  const basemapSatLabels = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
    {
      maxNativeZoom: 17,
      maxZoom: 19,
      attribution: '&copy; Esri'
    }
  );

  const basemapSat = L.layerGroup([basemapSatImagery, basemapSatLabels]);

  let activeBaseLayer = basemapLight;

  activeBaseLayer.addTo(map);
  L.control.scale({ imperial: false }).addTo(map);

  function showTileNotice() {
    if (document.getElementById('mapTileNotice')) return;
    const notice = document.createElement('div');
    notice.id = 'mapTileNotice';
    notice.className = 'tileNotice';
    notice.setAttribute('role', 'status');
    notice.textContent = 'El mapa base no pudo cargarse completamente. Verifique la conexión a Internet.';
    document.querySelector('.mapwrap').appendChild(notice);
  }

  basemapLight.on('tileerror', showTileNotice);
  basemapSatImagery.on('tileerror', showTileNotice);

  function setBasemap(mode) {
    if (STATE.basemap === mode) return;
    STATE.basemap = mode;
    if (activeBaseLayer && map.hasLayer(activeBaseLayer)) {
      map.removeLayer(activeBaseLayer);
    }
    activeBaseLayer = mode === 'sat' ? basemapSat : basemapLight;
    activeBaseLayer.addTo(map);
    DOM.baseLight.classList.toggle('active', mode === 'light');
    DOM.baseLight.setAttribute('aria-pressed', String(mode === 'light'));
    DOM.baseSat.classList.toggle('active', mode === 'sat');
    DOM.baseSat.setAttribute('aria-pressed', String(mode === 'sat'));
  }

  const circlesLayer = L.layerGroup().addTo(map);
  const clusterLayer = L.markerClusterGroup({
    spiderfyOnMaxZoom: true,
    disableClusteringAtZoom: 15,
    maxClusterRadius: 45,
    iconCreateFunction: (cluster) =>
      L.divIcon({
        html: `<div class="cluster">${cluster.getChildCount()}</div>`,
        className: '',
        iconSize: [40, 40]
      })
  }).addTo(map);
  const userLocationLayer = L.layerGroup().addTo(map);
  const emptyMunLayer = L.layerGroup().addTo(map);

  const PIN_ICON_CACHE = new Map();
  function createPinIcon(tipo) {
    const shortId = TYPE_MAP.get(tipo)?.shortId || 'CJ';
    if (!PIN_ICON_CACHE.has(shortId)) {
      PIN_ICON_CACHE.set(
        shortId,
        L.divIcon({
          html: `<div class="pin type-${escHtml(shortId)}"></div>`,
          className: '',
          iconSize: [30, 36],
          iconAnchor: [12, 30]
        })
      );
    }
    return PIN_ICON_CACHE.get(shortId);
  }

  // ===== Indexación de datos (con respeto estricto al perfil activo) =====
  function hydrateStore(rawData) {
    STORE.metadata = rawData.metadata || {};
    STORE.catalogoMunicipios = [];
    STORE.catalogoByCode.clear();
    STORE.munRef.clear();
    STORE.munActive.clear();
    STORE.sedesByCode.clear();
    STORE.sedeById.clear();

    const rawMuns = Array.isArray(rawData.municipios) ? rawData.municipios : [];
    const rawSedes = Array.isArray(rawData.sedes) ? rawData.sedes : [];
    const rawCatalogo = Array.isArray(rawData.catalogo_municipios) ? rawData.catalogo_municipios : [];

    const normalizedMuns = rawMuns.map((m) => {
      const code = String(m.codigo_divipola ?? '').trim();
      const item = {
        ...m,
        codigo_divipola: code,
        latitud_centro: Number(m.latitud_centro),
        longitud_centro: Number(m.longitud_centro),
        _d: normDep(m.departamento),
        _mn: norm(m.municipio),
        _s: norm(`${m.municipio} ${m.departamento} ${code}`)
      };
      STORE.munRef.set(code, item);
      return item;
    });

    STORE.municipios = CONFIG.allowCE ? normalizedMuns : [];
    STORE.municipios.forEach((m) => STORE.munActive.set(m.codigo_divipola, m));
    STORE.maxConciliadores = STORE.municipios.reduce(
      (max, m) => Math.max(max, Number(m.total_conciliadores) || 0),
      1
    );

    STORE.sedes = rawSedes
      .filter((s) => CONFIG.allowedSet.has(s.tipo_presencia))
      .map((s) => {
        const item = normalizePrecision({ ...s });
        item.codigo_divipola = String(item.codigo_divipola ?? '').trim();
        item._d = normDep(item.departamento);
        item._s = norm(
          `${item.departamento} ${item.municipio} ${item.codigo_divipola} ${item.tipo_presencia} ` +
          `${item.nombre_sede} ${item.direccion} ${item.telefono || ''} ${item.correo_institucional || ''} ` +
          `${item.id_sede}`
        );
        return item;
      });

    STORE.sedes.forEach((s) => {
      STORE.sedeById.set(s.id_sede, s);
      if (!STORE.sedesByCode.has(s.codigo_divipola)) {
        STORE.sedesByCode.set(s.codigo_divipola, []);
      }
      STORE.sedesByCode.get(s.codigo_divipola).push(s);
    });

    // Catálogo de municipios: usa data.catalogo_municipios si existe; si no, respaldo con municipios y sedes
    if (rawCatalogo.length > 0) {
      rawCatalogo.forEach((m) => {
        const code = String(m.codigo_divipola ?? '').trim();
        if (!code || STORE.catalogoByCode.has(code)) return;
        const item = {
          ...m,
          codigo_divipola: code,
          municipio: String(m.municipio ?? '').trim(),
          departamento: String(m.departamento ?? '').trim(),
          latitud_centro: Number(m.latitud_centro),
          longitud_centro: Number(m.longitud_centro),
          _d: normDep(m.departamento),
          _mn: norm(m.municipio),
          _s: norm(`${m.municipio} ${m.departamento} ${code}`)
        };
        STORE.catalogoByCode.set(code, item);
        if (!STORE.munRef.has(code)) {
          STORE.munRef.set(code, item);
        }
      });
    } else {
      normalizedMuns.forEach((m) => {
        if (!m.codigo_divipola || STORE.catalogoByCode.has(m.codigo_divipola)) return;
        STORE.catalogoByCode.set(m.codigo_divipola, m);
      });
      STORE.sedes.forEach((s) => {
        if (!s.codigo_divipola || STORE.catalogoByCode.has(s.codigo_divipola)) return;
        const fallbackMun = {
          codigo_divipola: s.codigo_divipola,
          municipio: String(s.municipio ?? '').trim(),
          departamento: String(s.departamento ?? '').trim(),
          latitud_centro: Number(s.latitud),
          longitud_centro: Number(s.longitud),
          caracterizacion: '',
          region: '',
          subregion: s.subregion || '',
          _d: s._d,
          _mn: norm(s.municipio),
          _s: norm(`${s.municipio} ${s.departamento} ${s.codigo_divipola}`)
        };
        STORE.catalogoByCode.set(s.codigo_divipola, fallbackMun);
        if (!STORE.munRef.has(s.codigo_divipola)) {
          STORE.munRef.set(s.codigo_divipola, fallbackMun);
        }
      });
    }

    STORE.catalogoMunicipios = [...STORE.catalogoByCode.values()].sort((a, b) =>
      a.municipio.localeCompare(b.municipio, 'es')
    );

    // Poblar selector de departamentos con el catálogo disponible
    const deps = [
      ...new Set([
        ...STORE.catalogoMunicipios.map((m) => m._d),
        ...STORE.municipios.map((m) => m._d),
        ...STORE.sedes.map((s) => s._d)
      ])
    ].filter(Boolean).sort((a, b) => a.localeCompare(b, 'es'));

    DOM.dep.innerHTML = '<option value="">Todos los departamentos</option>';
    deps.forEach((d) => DOM.dep.add(new Option(d, d)));

    // Metadatos de actualización (solo mostrar campos presentes en el JSON)
    const metaLines = [];
    if (STORE.metadata.fecha_corte) {
      metaLines.push(`Fecha de corte: <b>${escHtml(STORE.metadata.fecha_corte)}</b>`);
    }
    if (STORE.metadata.version) {
      metaLines.push(`Versión: ${escHtml(STORE.metadata.version)}`);
    }
    if (STORE.metadata.fuente) {
      metaLines.push(`Fuente: ${escHtml(STORE.metadata.fuente)}`);
    }
    DOM.meta.innerHTML = metaLines.join('<br>');
  }

  // ===== Consultas territoriales según filtros activos =====
  function getActiveTerritoryAnchor(code) {
    if (!code) return null;
    return (
      STORE.munActive.get(code) ||
      STORE.catalogoByCode.get(code) ||
      STORE.sedesByCode.get(code)?.[0] ||
      STORE.munRef.get(code) ||
      null
    );
  }

  function getTerritoryData() {
    const anchor = getActiveTerritoryAnchor(STATE.code);
    const tKey = anchor ? territoryKey(anchor) : '';
    const municipios = STORE.municipios.filter((m) =>
      anchor ? territoryKey(m) === tKey : (!STATE.dep || m._d === STATE.dep)
    );
    const sedes = STORE.sedes.filter((s) =>
      anchor ? territoryKey(s) === tKey : (!STATE.dep || s._d === STATE.dep)
    );
    return { municipios, sedes, anchor };
  }

  function getVisibleSedes(terr) {
    return terr.sedes.filter((s) => STATE.on.has(s.tipo_presencia));
  }

  // ===== Renderizado del mapa, KPIs y tabla =====
  function renderPopup(sede) {
    const typeInfo = TYPE_MAP.get(sede.tipo_presencia);
    const parts = [
      `<div class="popupCard">`,
      `<h4>${escHtml(sede.nombre_sede)}</h4>`,
      `<span class="popupType">${escHtml(typeInfo ? typeInfo.label : sede.tipo_presencia)}</span>`,
      `<p class="popupMeta">${escHtml(formatTerritoryName(sede.municipio, sede.departamento))}${sede.direccion ? `<br>${escHtml(sede.direccion)}` : ''}</p>`,
      renderPrecisionHtml(sede),
      `</div>`
    ];
    return parts.join('');
  }

  function render() {
    const terr = getTerritoryData();
    circlesLayer.clearLayers();
    clusterLayer.clearLayers();
    emptyMunLayer.clearLayers();
    STORE.markersById.clear();

    // Capa de Conciliadores en equidad (solo si CE está permitido y marcado)
    if (CONFIG.allowCE && STATE.on.has('CE')) {
      const ceColor = TYPE_MAP.get('CE').color;
      terr.municipios.forEach((m) => {
        if (!isValidCoord(m.latitud_centro, m.longitud_centro)) return;
        const radius = 5 + Math.sqrt((m.total_conciliadores || 0) / STORE.maxConciliadores) * 19;
        L.circleMarker([m.latitud_centro, m.longitud_centro], {
          radius,
          color: '#ffffff',
          weight: 2,
          fillColor: ceColor,
          fillOpacity: 0.68
        })
          .bindTooltip(`<b>${escHtml(m.municipio)}</b><br>${fmtNum(m.total_conciliadores)} conciliadores`)
          .on('click', () => selectMunicipio(m.codigo_divipola, true))
          .addTo(circlesLayer);
      });
    }

    // Capa de sedes (solo tipos permitidos por perfil y marcados)
    const visibleSedes = getVisibleSedes(terr);
    const markers = [];
    visibleSedes.forEach((s) => {
      if (!isValidCoord(s.latitud, s.longitud)) return;
      const marker = L.marker([s.latitud, s.longitud], {
        icon: createPinIcon(s.tipo_presencia),
        title: s.nombre_sede
      })
        .bindPopup(() => renderPopup(s))
        .on('click', () => openSiteDetail(s, true));
      STORE.markersById.set(s.id_sede, marker);
      markers.push(marker);
    });
    if (markers.length) {
      clusterLayer.addLayers(markers);
    }

    // Referencia visual discreta cuando un municipio seleccionado tiene 0 presencias activas
    const activeConcVisible = CONFIG.allowCE && STATE.on.has('CE')
      ? terr.municipios.reduce((acc, m) => acc + (Number(m.total_conciliadores) || 0), 0)
      : 0;
    if (STATE.code && visibleSedes.length === 0 && activeConcVisible === 0 && terr.anchor) {
      const refLat = Number(terr.anchor.latitud_centro ?? terr.anchor.latitud);
      const refLng = Number(terr.anchor.longitud_centro ?? terr.anchor.longitud);
      if (isValidCoord(refLat, refLng)) {
        L.circleMarker([refLat, refLng], {
          radius: 9,
          color: '#9a6700',
          weight: 2.5,
          dashArray: '4 3',
          fillColor: '#f6d58e',
          fillOpacity: 0.45
        })
          .bindTooltip(
            `<b>${escHtml(terr.anchor.municipio)}</b><br>Sin presencias activas en el filtro actual`,
            { direction: 'top' }
          )
          .addTo(emptyMunLayer);
      }
    }

    // Actualizar KPIs laterales (solo los existentes en el perfil)
    const countByType = (typeKey) => terr.sedes.filter((s) => s.tipo_presencia === typeKey).length;
    const setText = (id, val) => {
      const el = $(id);
      if (el) el.textContent = fmtNum(val);
    };

    if (CONFIG.allowCE) {
      const totalConc = terr.municipios.reduce((acc, m) => acc + (m.total_conciliadores || 0), 0);
      setText('kConc', totalConc);
      setText('kMun', terr.municipios.length);
      setText('c_CE', terr.municipios.length);
    }

    if (CONFIG.allowedSedeTypes.length > 0) {
      setText('kTotal', terr.sedes.length);
      if (CONFIG.allowedSedeTypes.length === 1 && !CONFIG.allowCE) {
        const uniqueMuns = new Set(terr.sedes.map((s) => s.codigo_divipola)).size;
        setText('kMunPres', uniqueMuns);
      }
      CONFIG.allowedSedeTypes.forEach((t) => {
        const n = countByType(t.key);
        setText(`k_${t.shortId}`, n);
        setText(`c_${t.shortId}`, n);
      });
    }

    const scopeLabel = terr.anchor
      ? formatTerritoryName(terr.anchor.municipio, terr.anchor.departamento)
      : (STATE.dep || 'Colombia');
    DOM.scopeSide.textContent = scopeLabel;
    DOM.scopeMap.textContent = scopeLabel;

    renderTable();
  }

  // ===== Enfoque automático corregido (siempre enfoca departamento/municipio/sede) =====
  function fitCurrentScope() {
    const terr = getTerritoryData();
    const visibleSedes = getVisibleSedes(terr);
    const sedePts = visibleSedes
      .filter((s) => isValidCoord(s.latitud, s.longitud))
      .map((s) => [s.latitud, s.longitud]);
    const munPts = (CONFIG.allowCE && STATE.on.has('CE') ? terr.municipios : [])
      .filter((m) => isValidCoord(m.latitud_centro, m.longitud_centro))
      .map((m) => [m.latitud_centro, m.longitud_centro]);

    let pts = [...sedePts, ...munPts];
    let isCentroidFallback = false;

    // Si hay un municipio seleccionado pero las capas marcadas no aportan puntos, usar su centro de referencia
    if (!pts.length && terr.anchor) {
      const refLat = Number(terr.anchor.latitud_centro ?? terr.anchor.latitud);
      const refLng = Number(terr.anchor.longitud_centro ?? terr.anchor.longitud);
      if (isValidCoord(refLat, refLng)) {
        pts = [[refLat, refLng]];
        isCentroidFallback = true;
      }
    }

    // Si hay un departamento seleccionado sin presencias visibles, enfocar sus municipios del catálogo
    if (!pts.length && STATE.dep) {
      pts = STORE.catalogoMunicipios
        .filter((m) => m._d === STATE.dep && isValidCoord(m.latitud_centro, m.longitud_centro))
        .map((m) => [m.latitud_centro, m.longitud_centro]);
    }

    if (!pts.length) {
      map.fitBounds(COLOMBIA_BOUNDS, { ...COLOMBIA_FIT_OPTIONS, animate: true });
      return;
    }

    // Caso 1: Selección de municipio específico
    if (STATE.code) {
      if (pts.length === 1) {
        map.flyTo(pts[0], isCentroidFallback ? 13 : 14, { duration: 0.75 });
        return;
      }
      const lats = pts.map((p) => p[0]);
      const lngs = pts.map((p) => p[1]);
      const minLat = Math.min(...lats);
      const maxLat = Math.max(...lats);
      const minLng = Math.min(...lngs);
      const maxLng = Math.max(...lngs);
      const span = Math.max(maxLat - minLat, maxLng - minLng);

      // Municipios con una sola sede (como Puerto Carreño) o puntos muy próximos (< ~2.5 km)
      if (span < 0.025 || sedePts.length === 1) {
        const focusPt = sedePts.length === 1
          ? sedePts[0]
          : [(minLat + maxLat) / 2, (minLng + maxLng) / 2];
        map.flyTo(focusPt, 14, { duration: 0.75 });
        return;
      }

      map.fitBounds([[minLat, minLng], [maxLat, maxLng]], {
        padding: [48, 48],
        maxZoom: 14,
        animate: true
      });
      return;
    }

    // Caso 2: Selección de departamento
    if (STATE.dep) {
      if (pts.length === 1) {
        map.flyTo(pts[0], 12, { duration: 0.75 });
      } else {
        map.fitBounds(pts, { padding: [42, 42], maxZoom: 11, animate: true });
      }
      return;
    }

    // Caso 3: Nacional (Colombia)
    map.fitBounds(COLOMBIA_BOUNDS, { ...COLOMBIA_FIT_OPTIONS, animate: true });
  }

  // ===== Tarjeta de sede y Panel de detalle territorial (#detail) =====
  function renderSiteCard(sede) {
    const typeInfo = TYPE_MAP.get(sede.tipo_presencia);
    const typeShortId = typeInfo ? typeInfo.shortId : 'CJ';
    const typeLabel = typeInfo ? typeInfo.label : sede.tipo_presencia;

    const contactRows = [];
    if (sede.direccion) {
      contactRows.push(
        `<li class="contactRow"><span class="contactIcon" aria-hidden="true">📍</span><span>${escHtml(sede.direccion)}</span></li>`
      );
    }
    if (sede.telefono) {
      contactRows.push(
        `<li class="contactRow"><span class="contactIcon" aria-hidden="true">📞</span><span>${formatPhoneLinks(sede.telefono)}</span></li>`
      );
    }
    if (sede.correo_institucional) {
      const emailHtml = formatEmailLinks(sede.correo_institucional);
      if (emailHtml) {
        contactRows.push(
          `<li class="contactRow"><span class="contactIcon" aria-hidden="true">✉</span><span>${emailHtml}</span></li>`
        );
      }
    }
    if (sede.sitio_web) {
      const href = normalizeUrl(sede.sitio_web);
      if (href) {
        contactRows.push(
          `<li class="contactRow"><span class="contactIcon" aria-hidden="true">🌐</span><a href="${escHtml(href)}" target="_blank" rel="noopener noreferrer">${escHtml(sede.sitio_web)}</a></li>`
        );
      }
    }

    const scheduleHtml = sede.horario ? formatScheduleHtml(sede.horario) : '';

    // Acciones gratuitas (URLs de Google Maps sin API key + portapapeles/compartir)
    const actions = [];
    if (isValidCoord(sede.latitud, sede.longitud)) {
      const dirUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${sede.latitud},${sede.longitud}`)}`;
      actions.push(
        `<a class="actionBtn primaryAction" href="${dirUrl}" target="_blank" rel="noopener noreferrer">Cómo llegar</a>`
      );
    }
    const mapsQueryParts = [
      sede.nombre_sede,
      sede.direccion,
      sede.municipio,
      sede.departamento,
      'Colombia'
    ]
      .map((part) => String(part || '').trim())
      .filter(Boolean);
    const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapsQueryParts.join(', '))}`;
    actions.push(
      `<a class="actionBtn" href="${mapsUrl}" target="_blank" rel="noopener noreferrer">Ver en Google Maps</a>`
    );
    if (sede.direccion) {
      actions.push(
        `<button type="button" class="actionBtn" data-copy-address="${escHtml(sede.direccion)}">Copiar dirección</button>`
      );
    }
    actions.push(
      `<button type="button" class="actionBtn" data-share-sede="${escHtml(sede.id_sede)}">Compartir</button>`
    );

    return `
      <article class="site type-${escHtml(typeShortId)}">
        <div class="siteHeader">
          <h3 class="siteName">${escHtml(sede.nombre_sede)}</h3>
          <span class="siteTypeTag">
            <i class="dot type-${escHtml(typeShortId)}"></i>
            ${escHtml(typeLabel)}
          </span>
        </div>
        ${contactRows.length ? `<ul class="contactList">${contactRows.join('')}</ul>` : ''}
        ${scheduleHtml}
        <div class="siteActions">${actions.join('')}</div>
        <div class="precisionWrap">${renderPrecisionHtml(sede)}</div>
      </article>
    `;
  }

  function findNearestActiveMunicipios(target, limit = 3) {
    if (!target) return [];
    const targetLat = Number(target.latitud_centro ?? target.latitud);
    const targetLng = Number(target.longitud_centro ?? target.longitud);
    if (!isValidCoord(targetLat, targetLng)) return [];

    const targetCode = String(target.codigo_divipola ?? '').trim();
    const targetTKey = territoryKey(target);
    const activeByCode = new Map();

    if (CONFIG.allowCE && STATE.on.has('CE')) {
      STORE.municipios.forEach((m) => {
        const conc = Number(m.total_conciliadores) || 0;
        if (conc <= 0) return;
        const code = m.codigo_divipola;
        activeByCode.set(code, {
          codigo_divipola: code,
          municipio: m.municipio,
          departamento: m.departamento,
          lat: Number(m.latitud_centro),
          lng: Number(m.longitud_centro),
          sedesCount: 0,
          conciliadores: conc
        });
      });
    }

    STORE.sedes.forEach((s) => {
      if (!STATE.on.has(s.tipo_presencia)) return;
      const code = s.codigo_divipola;
      let entry = activeByCode.get(code);
      if (!entry) {
        const cat = STORE.catalogoByCode.get(code) || STORE.munRef.get(code);
        const catLat = Number(cat?.latitud_centro);
        const catLng = Number(cat?.longitud_centro);
        const hasCatCoord = isValidCoord(catLat, catLng);
        entry = {
          codigo_divipola: code,
          municipio: cat?.municipio || s.municipio,
          departamento: cat?.departamento || s.departamento,
          lat: hasCatCoord ? catLat : Number(s.latitud),
          lng: hasCatCoord ? catLng : Number(s.longitud),
          sedesCount: 0,
          conciliadores: 0
        };
        activeByCode.set(code, entry);
      }
      entry.sedesCount += 1;
    });

    const results = [];
    activeByCode.forEach((item) => {
      if (item.codigo_divipola === targetCode) return;
      if (targetTKey && territoryKey(item) === targetTKey) return;
      if (!isValidCoord(item.lat, item.lng)) return;
      if (item.sedesCount <= 0 && item.conciliadores <= 0) return;
      results.push({
        ...item,
        distKm: haversineKm(targetLat, targetLng, item.lat, item.lng)
      });
    });

    results.sort((a, b) => a.distKm - b.distKm);
    return results.slice(0, limit);
  }

  function formatPresenceSummary(item) {
    const parts = [];
    if (item.sedesCount > 0) {
      parts.push(`${fmtNum(item.sedesCount)} ${item.sedesCount === 1 ? 'sede' : 'sedes'}`);
    }
    if (item.conciliadores > 0) {
      parts.push(`${fmtNum(item.conciliadores)} ${item.conciliadores === 1 ? 'conciliador' : 'conciliadores'}`);
    }
    return parts.join(' · ');
  }

  function showMunicipioDetail(code) {
    STATE.selectedSedeId = '';
    const ref = getActiveTerritoryAnchor(code);
    const tKey = ref ? territoryKey(ref) : '';
    const mun =
      STORE.munActive.get(code) ||
      (tKey ? STORE.municipios.find((m) => territoryKey(m) === tKey) : null) ||
      null;
    const sedesMun = ref
      ? STORE.sedes.filter((s) => territoryKey(s) === tKey)
      : [];
    const visibleSedesMun = sedesMun.filter((s) => STATE.on.has(s.tipo_presencia));
    const activeConc = CONFIG.allowCE && STATE.on.has('CE')
      ? (Number(mun?.total_conciliadores) || 0)
      : 0;

    DOM.detailEyebrow.textContent = 'Detalle territorial';
    DOM.detailTitle.textContent = ref ? formatTerritoryName(ref.municipio, ref.departamento) : code;
    DOM.detailDivipola.textContent = `DIVIPOLA ${code}`;

    // Chips territoriales adicionales si están disponibles
    const munMeta = STORE.munRef.get(code) || STORE.catalogoByCode.get(code);
    const metaChips = [];
    if (munMeta?.region) metaChips.push(`Región: ${munMeta.region}`);
    if (munMeta?.subregion) metaChips.push(`Subregión: ${munMeta.subregion}`);
    if (munMeta?.caracterizacion) metaChips.push(munMeta.caracterizacion);
    const metaChipsHtml = metaChips.length
      ? `<div class="detailTerrMeta">${metaChips.map((c) => `<span class="metaChip">${escHtml(c)}</span>`).join('')}</div>`
      : '';

    // Caso sin presencias activas en el perfil/filtros actuales: tarjeta de orientación + 3 municipios más cercanos
    if (visibleSedesMun.length === 0 && activeConc === 0) {
      const munLabel = ref
        ? (formatTerritoryName(ref.municipio, ref.departamento) || code)
        : code;
      const nearest = findNearestActiveMunicipios(ref, 3);

      let nearestHtml = '';
      if (nearest.length > 0) {
        const itemsHtml = nearest
          .map(
            (item) => `
              <li class="nearestMunItem">
                <div class="nearestMunInfo">
                  <div class="nearestMunHead">
                    <strong class="nearestMunName">${escHtml(item.municipio)}</strong>
                    <span class="nearestMunDist">${escHtml(fmtApproxKm(item.distKm))}</span>
                  </div>
                  <span class="nearestMunSub">${escHtml(item.departamento)} · ${escHtml(formatPresenceSummary(item))}</span>
                </div>
                <button type="button" class="nearestMunBtn" data-view-mun="${escHtml(item.codigo_divipola)}">Consultar</button>
              </li>
            `
          )
          .join('');
        nearestHtml = `
          <div class="nearestMunBlock">
            <h4>Municipios más cercanos con presencia activa</h4>
            <ul class="nearestMunList">${itemsHtml}</ul>
          </div>
        `;
      } else {
        nearestHtml = `
          <p class="orientationEmptyNote">Activa al menos un tipo de presencia territorial en los filtros para consultar los municipios más cercanos.</p>
        `;
      }

      const orientationHtml = `
        <section class="orientationCard" role="status" aria-live="polite">
          <div class="orientationHeader">
            <span class="orientationIcon" aria-hidden="true">ℹ</span>
            <p class="orientationText">En este momento no registramos presencias activas para el filtro seleccionado en <strong>${escHtml(munLabel)}</strong>.</p>
          </div>
          ${nearestHtml}
        </section>
      `;

      DOM.detailBody.innerHTML = `${orientationHtml}${metaChipsHtml}`;
      DOM.detail.scrollTop = 0;
      DOM.detail.classList.add('open');
      syncMobileOverlay();
      return;
    }

    // Grilla KPI en 2 columnas estrictamente según perfil activo
    const primaryKpis = [];
    if (CONFIG.allowedSedeTypes.length > 0) {
      primaryKpis.push({
        value: visibleSedesMun.length,
        label: 'Total sedes',
        typeClass: 'kpi-total-sedes'
      });
    }
    if (CONFIG.allowCE) {
      primaryKpis.push({
        value: activeConc,
        label: 'Conciliadores en equidad',
        typeClass: 'type-CE'
      });
    }

    const typeKpis = CONFIG.allowedSedeTypes.map((t) => ({
      value: visibleSedesMun.filter((s) => s.tipo_presencia === t.key).length,
      label: t.plural,
      typeClass: `type-${t.shortId}`
    }));

    const renderKpiCard = (k) => `
      <div class="detailKpi${k.value > 0 ? ' has-value' : ''} ${escHtml(k.typeClass)}">
        <strong>${fmtNum(k.value)}</strong>
        <span>${escHtml(k.label)}</span>
      </div>
    `;

    const dividerHtml = primaryKpis.length > 0 && typeKpis.length > 0
      ? '<div class="kpiDivider" aria-hidden="true"></div>'
      : '';

    const kpisHtml = `
      <div class="detailKpis">
        ${primaryKpis.map(renderKpiCard).join('')}
        ${dividerHtml}
        ${typeKpis.map(renderKpiCard).join('')}
      </div>
    `;

    let sitesSectionHtml = '';
    if (CONFIG.allowedSedeTypes.length > 0) {
      sitesSectionHtml = `
        <h3 class="detailSectionTitle">
          <span>Sedes asociadas</span>
          <span>${fmtNum(visibleSedesMun.length)}</span>
        </h3>
        ${
          visibleSedesMun.length
            ? visibleSedesMun.map((s) => renderSiteCard(s)).join('')
            : '<div class="detailEmpty">No se registran sedes asociadas para los filtros activos en este municipio.</div>'
        }
      `;
    }

    DOM.detailBody.innerHTML = `${kpisHtml}${metaChipsHtml}${sitesSectionHtml}`;
    DOM.detail.scrollTop = 0;
    DOM.detail.classList.add('open');
    syncMobileOverlay();
  }

  function openSiteDetail(sede, shouldZoom = false) {
    STATE.selectedSedeId = sede.id_sede;
    DOM.detailEyebrow.textContent = 'Detalle de sede';
    DOM.detailTitle.textContent = formatTerritoryName(sede.municipio, sede.departamento);
    DOM.detailDivipola.textContent = `DIVIPOLA ${sede.codigo_divipola}`;
    DOM.detailBody.innerHTML = `
      ${renderSiteCard(sede)}
      <button type="button" class="viewMunBtn" data-view-mun="${escHtml(sede.codigo_divipola)}">
        Ver resumen territorial de ${escHtml(sede.municipio)}
      </button>
    `;
    DOM.detail.scrollTop = 0;
    DOM.detail.classList.add('open');
    syncMobileOverlay();

    if (shouldZoom && isValidCoord(sede.latitud, sede.longitud)) {
      const targetZoom = sede.nivel_precision === 'BAJA' ? 13 : 16;
      map.flyTo([sede.latitud, sede.longitud], Math.max(map.getZoom(), targetZoom), {
        duration: 0.7
      });
    }
  }

  function selectMunicipio(code, shouldZoom = true) {
    STATE.code = code;
    const anchor = getActiveTerritoryAnchor(code);
    STATE.dep = anchor ? normDep(anchor.departamento) : '';
    DOM.dep.value = STATE.dep;
    DOM.find.value = anchor?.municipio || code;
    DOM.suggest.classList.remove('open');
    STATE.page = 1;
    render();
    if (shouldZoom) fitCurrentScope();
    showMunicipioDetail(code);
    DOM.side.classList.remove('open');
    syncMobileOverlay();
  }

  // ===== Tabla de resultados (sin columna Precisión, con Teléfono) =====
  function getTableRows() {
    const terr = getTerritoryData();
    const qNorm = norm(STATE.q);

    // En perfiles exclusivos de Conciliadores en Equidad (?perfil=equidad), mostrar los municipios
    if (IS_EQUIDAD_ONLY) {
      if (!STATE.on.has('CE')) return [];
      return terr.municipios
        .filter((m) => !qNorm || m._s.includes(qNorm))
        .map((m) => ({
          isMunicipioRow: true,
          codigo_divipola: m.codigo_divipola,
          departamento: m.departamento,
          municipio: m.municipio,
          tipo_presencia: 'Conciliadores en equidad',
          nombre_sede: `${fmtNum(m.total_conciliadores)} conciliadores`,
          total_conciliadores: m.total_conciliadores,
          direccion: '',
          telefono: '',
          correo_institucional: '',
          horario: '',
          latitud: m.latitud_centro,
          longitud: m.longitud_centro
        }));
    }

    return getVisibleSedes(terr).filter((s) => !qNorm || s._s.includes(qNorm));
  }

  function renderTable() {
    const rows = getTableRows();
    const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    STATE.page = Math.min(Math.max(1, STATE.page), totalPages);
    const slice = rows.slice((STATE.page - 1) * PAGE_SIZE, STATE.page * PAGE_SIZE);

    if (!slice.length) {
      DOM.tbody.innerHTML = '<tr><td colspan="8" class="tableEmpty">No hay registros para los filtros actuales.</td></tr>';
    } else {
      DOM.tbody.innerHTML = slice
        .map((r) => {
          const typeLabel = TYPE_MAP.get(r.tipo_presencia)?.label || r.tipo_presencia;
          const rowAttr = r.isMunicipioRow
            ? `data-row-mun="${escHtml(r.codigo_divipola)}"`
            : `data-row-sede="${escHtml(r.id_sede)}"`;
          const telCell = r.telefono ? formatPhoneLinks(r.telefono) : '—';
          const mailCell = r.correo_institucional
            ? (formatEmailLinks(r.correo_institucional) || '—')
            : '—';
          return `
            <tr class="clickableRow" ${rowAttr}>
              <td>${escHtml(r.departamento)}</td>
              <td>${escHtml(r.municipio)}</td>
              <td>${escHtml(r.codigo_divipola)}</td>
              <td>${escHtml(typeLabel)}</td>
              <td>${escHtml(r.nombre_sede)}</td>
              <td>${r.direccion ? escHtml(r.direccion) : '—'}</td>
              <td>${telCell}</td>
              <td>${mailCell}</td>
            </tr>
          `;
        })
        .join('');
    }

    DOM.count.textContent = `${fmtNum(rows.length)} registros`;
    DOM.page.textContent = `Página ${STATE.page} de ${totalPages}`;
    DOM.prev.disabled = STATE.page <= 1;
    DOM.next.disabled = STATE.page >= totalPages;
  }

  let tableNoticeTimer = null;
  function hideTableNotice() {
    clearTimeout(tableNoticeTimer);
    if (!DOM.tableNotice) return;
    DOM.tableNotice.textContent = '';
    DOM.tableNotice.classList.add('hidden');
  }

  function showTableNotice(message) {
    if (!DOM.tableNotice) return;
    DOM.tableNotice.textContent = message;
    DOM.tableNotice.classList.remove('hidden');
    clearTimeout(tableNoticeTimer);
    tableNoticeTimer = setTimeout(hideTableNotice, 5000);
  }

  async function downloadExcel() {
    hideTableNotice();
    const rows = getTableRows();
    if (!rows.length) {
      showTableNotice('No hay registros filtrados para exportar.');
      return;
    }

    const btn = DOM.excelExport;
    const origText = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Exportando…';

    try {
      const XLSX = await loadSheetJS();

      let headers;
      let matrix;
      let colWidths;

      if (IS_EQUIDAD_ONLY) {
        headers = [
          'Departamento',
          'Municipio',
          'Código DIVIPOLA',
          'Tipo de presencia',
          'Conciliadores',
          'Latitud',
          'Longitud'
        ];
        matrix = [
          headers,
          ...rows.map((r) => [
            sanitizeExcelCell(r.departamento),
            sanitizeExcelCell(r.municipio),
            sanitizeExcelCell(String(r.codigo_divipola ?? '')),
            sanitizeExcelCell(r.tipo_presencia),
            Number(r.total_conciliadores) || 0,
            sanitizeExcelCell(r.latitud),
            sanitizeExcelCell(r.longitud)
          ])
        ];
        colWidths = [
          { wch: 24 }, { wch: 24 }, { wch: 16 }, { wch: 28 }, { wch: 15 }, { wch: 14 }, { wch: 14 }
        ];
      } else {
        headers = [
          'Departamento',
          'Municipio',
          'Código DIVIPOLA',
          'Tipo de presencia',
          'Nombre de la sede',
          'Dirección',
          'Teléfono',
          'Correo institucional',
          'Horario',
          'Latitud',
          'Longitud'
        ];
        matrix = [
          headers,
          ...rows.map((r) => [
            sanitizeExcelCell(r.departamento),
            sanitizeExcelCell(r.municipio),
            sanitizeExcelCell(String(r.codigo_divipola ?? '')),
            sanitizeExcelCell(r.tipo_presencia),
            sanitizeExcelCell(r.nombre_sede),
            sanitizeExcelCell(r.direccion || ''),
            sanitizeExcelCell(r.telefono || ''),
            sanitizeExcelCell(r.correo_institucional || ''),
            sanitizeExcelCell(r.horario || ''),
            sanitizeExcelCell(r.latitud),
            sanitizeExcelCell(r.longitud)
          ])
        ];
        colWidths = [
          { wch: 24 }, { wch: 24 }, { wch: 16 }, { wch: 36 }, { wch: 52 },
          { wch: 46 }, { wch: 24 }, { wch: 38 }, { wch: 46 }, { wch: 14 }, { wch: 14 }
        ];
      }

      const ws = XLSX.utils.aoa_to_sheet(matrix);
      ws['!cols'] = colWidths;
      const lastCol = XLSX.utils.encode_col(headers.length - 1);
      ws['!autofilter'] = { ref: `A1:${lastCol}${Math.max(1, matrix.length)}` };

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Presencia territorial');
      const suffix = CONFIG.perfilSlug !== 'completo' ? `_${CONFIG.perfilSlug}` : '';
      XLSX.writeFile(wb, `Presencia_Territorial_MinJusticia${suffix}.xlsx`, { compression: true });
    } catch (err) {
      console.error('Error al exportar Excel:', err);
      showTableNotice('No fue posible exportar el archivo Excel en este momento. Intente nuevamente.');
    } finally {
      btn.disabled = false;
      btn.textContent = origText;
    }
  }

  function openNearbyPanel() {
    DOM.nearbyPanel.classList.remove('hidden');
    DOM.nearbyPanel.classList.add('open');
  }

  function closeNearbyPanel() {
    DOM.nearbyPanel.classList.remove('open');
    DOM.nearbyPanel.classList.add('hidden');
    userLocationLayer.clearLayers();
    STATE.userPos = null;
  }

  // ===== Funcionalidad "Cerca de mí" (Geolocalización + Haversine local) =====
  function renderNearbyList(lat, lng) {
    const terr = getTerritoryData();
    let candidates = [];

    if (IS_EQUIDAD_ONLY) {
      if (STATE.on.has('CE')) {
        candidates = terr.municipios
          .filter((m) => isValidCoord(m.latitud_centro, m.longitud_centro))
          .map((m) => ({
            kind: 'mun',
            id: m.codigo_divipola,
            name: m.municipio,
            sub: `${m.departamento} · ${fmtNum(m.total_conciliadores)} conciliadores`,
            addr: `DIVIPOLA ${m.codigo_divipola}`,
            typeShortId: 'CE',
            typeLabel: 'Conciliadores en equidad',
            lat: m.latitud_centro,
            lng: m.longitud_centro,
            dist: haversineKm(lat, lng, m.latitud_centro, m.longitud_centro)
          }));
      }
    } else {
      candidates = getVisibleSedes(terr)
        .filter((s) => isValidCoord(s.latitud, s.longitud))
        .map((s) => ({
          kind: 'sede',
          id: s.id_sede,
          sede: s,
          name: s.nombre_sede,
          sub: formatTerritoryName(s.municipio, s.departamento),
          addr: s.direccion || '',
          typeShortId: TYPE_MAP.get(s.tipo_presencia)?.shortId || 'CJ',
          typeLabel: TYPE_MAP.get(s.tipo_presencia)?.label || s.tipo_presencia,
          lat: s.latitud,
          lng: s.longitud,
          dist: haversineKm(lat, lng, s.latitud, s.longitud)
        }));
    }

    candidates.sort((a, b) => a.dist - b.dist);
    const top5 = candidates.slice(0, 5);

    DOM.nearbySubtitle.textContent = IS_EQUIDAD_ONLY
      ? 'Top 5 municipios con conciliadores más cercanos'
      : 'Top 5 sedes según los filtros y perfil activos';

    if (!top5.length) {
      DOM.nearbyBody.innerHTML = '<div class="nearbyMsg">No hay ubicaciones visibles con los filtros actuales.</div>';
    } else {
      DOM.nearbyBody.innerHTML = top5
        .map(
          (item) => `
            <button type="button" class="nearbyItem" data-nearby-kind="${item.kind}" data-nearby-id="${escHtml(item.id)}">
              <div class="nearbyTop">
                <span class="nearbyName">${escHtml(item.name)}</span>
                <span class="nearbyDist">${escHtml(fmtDistance(item.dist))}</span>
              </div>
              <div class="nearbyMeta">
                <i class="dot type-${escHtml(item.typeShortId)}"></i>
                <span>${escHtml(item.typeLabel)} · ${escHtml(item.sub)}</span>
              </div>
              ${item.addr ? `<div class="nearbyAddr">${escHtml(item.addr)}</div>` : ''}
            </button>
          `
        )
        .join('');
    }

    openNearbyPanel();
  }

  function locateNearMe() {
    if (!window.isSecureContext) {
      DOM.nearbySubtitle.textContent = 'Geolocalización';
      DOM.nearbyBody.innerHTML =
        '<div class="nearbyMsg error">La ubicación requiere acceder al Geovisor mediante una conexión segura (HTTPS).</div>';
      openNearbyPanel();
      return;
    }

    if (!navigator.geolocation) {
      DOM.nearbySubtitle.textContent = 'Geolocalización';
      DOM.nearbyBody.innerHTML =
        '<div class="nearbyMsg error">Tu navegador no soporta geolocalización.</div>';
      openNearbyPanel();
      return;
    }

    const btn = DOM.nearMeBtn;
    btn.disabled = true;
    DOM.nearbySubtitle.textContent = 'Obteniendo ubicación…';
    DOM.nearbyBody.innerHTML =
      '<div class="nearbyMsg">Solicitando permiso de ubicación al navegador…</div>';
    openNearbyPanel();

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        btn.disabled = false;
        const latitude = Number(pos?.coords?.latitude);
        const longitude = Number(pos?.coords?.longitude);
        if (!isValidCoord(latitude, longitude)) {
          DOM.nearbySubtitle.textContent = 'Geolocalización';
          DOM.nearbyBody.innerHTML =
            '<div class="nearbyMsg error">No se recibieron coordenadas válidas de tu dispositivo. Intenta nuevamente.</div>';
          return;
        }
        STATE.userPos = [latitude, longitude];
        userLocationLayer.clearLayers();

        L.marker([latitude, longitude], {
          icon: L.divIcon({
            html: '<div class="userPin" aria-label="Tu ubicación"></div>',
            className: '',
            iconSize: [18, 18],
            iconAnchor: [9, 9]
          }),
          zIndexOffset: 1000
        })
          .bindTooltip('Tu ubicación actual', { direction: 'top' })
          .addTo(userLocationLayer);

        map.flyTo([latitude, longitude], 13, { duration: 0.8 });
        renderNearbyList(latitude, longitude);
      },
      (err) => {
        btn.disabled = false;
        let msg = 'No fue posible obtener tu ubicación.';
        if (err.code === err.PERMISSION_DENIED) {
          msg = 'Permiso de ubicación denegado. Habilita la ubicación en tu navegador para ver las sedes cercanas.';
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          msg = 'Ubicación no disponible en este momento.';
        } else if (err.code === err.TIMEOUT) {
          msg = 'Se agotó el tiempo de espera al intentar determinar tu ubicación.';
        }
        DOM.nearbySubtitle.textContent = 'Geolocalización';
        DOM.nearbyBody.innerHTML = `<div class="nearbyMsg error">${escHtml(msg)}</div>`;
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 }
    );
  }

  // ===== Helpers responsive y controles generales =====
  function isMobile() {
    return window.matchMedia('(max-width: 850px)').matches;
  }

  function syncMobileOverlay() {
    if (!isMobile()) {
      DOM.mobileOverlay.classList.remove('open');
      DOM.mobileOverlay.setAttribute('aria-hidden', 'true');
      return;
    }
    const anyOpen =
      DOM.side.classList.contains('open') ||
      DOM.detail.classList.contains('open') ||
      DOM.tablePanel.classList.contains('open');
    DOM.mobileOverlay.classList.toggle('open', anyOpen);
    DOM.mobileOverlay.setAttribute('aria-hidden', String(!anyOpen));
  }

  function closeAllDrawers() {
    DOM.side.classList.remove('open');
    DOM.detail.classList.remove('open');
    DOM.tablePanel.classList.remove('open');
    closeNearbyPanel();
    DOM.suggest.classList.remove('open');
    syncMobileOverlay();
  }

  function syncMasterCheckbox() {
    const master = $('allTypes');
    if (!master) return;
    const boxes = [...DOM.typeChecks.querySelectorAll('.typeCheck')];
    master.checked = boxes.length > 0 && boxes.every((b) => b.checked);
    master.indeterminate = !master.checked && boxes.some((b) => b.checked);
  }

  function resetAll() {
    STATE.dep = '';
    STATE.code = '';
    STATE.q = '';
    STATE.page = 1;
    STATE.selectedSedeId = '';
    STATE.on = new Set(CONFIG.allowedTypes.map((t) => t.key));

    DOM.dep.value = '';
    DOM.find.value = '';
    DOM.tableSearch.value = '';
    DOM.typeChecks.querySelectorAll('.typeCheck').forEach((b) => {
      b.checked = true;
    });
    syncMasterCheckbox();
    DOM.detail.classList.remove('open');
    DOM.tablePanel.classList.remove('open');
    closeNearbyPanel();
    DOM.suggest.classList.remove('open');
    emptyMunLayer.clearLayers();

    render();
    map.fitBounds(COLOMBIA_BOUNDS, { ...COLOMBIA_FIT_OPTIONS, animate: true });
    syncMobileOverlay();
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      Promise.resolve(document.exitFullscreen?.()).catch(() => {});
    } else {
      Promise.resolve(document.documentElement.requestFullscreen?.()).catch(() => {});
    }
  }

  // ===== Enlace de eventos =====
  function bindEvents() {
    // Filtro de departamento
    DOM.dep.addEventListener('change', (e) => {
      STATE.dep = e.target.value;
      STATE.code = '';
      STATE.page = 1;
      DOM.find.value = '';
      DOM.suggest.classList.remove('open');
      DOM.detail.classList.remove('open');
      closeNearbyPanel();
      render();
      fitCurrentScope();
    });

    DOM.clearDep.addEventListener('click', () => {
      STATE.dep = '';
      STATE.code = '';
      STATE.page = 1;
      DOM.dep.value = '';
      DOM.find.value = '';
      DOM.detail.classList.remove('open');
      closeNearbyPanel();
      render();
      map.fitBounds(COLOMBIA_BOUNDS, { ...COLOMBIA_FIT_OPTIONS, animate: true });
    });

    // Buscador predictivo de municipios (alimentado por catalogo_municipios con respaldo)
    const handleFindInput = debounce((value) => {
      const q = norm(value);
      if (!q) {
        DOM.suggest.classList.remove('open');
        return;
      }

      const matches = STORE.catalogoMunicipios
        .filter((item) => (!STATE.dep || item._d === STATE.dep) && item._s.includes(q))
        .sort((a, b) => {
          const aStarts = a._mn.startsWith(q) ? 0 : 1;
          const bStarts = b._mn.startsWith(q) ? 0 : 1;
          if (aStarts !== bStarts) return aStarts - bStarts;
          return a.municipio.localeCompare(b.municipio, 'es');
        })
        .slice(0, 12);

      DOM.suggest.innerHTML = matches.length
        ? matches
            .map(
              (m) =>
                `<button type="button" role="option" data-c="${escHtml(m.codigo_divipola)}">` +
                `${escHtml(m.municipio)}<small>${escHtml(m.departamento)} · ${escHtml(m.codigo_divipola)}</small>` +
                `</button>`
            )
            .join('')
        : '<div class="suggestEmpty">No se encontraron municipios para esta búsqueda.</div>';

      DOM.suggest.classList.add('open');
    }, 120);

    DOM.find.addEventListener('input', (e) => {
      handleFindInput(e.target.value);
    });

    DOM.suggest.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-c]');
      if (!btn) return;
      DOM.suggest.classList.remove('open');
      closeNearbyPanel();
      selectMunicipio(btn.dataset.c, true);
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.search')) {
        DOM.suggest.classList.remove('open');
      }
    });

    DOM.clear.addEventListener('click', () => {
      STATE.code = '';
      STATE.page = 1;
      DOM.find.value = '';
      DOM.detail.classList.remove('open');
      closeNearbyPanel();
      render();
      fitCurrentScope();
    });

    // Checkboxes de tipo de presencia (delegado)
    DOM.typeChecks.addEventListener('change', (e) => {
      const target = e.target;
      if (target.id === 'allTypes') {
        DOM.typeChecks.querySelectorAll('.typeCheck').forEach((box) => {
          box.checked = target.checked;
          if (target.checked) STATE.on.add(box.value);
          else STATE.on.delete(box.value);
        });
      } else if (target.classList.contains('typeCheck')) {
        if (target.checked) STATE.on.add(target.value);
        else STATE.on.delete(target.value);
      }
      syncMasterCheckbox();
      STATE.page = 1;
      render();
      if (STATE.code && DOM.detail.classList.contains('open') && !STATE.selectedSedeId) {
        showMunicipioDetail(STATE.code);
      }
      if (STATE.userPos && DOM.nearbyPanel.classList.contains('open')) {
        renderNearbyList(STATE.userPos[0], STATE.userPos[1]);
      }
    });

    // Acciones delegadas dentro del panel de detalle (Copiar dirección, Compartir, Ver municipio)
    DOM.detailBody.addEventListener('click', async (e) => {
      const copyBtn = e.target.closest('[data-copy-address]');
      if (copyBtn) {
        try {
          await copyToClipboard(copyBtn.dataset.copyAddress);
          flashButton(copyBtn, '✓ Copiada');
        } catch (err) {
          console.error(err);
        }
        return;
      }

      const shareBtn = e.target.closest('[data-share-sede]');
      if (shareBtn) {
        const sedeId = shareBtn.dataset.shareSede;
        const sede = STORE.sedeById.get(sedeId);
        const shareUrl = buildShareUrl(sedeId);
        const territory = sede ? formatTerritoryName(sede.municipio, sede.departamento) : '';
        const shareTitle = sede ? sede.nombre_sede : document.title;
        const shareText = sede
          ? `${sede.nombre_sede} — ${territory}`
          : document.title;

        if (typeof navigator.share === 'function') {
          try {
            await navigator.share({
              title: shareTitle,
              text: shareText,
              url: shareUrl
            });
            return;
          } catch (err) {
            if (err && err.name === 'AbortError') return;
          }
        }

        try {
          await copyToClipboard(shareUrl);
          flashButton(shareBtn, '✓ Enlace copiado');
        } catch (err) {
          console.error(err);
        }
        return;
      }

      const munBtn = e.target.closest('[data-view-mun]');
      if (munBtn) {
        selectMunicipio(munBtn.dataset.viewMun, true);
      }
    });

    // Selector de mapa base gratuito
    DOM.baseLight.addEventListener('click', () => setBasemap('light'));
    DOM.baseSat.addEventListener('click', () => setBasemap('sat'));

    // Cerca de mí
    DOM.nearMeBtn.addEventListener('click', locateNearMe);
    DOM.closeNearby.addEventListener('click', closeNearbyPanel);

    DOM.nearbyBody.addEventListener('click', (e) => {
      const item = e.target.closest('[data-nearby-id]');
      if (!item) return;
      const { nearbyKind, nearbyId } = item.dataset;
      if (nearbyKind === 'mun') {
        selectMunicipio(nearbyId, true);
      } else {
        const sede = STORE.sedeById.get(nearbyId);
        if (sede) {
          openSiteDetail(sede, true);
          const marker = STORE.markersById.get(sede.id_sede);
          if (marker) {
            clusterLayer.zoomToShowLayer(marker, () => marker.openPopup());
          }
        }
      }
      if (isMobile()) closeNearbyPanel();
    });

    // Controles de cabecera y modo embed
    DOM.reset.addEventListener('click', resetAll);
    DOM.full.addEventListener('click', toggleFullscreen);
    DOM.embedReset.addEventListener('click', resetAll);
    DOM.embedFull.addEventListener('click', toggleFullscreen);

    const openSideMenu = () => {
      if (isMobile()) {
        DOM.detail.classList.remove('open');
        DOM.tablePanel.classList.remove('open');
      }
      DOM.side.classList.add('open');
      syncMobileOverlay();
    };
    DOM.menu.addEventListener('click', openSideMenu);
    DOM.embedMenu.addEventListener('click', openSideMenu);
    DOM.closeSide.addEventListener('click', () => {
      DOM.side.classList.remove('open');
      syncMobileOverlay();
    });

    DOM.closeDetail.addEventListener('click', () => {
      DOM.detail.classList.remove('open');
      syncMobileOverlay();
    });

    DOM.tableBtn.addEventListener('click', () => {
      if (isMobile()) {
        DOM.side.classList.remove('open');
        DOM.detail.classList.remove('open');
      }
      DOM.tablePanel.classList.add('open');
      syncMobileOverlay();
    });

    DOM.closeTable.addEventListener('click', () => {
      hideTableNotice();
      DOM.tablePanel.classList.remove('open');
      syncMobileOverlay();
    });

    // Tabla: búsqueda, paginación, clic en fila y exportación Excel bajo demanda
    const handleTableSearch = debounce((value) => {
      STATE.q = value;
      STATE.page = 1;
      renderTable();
    }, 150);

    DOM.tableSearch.addEventListener('input', (e) => {
      handleTableSearch(e.target.value);
    });

    DOM.prev.addEventListener('click', () => {
      STATE.page -= 1;
      renderTable();
    });

    DOM.next.addEventListener('click', () => {
      STATE.page += 1;
      renderTable();
    });

    DOM.tbody.addEventListener('click', (e) => {
      if (e.target.closest('a')) return;
      const tr = e.target.closest('tr');
      if (!tr) return;
      if (tr.dataset.rowSede) {
        const sede = STORE.sedeById.get(tr.dataset.rowSede);
        if (sede) {
          DOM.tablePanel.classList.remove('open');
          openSiteDetail(sede, true);
        }
      } else if (tr.dataset.rowMun) {
        DOM.tablePanel.classList.remove('open');
        selectMunicipio(tr.dataset.rowMun, true);
      }
    });

    DOM.excelExport.addEventListener('click', downloadExcel);
    DOM.retryLoad.addEventListener('click', loadDataAndStart);

    // Overlay móvil, redimensionamiento y tecla Escape
    DOM.mobileOverlay.addEventListener('click', closeAllDrawers);
    const handleResize = debounce(() => {
      syncMobileOverlay();
      map.invalidateSize();
    }, 100);
    window.addEventListener('resize', handleResize);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAllDrawers();
    });
  }

  // ===== Enlaces profundos (?sede=... / ?divipola=...) =====
  function applyInitialDeepLink() {
    if (CONFIG.initialSede) {
      const sede = STORE.sedeById.get(CONFIG.initialSede);
      if (sede) {
        STATE.dep = normDep(sede.departamento);
        STATE.code = sede.codigo_divipola;
        DOM.dep.value = STATE.dep;
        DOM.find.value = sede.municipio;
        render();
        openSiteDetail(sede, true);
        const marker = STORE.markersById.get(sede.id_sede);
        if (marker) {
          map.once('moveend', () => clusterLayer.zoomToShowLayer(marker, () => marker.openPopup()));
        }
        return true;
      }
    }

    if (CONFIG.initialDivipola) {
      const existsInCatalog =
        STORE.catalogoByCode.has(CONFIG.initialDivipola) ||
        STORE.munActive.has(CONFIG.initialDivipola) ||
        STORE.sedesByCode.has(CONFIG.initialDivipola);
      if (existsInCatalog) {
        selectMunicipio(CONFIG.initialDivipola, true);
        return true;
      }
    }

    return false;
  }

  // ===== Arranque de la aplicación =====
  let activeLoadController = null;
  let activeLoadSeq = 0;

  async function loadDataAndStart() {
    if (activeLoadController) {
      activeLoadController.abort();
    }
    const seq = ++activeLoadSeq;
    const controller = new AbortController();
    activeLoadController = controller;
    const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    showLoading();
    try {
      const res = await fetch(DATA_URL, {
        cache: 'no-cache',
        signal: controller.signal
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status} al cargar ${DATA_URL}.`);
      }
      const rawData = await res.json();
      if (seq !== activeLoadSeq) return;
      if (!rawData || !Array.isArray(rawData.municipios) || !Array.isArray(rawData.sedes)) {
        throw new Error('La estructura de data/presencia.json no es válida.');
      }

      hydrateStore(rawData);
      render();
      const hasDeepLink = applyInitialDeepLink();
      hideLoading();
      setTimeout(() => {
        map.invalidateSize();
        if (!hasDeepLink && !STATE.dep && !STATE.code && !STATE.selectedSedeId) {
          map.fitBounds(COLOMBIA_BOUNDS, COLOMBIA_FIT_OPTIONS);
        }
      }, 120);
    } catch (err) {
      if (seq !== activeLoadSeq) return;
      if (err && err.name === 'AbortError') {
        console.error(`Error iniciando el Geovisor: tiempo de espera agotado (${FETCH_TIMEOUT_MS} ms).`);
      } else {
        console.error('Error iniciando el Geovisor:', err);
      }
      showLoadError();
    } finally {
      clearTimeout(timeoutId);
      if (activeLoadController === controller) {
        activeLoadController = null;
      }
    }
  }

  applyProfileChrome();
  bindEvents();
  loadDataAndStart();
})();
