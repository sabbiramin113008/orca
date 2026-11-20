import { createFileRoute } from "@tanstack/react-router"
import { BucketsPage } from "@/features/s3/BucketsPage"

export const Route = createFileRoute("/s3/")({
  component: BucketsPage,
})
