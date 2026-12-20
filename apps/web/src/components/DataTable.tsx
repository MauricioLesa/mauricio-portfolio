export interface DataTableRow {
  /** The row header (first column). */
  header: string;
  cells: string[];
}

/** A plain data table, used as the text alternative of a chart (T099). */
export function DataTable({ caption, columns, rows }: { caption: string; columns: string[]; rows: DataTableRow[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-sm">
        <caption className="mb-1 text-left text-sm text-muted">{caption}</caption>
        <thead>
          <tr className="border-b border-border">
            {columns.map((column) => (
              <th key={column} scope="col" className="py-1.5 pr-4 font-semibold">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={`${row.header}-${index}`} className="border-b border-border">
              <th scope="row" className="py-1.5 pr-4 font-normal">
                {row.header}
              </th>
              {row.cells.map((cell, cellIndex) => (
                <td key={cellIndex} className="py-1.5 pr-4 tabular-nums">
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
