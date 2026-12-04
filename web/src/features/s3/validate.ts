import type { BucketLocationConstraint } from "@aws-sdk/client-s3"
/**
 * Client-side hints for S3 bucket names (3-63 chars; lowercase letters, digits, dots, hyphens; start and
 * end with a letter or digit; not an IP address). Only a hint: the emulator has the final say, and its
 * error is shown verbatim if it disagrees.
 */
export function validateBucketName(name: string): string | null {
  if (name.length === 0) return null // no message until the user types
  if (name.length < 3) return "Use at least 3 characters."
  if (name.length > 63) return "Use at most 63 characters."
  if (/[A-Z]/.test(name)) return "Use lowercase letters only."
  if (!/^[a-z0-9.-]+$/.test(name)) return "Use only lowercase letters, digits, dots and hyphens."
  if (!/^[a-z0-9]/.test(name) || !/[a-z0-9]$/.test(name)) return "Start and end with a letter or digit."
  if (name.includes("..")) return "Do not use two dots in a row."
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(name)) return "Do not use an IP address."
  return null
}

export const isValidBucketName = (name: string): boolean => name.length > 0 && validateBucketName(name) === null

/** Outside `us-east-1`, CreateBucket must say which region the bucket belongs to. */
export function bucketLocation(region: string): { CreateBucketConfiguration?: { LocationConstraint: BucketLocationConstraint } } {
  return region === "us-east-1" ? {} : { CreateBucketConfiguration: { LocationConstraint: region as BucketLocationConstraint } }
}
