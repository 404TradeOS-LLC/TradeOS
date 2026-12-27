"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ATHENA_ESTIMATE_DRAFT_KEY, ATHENA_REVIEW_NOTES_KEY, makeAthenaEstimateDraft, readAthenaReviewNotes } from "@/lib/athena-estimate-handoff";

export function AthenaReviewNotes({ canCreateEstimate, identity, initialNotes }: { canCreateEstimate: boolean; identity: string | null; initialNotes?: string[] }) {
  const router = useRouter();
  const [notes, setNotes] = useState<string[]>(initialNotes ?? []);
  const [loaded, setLoaded] = useState(Boolean(initialNotes) || !identity);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (initialNotes || !identity) return;
    let found: string[] | null = null;
    try { found = readAthenaReviewNotes(window.sessionStorage.getItem(ATHENA_REVIEW_NOTES_KEY), Date.now(), identity); } catch {}
    // Schedule outside the effect's synchronous render path (same pattern
    // as the Project scope form's handoff load).
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      if (found) setNotes(found);
      setLoaded(true);
    });
    return () => { cancelled = true; };
  }, [identity, initialNotes]);
  const chars = notes.map(n=>n.trim()).filter(Boolean).join("\n\n").length;
  const prepare = () => {
    if (!canCreateEstimate || !identity) return;
    const payload = makeAthenaEstimateDraft(notes, Date.now(), identity);
    if (!payload) { setError("These notes exceed the 4,000-character limit or are empty. Edit or remove a note, then retry."); return; }
    try { window.sessionStorage.setItem(ATHENA_ESTIMATE_DRAFT_KEY, payload); window.sessionStorage.removeItem(ATHENA_REVIEW_NOTES_KEY); router.push("/projects/new?intent=estimate#simpleScope"); }
    catch { setError("This browser blocked the transfer. Open Create → Estimate and paste your notes manually."); }
  };
  return (
    <main className="mx-auto w-full max-w-[1440px] px-4 py-6 sm:px-8">
      <p className="text-xs text-muted-foreground">TradeOS / Today / Athena / Review notes</p>
      <h1 className="mt-3 font-heading text-3xl font-semibold tracking-tight">Start an estimate from your notes</h1>
      <p className="mt-2 text-sm text-muted-foreground">Only notes you wrote. Edit or remove any note. Transfers only your typed notes into the Project scope form for review.</p>
      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,920px)_minmax(0,421px)]">
        <section aria-label="Editable estimate notes" className="rounded-2xl border border-border/70 bg-card p-4 sm:p-6">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Scope notes</p>
          {!loaded ? <p className="mt-4 text-sm text-muted-foreground">Loading notes…</p> : notes.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">No notes to review. Add notes in Athena first, then open Review notes. No Project, Estimate, or price is saved here.</p>
          ) : (
            <div className="mt-4 grid gap-4">
              {notes.map((note, i) => (
                <div key={i} className="rounded-xl border border-border/70 bg-background/70 p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <label htmlFor={`review-note-${i}`} className="text-xs font-semibold">Estimate note {i+1}</label>
                    <Button type="button" size="sm" variant="outline" aria-label={`Remove note ${i+1}`} onClick={() => { setNotes(notes.filter((_,j)=>j!==i)); setError(null); }}>Remove note</Button>
                  </div>
                  <Textarea id={`review-note-${i}`} aria-label={`Estimate note ${i+1}`} value={note} rows={3} onChange={e=>{const n=[...notes]; n[i]=e.target.value; setNotes(n); setError(null);}} />
                  <p className="mt-2 text-xs text-muted-foreground">Editable · contractor-authored only</p>
                </div>
              ))}
              <p className="text-xs text-muted-foreground">{chars.toLocaleString()} / 4,000 characters · no silent truncation</p>
              {canCreateEstimate && identity ? <div><Button type="button" onClick={prepare}>Review as estimate <ArrowRight className="ml-2 size-4" aria-hidden="true" /></Button>
              <p className="mt-2 text-xs text-muted-foreground">Next: review in the Project scope form.</p></div>
              : <p className="text-sm text-muted-foreground">For field roles, the estimate action is hidden.</p>}
              {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
            </div>
          )}
        </section>
        <aside className="h-fit rounded-2xl border border-border/70 bg-card p-5" aria-label="Transfer rules">
          <h2 className="font-heading text-lg font-semibold">Transfer rules</h2>
          <ul className="mt-3 grid gap-2 text-sm text-muted-foreground">
            <li>Requires permission to create estimates.</li>
            <li>Bound to the signed-in person and organization.</li>
            <li>Same browser tab · expires in five minutes.</li>
            <li>The Project form consumes the draft once.</li>
            <li>Nothing is saved until the form is submitted.</li>
            <li>No Project, Estimate, or price is saved here.</li>
          </ul>
        </aside>
      </div>
    </main>
  );
}
