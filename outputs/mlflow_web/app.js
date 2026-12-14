/* Visor estático de MLflow.
 * Lee window.MLFLOW_DATA (generado por exportar_mlflow_web.py) y reproduce,
 * en modo solo lectura, las vistas principales de la interfaz de MLflow.
 * Navegación por hash (#/...) para funcionar en GitHub Pages y con file://.
 */
(function () {
  "use strict";

  const D = window.MLFLOW_DATA || { experimentos: [], runs: [], modelos: [] };
  const runsPorId = new Map(D.runs.map((r) => [r.id, r]));
  const modelosPorId = new Map(D.modelos.map((m) => [m.id, m]));
  const hijosDe = new Map();
  D.runs.forEach((r) => {
    if (r.padre) {
      if (!hijosDe.has(r.padre)) hijosDe.set(r.padre, []);
      hijosDe.get(r.padre).push(r);
    }
  });
  const PALETA = ["#2272b4", "#e8590c", "#2f9e44", "#c2255c", "#7048e8", "#0c8599",
    "#f08c00", "#5c940d", "#862e9c", "#1864ab", "#d9480f", "#087f5b"];
  const indiceRun = new Map(D.runs.map((r, i) => [r.id, i]));
  const colorRun = (id) => PALETA[(indiceRun.get(id) || 0) % PALETA.length];

  // Estado de la interfaz que se conserva entre vistas (no va en la URL)
  const estado = {
    sel: new Set(),
    cols: null,
    orden: { col: "inicio", dir: -1 },
    abiertos: new Set(),
    conHijos: false,
    busqMetrica: "",
    panelCols: false,
  };

  /* ---------------- utilidades ---------------- */

  function h(tag, attrs, ...hijos) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v === null || v === undefined || v === false) continue;
        if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
        else if (k === "checked" || k === "selected" || k === "value" || k === "disabled") el[k] = v;
        else el.setAttribute(k, v === true ? "" : v);
      }
    }
    agregar(el, hijos);
    return el;
  }
  function agregar(el, hijos) {
    for (const c of hijos) {
      if (c === null || c === undefined || c === false) continue;
      if (Array.isArray(c)) agregar(el, c);
      else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
  }

  function reemplazar(el, ...hijos) {
    el.replaceChildren();
    agregar(el, hijos);
  }

  function fmtFecha(ms) {
    if (ms === null || ms === undefined) return "-";
    const d = new Date(ms - 3 * 3600 * 1000); // hora de Argentina (UTC-3)
    const p = (n) => String(n).padStart(2, "0");
    return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ` +
      `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
  }
  function fmtDuracion(ini, fin) {
    if (!ini || !fin) return "-";
    const s = (fin - ini) / 1000;
    if (s < 60) return s.toFixed(1) + " s";
    if (s < 3600) return (s / 60).toFixed(1) + " min";
    return (s / 3600).toFixed(1) + " h";
  }
  function fmtNum(v) {
    if (typeof v !== "number") return v === undefined || v === null ? "" : String(v);
    if (Number.isInteger(v)) return String(v);
    const a = Math.abs(v);
    if (a !== 0 && (a < 1e-3 || a >= 1e6)) return v.toExponential(3);
    return String(parseFloat(v.toFixed(4)));
  }
  function fmtBytes(b) {
    if (b < 1024) return b + " B";
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + " KB";
    return (b / 1024 / 1024).toFixed(1) + " MB";
  }
  function aNumero(v) {
    if (typeof v === "number") return v;
    if (typeof v === "string" && v.trim() !== "" && isFinite(Number(v))) return Number(v);
    return null;
  }
  function comparar(a, b) {
    const va = a === undefined || a === null || a === "";
    const vb = b === undefined || b === null || b === "";
    if (va && vb) return 0;
    if (va) return 1; // vacíos al final
    if (vb) return -1;
    const na = aNumero(a), nb = aNumero(b);
    if (na !== null && nb !== null) return na - nb;
    return String(a).localeCompare(String(b), "es", { numeric: true });
  }

  /* ---------------- CSV ---------------- */

  function parsearCSV(texto) {
    const filas = [];
    let fila = [], campo = "", comillas = false;
    for (let i = 0; i < texto.length; i++) {
      const c = texto[i];
      if (comillas) {
        if (c === '"') {
          if (texto[i + 1] === '"') { campo += '"'; i++; } else comillas = false;
        } else campo += c;
      } else if (c === '"') comillas = true;
      else if (c === ",") { fila.push(campo); campo = ""; }
      else if (c === "\n" || c === "\r") {
        if (c === "\r" && texto[i + 1] === "\n") i++;
        fila.push(campo);
        if (!(fila.length === 1 && fila[0] === "")) filas.push(fila); // líneas en blanco
        fila = []; campo = "";
      } else campo += c;
    }
    if (campo !== "" || fila.length) { fila.push(campo); filas.push(fila); }
    return filas;
  }

  /* ---------------- búsqueda (subconjunto de la sintaxis de MLflow) ---------------- */

  function dividirAnd(texto) {
    const partes = [];
    let actual = "", comilla = null;
    for (let i = 0; i < texto.length; i++) {
      const c = texto[i];
      if (comilla) { actual += c; if (c === comilla) comilla = null; continue; }
      if (c === "'" || c === '"' || c === "`") { comilla = c; actual += c; continue; }
      if (/\s/.test(c)) {
        const m = texto.slice(i).match(/^\s+and\s+/i);
        if (m) { partes.push(actual); actual = ""; i += m[0].length - 1; continue; }
      }
      actual += c;
    }
    if (comilla) throw new Error("Hay una comilla sin cerrar.");
    partes.push(actual);
    return partes.filter((p) => p.trim() !== "");
  }

  const RE_COND = /^\s*(metrics?|params?|parameters?|tags?|attributes?|attr|run)\.(`[^`]+`|"[^"]+"|[\w.\-]+)\s*(!=|>=|<=|=|>|<|ilike\b|like\b)\s*(.+?)\s*$/i;
  const ATRIBUTOS = {
    run_name: (r) => r.nombre, name: (r) => r.nombre, status: (r) => r.estado,
    run_id: (r) => r.id, id: (r) => r.id, start_time: (r) => r.inicio, created: (r) => r.inicio,
    end_time: (r) => r.fin, user_id: (r) => r.usuario, user: (r) => r.usuario,
  };

  function parsearCondicion(s) {
    const m = s.match(RE_COND);
    if (!m) throw new Error(`No se entiende la condición "${s.trim()}". Ejemplo válido: metrics.test_roc_auc > 0.88`);
    const tipo = m[1].toLowerCase()[0] === "m" ? "m" : m[1].toLowerCase()[0] === "p" ? "p" :
      m[1].toLowerCase()[0] === "t" ? "t" : "a";
    const clave = m[2].replace(/^[`"]|[`"]$/g, "");
    const op = m[3].toLowerCase();
    let crudo = m[4], valor;
    if (/^'.*'$/.test(crudo) || /^".*"$/.test(crudo)) valor = crudo.slice(1, -1);
    else if (aNumero(crudo) !== null) valor = Number(crudo);
    else if (tipo === "m") throw new Error(`La métrica "${clave}" se compara con un número (valor recibido: ${crudo}).`);
    else valor = crudo;
    if (tipo === "m" && (op === "like" || op === "ilike")) throw new Error("LIKE no se puede usar con métricas.");
    if (tipo === "a" && !ATRIBUTOS[clave]) throw new Error(`Atributo desconocido "${clave}". Disponibles: ${Object.keys(ATRIBUTOS).join(", ")}`);

    const obtener = tipo === "m" ? (r) => r.metricas[clave] : tipo === "p" ? (r) => r.params[clave] :
      tipo === "t" ? (r) => r.tags[clave] : ATRIBUTOS[clave];
    let patron = null;
    if (op === "like" || op === "ilike") {
      const re = String(valor).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".");
      patron = new RegExp("^" + re + "$", op === "ilike" ? "is" : "s");
    }
    return function (r) {
      const v = obtener(r);
      if (v === undefined || v === null) return false;
      if (patron) return patron.test(String(v));
      const nv = aNumero(v), nx = typeof valor === "number" ? valor : null;
      if (nx !== null && nv !== null) {
        return { "=": nv === nx, "!=": nv !== nx, ">": nv > nx, ">=": nv >= nx, "<": nv < nx, "<=": nv <= nx }[op];
      }
      const sv = String(v), sx = String(valor);
      if (op === "=") return sv === sx;
      if (op === "!=") return sv !== sx;
      const c = sv.localeCompare(sx, "es", { numeric: true });
      return { ">": c > 0, ">=": c >= 0, "<": c < 0, "<=": c <= 0 }[op];
    };
  }

  function filtrarRuns(runs, consulta) {
    const texto = (consulta || "").trim();
    if (!texto) return { runs: runs, error: null };
    if (!/[=<>!]|\blike\b|\bilike\b/i.test(texto)) {
      const t = texto.toLowerCase();
      return { runs: runs.filter((r) => (r.nombre || "").toLowerCase().includes(t)), error: null };
    }
    try {
      const conds = dividirAnd(texto).map(parsearCondicion);
      return { runs: runs.filter((r) => conds.every((c) => c(r))), error: null };
    } catch (e) {
      return { runs: runs, error: e.message };
    }
  }

  /* ---------------- navegación ---------------- */

  function rutaActual() {
    const crudo = location.hash.replace(/^#/, "") || "/";
    const i = crudo.indexOf("?");
    const camino = i >= 0 ? crudo.slice(0, i) : crudo;
    const q = new URLSearchParams(i >= 0 ? crudo.slice(i + 1) : "");
    return { partes: camino.split("/").filter(Boolean).map(decodeURIComponent), q: q };
  }
  function enlace(partes, params) {
    let s = "#/" + partes.map(encodeURIComponent).join("/");
    if (params) {
      const p = new URLSearchParams();
      for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== "") p.set(k, v);
      const t = p.toString();
      if (t) s += "?" + t;
    }
    return s;
  }

  let pendientes = [];
  const despues = (fn) => pendientes.push(fn);

  function render() {
    const app = document.getElementById("app");
    document.body.removeAttribute("data-render");
    pendientes = [];
    try {
      const { partes, q } = rutaActual();
      pintarLateral(partes);
      let vista;
      if (partes.length === 0) vista = vistaInicio();
      else if (partes[0] === "experimentos" && partes.length === 2) vista = vistaExperimento(partes[1], q);
      else if (partes[0] === "experimentos" && partes[2] === "runs" && partes[3]) vista = vistaRun(partes[3], q);
      else if (partes[0] === "experimentos" && partes[2] === "comparar") vista = vistaComparar(partes[1], q);
      else if (partes[0] === "modelos" && partes.length === 1) vista = vistaListaModelos();
      else if (partes[0] === "modelos" && partes[1]) vista = vistaModelo(partes[1], q);
      else vista = noEncontrado("La dirección no corresponde a ninguna vista.");
      reemplazar(app, vista);
      pendientes.forEach((fn) => fn());
      document.body.setAttribute("data-render", "ok");
    } catch (e) {
      console.error(e);
      document.body.setAttribute("data-error", String(e && e.message || e));
      reemplazar(app, h("div", { class: "error-filtro" }, "Error al mostrar la vista: " + e.message));
    }
  }

  function noEncontrado(msg) {
    return h("div", { class: "vacio" }, msg, h("br"), h("a", { href: "#/" }, "Volver al inicio"));
  }

  /* ---------------- panel lateral ---------------- */

  function pintarLateral(partes) {
    const nav = document.getElementById("lateral");
    const expActual = partes[0] === "experimentos" ? partes[1] : null;
    const runsEn = (id) => D.runs.filter((r) => r.experimento === id).length;
    reemplazar(nav, 
      h("h3", null, "Experimentos"),
      D.experimentos.map((e) => h("a", { href: enlace(["experimentos", e.id]), class: e.id === expActual ? "activo" : null },
        h("span", null, e.nombre), h("span", { class: "cuenta" }, runsEn(e.id)))),
      h("h3", { style: "margin-top:18px" }, "Modelos"),
      h("a", { href: "#/modelos", class: partes[0] === "modelos" ? "activo" : null },
        h("span", null, "Modelos registrados"), h("span", { class: "cuenta" }, D.modelos.length)),
      h("div", { class: "pie" }, "Vista de solo lectura.", h("br"),
        "Generado: " + (D.generado ? fmtFecha(Date.parse(D.generado)) : "-"))
    );
  }

  /* ---------------- inicio ---------------- */

  function vistaInicio() {
    return h("div", null,
      h("div", { class: "titulo" }, h("h1", null, "Experimentos")),
      h("div", { class: "subtitulo" }, "Copia estática de lo registrado en MLflow. Elegí un experimento para ver sus runs."),
      h("div", { class: "tabla-env" }, h("table", { class: "tabla" },
        h("thead", null, h("tr", null, ["ID", "Nombre", "Runs", "Modelos", "Creado"].map((t) => h("th", null, t)))),
        h("tbody", null, D.experimentos.map((e) => h("tr", null,
          h("td", null, e.id),
          h("td", null, h("a", { href: enlace(["experimentos", e.id]) }, e.nombre)),
          h("td", { class: "num" }, D.runs.filter((r) => r.experimento === e.id).length),
          h("td", { class: "num" }, D.modelos.filter((m) => m.experimento === e.id).length),
          h("td", null, fmtFecha(e.creado)))))
      ))
    );
  }

  /* ---------------- experimento ---------------- */

  function clavesDe(runs) {
    const m = new Set(), p = new Set(), t = new Set();
    runs.forEach((r) => {
      Object.keys(r.metricas).forEach((k) => m.add(k));
      Object.keys(r.params).forEach((k) => p.add(k));
      Object.keys(r.tags).forEach((k) => { if (!k.startsWith("mlflow.")) t.add(k); });
    });
    const ord = (s) => [...s].sort((a, b) => a.localeCompare(b));
    return { m: ord(m), p: ord(p), t: ord(t) };
  }

  function valorCol(r, col) {
    if (col === "nombre") return r.nombre;
    if (col === "inicio") return r.inicio;
    if (col === "duracion") return r.fin && r.inicio ? r.fin - r.inicio : null;
    if (col === "estado") return r.estado;
    const tipo = col.slice(0, 2), k = col.slice(2);
    if (tipo === "m:") return r.metricas[k];
    if (tipo === "p:") return r.params[k];
    if (tipo === "t:") return r.tags[k];
    return null;
  }

  function vistaExperimento(expId, q) {
    const exp = D.experimentos.find((e) => e.id === expId);
    if (!exp) return noEncontrado(`No existe el experimento ${expId}.`);
    const vista = q.get("vista") || "runs";
    const consulta = q.get("q") || "";
    const runsExp = D.runs.filter((r) => r.experimento === expId && r.ciclo !== "deleted");
    const { runs: filtrados, error } = filtrarRuns(runsExp, consulta);
    const hayFiltro = !!consulta.trim() && !error;

    const pest = (id, txt) => h("a", { href: enlace(["experimentos", expId], { vista: id, q: consulta }), class: vista === id ? "activo" : null }, txt);
    const modelosExp = D.modelos.filter((m) => m.experimento === expId);

    const buscador = h("input", {
      class: "busqueda", type: "search", value: consulta,
      placeholder: "metrics.test_roc_auc > 0.88 and params.n_estimators = '500'",
      onkeydown: (ev) => { if (ev.key === "Enter") location.hash = enlace(["experimentos", expId], { vista: vista, q: ev.target.value }); },
    });

    const cuerpo = h("div");
    const raiz = h("div", null,
      h("div", { class: "migas" }, h("a", { href: "#/" }, "Experimentos"), " › "),
      h("div", { class: "titulo" }, h("h1", null, exp.nombre)),
      h("div", { class: "subtitulo" }, `ID de experimento: ${exp.id} · ${runsExp.length} runs · creado ${fmtFecha(exp.creado)}`),
      h("div", { class: "pestanas" }, pest("runs", "Runs"), pest("graficos", "Gráficos"), pest("modelos", `Modelos (${modelosExp.length})`)),
      vista !== "modelos" ? h("div", { class: "herramientas" }, buscador,
        h("button", { class: "boton", onclick: () => { location.hash = enlace(["experimentos", expId], { vista: vista, q: buscador.value }); } }, "Buscar"),
        consulta ? h("button", { class: "boton", onclick: () => { location.hash = enlace(["experimentos", expId], { vista: vista }); } }, "Limpiar") : null) : null,
      vista !== "modelos" ? h("div", { class: "ayuda" }, "Filtro con la sintaxis de MLflow: ",
        h("code", null, "metrics.<nombre> > 0.8"), ", ", h("code", null, "params.<nombre> = 'valor'"), ", ",
        h("code", null, "tags.<nombre> = 'valor'"), ", ", h("code", null, "attributes.run_name LIKE 'trial%'"),
        ", combinados con AND. Sin operador, busca por nombre de run.") : null,
      error ? h("div", { class: "error-filtro" }, "Filtro inválido: " + error + " Se muestran todos los runs.") : null,
      cuerpo
    );

    if (runsExp.length === 0 && vista !== "modelos") {
      cuerpo.append(h("div", { class: "vacio" }, "Este experimento no tiene runs."));
    } else if (vista === "graficos") {
      cuerpo.append(vistaGraficos(filtrados, hayFiltro));
    } else if (vista === "modelos") {
      cuerpo.append(tablaModelos(modelosExp));
    } else {
      cuerpo.append(vistaTablaRuns(expId, runsExp, filtrados, hayFiltro));
    }
    return raiz;
  }

  function vistaTablaRuns(expId, runsExp, filtrados, hayFiltro) {
    const claves = clavesDe(runsExp);
    if (!estado.cols) {
      estado.cols = new Set(claves.m.filter((k) => k.startsWith("test_") || k === "cv_val_roc_auc").map((k) => "m:" + k));
    }
    const cont = h("div");
    const botonComparar = h("button", { class: "boton primario" });
    const actualizarBoton = () => {
      const ids = [...estado.sel].filter((id) => runsPorId.has(id) && runsPorId.get(id).experimento === expId);
      botonComparar.textContent = `Comparar (${ids.length})`;
      botonComparar.disabled = ids.length < 2;
      botonComparar.onclick = () => { location.hash = enlace(["experimentos", expId, "comparar"], { runs: ids.join(",") }); };
    };

    const panel = h("div", { class: "panel-columnas", style: estado.panelCols ? null : "display:none" });
    const pintarPanel = () => {
      const busq = h("input", { type: "text", placeholder: "Buscar columna…" });
      const listas = h("div");
      const pintarListas = () => {
        const f = busq.value.toLowerCase();
        reemplazar(listas, 
          [["m", "Métricas"], ["p", "Parámetros"], ["t", "Tags"]].map(([t, nombre]) => {
            const ks = claves[t].filter((k) => k.toLowerCase().includes(f));
            if (!ks.length) return null;
            return [h("h4", null, `${nombre} (${ks.length})`), ks.map((k) => h("label", null,
              h("input", { type: "checkbox", checked: estado.cols.has(t + ":" + k), onchange: (ev) => {
                if (ev.target.checked) estado.cols.add(t + ":" + k); else estado.cols.delete(t + ":" + k);
                pintarTabla();
              } }), " ", k))];
          }));
      };
      busq.addEventListener("input", pintarListas);
      pintarListas();
      reemplazar(panel, busq, listas);
    };
    pintarPanel();
    const botonCols = h("button", { class: "boton", onclick: () => {
      estado.panelCols = !estado.panelCols; panel.style.display = estado.panelCols ? "" : "none";
    } }, "Columnas ▾");

    function filasOrdenadas() {
      const { col, dir } = estado.orden;
      const ord = (a, b) => dir * comparar(valorCol(a, col), valorCol(b, col)) || a.nombre.localeCompare(b.nombre);
      if (hayFiltro) return filtrados.slice().sort(ord).map((r) => ({ r: r, nivel: r.padre ? 1 : 0, plano: true }));
      const visibles = new Set(filtrados.map((r) => r.id));
      const tope = filtrados.filter((r) => !r.padre || !runsPorId.has(r.padre)).sort(ord);
      const filas = [];
      tope.forEach((r) => {
        filas.push({ r: r, nivel: 0 });
        if (estado.abiertos.has(r.id)) {
          (hijosDe.get(r.id) || []).filter((c) => visibles.has(c.id)).sort(ord).forEach((c) => filas.push({ r: c, nivel: 1 }));
        }
      });
      return filas;
    }

    function pintarTabla() {
      const cols = [...estado.cols].filter((c) => claves[c[0]] && claves[c[0]].includes(c.slice(2)));
      const filas = filasOrdenadas();
      const encabezado = (col, texto, grupo) => h("th", {
        class: "ordenable",
        onclick: () => {
          estado.orden = { col: col, dir: estado.orden.col === col ? -estado.orden.dir : (col === "nombre" ? 1 : -1) };
          pintarTabla();
        },
      }, grupo ? h("span", { class: "grupo" }, grupo) : null, texto,
      estado.orden.col === col ? (estado.orden.dir > 0 ? " ▲" : " ▼") : "");

      const todos = h("input", { type: "checkbox", title: "Seleccionar todos los visibles",
        checked: filas.length > 0 && filas.every((f) => estado.sel.has(f.r.id)),
        onchange: (ev) => { filas.forEach((f) => ev.target.checked ? estado.sel.add(f.r.id) : estado.sel.delete(f.r.id)); pintarTabla(); } });

      const tabla = h("table", { class: "tabla" },
        h("thead", null, h("tr", null,
          h("th", null, todos),
          encabezado("nombre", "Run"), encabezado("inicio", "Creado"), encabezado("duracion", "Duración"),
          encabezado("estado", "Estado"), h("th", null, "Modelos"),
          cols.map((c) => encabezado(c, c.slice(2), { m: "Métrica", p: "Parámetro", t: "Tag" }[c[0]])))),
        h("tbody", null, filas.map(({ r, nivel, plano }) => {
          const hijos = hijosDe.get(r.id) || [];
          const abierto = estado.abiertos.has(r.id);
          const tr = h("tr", { class: [nivel ? "hijo" : "", estado.sel.has(r.id) ? "sel" : ""].join(" ").trim() || null },
            h("td", null, h("input", { type: "checkbox", checked: estado.sel.has(r.id), onchange: (ev) => {
              if (ev.target.checked) estado.sel.add(r.id); else estado.sel.delete(r.id);
              tr.classList.toggle("sel", ev.target.checked); actualizarBoton();
            } })),
            h("td", null,
              hijos.length && !plano ? h("span", { class: "tg", onclick: () => {
                if (abierto) estado.abiertos.delete(r.id); else estado.abiertos.add(r.id); pintarTabla();
              } }, abierto ? "▾" : "▸") : (nivel || plano ? null : h("span", { class: "tg" })),
              h("a", { href: enlace(["experimentos", expId, "runs", r.id]) }, r.nombre),
              hijos.length ? h("span", { class: "chip" }, `${hijos.length} hijos`) : null,
              plano && r.padre && runsPorId.has(r.padre) ? h("span", { class: "chip" }, "↳ " + runsPorId.get(r.padre).nombre) : null),
            h("td", null, fmtFecha(r.inicio)),
            h("td", null, fmtDuracion(r.inicio, r.fin)),
            h("td", null, h("span", { class: "estado " + r.estado }, r.estado)),
            h("td", null, (r.modelos || []).map((mid) => h("a", { href: enlace(["modelos", mid]), title: mid },
              modelosPorId.has(mid) ? modelosPorId.get(mid).nombre : mid))),
            cols.map((c) => {
              const v = valorCol(r, c);
              return h("td", { class: c[0] === "m" ? "num" : null, title: v === undefined ? null : String(v) }, c[0] === "m" ? fmtNum(v) : (v === undefined ? "" : v));
            }));
          return tr;
        })));
      reemplazar(cont, 
        h("div", { class: "nota" }, hayFiltro ? `${filtrados.length} de ${runsExp.length} runs cumplen el filtro.`
          : `${runsExp.length} runs. Los runs anidados (trials) se despliegan con ▸.`),
        h("div", { class: "tabla-env" }, tabla));
      actualizarBoton();
    }

    pintarTabla();
    const expandir = h("button", { class: "boton", onclick: () => {
      const conHijos = runsExp.filter((r) => hijosDe.has(r.id));
      const todosAbiertos = conHijos.every((r) => estado.abiertos.has(r.id));
      conHijos.forEach((r) => todosAbiertos ? estado.abiertos.delete(r.id) : estado.abiertos.add(r.id));
      pintarTabla();
    } }, "Expandir / contraer anidados");
    return h("div", null,
      h("div", { class: "herramientas" }, h("div", { class: "menu" }, botonCols, panel), expandir, botonComparar),
      cont);
  }

  /* ---------------- gráficos ---------------- */

  function graficoMetrica(div, runs, k) {
    const conPasos = runs.some((r) => (r.historia[k] || []).length > 1);
    let data, layout;
    const base = { margin: { l: 10, r: 20, t: 10, b: 40 }, font: { size: 11 }, paper_bgcolor: "#fff", plot_bgcolor: "#fff" };
    if (conPasos) {
      data = runs.filter((r) => r.historia[k]).map((r) => ({
        type: "scatter", mode: "lines+markers", name: r.nombre, line: { color: colorRun(r.id) },
        x: r.historia[k].map((p) => p[0]), y: r.historia[k].map((p) => p[2]),
      }));
      layout = Object.assign(base, { height: 300, xaxis: { title: "step" }, margin: { l: 50, r: 20, t: 10, b: 40 } });
    } else {
      const rs = runs.filter((r) => r.metricas[k] !== undefined);
      data = [{
        type: "bar", orientation: "h", y: rs.map((r) => r.nombre), x: rs.map((r) => r.metricas[k]),
        marker: { color: rs.map((r) => colorRun(r.id)) }, text: rs.map((r) => fmtNum(r.metricas[k])),
        textposition: "auto", hovertemplate: "%{y}: %{x}<extra></extra>",
      }];
      layout = Object.assign(base, { height: Math.max(180, 22 * rs.length + 60), yaxis: { automargin: true, autorange: "reversed" }, bargap: 0.25 });
    }
    Plotly.newPlot(div, data, layout, { displaylogo: false, responsive: true });
  }

  function vistaGraficos(filtrados, hayFiltro) {
    if (!window.Plotly) return h("div", { class: "vacio" }, "No se pudo cargar la librería de gráficos.");
    const cont = h("div");
    const pintar = () => {
      const runs = hayFiltro ? filtrados : filtrados.filter((r) => !r.padre || estado.conHijos);
      runs.sort((a, b) => comparar(a.inicio, b.inicio));
      const claves = clavesDe(runs).m.filter((k) => k.toLowerCase().includes(estado.busqMetrica.toLowerCase()));
      const tarjetas = claves.map((k) => {
        const div = h("div");
        return { k: k, div: div, el: h("div", { class: "tarjeta" }, h("h3", null, k), div) };
      });
      reemplazar(cont, 
        h("div", { class: "nota" }, `${runs.length} runs · ${claves.length} métricas. Cada barra es el último valor registrado de la métrica en el run.`),
        claves.length ? h("div", { class: "grilla-graficos" }, tarjetas.map((t) => t.el)) : h("div", { class: "vacio" }, "No hay métricas para mostrar."));
      return () => tarjetas.forEach((t) => graficoMetrica(t.div, runs, t.k));
    };
    const busq = h("input", { class: "filtro-mini", type: "search", placeholder: "Buscar métrica…", value: estado.busqMetrica,
      oninput: (ev) => { estado.busqMetrica = ev.target.value; pintar()(); } });
    const chk = hayFiltro ? null : h("label", null, h("input", { type: "checkbox", checked: estado.conHijos,
      onchange: (ev) => { estado.conHijos = ev.target.checked; pintar()(); } }), " Incluir runs anidados (trials)");
    despues(pintar());
    return h("div", null, h("div", { class: "selectores" }, busq, chk), cont);
  }

  /* ---------------- modelos ---------------- */

  function tablaModelos(modelos) {
    if (!modelos.length) return h("div", { class: "vacio" }, "No hay modelos registrados.");
    const metr = [...new Set(modelos.flatMap((m) => Object.keys(m.metricas)))]
      .filter((k) => k.startsWith("test_") || k === "cv_val_roc_auc").sort();
    return h("div", { class: "tabla-env" }, h("table", { class: "tabla" },
      h("thead", null, h("tr", null, ["Nombre", "ID del modelo", "Estado", "Run de origen", "Creado"].map((t) => h("th", null, t)),
        metr.map((k) => h("th", null, h("span", { class: "grupo" }, "Métrica"), k)))),
      h("tbody", null, modelos.map((m) => {
        const run = runsPorId.get(m.run);
        return h("tr", null,
          h("td", null, h("a", { href: enlace(["modelos", m.id]) }, m.nombre)),
          h("td", { class: "mono" }, h("a", { href: enlace(["modelos", m.id]) }, m.id)),
          h("td", null, h("span", { class: "estado " + m.estado }, m.estado)),
          h("td", null, run ? h("a", { href: enlace(["experimentos", run.experimento, "runs", run.id]) }, run.nombre) : m.run),
          h("td", null, fmtFecha(m.creado)),
          metr.map((k) => h("td", { class: "num" }, fmtNum(m.metricas[k]))));
      }))));
  }

  function vistaListaModelos() {
    return h("div", null,
      h("div", { class: "titulo" }, h("h1", null, "Modelos registrados")),
      h("div", { class: "subtitulo" }, "Modelos guardados con log_model (MLflow 3, logged models)."),
      tablaModelos(D.modelos));
  }

  /* ---------------- tablas clave/valor ---------------- */

  function tablaClaveValor(titulo, obj, opciones) {
    opciones = opciones || {};
    const claves = Object.keys(obj).sort((a, b) => a.localeCompare(b));
    const cuerpo = h("tbody", null, claves.map((k) => h("tr", null,
      h("td", { class: "mono" }, k),
      h("td", { class: typeof obj[k] === "number" ? "num valor" : "valor" }, typeof obj[k] === "number" ? String(obj[k]) : obj[k]),
      opciones.extra ? h("td", null, opciones.extra(k)) : null)));
    const filtro = h("input", { class: "filtro-mini", type: "search", placeholder: "Filtrar…", oninput: (ev) => {
      const f = ev.target.value.toLowerCase();
      [...cuerpo.rows].forEach((tr) => { tr.style.display = tr.textContent.toLowerCase().includes(f) ? "" : "none"; });
    } });
    return h("div", null,
      titulo ? h("h2", null, `${titulo} (${claves.length})`) : null,
      claves.length > 6 ? filtro : null,
      claves.length ? h("div", { class: "tabla-env" }, h("table", { class: "tabla" },
        h("thead", null, h("tr", null, h("th", null, "Nombre"), h("th", null, "Valor"), opciones.extra ? h("th", null, opciones.extraTitulo) : null)),
        cuerpo)) : h("div", { class: "nota" }, "Sin registros."));
  }

  function detalles(pares) {
    return h("div", { class: "detalles" }, pares.filter(Boolean).map(([k, v]) => [h("div", null, k), h("div", null, v)]));
  }

  /* ---------------- explorador de artefactos ---------------- */

  function explorador(archivos, base, seleccion, hrefDe) {
    if (!archivos.length) return h("div", { class: "vacio" }, "Sin artefactos registrados.");
    const actual = archivos.find((a) => a.ruta === seleccion) || archivos[0];
    const arbol = h("div", { class: "arbol" });
    const vistas = new Set();
    archivos.forEach((a) => {
      const partes = a.ruta.split("/");
      for (let i = 0; i < partes.length - 1; i++) {
        const carpeta = partes.slice(0, i + 1).join("/");
        if (!vistas.has(carpeta)) {
          vistas.add(carpeta);
          arbol.append(h("div", { class: "carpeta", style: `padding-left:${12 + i * 14}px` }, "▾ " + partes[i] + "/"));
        }
      }
      arbol.append(h("a", { href: hrefDe(a.ruta), class: a === actual ? "activo" : null, title: a.ruta,
        style: `padding-left:${12 + (partes.length - 1) * 14}px` }, partes[partes.length - 1]));
    });
    return h("div", { class: "artefactos" }, arbol, h("div", { class: "vista-previa" }, vistaPrevia(actual, base)));
  }

  function urlArchivo(base, ruta) {
    return base + ruta.split("/").map(encodeURIComponent).join("/");
  }

  function vistaPrevia(a, base) {
    const url = urlArchivo(base, a.ruta);
    const ext = (a.ruta.split(".").pop() || "").toLowerCase();
    let contenido;
    if (["png", "jpg", "jpeg", "gif", "svg", "webp"].includes(ext)) {
      contenido = h("img", { src: url, alt: a.ruta });
    } else if (typeof a.texto === "string") {
      if (ext === "csv") contenido = tablaCSV(a.texto);
      else if (ext === "json") {
        let t = a.texto;
        try { t = JSON.stringify(JSON.parse(a.texto), null, 2); } catch (e) { /* se muestra tal cual */ }
        contenido = h("pre", null, t);
      } else contenido = h("pre", null, a.texto);
    } else {
      contenido = h("div", { class: "vacio" }, `Archivo sin vista previa (${ext ? "." + ext + ", " : ""}${fmtBytes(a.bytes)}).`,
        h("br"), "Se puede descargar con el enlace de arriba.");
    }
    return [
      h("div", { class: "cab" },
        h("div", null, h("div", { class: "ruta" }, a.ruta), h("div", { class: "nota" }, fmtBytes(a.bytes))),
        h("a", { class: "boton", href: url, download: a.ruta.split("/").pop(), style: "line-height:30px" }, "Descargar")),
      contenido,
    ];
  }

  function tablaCSV(texto) {
    const filas = parsearCSV(texto);
    if (!filas.length) return h("div", { class: "nota" }, "Archivo vacío.");
    const MAX = 500;
    const [cab, ...resto] = filas;
    const esNum = (v) => aNumero(v) !== null;
    return h("div", null,
      resto.length > MAX ? h("div", { class: "nota" }, `Se muestran ${MAX} de ${resto.length} filas.`) : h("div", { class: "nota" }, `${resto.length} filas · ${cab.length} columnas`),
      h("div", { class: "tabla-env" }, h("table", { class: "tabla" },
        h("thead", null, h("tr", null, cab.map((c) => h("th", null, c)))),
        h("tbody", null, resto.slice(0, MAX).map((f) => h("tr", null, f.map((v) => h("td", { class: esNum(v) ? "num" : null }, esNum(v) ? fmtNum(Number(v)) : v))))))));
  }

  /* ---------------- detalle de run ---------------- */

  function vistaRun(runId, q) {
    const r = runsPorId.get(runId);
    if (!r) return noEncontrado(`No existe el run ${runId}.`);
    const exp = D.experimentos.find((e) => e.id === r.experimento) || { id: r.experimento, nombre: r.experimento };
    const tab = q.get("tab") || "resumen";
    const padre = r.padre ? runsPorId.get(r.padre) : null;
    const hijos = (hijosDe.get(r.id) || []).slice().sort((a, b) => a.nombre.localeCompare(b.nombre, "es", { numeric: true }));
    const enlRun = (x) => h("a", { href: enlace(["experimentos", x.experimento, "runs", x.id]) }, x.nombre);
    const pest = (id, txt) => h("a", { href: enlace(["experimentos", exp.id, "runs", r.id], { tab: id }), class: tab === id ? "activo" : null }, txt);

    const cab = [
      h("div", { class: "migas" }, h("a", { href: "#/" }, "Experimentos"), " › ",
        h("a", { href: enlace(["experimentos", exp.id]) }, exp.nombre), " › ",
        padre ? [enlRun(padre), " › "] : null),
      h("div", { class: "titulo" }, h("h1", null, r.nombre), h("span", { class: "estado " + r.estado }, r.estado)),
      h("div", { class: "pestanas" }, pest("resumen", "Resumen"), pest("artefactos", `Artefactos (${r.archivos.length})`)),
    ];

    if (tab === "artefactos") {
      return h("div", null, cab, explorador(r.archivos, `artefactos/${r.id}/`, q.get("archivo"),
        (ruta) => enlace(["experimentos", exp.id, "runs", r.id], { tab: "artefactos", archivo: ruta })));
    }

    const tagsUsuario = {}, tagsSistema = {};
    Object.entries(r.tags).forEach(([k, v]) => { (k.startsWith("mlflow.") ? tagsSistema : tagsUsuario)[k] = v; });
    const metricasConPasos = Object.fromEntries(Object.keys(r.metricas).map((k) => [k, (r.historia[k] || []).length]));

    let seccionHijos = null;
    if (hijos.length) {
      const mh = clavesDe(hijos).m;
      seccionHijos = h("div", null,
        h("h2", null, `Runs hijos (${hijos.length})`),
        h("div", { class: "herramientas" }, h("a", { class: "boton", style: "line-height:30px",
          href: enlace(["experimentos", exp.id, "comparar"], { runs: hijos.map((x) => x.id).join(",") }) }, "Comparar todos los hijos")),
        h("div", { class: "tabla-env", style: "max-height:420px" }, h("table", { class: "tabla" },
          h("thead", null, h("tr", null, h("th", null, "Run"), h("th", null, "Estado"), h("th", null, "Duración"), mh.map((k) => h("th", null, h("span", { class: "grupo" }, "Métrica"), k)))),
          h("tbody", null, hijos.map((x) => h("tr", null, h("td", null, enlRun(x)), h("td", null, h("span", { class: "estado " + x.estado }, x.estado)),
            h("td", null, fmtDuracion(x.inicio, x.fin)), mh.map((k) => h("td", { class: "num" }, fmtNum(x.metricas[k])))))))));
    }

    return h("div", null, cab,
      detalles([
        ["ID del run", h("span", { class: "mono" }, r.id)],
        ["Experimento", h("a", { href: enlace(["experimentos", exp.id]) }, `${exp.nombre} (ID ${exp.id})`)],
        ["Estado", h("span", { class: "estado " + r.estado }, r.estado)],
        ["Inicio", fmtFecha(r.inicio)],
        ["Fin", fmtFecha(r.fin)],
        ["Duración", fmtDuracion(r.inicio, r.fin)],
        ["Usuario", r.usuario || "-"],
        ["Fuente", h("span", { class: "mono" }, (r.tags["mlflow.source.name"] || "-") + (r.tags["mlflow.source.type"] ? ` (${r.tags["mlflow.source.type"]})` : ""))],
        padre ? ["Run padre", enlRun(padre)] : null,
        hijos.length ? ["Runs hijos", `${hijos.length} (ver tabla abajo)`] : null,
        r.modelos && r.modelos.length ? ["Modelos registrados", r.modelos.map((mid) => h("div", null,
          h("a", { href: enlace(["modelos", mid]) }, (modelosPorId.get(mid) || {}).nombre || mid), " ", h("span", { class: "mono nota" }, mid)))] : null,
        r.tags["mlflow.note.content"] ? ["Descripción", r.tags["mlflow.note.content"]] : null,
      ]),
      h("div", { class: "columnas-2" },
        tablaClaveValor("Parámetros", r.params),
        tablaClaveValor("Métricas", r.metricas, { extraTitulo: "Steps", extra: (k) => metricasConPasos[k] })),
      tablaClaveValor("Tags", tagsUsuario),
      h("details", { class: "plegable" }, h("summary", null, `Tags del sistema (mlflow.*) (${Object.keys(tagsSistema).length})`),
        tablaClaveValor(null, tagsSistema)),
      seccionHijos);
  }

  /* ---------------- comparar runs ---------------- */

  function vistaComparar(expId, q) {
    const ids = (q.get("runs") || "").split(",").filter((id) => runsPorId.has(id));
    const runs = ids.map((id) => runsPorId.get(id));
    const exp = D.experimentos.find((e) => e.id === expId) || { id: expId, nombre: expId };
    const cab = [
      h("div", { class: "migas" }, h("a", { href: "#/" }, "Experimentos"), " › ", h("a", { href: enlace(["experimentos", exp.id]) }, exp.nombre), " › "),
      h("div", { class: "titulo" }, h("h1", null, `Comparar ${runs.length} runs`)),
    ];
    if (runs.length < 2) return h("div", null, cab, h("div", { class: "vacio" }, "Elegí al menos 2 runs en la tabla para compararlos."));

    const claves = clavesDe(runs);
    const todas = [...claves.p.map((k) => "p:" + k), ...claves.m.map((k) => "m:" + k)];
    const etiqueta = (c) => (c[0] === "p" ? "param · " : "métrica · ") + c.slice(2);
    const enTodos = (c) => runs.every((r) => valorCol(r, c) !== undefined);
    const varia = (c) => new Set(runs.map((r) => String(valorCol(r, c)))).size > 1;
    const numerica = (c) => runs.every((r) => valorCol(r, c) === undefined || aNumero(valorCol(r, c)) !== null);
    const comunes = todas.filter(enTodos);

    // Selección por defecto: parámetros numéricos que cambian + métricas principales
    const metricasPref = ["m:cv_val_roc_auc", "m:test_roc_auc", "m:test_f1", "m:test_average_precision"].filter((c) => comunes.includes(c));
    const TECNICOS = new Set(["p:verbose", "p:n_jobs", "p:random_state", "p:seed", "p:deterministic", "p:force_row_wise"]);
    let dims = comunes.filter((c) => c[0] === "p" && !TECNICOS.has(c) && varia(c) && numerica(c)).slice(0, 8);
    dims = dims.concat(metricasPref.length ? metricasPref.slice(0, 3) : comunes.filter((c) => c[0] === "m").slice(0, 3));
    if (dims.length < 2) dims = comunes.slice(0, 6);
    let colorPor = metricasPref[0] || comunes.find((c) => c[0] === "m") || null;

    const divPar = h("div");
    const selDims = h("select", { multiple: true, onchange: () => { dims = [...selDims.selectedOptions].map((o) => o.value); pintarPar(); } },
      comunes.map((c) => h("option", { value: c, selected: dims.includes(c) }, etiqueta(c))));
    const selColor = h("select", { onchange: () => { colorPor = selColor.value; pintarPar(); } },
      comunes.filter(numerica).map((c) => h("option", { value: c, selected: c === colorPor }, etiqueta(c))));

    function dimension(c) {
      const vals = runs.map((r) => valorCol(r, c));
      if (numerica(c)) return { label: c.slice(2), values: vals.map((v) => aNumero(v)) };
      const cats = [...new Set(vals.map(String))].sort((a, b) => a.localeCompare(b, "es", { numeric: true }));
      return { label: c.slice(2), values: vals.map((v) => cats.indexOf(String(v))), tickvals: cats.map((_, i) => i), ticktext: cats };
    }
    function pintarPar() {
      const usar = dims.filter((c) => comunes.includes(c));
      if (usar.length < 2) { Plotly.purge(divPar); reemplazar(divPar, h("div", { class: "nota" }, "Elegí al menos 2 ejes.")); return; }
      reemplazar(divPar, );
      const color = colorPor ? runs.map((r) => aNumero(valorCol(r, colorPor))) : runs.map(() => 0);
      Plotly.newPlot(divPar, [{
        type: "parcoords",
        line: { color: color, colorscale: "Viridis", showscale: !!colorPor, colorbar: { title: { text: colorPor ? colorPor.slice(2) : "" } } },
        dimensions: usar.map(dimension),
      }], { height: 420, margin: { l: 60, r: 80, t: 50, b: 30 }, font: { size: 11 } }, { displaylogo: false, responsive: true });
    }

    const numericas = todas.filter((c) => numerica(c) && runs.some((r) => valorCol(r, c) !== undefined));
    let ejeX = dims.find((c) => c[0] === "p") || numericas[0];
    let ejeY = colorPor || numericas[1] || numericas[0];
    const divDisp = h("div");
    const selX = h("select", { onchange: () => { ejeX = selX.value; pintarDisp(); } }, numericas.map((c) => h("option", { value: c, selected: c === ejeX }, etiqueta(c))));
    const selY = h("select", { onchange: () => { ejeY = selY.value; pintarDisp(); } }, numericas.map((c) => h("option", { value: c, selected: c === ejeY }, etiqueta(c))));
    function pintarDisp() {
      const rs = runs.filter((r) => aNumero(valorCol(r, ejeX)) !== null && aNumero(valorCol(r, ejeY)) !== null);
      Plotly.newPlot(divDisp, [{
        type: "scatter", mode: "markers", x: rs.map((r) => aNumero(valorCol(r, ejeX))), y: rs.map((r) => aNumero(valorCol(r, ejeY))),
        text: rs.map((r) => r.nombre), marker: { size: 10, color: rs.map((r) => colorRun(r.id)), line: { width: 1, color: "#fff" } },
        hovertemplate: "%{text}<br>x: %{x}<br>y: %{y}<extra></extra>",
      }], { height: 380, margin: { l: 60, r: 20, t: 10, b: 50 }, xaxis: { title: { text: ejeX ? ejeX.slice(2) : "" } },
        yaxis: { title: { text: ejeY ? ejeY.slice(2) : "" } }, font: { size: 11 } }, { displaylogo: false, responsive: true });
    }

    // Tabla lado a lado
    let soloDif = false;
    const contTabla = h("div");
    function pintarTablaComp() {
      const filas = [];
      const grupo = (titulo, cols, valor, formato) => {
        const fs = cols.map((c) => {
          const vals = runs.map((r) => valor(r, c));
          const difiere = new Set(vals.map((v) => (v === undefined || v === null ? "" : String(v)))).size > 1;
          return { c: c, vals: vals, difiere: difiere };
        }).filter((f) => !soloDif || f.difiere);
        if (!fs.length) return;
        filas.push(h("tr", null, h("td", { colspan: runs.length + 1, style: "background:#eef1f4;font-weight:600" }, `${titulo} (${fs.length})`)));
        fs.forEach((f) => filas.push(h("tr", { class: "dif" }, h("td", { class: "mono" }, f.c),
          f.vals.map((v) => h("td", { class: (f.difiere ? "difiere " : "") + (typeof v === "number" ? "num" : ""), title: v === undefined ? null : String(v) },
            formato(v))))));
      };
      grupo("Información", ["Inicio", "Duración", "Estado"], (r, c) => c === "Inicio" ? fmtFecha(r.inicio) : c === "Duración" ? fmtDuracion(r.inicio, r.fin) : r.estado, (v) => v);
      grupo("Parámetros", claves.p, (r, c) => r.params[c], (v) => (v === undefined ? "" : v));
      grupo("Métricas", claves.m, (r, c) => r.metricas[c], fmtNum);
      grupo("Tags", claves.t, (r, c) => r.tags[c], (v) => (v === undefined ? "" : v));
      reemplazar(contTabla, h("div", { class: "tabla-env" }, h("table", { class: "tabla" },
        h("thead", null, h("tr", null, h("th", null, "Clave"), runs.map((r) => h("th", null,
          h("a", { href: enlace(["experimentos", r.experimento, "runs", r.id]) }, r.nombre))))),
        h("tbody", null, filas))));
    }
    pintarTablaComp();

    if (window.Plotly) despues(() => { pintarPar(); pintarDisp(); });
    return h("div", null, cab,
      h("div", { class: "subtitulo" }, runs.map((r, i) => [i ? ", " : "", h("a", { href: enlace(["experimentos", r.experimento, "runs", r.id]) }, r.nombre)])),
      h("h2", null, "Coordenadas paralelas"),
      h("div", { class: "selectores" }, h("label", null, "Ejes (Ctrl+clic para varios): ", selDims), h("label", null, "Color según: ", selColor)),
      h("div", { class: "tarjeta" }, divPar),
      h("h2", null, "Gráfico de dispersión"),
      h("div", { class: "selectores" }, h("label", null, "Eje X: ", selX), h("label", null, "Eje Y: ", selY)),
      h("div", { class: "tarjeta" }, divDisp),
      h("h2", null, "Parámetros y métricas"),
      h("div", { class: "selectores" }, h("label", null, h("input", { type: "checkbox", onchange: (ev) => { soloDif = ev.target.checked; pintarTablaComp(); } }),
        " Mostrar solo diferencias"), h("span", { class: "nota" }, "Las celdas resaltadas tienen valores distintos entre runs.")),
      contTabla);
  }

  /* ---------------- detalle de modelo ---------------- */

  function vistaModelo(modeloId, q) {
    const m = modelosPorId.get(modeloId);
    if (!m) return noEncontrado(`No existe el modelo ${modeloId}.`);
    const run = runsPorId.get(m.run);
    const exp = D.experimentos.find((e) => e.id === m.experimento) || { id: m.experimento, nombre: m.experimento };
    return h("div", null,
      h("div", { class: "migas" }, h("a", { href: "#/modelos" }, "Modelos registrados"), " › "),
      h("div", { class: "titulo" }, h("h1", null, m.nombre), h("span", { class: "estado " + m.estado }, m.estado)),
      h("div", { class: "subtitulo mono" }, m.id),
      detalles([
        ["ID del modelo", h("span", { class: "mono" }, m.id)],
        ["Nombre", m.nombre],
        m.tipo ? ["Tipo", m.tipo] : null,
        ["Estado", h("span", { class: "estado " + m.estado }, m.estado)],
        ["Experimento", h("a", { href: enlace(["experimentos", exp.id]) }, exp.nombre)],
        ["Run de origen", run ? h("a", { href: enlace(["experimentos", run.experimento, "runs", run.id]) }, run.nombre) : m.run],
        ["Creado", fmtFecha(m.creado)],
        ["Última actualización", fmtFecha(m.actualizado)],
      ]),
      h("div", { class: "columnas-2" }, tablaClaveValor("Métricas", m.metricas), tablaClaveValor("Parámetros", m.params)),
      tablaClaveValor("Tags", m.tags),
      h("h2", null, `Artefactos (${m.archivos.length})`),
      explorador(m.archivos, `artefactos/modelos/${m.id}/`, q.get("archivo"), (ruta) => enlace(["modelos", m.id], { archivo: ruta })));
  }

  /* ---------------- arranque ---------------- */

  window.visor = { parsearCSV: parsearCSV, filtrarRuns: filtrarRuns, render: render };
  if (!window.VISOR_SIN_RENDER) {
    window.addEventListener("hashchange", render);
    render();
  }
})();
