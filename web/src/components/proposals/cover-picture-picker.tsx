"use client";

/**
 * Cover-picture picker (Billy Dec 26: keep the cover, option to leave it
 * out; cover carries a blueprint/photo picture). DARK: built and tested,
 * not yet mounted in the proposal flow — mounting is part of the
 * Copperline rollout after pixel acceptance.
 *
 * The picker only ever emits a stored reference {projectId, fileId} (or
 * null for the sketch panel). It never emits a URL or storage path: the
 * server resolves bytes from tenant storage by that reference (#870).
 * SVG and non-image files are not offered (rejected for PDF v1).
 */
export interface CoverPictureFileOption {
  id: string;
  fileName: string;
  fileType: string;
}

export interface CoverPictureRef {
  projectId: string;
  fileId: string;
}

export function isCoverPictureFile(file: CoverPictureFileOption): boolean {
  return /\.(png|jpe?g)$/i.test(file.fileName.trim());
}

export function coverPictureOptions(
  files: CoverPictureFileOption[],
): CoverPictureFileOption[] {
  return files.filter(isCoverPictureFile);
}

export function CoverPicturePicker({
  projectId,
  files,
  includeCover,
  onIncludeCoverChange,
  value,
  onChange,
}: {
  projectId: string;
  files: CoverPictureFileOption[];
  includeCover: boolean;
  onIncludeCoverChange: (includeCover: boolean) => void;
  value: CoverPictureRef | null;
  onChange: (ref: CoverPictureRef | null) => void;
}) {
  const options = coverPictureOptions(files);
  return (
    <fieldset className="space-y-3 text-sm">
      <legend className="text-xs uppercase tracking-[0.18em] text-muted-foreground">
        Cover page
      </legend>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={includeCover}
          onChange={(event) => onIncludeCoverChange(event.target.checked)}
        />
        Include cover page
      </label>
      {includeCover ? (
        <label className="block space-y-1">
          <span className="text-muted-foreground">Cover picture (blueprint or photo)</span>
          <select
            className="block w-full rounded-md border border-border bg-background px-2 py-1.5"
            value={value?.fileId ?? ""}
            onChange={(event) =>
              onChange(
                event.target.value
                  ? { projectId, fileId: event.target.value }
                  : null,
              )
            }
          >
            <option value="">No picture — house sketch</option>
            {options.map((file) => (
              <option key={file.id} value={file.id}>
                {file.fileName}
              </option>
            ))}
          </select>
          {options.length === 0 ? (
            <span className="block text-xs text-muted-foreground">
              No PNG or JPEG project files yet — upload a blueprint or photo to
              the project to use it here.
            </span>
          ) : null}
        </label>
      ) : null}
    </fieldset>
  );
}
