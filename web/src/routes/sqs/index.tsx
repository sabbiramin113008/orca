import { createFileRoute } from "@tanstack/react-router"
import { QueuesPage } from "@/features/sqs/QueuesPage"

export const Route = createFileRoute("/sqs/")({
  component: QueuesPage,
})
