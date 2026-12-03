const ExcelJS = require('exceljs');
const fs = require('fs');
const { TEMPLATE_CUADRO } = require('../../config/storage.config');
const { normalizarMonto, normalizarFecha, anioDeFecha } = require('../../common/utils/normalize');

const CATEGORY_CONFIG = {
  'OC/Imprevistos': { order: 11, insertRow: 40 },
  'Honorarios': { order: 10, insertRow: 38 },
  'Leyes Sociales': { order: 9, insertRow: 36 },
  'Mano de Obra Indirecta': { order: 8, insertRow: 34 },
  'Mano de Obra Directa': { order: 7, insertRow: 32 },
  'Materiales': { order: 6, insertRow: 30 },
  'MEIV/Imprevistos': { order: 5, insertRow: 25 },
  'Vehiculos': { order: 4, insertRow: 23 },
  'Instalaciones': { order: 3, insertRow: 21 },
  'Equipos': { order: 2, insertRow: 19 },
  'Maquinaria': { order: 1, insertRow: 17 },
};

const CRONOGRAMA_CONFIG = {
  'Maquinaria': 13,
  'Equipos': 14,
  'Instalaciones': 15,
  'Vehiculos': 16,
  'MEIV/Imprevistos': 17,
  'Materiales': 23,
  'Mano de Obra Directa': 24,
  'Mano de Obra Indirecta': 25,
  'Leyes Sociales': 26,
  'Honorarios': 27,
  'OC/Imprevistos': 28,
};

class ExcelService {
  normalizeCategory(category) {
    return String(category || '').trim();
  }

  sortFacturasForInsert(facturas) {
    return [...facturas].sort((a, b) => {
      const aCategory = this.normalizeCategory(a.categoria);
      const bCategory = this.normalizeCategory(b.categoria);

      const aOrder = CATEGORY_CONFIG[aCategory]?.order ?? 0;
      const bOrder = CATEGORY_CONFIG[bCategory]?.order ?? 0;

      return bOrder - aOrder;
    });
  }

  copyStyleToNewRow(ws, targetRowNumber) {
    const sourceRowNumber = targetRowNumber + 1;
    if (sourceRowNumber < 1) return;

    const sourceRow = ws.getRow(sourceRowNumber);
    const targetRow = ws.getRow(targetRowNumber);

    if (sourceRow.height) {
      targetRow.height = sourceRow.height;
    }

    // Copiar estilo de A a M
    for (let colNumber = 1; colNumber <= 14; colNumber++) {
      const sourceCell = sourceRow.getCell(colNumber);
      const targetCell = targetRow.getCell(colNumber);

      targetCell.style = JSON.parse(JSON.stringify(sourceCell.style || {}));
    }

    // Sacar negrita en B y C
    for (let col = 2; col <= 14; col++) {
      const cell = targetRow.getCell(col);
      cell.font = {
        ...(cell.font || {}),
        bold: false,
      };
    };
  }

  writeFacturaRow(ws, rowNumber, factura, links = null) {
    const descripcion = factura.descripcion || null;
    const numeroFactura = factura.numero_factura || null;
    const fecha = normalizarFecha(factura.fecha);
    const cantidad = factura.cantidad ?? 1;
    const proveedor = factura.proveedor || null;
    const moneda = factura.moneda || null;
    const subtotal = normalizarMonto(factura.monto);

    // B = descripcion
    ws.getCell(rowNumber, 2).value = descripcion;

    // C = numero_factura. En el export con comprobantes, hipervínculo
    // relativo al archivo dentro de la carpeta del zip.
    const link = links && factura.archivo ? links[factura.archivo] : null;
    const celdaNumero = ws.getCell(rowNumber, 3);
    if (link) {
      celdaNumero.value = { text: numeroFactura || factura.archivo, hyperlink: link, tooltip: 'Abrir el comprobante' };
      celdaNumero.font = { ...(celdaNumero.font || {}), color: { argb: 'FF0563C1' }, underline: true };
    } else {
      celdaNumero.value = numeroFactura;
    }

    // D = nada
    ws.getCell(rowNumber, 4).value = null;

    // E = fecha
    ws.getCell(rowNumber, 5).value = fecha;

    // F = "Plaza"
    ws.getCell(rowNumber, 6).value = 'PG';

    // G = nada
    ws.getCell(rowNumber, 7).value = null;

    // H = "N"
    ws.getCell(rowNumber, 8).value = 'N';

    // I = cantidad
    ws.getCell(rowNumber, 9).value = cantidad;

    // J = proveedor
    ws.getCell(rowNumber, 10).value = proveedor;

    // K = moneda
    ws.getCell(rowNumber, 11).value = moneda;

    // L = subtotal
    ws.getCell(rowNumber, 12).value = subtotal;

    // M = monto en UI: si USD → subtotal*C4/C5, si UYU → subtotal/C5
    const formula = moneda === 'USD'
      ? `${subtotal}*$C$4/$C$5`
      : `${subtotal}/$C$5`;
    ws.getCell(rowNumber, 13).value = { formula };
  }

