# Copperline document fonts (F9)

Embedded fonts for the customer PDFs (invoice, proposal, contract), per the
Copperline design Foundations frame (`425:44534`): **Space Grotesk** for
display/headings, **Inter** for body text. Both families are licensed under
the SIL Open Font License 1.1 (see `OFL-Space-Grotesk.txt` and
`OFL-Inter.txt`).

## Files

| File | Family / weight |
|---|---|
| `SpaceGrotesk-Medium.ttf` | Space Grotesk 500 (display) |
| `SpaceGrotesk-Bold.ttf` | Space Grotesk 700 (display bold) |
| `Inter-Regular.ttf` | Inter 400 (body) |
| `Inter-Bold.ttf` | Inter 700 (body bold) |

## Provenance and reproduction

Source: the `google/fonts` repository (`main`, fetched 2026-12-04):

- `ofl/spacegrotesk/SpaceGrotesk[wght].ttf` (variable, wght 300–700)
- `ofl/inter/Inter[opsz,wght].ttf` (variable, opsz 14–32, wght 100–900)

Static instances were cut with `fontTools.varLib.instancer`, then subset to
Latin + Latin-1 + general punctuation + `€` + arrows with `fontTools.subset`
(total ~121 KB, down from ~860 KB):

```bash
python3 -m fontTools.varLib.instancer SpaceGrotesk.ttf wght=500 -o SpaceGrotesk-Medium.ttf
python3 -m fontTools.varLib.instancer SpaceGrotesk.ttf wght=700 -o SpaceGrotesk-Bold.ttf
python3 -m fontTools.varLib.instancer Inter.ttf wght=400 opsz=14 -o Inter-Regular.ttf
python3 -m fontTools.varLib.instancer Inter.ttf wght=700 opsz=14 -o Inter-Bold.ttf
python3 -m fontTools.subset <file>.ttf --output-file=<file> \
  --unicodes="U+0020-007E,U+00A0-00FF,U+2010-2027,U+2030-203A,U+20AC,U+2190-2193" \
  --layout-features="kern,liga,tnum" --no-hinting --desubroutinize
```

SHA-256 (verify after any regeneration):

- `Inter-Bold.ttf` `be57f63112c7dfc9a17f92a11cff394260e84109ace238e32dc53e43d54114a3`
- `Inter-Regular.ttf` `0e6a48589e3b0d55f9dd57f6affe98561a9406ec9ca0dd9527aecdea5297d089`
- `SpaceGrotesk-Bold.ttf` `f105f3d49d4e38876e0ed3037629dc24072c77a6a465beee9278c47b09a08507`
- `SpaceGrotesk-Medium.ttf` `9b2b1512cc6d036543cba0baf88889c077b17af1d2ece14fc5e6991d3ebdc4ee`

## Runtime notes

- The renderers load these files with `fs.readFileSync` relative to
  `app/modules/documents/` and register them per document with
  PDFKit `registerFont`. If a file cannot be read (for example a local
  `dist/` run without the assets), the renderers fall back to PDFKit's
  built-in Helvetica instead of failing the download.
- The Vercel serverless bundle must include this directory: see
  `app/vercel.json` `includeFiles` (`modules/documents/fonts/**`) and
  `app/tests/vercel-pdfkit-bundle.test.ts`.
- Subset coverage is Latin only. Text outside the subset (for example
  CJK, Cyrillic, emoji) has no glyph in these files; PDFKit renders a
  missing glyph instead of crashing. Do not widen the subset without
  re-checking the bundle size.
