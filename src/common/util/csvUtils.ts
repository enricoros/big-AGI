/**
 * CSV text from rows, as RFC 4180 has it: a field holding a comma, double quote, CR or LF is quoted, its quotes doubled,
 * and any other field goes as is. Records are joined by LF, with none after the last. Excel reads a file as UTF-8 only
 * when it starts with a BOM: that belongs to the file, so the caller adds it.
 */
export function csvFromRows(rows: ReadonlyArray<ReadonlyArray<string | number>>): string {
  return rows.map(row => row.map(value => {
    const field = String(value);
    // a record of one empty field is quoted too: bare, it would be an empty line, which readers drop
    return /[",\r\n]/.test(field) || (!field && row.length === 1) ? `"${field.replace(/"/g, '""')}"` : field;
  }).join(',')).join('\n');
}
