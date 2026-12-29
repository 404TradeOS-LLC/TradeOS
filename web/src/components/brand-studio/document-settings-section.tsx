"use client";

/**
 * Document settings (Figma 1503:3243 desktop / 1503:3372 mobile, TARGET
 * Dec 27) — built dark/local on the Copperline stack, not shipped.
 *
 * Route correction: the frames assume /brand-studio/documents, which
 * does not exist. This is a card/section inside the existing
 * BrandStudioConsole at /brand-studio#document-settings, riding the
 * console's saveAll() bundle + cache revalidation.
 *
 * Cover picture boundary: there is deliberately NO org-level picker
 * here. A cover picture is a stored reference {projectId, fileId}
 * pinned to the document's own project (#870), so it is picked per
 * estimate in the proposal flow (CoverPicturePicker); this card only
 * explains that and previews the picture / sketch / no-cover states
 * with synthetic Demo data. Never a URL.
 *
 * Header/line color reuses BrandProfile.accentColor (default copper
 * #C98460 per Billy Dec 26 + frame copy; frame fills render token
 * #A2603C — copy/default governs). Swatches are mid-tone only and all
 * pass the luminance refusal rule; a refused custom hex keeps the
 * previous color, mirroring the server.
 */
import { useState } from "react";
import {
  HEADER_LINE_COLOR_DEFAULT,
  HEADER_LINE_COLOR_SWATCHES,
  coverModeForIncludeCover,
  coverModeIncludesCover,
  headerLineColorRefusal,
  normalizeHexColor,
  type HeaderLineColorRefusal,
} from "@/lib/brand-studio";

const PAPER = "#F7F5F1";
const PAPER_ELEVATED = "#FFFDF8";
const DIVIDER = "#DBD6CD";
const MUTED = "#5D5D58";
const GRAPHITE = "#242628";
const CHARCOAL = "#222426";
const COPPER_DEEP = "#774229";
const SUCCESS = "#177454";
const WARNING = "#A36717";

type PictureState = "picture" | "sketch";

export interface DocumentSettingsSectionProps {
  accentColor: string;
  defaultCoverMode: string;
  companyDisplayName: string;
  email: string;
  onAccentChange: (value: string) => void;
  onCoverModeChange: (value: string) => void;
  onSave: () => void;
  isSaving: boolean;
}

