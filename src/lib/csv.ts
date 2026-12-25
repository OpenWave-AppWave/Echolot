export type CsvRow = { /** Where it begins in the file, from 1. */ line: number; cells: string[] };

/** The rows of a file of comma, semicolon or tab separated values; blank lines are left out. Null: a quotation mark is never closed. */
export function csvRows(file: string): CsvRow[] | null {
  const text = file.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
  // The header says what separates the values; what stands in quotation marks does not count.
  const [head] = text.trimStart().replace(/"[^"]*"/g, "").split("\n", 1);
  const [separator] = [",", ";", "\t"].sort((a, b) => head.split(b).length - head.split(a).length);
  const rows: CsvRow[] = [];
  let [cells, cell, quoted, line, from]: [string[], string, boolean, number, number] = [[], "", false, 1, 1];
  // Whether the cell already holds more than blanks: trimming it at every mark would take for ever on a long one.
  let hasText = false;
  const end = () => {
    cells.push(cell);
    if (cells.some((one) => one.trim())) rows.push({ line: from, cells: cells.map((one) => one.trim()) });
    [cells, cell, hasText] = [[], "", false];
  };
  for (let i = 0; i < text.length; i++) {
    const sign = text[i];
    if (sign === "\n") line++;
    if (quoted) {
      if (sign !== '"') cell += sign;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (sign === '"' && !hasText) [quoted, cell, hasText] = [true, "", true];
    else if (sign === separator) {
      cells.push(cell);
      [cell, hasText] = ["", false];
    } else if (sign === "\n") {
      end();
      from = line;
    } else {
      cell += sign;
      hasText ||= sign.trim() !== "";
    }
  }
  if (quoted) return null;
  end();
  return rows;
}