  _llenarCuadroInversiones(ws, facturas, opciones) {
    const { cotizacion_usd, cotizacion_ui, fecha_cotizacion, fecha_presentacion, fecha_balance } = opciones;

    if (fecha_cotizacion) {
      ws.getCell(3, 3).value = normalizarFecha(fecha_cotizacion);
    }

    if (cotizacion_usd) {
      ws.getCell(4, 3).value = parseFloat(cotizacion_usd);
    }

    if (cotizacion_ui) {
      ws.getCell(5, 3).value = parseFloat(cotizacion_ui);
    }

    if (fecha_balance) {
      ws.getCell(6, 3).value = normalizarFecha(fecha_balance);
    }

    if (fecha_presentacion) {
      ws.getCell(7, 3).value = normalizarFecha(fecha_presentacion);
    }

    const sortedFacturas = this.sortFacturasForInsert(facturas);

    // Contar inserciones por fila para poder recalcular fórmulas de totales
    const insertionCounts = {};

    for (const factura of sortedFacturas) {
      const categoria = this.normalizeCategory(factura.categoria);
      const config = CATEGORY_CONFIG[categoria];

      if (!config) {
        throw new Error(`Categoría no válida: ${categoria} en factura ${factura.numero_factura}`);
      }

      const rowNumber = config.insertRow;
      insertionCounts[rowNumber] = (insertionCounts[rowNumber] || 0) + 1;

      ws.spliceRows(rowNumber, 0, []);
      this.copyStyleToNewRow(ws, rowNumber);
      this.writeFacturaRow(ws, rowNumber, factura, opciones.links);
    }

    this._actualizarFormulasTotal(ws, insertionCounts);
  }

  // Calcula cuántas filas se insertaron en posiciones <= row
  _getOffset(insertionCounts, row) {
    return Object.entries(insertionCounts)
      .filter(([r]) => parseInt(r) <= row)
      .reduce((sum, [, count]) => sum + count, 0);
  }

  _actualizarFormulasTotal(ws, insertionCounts) {
    const off = (row) => this._getOffset(insertionCounts, row);

    // Filas originales en el template (antes de insertar facturas)
    const new26 = 26 + off(26); // Subtotal Inversiones Físicas: SUM(M16:M25)
    const new41 = 41 + off(41); // Subtotal Otros Costos: SUM(M30:M40)
    const new42 = 42 + off(42); // referenciada en K49/K50
    const new43 = 43 + off(43); // Total general: SUM(M26,M41)
    const new45 = 45 + off(45); // SUMIF
    const new46 = 46 + off(46); // +M43-M45
    const new49 = 49 + off(49); // IFERROR en col K
    const new50 = 50 + off(50); // Inversión total en col C

    // M26 → subtotal IF: suma desde fila 16 (fija, por encima de inserciones) hasta justo antes de esta celda
    ws.getCell(new26, 13).value = { formula: `SUM(M16:M${new26 - 1})` };

    // M41 → subtotal OC: suma desde fila 30 (insertRow de Materiales, fija) hasta justo antes de esta celda
    ws.getCell(new41, 13).value = { formula: `SUM(M${new26 + 3}:M${new41 - 1})` };

    // M43 → total = subtotal IF + subtotal OC
    ws.getCell(new43, 13).value = { formula: `SUM(M${new26},M${new41})` };

    // M45 → SUMIF sobre todas las filas de datos
    ws.getCell(new45, 13).value = { formula: `+SUMIF((D17:D${new43}),"SI",M17:M${new43})` };

    // M46 → diferencia M43 - M45
    ws.getCell(new46, 13).value = { formula: `+M${new43}-M${new45}` };

    // C50 → Inversión total referenciando M43
    ws.getCell(new50, 3).value = { formula: `+M${new43}` };

    // K49, K50 → porcentaje referenciando M43 del CUADRO
    const kFormula = `IFERROR(+'CRONOGRAMA DE INVERSIONES'!C19/'CUADRO DE INVERSIONES'!M${new43},0)`;
    ws.getCell(new49, 11).value = { formula: kFormula };
  }

