import { EmptyState } from "@/components/EmptyState"
import { useInstanceContext } from "@/lib/instance"
import type { ServiceDef } from "@/lib/services"
import { toCliCommand } from "@/lib/cli"

const LIST_OP: Record<ServiceDef["id"], string> = {
  s3: "ListBuckets",
  dynamodb: "ListTables",
  sqs: "ListQueues",
  lambda: "ListFunctions",
  logs: "DescribeLogGroups",
}

/** Stand-in until the service's real views land in Phase 4. Shows the equivalent CLI command. */
export function ServicePlaceholder({ service, resource }: { service: ServiceDef; resource?: string }) {
  const { selected, region } = useInstanceContext()
  return (
    <div className="p-4">
      <h1 className="mb-1 text-lg font-medium">{resource ?? service.label}</h1>
      <EmptyState
        title={resource ? `${service.label}: ${resource}` : `${service.label} ${service.noun}s are not built yet`}
        description="This view arrives with the service screens. The CLI command below does the same thing today."
        {...(selected ? { cli: toCliCommand({ service: service.id, operation: LIST_OP[service.id], port: selected.port, region }) } : {})}
      />
    </div>
  )
}
