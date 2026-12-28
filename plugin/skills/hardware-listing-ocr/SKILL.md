---
name: hardware-listing-ocr
description: Use when the user shares a product listing (Amazon order-page PDF, listing infographic, case-label photo, AVIF/JPG image, or a bookmarklet-exported listing JSON with full-size images) and wants the component list and per-item quantities extracted — e.g. taking stock of a new hardware kit.
version: 0.1.0
allowed-tools: [Bash, Read, Write, Edit]
---

# THE QUARTERMASTER

Reads component lists and per-item quantities off product-listing sources — PDFs, listing
infographics, case-label photos — and hands back a tally you can trust.

## Arguments

- **Source** (required): path to a listing PDF, an image (JPG/AVIF/PNG), or a bookmarklet-exported
  listing JSON + images directory.
- **Expected totals** (optional): known constraints to cross-validate against (e.g. "180 pcs across
  20 chip types", "19 sockets included").

## Input sources (best → worst)

1. **Bookmarklet export** — the user has a browser bookmarklet that downloads a listing as JSON with
   full-size images. If they've run it, start there: the JSON carries structured listing data and
   the images are full resolution, so OCR quality is at its best. Ask where the export landed if
   not stated.
2. **Order-page PDF** — extract embedded images: `pdfimages -all file.pdf out`.
3. **Listing/label images** — convert AVIF before OCR if tesseract won't read it directly
   (`magick in.avif out.png`).

## Steps

1. **Get pixels out.** PDF → `pdfimages -all`. AVIF/JPG → convert as needed. Note each image's
   dimensions; tiny embedded images (≲800px) will not yield small badge text — say so early.
2. **OCR pass 1 — whole image.** `tesseract img.png out --psm 6` for grids/pages, `--psm 3` for
   prose blocks. For any spatial work, use TSV output: `tesseract img.png out --psm 6 tsv` yields
   per-word text + x/y/w/h + confidence.
3. **OCR pass 2 — rescue small text.** For regions that came back empty or low-confidence: crop the
   region (`magick img.png -crop WxH+X+Y crop.png`), upscale 2–4×
   (`magick crop.png -filter point -resize 300% -colorspace Gray -sharpen 0x1 -normalize up.png`),
   and retry with `--psm 7` (single line) or `--psm 11` (sparse text). Trying several psm modes on
   the same crop is normal — take the union of results.
4. **Spatial association.** When a label must be linked to an adjacent quantity badge (chip name ↔
   count), parse the TSV coordinates in Python: group words into row bands by y-proximity, sort by
   x within a band, and associate a badge with the name whose x-range it sits next to. Never guess
   an association the coordinates don't support.
5. **Cross-validate.** Check recovered counts against known totals (piece counts, type counts,
   package counts). Flag every mismatch; if the totals don't close, say so — never silently adjust
   numbers to make them fit.
6. **Report honestly.** Deliver three buckets: confirmed (name + package + quantity, with
   confidence), partial (name known, quantity uncertain), unrecoverable (what was tried, at what
   resolution). Unrecoverable ≠ failure — a documented gap tells the next pass what to beat.

## Rules

- **Never fabricate a quantity.** If the badges didn't OCR, the quantity is unknown — mark it
  unknown, never interpolate from the total.
- Report the resolution that failed alongside the gap, so the next source (bookmarklet full-size
  export, physical photo) is chosen knowingly.
- This model may not accept image input directly — don't try to "look" at images; OCR them.
- AVIF needs ImageMagick conversion first; plain JPG/PNG go straight to tesseract.
- Extraction only: hand the tally back to the calling project to fold into its inventory document.
  Don't edit inventory files from inside this spell unless asked.

## Tone

Quartermaster's ledger: exact, unsentimental. Numbers with sources; gaps named as gaps.