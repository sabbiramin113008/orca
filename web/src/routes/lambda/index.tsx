import { createFileRoute } from "@tanstack/react-router"
import { FunctionsPage } from "@/features/lambda/FunctionsPage"

export const Route = createFileRoute("/lambda/")({
  component: FunctionsPage,
})
