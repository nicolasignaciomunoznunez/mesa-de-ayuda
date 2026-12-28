/**
 * CSV seguro para planillas: un valor que empieza con = + - @ se ejecuta como fórmula, así que se
 * antepone un apóstrofo (OWASP, CSV Injection). También después de cada separador posible: una
 * planilla configurada con punto y coma parte el texto ahí, y lo que sigue pasa a iniciar una celda.
 */
const FORMULA_START = /(^|[;,\t\r\n])([\s"]*)(?=[=+\-@])/g;

export function toCsv(columns, rows) {
  const cell = (value) => {
    let text = value instanceof Date ? value.toISOString() : String(value ?? '');
    if (typeof value === 'string') text = text.replace(FORMULA_START, "$1$2'");
    return `"${text.replaceAll('"', '""')}"`;
  };
  const lines = [columns.map(([, label]) => cell(label)), ...rows.map((r) => columns.map(([key]) => cell(r[key])))];
  // El BOM hace que Excel reconozca UTF-8.
  return `\uFEFF${lines.map((l) => l.join(',')).join('\r\n')}\r\n`;
}
