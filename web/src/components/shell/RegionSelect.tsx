import { useNavigate } from "@tanstack/react-router"
import { Check, ChevronsUpDown } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { regionChoices } from "@/lib/aws"
import { useInstanceContext } from "@/lib/instance"

/**
 * Region of the selected instance. SQS queues and DynamoDB tables live in one region each (the emulator keeps them
 * apart), so the console must say which one it is showing. The choice is the `region` URL parameter; without it the
 * instance's configured region is used, and picking that region again removes the parameter.
 */
export function RegionSelect() {
  const { selected, region } = useInstanceContext()
  const navigate = useNavigate()
  if (!selected) return null
  const fallback = selected.region
  const pick = (r: string) => void navigate({ to: ".", search: (prev) => ({ ...prev, region: r === fallback ? undefined : r }) })
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="sm" className="mono" aria-label={`Region ${region}, change region`} title="Region">
          {region}
          <ChevronsUpDown className="text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-80 w-56 overflow-y-auto">
        <DropdownMenuLabel>Region</DropdownMenuLabel>
        {regionChoices(region, fallback).map((r) => (
          <DropdownMenuItem key={r} onSelect={() => pick(r)}>
            <span className="mono">{r}</span>
            {r === fallback && <span className="text-xs text-muted-foreground">default</span>}
            {r === region && <Check className="ml-auto" aria-label="selected" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
