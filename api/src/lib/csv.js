/**
 * CSV seguro para planillas: un valor que empieza con = + - @ se ejecuta como fórmula en Excel,
 * así que se antepone un apóstrofo (OWASP, CSV Injection).
 */
export function toCsv(columns, rows) {
  const cell = (value) => {
    let text = value instanceof Date ? value.toISOString() : String(value ?? '');
    if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const lines = [columns.map(([, label]) => cell(label)), ...rows.map((r) => columns.map(([key]) => cell(r[key])))];
  // El BOM hace que Excel reconozca UTF-8.
  return `\uFEFF${lines.map((l) => l.join(',')).join('\r\n')}\r\n`;
}
