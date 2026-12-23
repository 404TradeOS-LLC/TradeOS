"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";
import { resolveTodayHeroStyle, type TodayHeroStyle } from "@/lib/today-hero-style";
import type { TodayHeroPhoto } from "@/lib/today-model";
import type { TodayHeroStatus } from "./today-hero-model";

interface TodayHeroProps {
  style: TodayHeroStyle;
  eyebrow: string;
  dateLine: string;
  greetingLine: ReactNode;
  /** Primary next-action control, shared by every style. */
  action: ReactNode;
  photo?: TodayHeroPhoto | null;
  status: TodayHeroStatus;
  formatCurrency: (value: number) => string;
}

/**
 * Today hero in the user's chosen style (Settings picker, 2026-12-23).
 * "plain" is the canonical-frame hero and the default; photo styles
 * fall back to it when today's job has no stored photo. All styles
 * keep the same headline, date, greeting and next action — only the
 * presentation changes.
 */
export function TodayHero({ style, eyebrow, dateLine, greetingLine, action, photo, status, formatCurrency }: TodayHeroProps) {
  const resolved = resolveTodayHeroStyle(style, Boolean(photo));

  if (resolved === "job-photo" && photo) {
    return (
      <section className="today-hero today-hero-photo-card">
        <Link href={photo.href} className="today-hero-photo-link" aria-label={`Open ${photo.projectName ?? "today's job"}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.url} alt="" className="today-hero-photo-img" />
          <span className="today-hero-photo-overlay">
            <span className="today-eyebrow today-hero-on-photo">{eyebrow}</span>
            <span className="today-hero-photo-title">Today<span className="text-primary">.</span></span>
            <span className="today-hero-photo-meta">{dateLine}{photo.projectName ? ` · ${photo.projectName}` : ""}</span>
          </span>
        </Link>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">{greetingLine}</p>
        {action}
      </section>
    );
  }

  if (resolved === "photo-strip" && photo) {
    return (
      <section className="today-hero today-hero-strip">
        <Link href={photo.href} className="today-hero-strip-link" aria-label={`Open ${photo.projectName ?? "today's job"}`}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={photo.url} alt="" className="today-hero-strip-img" />
          <span className="today-hero-strip-overlay">
            <span className="today-eyebrow today-hero-on-photo">{eyebrow}</span>
            <span className="today-hero-strip-title">Today<span className="text-primary">.</span></span>
          </span>
        </Link>
        <p className="mt-2 text-xs text-muted-foreground">{dateLine}{photo.projectName ? ` · ${photo.projectName}` : ""}</p>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">{greetingLine}</p>
        {action}
      </section>
    );
  }

  if (resolved === "status") {
    return (
      <section className="today-hero today-hero-status">
        <p className="today-eyebrow">{eyebrow}</p>
        <h1 className="today-hero-status-headline">
          {status.jobsToday} {status.jobsToday === 1 ? "job" : "jobs"} today
        </h1>
        <p className="today-hero-status-line">
          {status.amountDue != null ? <>{formatCurrency(status.amountDue)} due · </> : null}
          {status.blockers} {status.blockers === 1 ? "blocker" : "blockers"}
        </p>
        <p className="mt-2 text-xs text-muted-foreground">{dateLine}</p>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground">{greetingLine}</p>
        {action}
      </section>
    );
  }

  return (
    <section className="today-hero">
      <p className="today-eyebrow">{eyebrow}</p>
      <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight sm:text-4xl">Today<span className="text-primary">.</span></h1>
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
