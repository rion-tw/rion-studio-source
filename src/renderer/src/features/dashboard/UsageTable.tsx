import type { JSX } from "react";

interface UsageRow {
  label: string;
  values: readonly string[];
}

interface UsageTableProps {
  columns: readonly string[];
  footer?: UsageRow;
  nameLabel: string;
  rows: readonly (UsageRow & { id: string })[];
}

export function UsageTable({ columns, footer, nameLabel, rows }: UsageTableProps): JSX.Element {
  return (
    <table className="w-full text-left text-control">
      <thead className="text-caption text-muted-foreground">
        <tr className="glass-divider border-b">
          <th className="py-1.5 pr-3 font-medium" scope="col">{nameLabel}</th>
          {columns.map((column) => (
            <th key={column} className="py-1.5 pl-3 text-right font-medium" scope="col">{column}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id} className="glass-divider border-b last:border-b-0">
            <th className="max-w-0 truncate py-2 pr-3 font-medium" scope="row" title={row.label}>{row.label}</th>
            {row.values.map((value, index) => (
              <td key={columns[index]} className="whitespace-nowrap py-2 pl-3 text-right tabular-nums">{value}</td>
            ))}
          </tr>
        ))}
      </tbody>
      {footer ? (
        <tfoot>
          <tr className="glass-divider border-t">
            <th className="py-2 pr-3 font-semibold" scope="row">{footer.label}</th>
            {footer.values.map((value, index) => (
              <td key={columns[index]} className="whitespace-nowrap py-2 pl-3 text-right font-semibold tabular-nums">
                {value}
              </td>
            ))}
          </tr>
        </tfoot>
      ) : null}
    </table>
  );
}
