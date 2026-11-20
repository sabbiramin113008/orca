import { Command } from "cmdk"
import { Activity, Keyboard, Monitor, Moon, Server, Sun } from "lucide-react"
import type { ReactNode } from "react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import type { Instance } from "@/lib/api"
import { SERVICES, type ServiceDef } from "@/lib/services"
import type { ThemePreference } from "@/lib/theme"

export interface PaletteProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  instances: Instance[]
  onGo: (service: ServiceDef) => void
  onSelectInstance: (port: number) => void
  onToggleActivity: () => void
  onTheme: (t: ThemePreference) => void
  onShortcuts: () => void
}

function Item({ onSelect, icon, children, hint }: { onSelect: () => void; icon: ReactNode; children: ReactNode; hint?: string }) {
  return (
    <Command.Item onSelect={onSelect} className="flex h-9 cursor-pointer items-center gap-2 rounded-md px-2 text-sm data-[selected=true]:bg-accent">
      <span className="text-muted-foreground [&_svg]:size-4">{icon}</span>
      {children}
      {hint && <kbd className="mono ml-auto text-[10px] text-muted-foreground">{hint}</kbd>}
    </Command.Item>
  )
}

const GROUP = "[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-xs [&_[cmdk-group-heading]]:text-muted-foreground"

/** ⌘K palette (cmdk): jump to a service, switch instance, toggle the drawer or theme. */
export function CommandPalette(p: PaletteProps) {
  const run = (fn: () => void) => () => {
    p.onOpenChange(false)
    fn()
  }
  return (
    <Dialog open={p.open} onOpenChange={p.onOpenChange}>
      <DialogContent showCloseButton={false} className="top-24 translate-y-0 gap-0 p-0 sm:max-w-lg">
        <DialogTitle className="sr-only">Command palette</DialogTitle>
        <DialogDescription className="sr-only">Type to search commands, then press Enter.</DialogDescription>
        <Command label="Command palette">
          <Command.Input placeholder="Type a command or search…" className="h-11 w-full border-b bg-transparent px-3 text-sm outline-none placeholder:text-muted-foreground" />
          <Command.List className="max-h-80 overflow-auto p-1">
            <Command.Empty className="px-3 py-6 text-center text-muted-foreground">No results.</Command.Empty>
            <Command.Group heading="Go to" className={GROUP}>
              {SERVICES.map((s) => (
                <Item key={s.id} icon={<s.icon />} hint={`g ${s.key}`} onSelect={run(() => p.onGo(s))}>{s.label}</Item>
              ))}
            </Command.Group>
            {p.instances.length > 0 && (
              <Command.Group heading="Emulator instance" className={GROUP}>
                {p.instances.map((i) => (
                  <Item key={i.port} icon={<Server />} onSelect={run(() => p.onSelectInstance(i.port))}>
                    Switch to :{i.port} <span className="text-xs text-muted-foreground">({i.status})</span>
                  </Item>
                ))}
              </Command.Group>
            )}
            <Command.Group heading="View" className={GROUP}>
              <Item icon={<Activity />} onSelect={run(p.onToggleActivity)}>Toggle activity drawer</Item>
              <Item icon={<Monitor />} onSelect={run(() => p.onTheme("system"))}>Theme: follow system</Item>
              <Item icon={<Sun />} onSelect={run(() => p.onTheme("light"))}>Theme: light</Item>
              <Item icon={<Moon />} onSelect={run(() => p.onTheme("dark"))}>Theme: dark</Item>
              <Item icon={<Keyboard />} hint="?" onSelect={run(p.onShortcuts)}>Keyboard shortcuts</Item>
            </Command.Group>
          </Command.List>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
