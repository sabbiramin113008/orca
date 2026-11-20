import { HardDrive, ScrollText, SquareFunction, Table2, ListOrdered, type LucideIcon } from "lucide-react"
import type { CliService } from "@/lib/cli"

export interface ServiceDef {
  id: CliService
  label: string
  path: "/s3" | "/dynamodb" | "/sqs" | "/lambda" | "/logs"
  /** Second key of the `g <key>` shortcut (§6.2.6). */
  key: "s" | "d" | "q" | "l" | "c"
  /** What a resource is called, for empty states. */
  noun: string
  icon: LucideIcon
}

// Plain lucide icons only: no AWS logos or service icons (§10).
export const SERVICES: readonly ServiceDef[] = [
  { id: "s3", label: "S3", path: "/s3", key: "s", noun: "bucket", icon: HardDrive },
  { id: "dynamodb", label: "DynamoDB", path: "/dynamodb", key: "d", noun: "table", icon: Table2 },
  { id: "sqs", label: "SQS", path: "/sqs", key: "q", noun: "queue", icon: ListOrdered },
  { id: "lambda", label: "Lambda", path: "/lambda", key: "l", noun: "function", icon: SquareFunction },
  { id: "logs", label: "CloudWatch Logs", path: "/logs", key: "c", noun: "log group", icon: ScrollText },
]

export function serviceFromPath(pathname: string): ServiceDef | undefined {
  return SERVICES.find((s) => pathname === s.path || pathname.startsWith(s.path + "/"))
}