  _llenarCronogramaInversiones(ws, facturas, opciones) {
    const { cotizacion_ui, cotizacion_usd, fecha_presentacion } = opciones;

    // anioDeFecha y no new Date(): '2026-01-01' se parsea como UTC y en
    // Uruguay daría 2025.
    const anio_presentacion = opciones.anio_presentacion || anioDeFecha(fecha_presentacion);

    if (!anio_presentacion || !cotizacion_ui) return;

    const uiRate = parseFloat(cotizacion_ui);
    const usdRate = cotizacion_usd ? parseFloat(cotizacion_usd) : 0;

    // sums[rowNum][colNum] = total en UI
    const sums = {};

    for (const factura of facturas) {
      const categoria = this.normalizeCategory(factura.categoria);
      const rowNum = CRONOGRAMA_CONFIG[categoria];
      if (!rowNum) continue;

      const fechaEjecucion = factura.fecha_ejecucion;
      if (!fechaEjecucion) continue;

      // fecha_ejecucion se guarda DD/MM/YYYY: antes se leían los primeros 4
      // caracteres como año y el cronograma salía siempre vacío.
      const anioEjecucion = anioDeFecha(fechaEjecucion);
      if (!anioEjecucion) continue;

      const diff = anioEjecucion - anio_presentacion;

      let colNum;
      if (diff === 0) {
        colNum = factura.tipo_comprobante === 'Presupuesto' ? 4 : 3;
      } else if (diff >= 1 && diff <= 10) {
        colNum = diff + 4; // diff=1 → col 5, diff=2 → col 6, ..., diff=10 → col 14
      } else {
        continue;
      }

      const monto = normalizarMonto(factura.monto);
      if (!monto) continue;

      let montoUI;
      if (factura.moneda === 'USD') {
        montoUI = (monto * usdRate) / uiRate;
      } else {
        montoUI = monto / uiRate;
      }

      if (!sums[rowNum]) sums[rowNum] = {};
      sums[rowNum][colNum] = (sums[rowNum][colNum] || 0) + montoUI;
    }

    for (const rowNum of Object.keys(sums)) {
      for (const colNum of Object.keys(sums[rowNum])) {
        ws.getCell(parseInt(rowNum), parseInt(colNum)).value = sums[rowNum][colNum];
      }
    }
  }

  async generarExcelComap(facturas, rutaSalida, opciones = {}) {
    if (!fs.existsSync(TEMPLATE_CUADRO)) {
      throw new Error(`Template not found: ${TEMPLATE_CUADRO}`);
    }

    if (!Array.isArray(facturas)) {
      throw new Error('facturas debe ser un array');
    }

    fs.copyFileSync(TEMPLATE_CUADRO, rutaSalida);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(rutaSalida);

    const wsCuadro = workbook.getWorksheet('CUADRO DE INVERSIONES') || workbook.worksheets[0];

    if (!wsCuadro) {
      throw new Error('No se encontró la hoja a procesar');
    }

    this._llenarCuadroInversiones(wsCuadro, facturas, opciones);

    const wsCronograma = workbook.getWorksheet('CRONOGRAMA DE INVERSIONES');
    if (wsCronograma) {
      this._llenarCronogramaInversiones(wsCronograma, facturas, opciones);
    }

    this._limpiarResultadosInvalidos(workbook);
    workbook.calcProperties = { fullCalcOnLoad: true };
    await workbook.xlsx.writeFile(rutaSalida);
    return rutaSalida;
  }

  /**
   * Saca el resultado guardado de las fórmulas que ExcelJS no supo leer.
   * Caso real: CRONOGRAMA!C9 y D9 arman un texto ("Desde ... Hasta ...") pero
   * la celda tiene formato de fecha, así que ExcelJS lee el resultado como
   * una fecha inválida y lo escribe como <v>NaN</v>. Excel lo toma como
   * archivo dañado y avisa que "reparó" sheet2.xml al abrirlo. Sin resultado
   * guardado no pasa nada: con fullCalcOnLoad, Excel recalcula al abrir.
   */
  _limpiarResultadosInvalidos(workbook) {
    workbook.eachSheet((ws) => {
      ws.eachRow({ includeEmpty: false }, (row) => {
        row.eachCell((cell) => {
          const v = cell.value;
          if (!v || typeof v !== 'object' || !('result' in v)) return;
          const r = v.result;
          const invalido = (r instanceof Date && isNaN(r)) || (typeof r === 'number' && !Number.isFinite(r));
          if (!invalido) return;
          const { result, ...formula } = v;
          cell.value = formula;
        });
      });
    });
  }
}

module.exports = new ExcelService();
