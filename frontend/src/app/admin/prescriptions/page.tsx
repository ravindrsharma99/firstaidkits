"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ExternalLink, FileCheck2, HelpCircle, Loader2, XCircle } from "lucide-react";
import { api, ApiError } from "@/lib/api";
import { useToast } from "@/components/toast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AdminPageHeader, EmptyState, ErrorState, StatusBadge } from "../components";

type Action = "approve" | "reject" | "clarify";

export default function AdminPrescriptionsPage() {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const { toast } = useToast();
  const qc = useQueryClient();

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ["admin", "prescriptions"],
    queryFn: api.pendingPrescriptions,
  });

  const review = async (id: string, action: Action) => {
    const reason = (notes[id] || "").trim();
    if (action === "reject" && !reason) {
      toast("Add a note explaining why the prescription is rejected.", "error");
      return;
    }
    if (action === "reject" && !window.confirm("Reject this prescription? The customer will see your note.")) return;
    if (action === "approve" && !window.confirm("Approve this prescription?")) return;

    setBusyId(id);
    try {
      await api.reviewPrescription(id, { action, reason: reason || undefined });
      toast(
        action === "approve"
          ? "Prescription approved."
          : action === "reject"
          ? "Prescription rejected with your note."
          : "Clarification requested from the customer.",
        "success"
      );
      setNotes((n) => ({ ...n, [id]: "" }));
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["admin", "prescriptions"] }),
        qc.invalidateQueries({ queryKey: ["admin", "dashboard"] }),
      ]);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : "Could not review this prescription.", "error");
    } finally {
      setBusyId(null);
    }
  };

  if (isError) {
    return (
      <div>
        <AdminPageHeader title="Prescriptions" subtitle="Review customer uploads before their order can progress." />
        <ErrorState message="We couldn't load the pending prescription queue." onRetry={() => refetch()} />
      </div>
    );
  }

  if (isLoading || !data) {
    return (
      <div>
        <AdminPageHeader title="Prescriptions" subtitle="Review customer uploads before their order can progress." />
        <div className="space-y-4">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-40 skeleton" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div>
      <AdminPageHeader
        title="Prescriptions"
        subtitle="Pending uploads waiting for a decision. Approving lets the order move forward."
        action={
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            Refresh
          </Button>
        }
      />

      {data.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 className="h-6 w-6" />}
          title="Queue is clear"
          description="No prescriptions are waiting for review. New uploads will appear here."
        />
      ) : (
        <div className="space-y-4">
          {data.map((rx) => {
            const busy = busyId === rx.id;
            return (
              <div key={rx.id} className="rounded-xl border bg-white p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold">Prescription {rx.id.slice(0, 8)}…</p>
                      <StatusBadge status={rx.status} />
                      <Badge variant="secondary" className="uppercase">
                        {rx.document_type}
                      </Badge>
                    </div>
                    <dl className="mt-2 grid grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                      <div className="flex gap-2">
                        <dt className="text-muted-foreground">Customer:</dt>
                        <dd className="truncate font-mono text-xs" title={rx.user_id}>
                          {rx.user_id}
                        </dd>
                      </div>
                      <div className="flex gap-2">
                        <dt className="text-muted-foreground">Uploaded:</dt>
                        <dd>
                          {new Date(rx.created_at).toLocaleString("en-IN", {
                            day: "2-digit",
                            month: "short",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </dd>
                      </div>
                    </dl>
                  </div>
                  <a
                    href={rx.document_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-brand-300 bg-brand-50 px-3 py-2 text-sm font-medium text-brand-700 transition-colors hover:bg-brand-100"
                  >
                    <ExternalLink className="h-4 w-4" /> Open document
                  </a>
                </div>

                <div className="mt-4 flex flex-col gap-3 lg:flex-row lg:items-end">
                  <div className="flex-1">
                    <label htmlFor={`note-${rx.id}`} className="mb-1.5 block text-sm font-medium">
                      Reviewer note
                    </label>
                    <Input
                      id={`note-${rx.id}`}
                      placeholder="Required when rejecting — e.g. “image is blurred, please re-upload”"
                      value={notes[rx.id] ?? ""}
                      onChange={(e) => setNotes((n) => ({ ...n, [rx.id]: e.target.value }))}
                      disabled={busy}
                    />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="heal" onClick={() => review(rx.id, "approve")} disabled={busy}>
                      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Approve
                    </Button>
                    <Button variant="outline" onClick={() => review(rx.id, "clarify")} disabled={busy}>
                      <HelpCircle className="h-4 w-4" /> Ask for clarification
                    </Button>
                    <Button variant="destructive" onClick={() => review(rx.id, "reject")} disabled={busy}>
                      <XCircle className="h-4 w-4" /> Reject
                    </Button>
                  </div>
                </div>
                <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
                  <FileCheck2 className="h-3.5 w-3.5" /> Opens in a new tab — the document is served by the API with
                  your signed-in session.
                </p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
