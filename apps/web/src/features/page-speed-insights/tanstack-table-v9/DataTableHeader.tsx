"use client";
import { type CSSProperties, type ReactNode } from "react";
import { TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  flexRender,
  Subscribe,
  type Header,
  type ReactTable,
  type RowData,
} from "@tanstack/react-table";
import { SortingButton } from "@/features/page-speed-insights/tanstack-table-v9/sortingButton";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ListFilter } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StringFilterHeader } from "@/features/page-speed-insights/tanstack-table-v9/StringFilterHeader";
import { RangeFilterInputs } from "@/features/page-speed-insights/JSUsage/jsUsageTableFilters";
import { ColumnResizer } from "@/features/page-speed-insights/tanstack-table-v9/columnResizer";
import { renderBoolean } from "@/features/page-speed-insights/lh-categories/renderBoolean";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { useFullWidthTables } from "@/features/page-speed-insights/tanstack-table-v9/fullWidthTables";
import { cn } from "@/lib/utils";
import type { StockFeatures } from "@/features/page-speed-insights/shared/tanstackStockTypes";

const columnSizeSelector = (state: {
  columnSizing: unknown;
  columnResizing: unknown;
  columnVisibility: unknown;
  columnOrder: unknown;
}) => ({
  columnSizing: state.columnSizing,
  columnResizing: state.columnResizing,
  columnVisibility: state.columnVisibility,
  columnOrder: state.columnOrder,
});

const DEFAULT_COMPACT_COLUMN_IDS = new Set(["expander"]);

export function DataTableHeader<TData extends RowData>({
  table,
}: {
  table: ReactTable<StockFeatures, TData>;
}) {
  return (
    <table.Subscribe selector={columnSizeSelector}>
      {() => (
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => {
            return (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <DataTableHead key={header.id} header={header} />
                ))}
              </TableRow>
            );
          })}
        </TableHeader>
      )}
    </table.Subscribe>
  );
}

export type DataTableHeadProps<TData extends RowData> = {
  header: Header<StockFeatures, TData, unknown>;
  className?: string;
  style?: CSSProperties;
  /** Column ids that render centered content without sort/filter/resizer chrome. */
  compactColumnIds?: ReadonlySet<string>;
};

function defaultHeaderCellStyle<TData extends RowData>(
  header: Header<StockFeatures, TData, unknown>,
): CSSProperties {
  const size = header.getSize();
  return {
    width: `${size}px`,
    minWidth: `${size}px`,
    maxWidth: `${size}px`,
  };
}

/**
 * Shared header cell: title + sort + filter + column resizer.
 * Compact columns (e.g. expander) only center the header content.
 */
export function DataTableHead<TData extends RowData>({
  header,
  className,
  style,
  compactColumnIds = DEFAULT_COMPACT_COLUMN_IDS,
}: DataTableHeadProps<TData>) {
  const fillWidth = useFullWidthTables();
  const isCompact = compactColumnIds.has(header.column.id);
  const columnSizeStyle =
    style ??
    (fillWidth
      ? isCompact
        ? {
            width: `${header.getSize()}px`,
            minWidth: `${header.getSize()}px`,
            maxWidth: `${header.getSize()}px`,
          }
        : { minWidth: `${header.getSize()}px` }
      : defaultHeaderCellStyle(header));

  return (
    <TableHead className={cn("relative overflow-hidden", className)} style={columnSizeStyle}>
      {isCompact ? (
        <div className="flex items-center justify-center py-1">
          {flexRender(header.column.columnDef.header, header.getContext())}
        </div>
      ) : (
        <>
          {/*
            Keep sort/filter beside the title. justify-between + full-width columns
            parks controls at the far right edge (easy to miss / feels broken).
          */}
          <div className="flex min-w-0 flex-row flex-wrap items-center justify-start gap-x-2 gap-y-1">
            <div className="min-w-0 overflow-hidden text-ellipsis *:truncate">
              {flexRender(header.column.columnDef.header, header.getContext())}
            </div>
            <div className="flex shrink-0 flex-row items-center gap-1">
              <SortingButton header={header} />
              <FilterPopover header={header} />
            </div>
          </div>
          <ColumnResizer header={header} />
        </>
      )}
    </TableHead>
  );
}

function FilterPopover<TData extends RowData>({
  header,
}: {
  header: Header<StockFeatures, TData, unknown>;
}) {
  if (!header.column.getCanFilter()) {
    return null;
  }
  const filterType = header.column.columnDef.filterFn as string;
  const map: Record<string, () => ReactNode> = {
    includesString: () => <StringFilterHeader column={header.column} name={""} />,
    booleanFilterFn: () => <CheckBoxFilter header={header} />,
    // Re-render on filter changes so the inputs and Reset reflect the live filter value.
    inNumberRange: () => (
      <Subscribe source={header.getContext().table.atoms.columnFilters}>
        {() => <RangeFilterInputs column={header.column} />}
      </Subscribe>
    ),
  };
  if (!(filterType in map)) {
    return null;
  }

  const filterComponent = map[filterType];
  const title = header.column.columnDef.header;
  const columnName = typeof title === "string" && title.trim() ? title : header.column.id;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant={"ghost"} size={"icon"} aria-label={`Filter ${columnName}`}>
          <ListFilter aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent>
        <div className="border-muted-foreground/30 flex max-h-72 flex-col overflow-y-auto rounded-sm border bg-popover p-4">
          {filterComponent()}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function CheckBoxFilter<TData extends RowData>({
  header,
}: {
  header: Header<StockFeatures, TData, unknown>;
}) {
  const col = header.column;
  const table = header.getContext().table;
  const sortedUniqueValues = Array.from(col?.getFacetedUniqueValues()?.keys() || [])
    .sort()
    .slice(0, 5000);

  return (
    <Subscribe source={table.atoms.columnFilters}>
      {() => {
        const filterValue = (col.getFilterValue() as boolean[]) || [...sortedUniqueValues];

        return (
          <div className="flex flex-col gap-2">
            {sortedUniqueValues.map((v) => {
              return (
                <Label key={`${v}`} className="flex flex-row items-center gap-3">
                  <Checkbox
                    checked={
                      filterValue.length ? filterValue.findIndex((a) => !!a === !!v) > -1 : true
                    }
                    onCheckedChange={(checked: unknown) => {
                      col.setFilterValue((oldValue: boolean[] | undefined) => {
                        const previousValue = oldValue?.length ? oldValue : [...sortedUniqueValues];
                        return checked
                          ? [...new Set([...previousValue, !!v])]
                          : previousValue?.filter((a) => !!a !== !!v);
                      });
                    }}
                  ></Checkbox>
                  {typeof v === "string" ? v : renderBoolean(!!v)}
                </Label>
              );
            })}
          </div>
        );
      }}
    </Subscribe>
  );
}
