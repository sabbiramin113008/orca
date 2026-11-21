import { createFileRoute } from "@tanstack/react-router"
import { FunctionPage } from "@/features/lambda/FunctionPage"

export const Route = createFileRoute("/lambda/$name")({
  component: Page,
})

function Page() {
  const { name } = Route.useParams()
  return <FunctionPage key={name} name={name} />
}
