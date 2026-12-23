import { Card } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

export type P75Column = { key: string; label: string };
export type P75Row = {
  key: string;
  /** Row heading; when any row has one, a leading heading column is added. */
  label?: string;
  cells: Record<string, string>;
};

/** Card with one column per p75-only CrUX metric (no histogram, so no good/poor chart). */
export function P75MetricsTable({
  title,
  columns,
  rows,
  className,
  dateRange,
  note,
}: {
  title: string;
  columns: readonly P75Column[];
  rows: readonly P75Row[];
  className?: string;
  dateRange?: string;
  note?: string;
}) {
  if (!columns.length || !rows.length) {
    return null;
  }
  const hasRowLabels = rows.some((row) => row.label);
  return (
    <Card className={cn("flex-1 gap-0 py-0", className)}>
      <div className="text-md text-center font-bold">{title}</div>
      {dateRange && (
        <div className="text-xs text-center text-muted-foreground mb-1">{dateRange}</div>
      )}
      {note && <div className="text-xs text-center text-muted-foreground mb-1">{note}</div>}
      <Table>
        <TableHeader className="pt-2">
          <TableRow>
            {hasRowLabels ? <TableHead className="h-4" /> : null}
            {columns.map(({ key, label }) => (
              <TableHead key={key} className="h-4">
                {label}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={row.key}>
              {hasRowLabels ? (
                <TableHead scope="row" className="h-4">
                  {row.label}
                </TableHead>
              ) : null}
              {columns.map(({ key }) => (
                <TableCell key={key} className="h-4">
                  {row.cells[key]}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Card>
  );
}
