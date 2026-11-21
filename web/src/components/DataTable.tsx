import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type RowSelectionState,
  type SortingState,
} from "@tanstack/react-table"
import { useVirtualizer } from "@tanstack/react-virtual"
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react"
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react"
import { EmptyState } from "@/components/EmptyState"
import { ErrorState } from "@/components/ErrorState"
import { Skeleton } from "@/components/ui/skeleton"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"

const ROW_HEIGHT = 36 // §6.2.2
const EMPTY: never[] = []

export interface DataTableProps<T> {
  /** Accessible name of the table. */
  ariaLabel: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  columns: ColumnDef<T, any>[]
  data: T[] | undefined
  isLoading?: boolean
  error?: unknown
  onRetry?: () => void
  /** Shown when there is no data at all (not when a filter hides every row). */
  empty: { title: string; description?: string; action?: ReactNode; cli?: string }
  getRowId?: (row: T, index: number) => string
  onRowClick?: (row: T) => void
  selectable?: boolean
  /** Rows for which the checkbox is offered (default: all). */
  canSelect?: (row: T) => boolean
  /** Controlled filter text (e.g. kept in the URL). When omitted the table keeps its own. */
  filter?: string
  onFilterChange?: (value: string) => void
  onSelectionChange?: (rows: T[]) => void
  filterPlaceholder?: string
  /** Extra controls next to the filter box (buttons, etc.). */
  toolbar?: ReactNode
  /** Height used before the first measurement; also what makes rows render in tests. */
  initialRect?: { width: number; height: number }
}

/**
 * The main view for every list (§6.2.2): virtualised, sortable, filterable with `/`, and with the four
 * designed states (loading skeleton, empty, error, populated).
 */
