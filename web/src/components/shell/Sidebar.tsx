import { Link } from "@tanstack/react-router"
import { InstanceSwitcher } from "@/components/shell/InstanceSwitcher"
import { SERVICES } from "@/lib/services"
import { cn } from "@/lib/utils"

export function Sidebar() {
  return (
    <aside className="flex w-[var(--sidebar-w)] shrink-0 flex-col gap-3 border-r bg-sidebar p-3 text-sidebar-foreground" aria-label="Sidebar">
      <div className="px-1 pt-1 text-sm font-semibold tracking-tight">Orca</div>
      <InstanceSwitcher />
      <nav aria-label="Services" className="flex flex-col gap-0.5">
        {SERVICES.map((s) => (
          <Link
            key={s.id}
            to={s.path}
            search={(prev) => prev}
            activeProps={{ "aria-current": "page", className: "bg-sidebar-accent text-sidebar-accent-foreground font-medium" }}
            className={cn("flex h-8 items-center gap-2 rounded-md px-2 text-sm hover:bg-sidebar-accent/70")}
          >
            <s.icon className="size-4 text-muted-foreground" aria-hidden />
            {s.label}
            <kbd className="mono ml-auto text-[10px] text-muted-foreground">g {s.key}</kbd>
          </Link>
        ))}
      </nav>
    </aside>
  )
}
