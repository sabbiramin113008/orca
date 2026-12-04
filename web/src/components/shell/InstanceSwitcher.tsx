import { useNavigate } from "@tanstack/react-router"
import { ChevronsUpDown } from "lucide-react"
import { HealthDot } from "@/components/shell/HealthDot"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useInstanceContext } from "@/lib/instance"

export function InstanceSwitcher() {
  const { instances, selected } = useInstanceContext()
  const navigate = useNavigate()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="w-full justify-between" aria-label={`${selected ? `127.0.0.1:${selected.port}` : "No emulator"}, switch emulator instance`}>
          <span className="flex min-w-0 items-center gap-2">
            {selected ? <HealthDot status={selected.status} /> : <HealthDot status="stopped" />}
            <span className="mono truncate">{selected ? `127.0.0.1:${selected.port}` : "No emulator"}</span>
          </span>
          <ChevronsUpDown className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-56">
        <DropdownMenuLabel>Emulator instances</DropdownMenuLabel>
        {instances.length === 0 && <div className="px-2 py-1.5 text-muted-foreground">None found</div>}
        {instances.map((i) => (
          <DropdownMenuItem key={i.port} onSelect={() => void navigate({ to: ".", search: (prev) => ({ ...prev, instance: i.port, region: undefined }) })}>
            <HealthDot status={i.status} />
            <span className="mono">:{i.port}</span>
            <span className="ml-auto text-xs text-muted-foreground">{i.status}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
