import { lazy, Suspense } from "react"
import { Skeleton } from "@/components/ui/skeleton"
import type { JsonEditorProps } from "@/components/JsonEditorImpl"

// CodeMirror is only needed on edit screens, so it loads on demand and stays out of the main bundle.
const Impl = lazy(() => import("@/components/JsonEditorImpl"))

export function JsonEditor(props: JsonEditorProps) {
  return (
    <Suspense fallback={<Skeleton style={{ height: props.height ?? "320px" }} />}>
      <Impl {...props} />
    </Suspense>
  )
}
