import "@tanstack/react-table"

declare module "@tanstack/react-table" {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface ColumnMeta<TData, TValue> {
    /** CSS grid track, e.g. "120px" or "minmax(160px, 1fr)". Defaults to `minmax(120px, 1fr)`. */
    width?: string
    className?: string
  }
}
