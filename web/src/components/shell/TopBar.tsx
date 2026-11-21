import { Link, useRouterState } from "@tanstack/react-router"
import { Command, Monitor, Moon, Sun } from "lucide-react"
import { Fragment } from "react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { REGION } from "@/lib/aws"
import { serviceFromPath } from "@/lib/services"
import type { ThemePreference } from "@/lib/theme"

/** Breadcrumb from the URL: service, then the open resource (§5.1). */
export function Breadcrumb() {
  const pathname = useRouterState({ select: (s) => s.location.pathname })
  const service = serviceFromPath(pathname)
  if (!service) return <nav aria-label="Breadcrumb" />
  const rest = pathname.slice(service.path.length).split("/").filter(Boolean).map(decodeURIComponent)
  return (
    <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-sm">
      <Link to={service.path} search={(prev) => prev} className="text-muted-foreground hover:text-foreground">
        {service.label}
      </Link>
      {rest.map((part, i) => (
        <Fragment key={i}>
          <span className="text-muted-foreground" aria-hidden>/</span>
          <span className="mono truncate" aria-current={i === rest.length - 1 ? "page" : undefined}>{part}</span>
        </Fragment>
      ))}
    </nav>
  )
}

const NEXT: Record<ThemePreference, ThemePreference> = { system: "light", light: "dark", dark: "system" }
const ICON = { system: Monitor, light: Sun, dark: Moon }

export function TopBar({ onPalette, theme, onTheme }: { onPalette: () => void; theme: ThemePreference; onTheme: (t: ThemePreference) => void }) {
  const Icon = ICON[theme]
  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b px-4">
      <Breadcrumb />
      <div className="ml-auto flex items-center gap-2">
        {/* Fixed in v1 (§8.2.6), shown read-only. */}
        <Badge variant="outline" className="mono" title="Region is fixed in v1">{REGION}</Badge>
        <Button variant="outline" size="sm" onClick={() => onTheme(NEXT[theme])} aria-label={`Theme: ${theme}. Click to change.`} title={`Theme: ${theme}`}>
          <Icon />
        </Button>
        <Button variant="outline" size="sm" onClick={onPalette} aria-label="Search ⌘K, command palette" aria-keyshortcuts="Control+K Meta+K">
          <Command /> <span className="text-muted-foreground">Search</span>
          <kbd className="mono ml-1 text-[10px] text-muted-foreground">⌘K</kbd>
        </Button>
      </div>
    </header>
  )
}
