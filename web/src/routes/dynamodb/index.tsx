import { createFileRoute } from "@tanstack/react-router"
import { TablesPage } from "@/features/dynamodb/TablesPage"

export const Route = createFileRoute("/dynamodb/")({
  component: TablesPage,
})