export function DataTable<T>({
  ariaLabel,
  columns,
  data,
  isLoading,
  error,
  onRetry,
  empty,
  getRowId,
  onRowClick,
  selectable,
  canSelect,
  filter: controlledFilter,
  onFilterChange,
  onSelectionChange,
  filterPlaceholder = "Filter",
  toolbar,
  initialRect = { width: 1000, height: 600 },
}: DataTableProps<T>) {
  const [sorting, setSorting] = useState<SortingState>([])
  const [ownFilter, setOwnFilter] = useState("")
  const filter = controlledFilter ?? ownFilter
  const setFilter = (v: string) => (onFilterChange ? onFilterChange(v) : setOwnFilter(v))
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({})

  const allColumns = useMemo<ColumnDef<T, unknown>[]>(() => {
    const base = columns as ColumnDef<T, unknown>[]
    if (!selectable) return base
    const select: ColumnDef<T, unknown> = {
      id: "__select",
      meta: { width: "36px" },
      enableSorting: false,
      header: ({ table }) => (
        <input
          type="checkbox"
          aria-label="Select all rows"
          checked={table.getIsAllRowsSelected()}
          ref={(el) => {
            if (el) el.indeterminate = table.getIsSomeRowsSelected()
          }}
          onChange={table.getToggleAllRowsSelectedHandler()}
        />
      ),
      cell: ({ row }) =>
        !row.getCanSelect() ? null : (
        <input
          type="checkbox"
          aria-label="Select row"
          checked={row.getIsSelected()}
          onClick={(e) => e.stopPropagation()}
          onChange={row.getToggleSelectedHandler()}
        />
      ),
    }
    return [select, ...base]
  }, [columns, selectable])

  const table = useReactTable({
    data: data ?? (EMPTY as T[]),
    columns: allColumns,
    state: { sorting, globalFilter: filter, rowSelection },
    onSortingChange: setSorting,
    onGlobalFilterChange: (u) => setFilter(typeof u === "function" ? u(filter) : u),
    onRowSelectionChange: setRowSelection,
    enableRowSelection: selectable ? (row) => (canSelect ? canSelect(row.original) : true) : false,
    sortDescFirst: false,
    ...(getRowId ? { getRowId } : {}),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  })

  useEffect(() => {
    if (!onSelectionChange) return
    onSelectionChange(table.getSelectedRowModel().rows.map((r) => r.original))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowSelection])

  const rows = table.getRowModel().rows
  const scrollRef = useRef<HTMLDivElement>(null)
  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
    initialRect,
  })

  const template = table
    .getVisibleLeafColumns()
    .map((c) => c.columnDef.meta?.width ?? "minmax(120px, 1fr)")
    .join(" ")
  const total = data?.length ?? 0

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape" && e.target instanceof HTMLInputElement) {
      setFilter("")
      e.target.blur()
      return
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
    const rowEl = (e.target as HTMLElement).closest<HTMLElement>("[data-row]")
    if (!rowEl) return
    const next = e.key === "ArrowDown" ? rowEl.nextElementSibling : rowEl.previousElementSibling
    if (next instanceof HTMLElement && next.dataset["row"] !== undefined) {
      e.preventDefault()
      next.focus()
    }
  }

  let body: ReactNode
  if (error) {
    body = <ErrorState error={error} {...(onRetry ? { onRetry } : {})} />
  } else if (isLoading) {
    body = (
      <div aria-busy="true" aria-label="Loading" data-testid="loading-rows">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="grid items-center gap-3 border-b px-3" style={{ height: ROW_HEIGHT, gridTemplateColumns: template }}>
            {table.getVisibleLeafColumns().map((c) => (
              <Skeleton key={c.id} className="h-3.5 w-3/4" />
            ))}
          </div>
        ))}
      </div>
    )
  } else if (total === 0) {
    body = <EmptyState {...empty} />
  } else if (rows.length === 0) {
    body = (
      <p className="px-4 py-10 text-center text-muted-foreground" data-testid="no-matches">
        No rows match “{filter}”.
      </p>
    )
  } else {
    body = (
      <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
        {virtual.getVirtualItems().map((v) => {
          const row = rows[v.index]!
          return (
            <div
              key={row.id}
              role="row"
              data-row=""
              aria-rowindex={v.index + 2}
              aria-selected={selectable ? row.getIsSelected() : undefined}
              tabIndex={onRowClick ? 0 : -1}
              onClick={onRowClick ? () => onRowClick(row.original) : undefined}
              onKeyDown={(e) => {
                if (onRowClick && e.key === "Enter" && e.target === e.currentTarget) onRowClick(row.original)
              }}
              className={cn(
                "absolute left-0 grid w-full items-center gap-3 border-b px-3 hover:bg-accent/60 focus-visible:bg-accent/60",
                onRowClick && "cursor-pointer",
                row.getIsSelected() && "bg-accent",
              )}
              style={{ height: ROW_HEIGHT, transform: `translateY(${v.start}px)`, gridTemplateColumns: template }}
            >
              {row.getVisibleCells().map((cell) => (
                <div key={cell.id} role="cell" className={cn("min-w-0 truncate", cell.column.columnDef.meta?.className)}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </div>
              ))}
            </div>
          )
        })}
      </div>
    )
  }

  const showTable = !error && !isLoading && total > 0 && rows.length > 0
  return (
    <div className="flex h-full min-h-0 flex-col" onKeyDown={onKeyDown}>
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <Input
          data-table-filter=""
          aria-label="Filter rows"
          placeholder={`${filterPlaceholder}  ( / )`}
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          className="h-7 max-w-64"
        />
        {filter && total > 0 && (
          <span className="text-xs text-muted-foreground">
            {rows.length} of {total}
          </span>
        )}
        <div className="ml-auto flex items-center gap-2">{toolbar}</div>
      </div>
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
        {/* role="table" may only contain rows, so the loading, empty and error states sit outside it. */}
        {showTable ? (
        <div role="table" aria-label={ariaLabel} aria-rowcount={total + 1}>
        {(
        <div
          role="row"
          aria-rowindex={1}
          className="sticky top-0 z-10 grid items-center gap-3 border-b bg-background px-3 text-xs font-medium text-muted-foreground"
          style={{ height: ROW_HEIGHT, gridTemplateColumns: template }}
        >
          {table.getFlatHeaders().map((h) => {
            const sorted = h.column.getIsSorted()
            const label = flexRender(h.column.columnDef.header, h.getContext())
            return (
              <div
                key={h.id}
                role="columnheader"
                aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none"}
                className="min-w-0 truncate"
              >
                {h.column.getCanSort() ? (
                  <button type="button" onClick={h.column.getToggleSortingHandler()} className="inline-flex items-center gap-1 hover:text-foreground">
                    {label}
                    {sorted === "asc" ? <ArrowUp className="size-3" /> : sorted === "desc" ? <ArrowDown className="size-3" /> : <ArrowUpDown className="size-3 opacity-40" />}
                  </button>
                ) : (
                  label
                )}
              </div>
            )
          })}
        </div>
        )}
        {body}
        </div>
        ) : (
          body
        )}
      </div>
    </div>
  )
}
