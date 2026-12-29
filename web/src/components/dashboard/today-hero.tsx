"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { useState, type ReactNode } from "react";
import { resolveTodayHeroStyle, type TodayHeroStyle } from "@/lib/today-hero-style";
import type { TodayHeroPhoto } from "@/lib/today-model";
import type { TodayHeroStatus } from "./today-hero-model";

interface TodayHeroProps {
  style: TodayHeroStyle;
  eyebrow: string;
  dateLine: string;
  greetingLine: ReactNode;
  /** Optional primary control, shared by every style. The simplified
   *  Today status strip passes none: the next action already renders
   *  once as the top Needs You row. */
  action?: ReactNode;
  photo?: TodayHeroPhoto | null;
  status: TodayHeroStatus;
  formatCurrency: (value: number) => string;
}

/**
 * Today hero in the user's chosen style (Settings picker, 2026-12-23).
 * "plain" is the canonical-frame hero and the default; photo styles
 * fall back to it when today's job has no stored photo — or when the
 * photo itself fails to load (deleted after Today loaded its metadata,
 * proxy 404): the stored preference is untouched, and a different
 * photo URL gets a fresh load attempt. All styles keep the same
 * headline, date, greeting and next action — only the presentation
 * changes. Every style carries the page <h1> (visually hidden in the
 * photo styles, where the overlay title is decorative duplication).
 */
export function TodayHero({ style, eyebrow, dateLine, greetingLine, action, photo, status, formatCurrency }: TodayHeroProps) {
  const [failedPhotoUrl, setFailedPhotoUrl] = useState<string | null>(null);
  const usablePhoto = photo && photo.url !== failedPhotoUrl ? photo : null;
  const resolved = resolveTodayHeroStyle(style, Boolean(usablePhoto));

  if (resolved === "job-photo" && usablePhoto) {
    return (
      <section className="today-hero today-hero-photo-card">
        <h1 className="sr-only">Today.</h1>
        <Link href={usablePhoto.href} className="today-hero-photo-link" aria-label={`Open ${usablePhoto.projectName ?? "today's job"}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={usablePhoto.url} alt="" className="today-hero-photo-img" onError={() => setFailedPhotoUrl(usablePhoto.url)} />
          <span className="today-hero-photo-overlay" aria-hidden="true">
            <span className="today-eyebrow today-hero-on-photo">{eyebrow}</span>
            <span className="today-hero-photo-title">Today<span className="text-accent-foreground">.</span></span>
            <span className="today-hero-photo-meta">{dateLine}{usablePhoto.projectName ? ` · ${usablePhoto.projectName}` : ""}</span>
          </span>
        </Link>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">{greetingLine}</p>
        {action}
      </section>
    );
  }

  if (resolved === "photo-strip" && usablePhoto) {
    return (
      <section className="today-hero today-hero-strip">
        <h1 className="sr-only">Today.</h1>
        <Link href={usablePhoto.href} className="today-hero-strip-link" aria-label={`Open ${usablePhoto.projectName ?? "today's job"}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={usablePhoto.url} alt="" className="today-hero-strip-img" onError={() => setFailedPhotoUrl(usablePhoto.url)} />
          <span className="today-hero-strip-overlay" aria-hidden="true">
            <span className="today-eyebrow today-hero-on-photo">{eyebrow}</span>
            <span className="today-hero-strip-title">Today<span className="text-accent-foreground">.</span></span>
          </span>
        </Link>
        <p className="mt-2 text-xs text-muted-foreground">{dateLine}{usablePhoto.projectName ? ` · ${usablePhoto.projectName}` : ""}</p>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">{greetingLine}</p>
        {action}
      </section>
    );
  }

  if (resolved === "status") {
    const incomplete =
      status.jobsTodayIncomplete || status.amountDueIncomplete || status.blockersIncomplete;
    return (
      <section className="today-hero today-hero-status">
        <p className="today-eyebrow">{eyebrow}</p>
        <h1 className="today-hero-status-headline">
          {status.jobsToday == null
            ? "Jobs today unavailable"
            : `${status.jobsToday}${status.jobsTodayIncomplete ? "+" : ""} ${status.jobsToday === 1 && !status.jobsTodayIncomplete ? "job" : "jobs"} today`}
        </h1>
        <p className="today-hero-status-line">
          {status.amountDue != null ? <>{formatCurrency(status.amountDue)}{status.amountDueIncomplete ? "+" : ""} due · </> : null}
          {status.blockers == null
            ? "blockers unavailable"
            : `${status.blockers}${status.blockersIncomplete ? "+" : ""} ${status.blockers === 1 && !status.blockersIncomplete ? "blocker" : "blockers"}`}
        </p>
        {incomplete ? (
          <p className="mt-1 text-xs text-muted-foreground">Some sources didn&apos;t fully load — counts marked + are minimums.</p>
        ) : null}
        <p className="mt-2 text-xs text-muted-foreground">{dateLine}</p>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">{greetingLine}</p>
        {action}
      </section>
    );
  }

  return (
    <section className="today-hero">
      <p className="today-eyebrow">{eyebrow}</p>
      <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">Today<span className="text-accent-foreground">.</span></h1>
      <p className="mt-2 text-xs text-muted-foreground">{dateLine}</p>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">{greetingLine}</p>
      {action}
    </section>
  );
}

export function TodayHeroAction({ label, onClick, href }: { label: string; onClick?: () => void; href?: string }) {
  if (href) {
    return <Link href={href} className="today-primary mt-4">{label}<ArrowRight size={16} /></Link>;
  }
  return <button className="today-primary mt-4" type="button" onClick={onClick}>{label}<ArrowRight size={16} /></button>;
}
