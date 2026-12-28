# Slides

Turn a short outline or structured JSON into an editable PowerPoint deck. Use the command line directly or give [the skill](SKILL.md) to a coding agent.

I built this for classroom presentations. I wanted to be able to change a sentence five minutes before presenting and keep the layout consistent across different AI tools. The renderer chooses geometry, measures text and checks the exported file.

[![Twelve slides from the gallery, including a photo cover, a comparison, charts, a timeline and a process diagram](docs/gallery.jpg)](gallery/gallery.pptx)

[Download the 109-slide gallery](gallery/gallery.pptx) · [Browse the source](gallery/source/samples.json) · [See the layouts](SKILL.md)

## Build a deck

Use Node.js 22.18+ and Python 3.10+. Tested on macOS with Node 24. Font availability affects previews and line breaks. The default design uses Yu Gothic, Arial and Helvetica Neue.

```sh
git clone https://github.com/tkm-0k/slides.git
cd slides
./setup.sh
node scripts/render.mjs --quick output/trains --count 3 <<'JSON'
[["C01","Night trains","Illustrative data"],
 ["T14","Launch","Test before expansion",[["May","Pilot"],["June","Review"]]],
 ["U01","Keep the city moving"]]
JSON
```

Open `output/trains/deck.pptx`. Edit `output/trains/source/deck.json`, then run `node scripts/render.mjs --finish output/trains`. Review any flagged previews. Regeneration replaces the PPTX, so keep independent copies of manual edits. Some graphics use editable shapes or images rather than native charts.

For Codex, put this checkout at `~/.agents/skills/slides`. For Claude Code, use `~/.claude/skills/slides`. If using both, keep one checkout and link to it. Run setup once in that checkout. Try “Use the slides skill to make a three-slide presentation from these notes.” The CLI itself needs no AI service.

## Make it yours

Set top-level fields in your deck, or create an ignored `local.json` for defaults on new `--quick` deliveries.

```json
{
  "branding": "STUDIO",
  "theme": { "ink": "#173F52", "font": "Arial" }
}
```

Use a short wordmark or set `theme.logo` to an image path instead. Keep branding empty when using a logo. Relative image paths resolve from your deck JSON. Use an installed font with the right glyphs. The theme changes the main text font and ink. Numeric and chart styles have their own defaults.

## Rebuild and check

```sh
npm test
node gallery/source/render.mjs --output output/gallery.pptx
node scripts/render.mjs --fields
```

The tests check visible text, bounds, citations, chart data and cached previews. In one local run the ten-slide example in SKILL.md took 0.94 s with installed dependencies, including checks. Add `--timings` to compare your own machine. That measurement excludes writing, research and photo collection.

## Privacy and licensing

The renderer reads local files. Review deck JSON, linked images, catalogues and output before sharing. Paths and credits can identify the author. Keep private material outside the checkout. To uninstall, remove the skill link or checkout after copying out any work.

The code is [MIT licensed](license). Dependencies retain their own licenses. The sample data is illustrative. The gallery and preview use these photographs with crops, resizing and tone adjustments.

- [Freediver and sperm whale in the Azores](https://commons.wikimedia.org/wiki/File:0b4a8510_by_vitaly_sokol-dbw5sol.jpg) by Vitaly Sokol (Will Falcon), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- [Freediving Competition Bi-Fins](https://commons.wikimedia.org/wiki/File:Freediving_Competition_Bi-Fins_(3643603988).jpg) by Jean-Marc Kuffer (jayhem), [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/).
