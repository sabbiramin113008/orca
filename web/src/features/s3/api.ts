import { CreateBucketCommand, DeleteBucketCommand, ListBucketsCommand, ListObjectsV2Command } from "@aws-sdk/client-s3"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { bucketLocation } from "@/features/s3/validate"
import { awsKey, useAws } from "@/lib/queries"

export interface BucketRow {
  name: string
  created: Date | undefined
}

export function useBuckets() {
  const { port, region, clients } = useAws()
  return useQuery({
    queryKey: awsKey(port, region, "s3", "buckets"),
    queryFn: async ({ signal }): Promise<BucketRow[]> => {
      const out = await clients.s3.send(new ListBucketsCommand({}), { abortSignal: signal })
      return (out.Buckets ?? []).map((b) => ({ name: b.Name ?? "", created: b.CreationDate }))
    },
  })
}

export function useCreateBucket() {
  const { port, region, clients } = useAws()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (Bucket: string) => clients.s3.send(new CreateBucketCommand({ Bucket, ...bucketLocation(region) })),
    onSuccess: () => qc.invalidateQueries({ queryKey: awsKey(port, region, "s3", "buckets") }),
  })
}

export function useDeleteBucket() {
  const { port, region, clients } = useAws()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (Bucket: string) => clients.s3.send(new DeleteBucketCommand({ Bucket })),
    onSuccess: () => qc.invalidateQueries({ queryKey: awsKey(port, region, "s3", "buckets") }),
  })
}

/** How many objects would block deleting this bucket. Counts up to one page (1000). */
export function useBucketObjectCount(bucket: string, enabled: boolean) {
  const { port, region, clients } = useAws()
  return useQuery({
    enabled,
    queryKey: awsKey(port, region, "s3", "buckets", bucket, "count"),
    gcTime: 0,
    queryFn: async () => {
      const out = await clients.s3.send(new ListObjectsV2Command({ Bucket: bucket, MaxKeys: 1000 }))
      return { count: out.KeyCount ?? out.Contents?.length ?? 0, more: out.IsTruncated === true }
    },
  })
}