export function DocumentSettingsSection({
  accentColor,
  defaultCoverMode,
  companyDisplayName,
  email,
  onAccentChange,
  onCoverModeChange,
  onSave,
  isSaving,
}: DocumentSettingsSectionProps) {
  const includeCover = coverModeIncludesCover(defaultCoverMode);
  const [rememberedCoverMode, setRememberedCoverMode] = useState(
    defaultCoverMode && defaultCoverMode !== "none" ? defaultCoverMode : "editorial",
  );
  const [pictureState, setPictureState] = useState<PictureState>("picture");
  // Custom-hex draft is keyed to the accent it was typed against: when
  // the color changes elsewhere (swatch, Colors card, a committed valid
  // hex) the stale draft drops and the committed color shows. A refused
  // draft keeps its base, so it stays visible while previous is kept.
  const [hexDraft, setHexDraft] = useState<{ base: string; value: string } | null>(null);
  const customHex =
    hexDraft && hexDraft.base === accentColor
      ? hexDraft.value
      : accentColor || HEADER_LINE_COLOR_DEFAULT;
  const [refused, setRefused] = useState<HeaderLineColorRefusal | null>(null);

  const previousColor =
    headerLineColorRefusal(accentColor) || !normalizeHexColor(accentColor)
      ? HEADER_LINE_COLOR_DEFAULT
      : normalizeHexColor(accentColor)!;
  const previewAccent = previousColor;
  const customInvalid =
    customHex.trim() !== "" && normalizeHexColor(customHex) === null;

  function toggleCover(next: boolean) {
    if (next) {
      onCoverModeChange(coverModeForIncludeCover(true, rememberedCoverMode));
    } else {
      if (defaultCoverMode && defaultCoverMode !== "none") {
        setRememberedCoverMode(defaultCoverMode);
      }
      onCoverModeChange(coverModeForIncludeCover(false));
    }
  }

  function pickSwatch(hex: string) {
    setRefused(null);
    setHexDraft(null);
    onAccentChange(hex);
  }

  function changeCustomHex(value: string) {
    setHexDraft({ base: accentColor, value });
    if (value.trim() === "") {
      // Clearing commits on blur (empty = default copper), so typing a
      // replacement hex is not clobbered by the default reappearing.
      setRefused(null);
      return;
    }
    const refusal = headerLineColorRefusal(value);
    if (refusal) {
      // REFUSED: previous color kept, refused value is not committed
      // (and therefore never saved). Server mirrors this on save.
      setRefused(refusal);
      return;
    }
    if (normalizeHexColor(value)) {
      setRefused(null);
      onAccentChange(normalizeHexColor(value)!);
    }
  }

  return (
    <section id="document-settings" aria-label="Document settings" style={{ color: GRAPHITE }}>
      <p style={{ color: COPPER_DEEP }} className="text-[11px] font-semibold uppercase tracking-[0.18em]">
        Brand Studio
      </p>
      <h2 className="mt-1 text-2xl font-medium tracking-tight lg:text-3xl" style={{ fontFamily: "'Space Grotesk', sans-serif" }}>
        Document settings
      </h2>
      <p className="mt-1 text-[13px]" style={{ color: MUTED }}>
        Copperline estimate documents · {companyDisplayName || "Demo Construction"} ({email || "demo@example.com"})
      </p>

      <div className="mt-4 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_440px]">
        <div className="grid gap-4">
          {/* Card A — Include cover page */}
          <div className="rounded-xl border p-5" style={{ background: PAPER_ELEVATED, borderColor: DIVIDER }}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-base font-semibold">Include cover page</h3>
                <p className="mt-1 text-[13px]" style={{ color: MUTED }}>
                  Default ON. Turn off to leave the cover out — the estimate head becomes page 1.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={includeCover}
                  aria-label="Include cover page"
                  onClick={() => toggleCover(!includeCover)}
                  className="relative h-[30px] w-[52px] rounded-full transition-colors"
                  style={{ background: includeCover ? previewAccent : DIVIDER }}
                >
                  <span
                    className="absolute top-[3px] h-6 w-6 rounded-full bg-white shadow transition-all"
                    style={{ left: includeCover ? 25 : 3 }}
                  />
                </button>
                <span
                  className="rounded-full px-2 py-1 text-[10px] font-semibold text-white"
                  style={{ background: includeCover ? SUCCESS : MUTED }}
                >
                  {includeCover ? "ON · default" : "OFF"}
                </span>
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between gap-4 rounded-lg border px-3 py-2.5" style={{ background: PAPER, borderColor: DIVIDER }}>
              <div>
                <p className="text-[13px] font-semibold">Off state — no cover</p>
                <p className="text-xs" style={{ color: MUTED }}>
                  Estimate opens on the estimate head (page 1). Picture picker is hidden.
                </p>
              </div>
              <span aria-hidden className="relative h-[30px] w-[52px] shrink-0 rounded-full" style={{ background: DIVIDER }}>
                <span className="absolute top-[3px] h-6 w-6 rounded-full bg-white shadow" style={{ left: 3 }} />
              </span>
            </div>
          </div>

          {/* Card B — Cover picture (explanation + synthetic preview states) */}
          <div className="rounded-xl border p-5" style={{ background: PAPER_ELEVATED, borderColor: DIVIDER }}>
            <h3 className="text-base font-semibold">Cover picture</h3>
            <p className="mt-1 text-[13px]" style={{ color: MUTED }}>
              Picked per estimate from that project&apos;s stored files — saved as a stored reference {"{ projectId, fileId }"} only, never a URL.
              There is no org-level picture: a reference only renders on its own project.
            </p>
            {includeCover ? (
              <>
                <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Cover picture preview state">
                  {(
                    [
                      ["picture", "With picture"],
                      ["sketch", "No picture — sketch fallback"],
                    ] as Array<[PictureState, string]>
                  ).map(([state, label]) => (
                    <button
                      key={state}
                      type="button"
                      aria-pressed={pictureState === state}
                      onClick={() => setPictureState(state)}
                      className="rounded-lg border px-3 py-2 text-[13px] font-semibold"
                      style={
                        pictureState === state
                          ? { background: previewAccent, borderColor: previewAccent, color: PAPER_ELEVATED }
                          : { background: PAPER_ELEVATED, borderColor: DIVIDER, color: GRAPHITE }
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {pictureState === "picture" ? <BlueprintPanel /> : <SketchPanel />}
                <p className="mt-3 text-xs" style={{ color: MUTED }}>
                  No URL field by design: external links are never fetched at render. No picture → sketch fallback (see cover preview).
                  Choose the file on the proposal PDF preview for that estimate.
                </p>
              </>
            ) : (
              <div className="mt-3 rounded-lg border px-3 py-2.5" style={{ background: PAPER, borderColor: DIVIDER }}>
                <p className="text-[13px] font-semibold">Picture picker is hidden</p>
                <p className="text-xs" style={{ color: MUTED }}>
                  Cover is off, so no picture is chosen. Turn the cover on to preview the picture and sketch-fallback states.
                </p>
              </div>
            )}
          </div>

          {/* Card C — Header / line color */}
          <div className="rounded-xl border p-5" style={{ background: PAPER_ELEVATED, borderColor: DIVIDER }}>
            <h3 className="text-base font-semibold">Header / line color</h3>
            <p className="mt-1 text-[13px]" style={{ color: MUTED }}>
              Default copper {HEADER_LINE_COLOR_DEFAULT}. Applies to the document header rule and section lines.
            </p>
            <div className="mt-3 flex flex-wrap gap-3" role="group" aria-label="Header / line color swatches">
              {HEADER_LINE_COLOR_SWATCHES.map((swatch) => {
                const selected = previousColor === swatch.hex;
                return (
                  <button
                    key={swatch.hex}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => pickSwatch(swatch.hex)}
                    className="w-16 rounded-[10px] border p-1.5 text-left"
                    style={{ background: PAPER, borderColor: selected ? previewAccent : DIVIDER }}
                  >
                    <span className="block h-9 w-12 rounded-lg" style={{ background: swatch.hex }} />
                    <span className="mt-1 block text-[10px] font-semibold leading-tight">
                      {selected ? "✓ " : ""}
                      {swatch.label}
                      {swatch.hex === HEADER_LINE_COLOR_DEFAULT ? ` ${swatch.hex}` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <input
                aria-label="Custom header / line color hex"
                value={customHex}
                onChange={(event) => changeCustomHex(event.target.value)}
                onBlur={() => {
                  if (customHex.trim() === "") {
                    setHexDraft(null);
                    onAccentChange("");
                  }
                }}
                placeholder={HEADER_LINE_COLOR_DEFAULT}
                aria-invalid={Boolean(refused) || customInvalid}
                className="h-10 w-[110px] rounded-lg border px-3 font-mono text-sm"
                style={{ background: PAPER_ELEVATED, borderColor: refused ? WARNING : DIVIDER, color: GRAPHITE }}
              />
              <p className="text-xs" style={{ color: MUTED }}>
                Custom hex — contrast-checked before saving.
              </p>
            </div>
            {customInvalid && !refused ? (
              <p className="mt-2 text-sm" style={{ color: WARNING }}>
                Enter a hex color like {HEADER_LINE_COLOR_DEFAULT}, or leave it blank for the default.
              </p>
            ) : null}
            {refused ? (
              <div role="alert" className="mt-4 rounded-lg border p-3" style={{ background: PAPER, borderColor: WARNING }}>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded-full px-2 py-1 text-[10px] font-semibold text-white" style={{ background: WARNING }}>
                    REFUSED
                  </span>
                  <p className="text-[13px] font-semibold">Contrast check — near-black / near-white refused</p>
                </div>
                <p className="mt-2 text-xs" style={{ color: MUTED }}>
                  {refused.hex} ({refused.reason}) is too close to document text / paper. Refused — keeping {previousColor}.
                  Pick a mid-tone with clear contrast on paper.
                </p>
                <div className="mt-3 flex flex-wrap gap-2.5">
                  {["#111111", "#F7F5F1"].map((hex) => (
                    <span key={hex} className="flex items-center gap-2 rounded-lg border px-2 py-1.5 font-mono text-xs" style={{ background: PAPER_ELEVATED, borderColor: DIVIDER }}>
                      <span className="h-[22px] w-[22px] rounded border" style={{ background: hex, borderColor: DIVIDER }} />
                      ✕ {hex}
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          {/* Mobile preview note strip (frame 1503:3372) */}
          <p className="rounded-xl border px-4 py-3 text-[13px] lg:hidden" style={{ background: PAPER_ELEVATED, borderColor: DIVIDER, color: MUTED }}>
            Preview updates as you change cover, picture, and color. Full states: cover preview frames beside this one.
          </p>
        </div>

        {/* Live preview column (desktop, frame 1503:3243) */}
        <aside className="hidden rounded-xl border p-5 lg:block" style={{ background: PAPER_ELEVATED, borderColor: DIVIDER }} aria-label="Live preview">
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em]" style={{ color: COPPER_DEEP }}>
            Live preview
          </p>
          <DemoDocumentPreview includeCover={includeCover} pictureState={pictureState} accent={previewAccent} />
        </aside>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={onSave}
          disabled={isSaving}
          className="rounded-lg px-4 py-3 text-sm font-semibold disabled:opacity-60"
          style={{ background: previewAccent, color: PAPER_ELEVATED }}
        >
          {isSaving ? "Saving…" : "Save document settings"}
        </button>
        <p className="text-xs" style={{ color: MUTED }}>
          Applies to new Copperline estimates. Existing sent documents keep their saved style.
        </p>
      </div>
    </section>
  );
}

function BlueprintPanel({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`mt-3 rounded-[10px] p-4 ${compact ? "min-h-[150px]" : "min-h-[190px]"}`}
      style={{
        background: CHARCOAL,
        backgroundImage:
          "linear-gradient(rgba(247,245,241,0.14) 1px, transparent 1px), linear-gradient(90deg, rgba(247,245,241,0.14) 1px, transparent 1px)",
        backgroundSize: "70px 55px",
      }}
    >
      <div className="inline-block rounded border px-3 py-2 font-mono text-xs" style={{ borderColor: "#C98460", color: PAPER }}>
        ⌂&nbsp; DEMO ELEVATION
        <br />
        24′-0″ × 12′-6″ · scale NTS
      </div>
      <p className="mt-3 font-mono text-[11px]" style={{ color: "#CFC9BE" }}>
        {compact
          ? "Cover picture — blueprint-style placeholder (Demo stored file)"
          : "Selected: Demo — blueprint.jpg · { projectId: demo-project, fileId: demo-file }"}
      </p>
    </div>
  );
}

function SketchPanel({ compact = false }: { compact?: boolean }) {
  return (
    <div
      className={`mt-3 rounded-[10px] border p-4 ${compact ? "min-h-[150px]" : "min-h-[190px]"}`}
      style={{ background: PAPER, borderColor: DIVIDER }}
    >
      <div className="inline-block rounded border px-3 py-2" style={{ borderColor: DIVIDER }}>
        <p className="text-[13px] font-semibold">⌂ Sketch fallback</p>
        <p className="text-xs" style={{ color: MUTED }}>
          Line-sketch elevation · no photo needed
        </p>
      </div>
      <p className="mt-3 text-xs" style={{ color: MUTED }}>
        No picture selected — Copperline uses the sketch fallback. Cover still prints.
      </p>
    </div>
  );
}

/** Synthetic Demo document preview (example.com / 555 only). */
function DemoDocumentPreview({
  includeCover,
  pictureState,
  accent,
}: {
  includeCover: boolean;
  pictureState: PictureState;
  accent: string;
}) {
  return (
    <div className="mt-3 rounded-md border p-5" style={{ background: PAPER_ELEVATED, borderColor: DIVIDER }}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[13px] font-bold">DEMO CONSTRUCTION</p>
          <p className="text-[11px]" style={{ color: MUTED }}>
            demo@example.com · 812-555-0100
          </p>
        </div>
        <p className="font-mono text-[11px]" style={{ color: MUTED }}>
          EST-DEMO-001
        </p>
      </div>
      <div className="mt-3 h-[3px] rounded" style={{ background: accent }} />
      {includeCover ? (
        <>
          <p className="mt-4 text-[11px] font-semibold uppercase tracking-[0.18em]" style={{ color: COPPER_DEEP }}>
            Estimate
          </p>
          <h4 className="mt-1 text-[26px] font-medium leading-tight" style={{ fontFamily: "'Space Grotesk', sans-serif" }}>
            Demo — Kitchen Remodel
          </h4>
          <p className="mt-1 text-xs" style={{ color: MUTED }}>
            Prepared for Demo Customer · demo@example.com · 812-555-0100
          </p>
          {pictureState === "picture" ? <BlueprintPanel compact /> : <SketchPanel compact />}
          <div className="mt-4 flex gap-6">
            {[
              ["ESTIMATE", "EST-DEMO-001"],
              ["TOTAL (DEMO)", "$12,400"],
              ["VALID", "30 days"],
            ].map(([label, value]) => (
              <div key={label}>
                <p className="text-[10px] font-semibold" style={{ color: MUTED }}>
                  {label}
                </p>
                <p className="text-sm font-semibold">{value}</p>
              </div>
            ))}
          </div>
          <div className="mt-4 h-[2px] rounded" style={{ background: accent }} />
          <p className="mt-2 text-[11px]" style={{ color: MUTED }}>
            Built for what you build. · Demo document — synthetic data only.
          </p>
        </>
      ) : (
        <>
          <h4 className="mt-4 text-[26px] font-medium leading-tight" style={{ fontFamily: "'Space Grotesk', sans-serif" }}>
            Estimate
          </h4>
          <p className="mt-1 text-[13px]" style={{ color: MUTED }}>
            Demo — Kitchen Remodel · Prepared for Demo Customer (demo@example.com)
          </p>
          <p className="mt-1 text-xs" style={{ color: MUTED }}>
            Page 1 — estimate head (no cover). Scope, lines, and total start here.
          </p>
          <div className="mt-3">
            {[
              ["Demo — Cabinetry & hardware", "$6,200"],
              ["Demo — Countertops", "$2,850"],
              ["Demo — Tile backsplash", "$1,450"],
              ["Demo — Labor & install", "$1,900"],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between border-b py-2.5 text-[13px]" style={{ borderColor: DIVIDER }}>
                <span>{label}</span>
                <span>{value}</span>
              </div>
            ))}
            <div className="flex justify-between py-2.5">
              <span className="text-[15px] font-semibold">Total (Demo)</span>
              <span className="text-lg font-semibold">$12,400</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
