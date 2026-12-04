import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router"
import { useEffect, useMemo, useRef, useState } from "react"
import { EmptyState } from "@/components/EmptyState"
import { ErrorState } from "@/components/ErrorState"
import { ActivityDrawer } from "@/components/shell/ActivityDrawer"
import { CommandPalette } from "@/components/shell/CommandPalette"
import { NoInstance } from "@/components/shell/NoInstance"
import { ShortcutsDialog } from "@/components/shell/ShortcutsDialog"
import { Sidebar } from "@/components/shell/Sidebar"
import { StatusBar } from "@/components/shell/StatusBar"
import { TopBar } from "@/components/shell/TopBar"
import { Skeleton } from "@/components/ui/skeleton"
import { ActivityContext, useActivityStream } from "@/lib/activity"
import { ApiError } from "@/lib/api"
import { REGION } from "@/lib/aws"
import { useHotkeys } from "@/lib/hotkeys"
import { InstanceContext, useInstancesQuery, useMetaQuery, useRestartWatcher, type InstanceContextValue } from "@/lib/instance"
import { SERVICES, serviceFromPath, type ServiceDef } from "@/lib/services"
import { useTheme } from "@/lib/theme"

export function Shell({ instanceParam, regionParam }: { instanceParam: number | undefined; regionParam?: string | undefined }) {
  const navigate = useNavigate()
  const instancesQuery = useInstancesQuery()
  const metaQuery = useMetaQuery()
  const activity = useActivityStream()
  const { preference, setPreference } = useTheme()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const [activityOpen, setActivityOpen] = useState(false)

  // A single-page app must tell assistive technology that the "page" changed: update the title, and move focus
  // to the content (WCAG 2.4.2, 2.4.3). Filters and other search-param changes keep the same pathname, so they
  // never steal focus.
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const firstPath = useRef(true)
  useEffect(() => {
    const svc = serviceFromPath(pathname)
    const resource = svc ? pathname.slice(svc.path.length).split("/").filter(Boolean).map(decodeURIComponent).at(-1) : undefined
    document.title = [resource, svc?.label, "Orca"].filter(Boolean).join(" · ")
    if (firstPath.current) firstPath.current = false
    else document.getElementById("main")?.focus({ preventScroll: true })
  }, [pathname])

  const instances = useMemo(() => instancesQuery.data ?? [], [instancesQuery.data])
  const selected = instances.find((i) => i.port === instanceParam)
  useRestartWatcher(instancesQuery.data)

  // The selected instance lives in the URL (§6.2.7). Pick a sensible one when it is missing or gone.
  useEffect(() => {
    if (selected || instances.length === 0) return
    const pick = instances.find((i) => i.status === "running") ?? instances[0]!
    void navigate({ to: ".", search: (prev) => ({ ...prev, instance: pick.port, region: undefined }), replace: true })
  }, [selected, instances, navigate])

  const go = (s: ServiceDef) => void navigate({ to: s.path, search: (prev) => prev })
  useHotkeys({
    onPalette: () => setPaletteOpen((o) => !o),
    onHelp: () => setHelpOpen(true),
    onGo: (key) => {
      const s = SERVICES.find((x) => x.key === key)
      if (s) go(s)
    },
    onFocusFilter: () => document.querySelector<HTMLInputElement>("[data-table-filter]")?.focus(),
  })

  const ctx: InstanceContextValue = {
    instances,
    selected,
    region: regionParam ?? selected?.region ?? REGION,
    isLoading: instancesQuery.isLoading,
    error: instancesQuery.error,
    refetch: () => void instancesQuery.refetch(),
    meta: metaQuery.data,
  }

  let content
  if (instancesQuery.isLoading) {
    content = (
      <div className="space-y-3 p-6" aria-busy="true" aria-label="Loading">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-4 w-80" />
        <Skeleton className="h-4 w-64" />
      </div>
    )
  } else if (instancesQuery.error) {
    const e = instancesQuery.error
    content =
      e instanceof ApiError && e.status === 401 ? (
        <EmptyState
          level={1}
          title="This browser session is not signed in to Orca"
          description="Open Orca with the launch URL printed in the terminal when it started. It carries a one-time token that sets the session cookie."
        />
      ) : (
        <ErrorState error={e} onRetry={ctx.refetch} />
      )
  } else if (!selected) {
    content = <NoInstance />
  } else {
    content = <Outlet />
  }

  return (
    <InstanceContext.Provider value={ctx}>
      <ActivityContext.Provider value={activity}>
        <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-background focus:px-3 focus:py-1.5">
          Skip to content
        </a>
        <div className="flex h-screen overflow-hidden">
          <Sidebar />
          <div className="flex min-w-0 flex-1 flex-col">
            <TopBar onPalette={() => setPaletteOpen(true)} theme={preference} onTheme={setPreference} />
            <main id="main" tabIndex={-1} className="min-h-0 flex-1 overflow-auto outline-none">
              {content}
            </main>
            {activityOpen && <ActivityDrawer onClose={() => setActivityOpen(false)} />}
            <StatusBar activityOpen={activityOpen} onToggleActivity={() => setActivityOpen((o) => !o)} />
          </div>
        </div>
        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          instances={instances}
          onGo={go}
          onSelectInstance={(port) => void navigate({ to: ".", search: (prev) => ({ ...prev, instance: port, region: undefined }) })}
          onToggleActivity={() => setActivityOpen((o) => !o)}
          onTheme={setPreference}
          onShortcuts={() => setHelpOpen(true)}
        />
        <ShortcutsDialog open={helpOpen} onOpenChange={setHelpOpen} />
      </ActivityContext.Provider>
    </InstanceContext.Provider>
  )
}
