import { useQuery } from "@tanstack/react-query"
import { api } from "@/api/client"

export const reviewFixReportKey = (label: string) => ["review-fix", label] as const

/** The latest Review and Fix report of a book (null when the stage never ran). */
export function useReviewFixReport(label: string) {
  return useQuery({
    queryKey: reviewFixReportKey(label),
    queryFn: () => api.getReviewFixReport(label),
    enabled: !!label,
  })
}
