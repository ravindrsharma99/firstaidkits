"use client";

// /admin/reviews — moderation queue. Defaults to pending reviews with a
// pending-count badge; approving recomputes the product's aggregate rating.

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, RefreshCw, Star, Trash2, X } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import type { AdminReview } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  AdminPageHeader,
  EmptyState,
  ErrorState,
  Pagination,
  TableSkeleton,
  inlineErrorClass,
} from "../components";

const PAGE_SIZE = 25;

type ReviewFilter = "pending" | "approved" | "all";

const FILTERS: { value: ReviewFilter; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "all", label: "All" },
];

function Stars({ value }: { value: number }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star
          key={n}
          className={cn("h-4 w-4", n <= value ? "text-amber-500" : "text-muted-foreground/40")}
          fill={n <= value ? "currentColor" : "none"}
        />
      ))}
    </span>
  );
}

export default function AdminReviewsPage() {
  const { toast } = useToast();
  const qc = useQueryClient();

  const [filter, setFilter] = useState<ReviewFilter>("pending");
  const [page, setPage] = useState(1);
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [rowError, setRowError] = useState<Record<string, string>>({});
  const [ratingInfo, setRatingInfo] = useState<Record<string, { avg: string | null; count: number | null }>>({});

  const isApproved = filter === "pending" ? false : filter === "approved" ? true : undefined;

  const reviewsQ = useQuery({
    queryKey: ["admin", "reviews", { filter, page }],
    queryFn: () => api.adminReviews({ is_approved: isApproved, page, page_size: PAGE_SIZE }),
  });

  const setError = (id: string, message?: string) =>
    setRowError((prev) => {
      const next = { ...prev };
      if (message) next[id] = message;
      else delete next[id];
      return next;
    });

  const moderate = async (review: AdminReview, approved: boolean) => {
    setRowBusy(review.id);
    setError(review.id);
    try {
      const saved = await api.adminModerateReview(review.id, { is_approved: approved });
      setRatingInfo((prev) => ({
        ...prev,
        [review.id]: { avg: saved.product_rating_avg, count: saved.product_rating_count },
      }));
      toast(
        approved
          ? `Review approved — ${review.product_name ?? "product"} now rates ${saved.product_rating_avg ?? "0.00"} from ${saved.product_rating_count ?? 0} review(s).`
          : "Review moved back to pending.",
        "success"
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["admin", "reviews"] }),
        qc.invalidateQueries({ queryKey: ["admin", "products"] }),
      ]);
    } catch (e) {
      const message = e instanceof ApiError ? e.message : "Could not update the review.";
      setError(review.id, message);
      toast(message, "error");
    } finally {
      setRowBusy(null);
    }
  };

  const removeReview = async (review: AdminReview) => {
    if (!window.confirm("Delete this review permanently? The product rating will be recalculated.")) return;
    setRowBusy(review.id);
    setError(review.id);
    try {
      await api.adminDeleteReview(review.id);
      toast("Review deleted.", "success");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["admin", "reviews"] }),
        qc.invalidateQueries({ queryKey: ["admin", "products"] }),
      ]);
    } catch (e) {
      const message = e instanceof ApiError ? e.message : "Could not delete the review.";
      setError(review.id, message);
      toast(message, "error");
    } finally {
      setRowBusy(null);
    }
  };

  const data = reviewsQ.data;

  return (
    <div>
      <AdminPageHeader
        title="Reviews"
        subtitle="Moderate customer reviews. Approving one immediately updates the product rating."
        action={
          <Button variant="outline" size="sm" onClick={() => reviewsQ.refetch()}>
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        }
      />

      <div role="tablist" aria-label="Review filters" className="mb-5 flex flex-wrap items-center gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            role="tab"
            aria-selected={filter === f.value}
            onClick={() => {
              setFilter(f.value);
              setPage(1);
            }}
            className={cn(
              "flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors",
              filter === f.value ? "border-brand-600 bg-brand-600 text-white" : "bg-white text-muted-foreground hover:bg-muted"
            )}
          >
            {f.label}
            {f.value === "pending" && data && (
              <Badge variant={filter === "pending" ? "secondary" : "warning"}>{data.pending_count}</Badge>
            )}
          </button>
        ))}
      </div>

      {reviewsQ.isError ? (
        <ErrorState message="We couldn't load the review queue." onRetry={() => reviewsQ.refetch()} />
      ) : reviewsQ.isLoading || !data ? (
        <TableSkeleton rows={5} />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={<Star className="h-6 w-6" />}
          title={filter === "pending" ? "Nothing to moderate" : "No reviews here"}
          description={
            filter === "pending"
              ? "Every review has been actioned. New submissions will appear here."
              : "No reviews match this filter."
          }
        />
      ) : (
        <>
          <ul className="space-y-3">
            {data.items.map((review) => {
              const busy = rowBusy === review.id;
              const info = ratingInfo[review.id];
              return (
                <li key={review.id} className="rounded-xl border bg-white p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <Stars value={review.rating} />
                        <Badge variant={review.is_approved ? "success" : "warning"}>
                          {review.is_approved ? "Approved" : "Pending"}
                        </Badge>
                        {review.is_verified_purchase && <Badge variant="info">Verified purchase</Badge>}
                      </div>
                      <p className="mt-1.5 text-sm font-semibold">{review.title || "(no title)"}</p>
                      <p className="mt-0.5 whitespace-pre-wrap text-sm text-muted-foreground">{review.body}</p>
                      <p className="mt-1.5 text-xs text-muted-foreground">
                        {review.product_name ?? `Product ${review.product_id.slice(0, 8)}…`} ·{" "}
                        {review.user_email ?? review.user_id.slice(0, 8)} ·{" "}
                        {review.created_at ? new Date(review.created_at).toLocaleDateString() : "—"}
                      </p>
                      {info && (
                        <p className="mt-1 text-xs font-medium text-heal-600">
                          Product rating now {info.avg ?? "0.00"} ({info.count ?? 0} review
                          {info.count === 1 ? "" : "s"})
                        </p>
                      )}
                      {rowError[review.id] && (
                        <p role="alert" className={cn(inlineErrorClass, "mt-2 flex items-start gap-1.5")}>
                          {rowError[review.id]}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-1">
                      {review.is_approved ? (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => moderate(review, false)}
                          disabled={busy}
                          aria-label="Move review back to pending"
                        >
                          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <X className="h-4 w-4" />}
                          Reject
                        </Button>
                      ) : (
                        <Button size="sm" onClick={() => moderate(review, true)} disabled={busy} aria-label="Approve review">
                          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                          Approve
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => removeReview(review)}
                        disabled={busy}
                        aria-label="Delete review"
                        className="text-alert-600 hover:bg-alert-500/10 hover:text-alert-600"
                      >
                        <Trash2 className="h-4 w-4" /> Delete
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
          <Pagination page={data.page} pages={data.pages} total={data.total} onPageChange={setPage} />
        </>
      )}

      <p className="mt-4 text-xs text-muted-foreground">
        Rejecting a review marks it unapproved (hidden from the storefront) rather than deleting it — use Delete only
        for spam.
      </p>
    </div>
  );
}
