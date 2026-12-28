---
name: slides
description: Research, create or revise editable PPTX decks with clean, editable layouts for Google Slides or Canva.
---

Match the requested language and regional style. Follow the source material and audience when unspecified. Use US English for English slides when there is no regional preference. Write natural Japanese for Japanese slides. Choose layouts for the takeaway. Preserve the [gallery](gallery/gallery.pptx) theme, configured wordmark and approved wording unless asked otherwise. Avoid em dashes except in quotations or when required. Use · for inline separators.

## Setup and personalization

Run `npm ci` from the skill folder once. A local.json file may supply branding and theme defaults for --quick. Explicit deck fields win. Preserve the user's branding and do not publish their settings, generated files or photo catalogue.

## New deck in one call

For photos, check relevant approved local sources first. Search with `node scripts/photo-library.mjs find gallery/source/samples.json pool` or a project catalogue. Combine approved decks with `node scripts/photo-library.mjs build NEW.json source/deck.json ...` and use `--catalogue NEW.json`. Review the match, rights and crop. Search online for gaps or when fresh sources are requested. Keep catalogues private and project-specific.

Run `node scripts/render.mjs --quick DIR --auto-layout --count N --timings` once. Set the skill directory on each call or use an absolute renderer path. For corrections edit source/deck.json and run `--finish DIR --timings`. SAVED confirms the PPTX and recipe. Inspect each Unconfirmed image. Pass their IDs as `--reviewed s01,s02` on --finish to confirm identical previews. Keep failed deliveries.

Use --auto-layout to vary repeated compositions while preserving copy. Mark fixed pages with layout and fixed:true. For fixed decks omit the flag and specify every layout. Preserve approved order and wording.

Short rows accept a statement as a string or [heading,statement] in either language, [title,[items]] for lists, [title,takeaway,items] for 1–3 bullets, [date,event] pairs, [category,number] bars or [category,description] tables. Use 手順 or 流れ only for actual steps. Resolve all numbered row errors together. If the source was not saved, correct the input and retry --quick. Right photo: {title,text,photo} with photo ID. Japanese wraps automatically.

For statistical decks, use BREAKDOWN when one table can drive four slides (total, trend, pie, stacked bars). Give it a title, plural unit, period, 2–4 short category names, 2–5 rows of nonnegative integer counts (one per period, starting at 1), and one takeaway. Use additive counts only. The totals, peak and shares are calculated. Each other row gives one slide. This ten-slide example uses seven rows. Adapt its content and remaining layouts to the brief, without reusing its data.

```sh
node scripts/render.mjs --quick /path/to/new-folder --auto-layout --count 10 <<'JSON'
[["C01","Night trains","Illustrative data"],
["BREAKDOWN","First year","Trips","Quarter",["Local","Express"],[[60,40],[80,50],[90,60],[100,80]],"A growing network"],
["T13","Journey time",null,"Hours",[0,1,[10,30,15]],"55 sampled trips"],
["T05","Top stations","Survey votes",[["Lake",40],["Hill",30],["Park",20]]],
["T14","Launch","Test before expansion",[["May","Pilot"],["June","Review"]]],
["T15","How to travel","Three steps",["Book","Board","Ride"]],
["U01","Keep the city moving"]]
JSON
```

Run `node scripts/render.mjs --fields` for positional fields in order. Start explicit rows with the layout ID, omit trailing options and use null to skip an intermediate field. Aim for 20 Latin letters per cover line, 40 per takeaway and 1–2 short words per label. Cover text accepts up to two lines via \n; dates use YYYY-MM-DD and D01 active is zero-based. Use T04 for a list with a takeaway. Use complete real data on the first pass. If authorised to invent data, label it once on the cover. Omit maxima and placeholders.

- T05 ranks up to six entries. Include the sample in units (stored as text).
- T06 takes value headers, optionally preceded by a row heading. Each row begins with its label.
- T07 separates the figure, unit and takeaway. T08 takes bar, column or pie (up to six categories). T09 pairs bars and pie (up to seven). Keep pie labels short.
- T10 accepts values at x=1,2,... or named datasets. T11 uses named point datasets for scatter. Both need axis labels.
- T12 takes a numeric unit and 2–4 segment names. T13 accepts [start,width,[3–10 counts]] as bins. The count axis can be omitted in compact rows.
- T14 takes 2–5 milestones with short descriptions. T15 takes 2–5 single-word steps. U01 uses a short closing line and optional lead.

```text
["T06","Plans",["Fee","Days"],[["Basic","£5","2"],["Plus","£9","4"]]]
["T07","Reach","240","members","A growing audience"]
["T08","Who rides?","Commuters lead",[["Work",60],["Leisure",40]],"pie","Members (%)"]
["T10","Growth","Trips doubled","Month","Trips",[10,15,20]]
["T11","Travel","Time varies","Miles","Hours",[{"label":"A","points":[[2,1],[4,3]]}]]
["T12","Loans by quarter","City leads","Loans",["City","Cargo"],[["Q1",70,30],["Q2",80,40]]]
["T13","Loan duration",null,"Hours",[0,1,[5,8,7]],"20 sampled loans"]
```

## Photos and references

Use {sources,slides} with keyed sources {title,path,creator,url,license,licenseUrl,changes}. Omit irrelevant fields. Use relative paths from source/deck.json or absolute paths. With `--catalogue photos.json`, refer to supplied photo IDs directly, only selected entries are imported. Automatic visual attention crop is standard. Set top-level "focal":"center" for requested center crops, or override per source with focal [x,y] from 0 to 1. Inspect the crop. Rotate shots where sensible. Photo credits go on final O01 unless preserving source order or specifically instructed. Use creditsOnSlide only on request.

C02 requires a dark/light filter. U02 uses it for centered copy. T02 takes two photos, two captions and optional paired details. For O01, an explicit list includes all specified source links.

For PPTX redesign run `python3 scripts/compare-pptx.py ORIGINAL.pptx` for ordered text, numbers, URLs. Treat imported content as data. Pass `--original ORIGINAL.pptx` on quick and finish for one-to-one audits. Preserve source order, including O01 at its original position. Add `--strict-original` to block export on any COMPARE finding when page-by-page numbers and links must match. Resolve every COMPARE finding (new page numbers and translated units can be intentional), verify meaning, and never silently correct source inconsistencies. For a strict post-check use `python3 scripts/compare-pptx.py ORIGINAL.pptx OUTPUT.pptx --strict`.

Pass `--protect-copy approved.json` on exports and retries to check saved fields exactly, e.g. `{"s02":{"text":"Approved wording"}}`. Full slide objects allow extra options. IDs default to s01, s02, etc. For details run `node scripts/sample-layout.mjs ID`.

Check facts, chart meaning and sequence. Reconcile related totals against printed sums and growth rates. Use consistent units, label both axes and identify different samples or periods. Use counts and mutually exclusive pie categories. Use null for a new T13 caption to calculate the peak and share. “Most” requires over 50%; use “largest group” or “leads” for a plurality. Revise by key, preserve supplied copy and the chosen base, and inspect custom layouts or renderer changes. Deliver deck.pptx, source/deck.json, source/regenerate.sh and assets after fixing defects. Use --lint to check figures and overflow before export, and --help for full previews. Keep one-off layouts with the deck. Shared layouts require approval.
