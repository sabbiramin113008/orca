import { createFileRoute } from "@tanstack/react-router"
import { ServicePlaceholder } from "@/features/ServicePlaceholder"
import { SERVICES } from "@/lib/services"

export const Route = createFileRoute("/dynamodb/")({
  component: () => <ServicePlaceholder service={SERVICES[1]!} />,
})
