<div align="center">
  <img src="docs/icon.svg" width="140" alt="A two-tone pill with the Markdown logo on it">
  <h1>gh-mdma</h1>
  <p><b>M</b>ark<b>d</b>own <b>m</b>ade <b>a</b>wesome.<br>Take one before every review.</p>
</div>

A Chrome extension for reading and reviewing Markdown in GitHub pull requests. The only thing it alters is your diff.

It shows the rendered document right in the **Files changed** tab, in a centered column, and lets you comment on it with GitHub's own comment box.

https://github.com/user-attachments/assets/a19bf390-fec2-4087-8fd4-8482225eef17

<sub>Recorded on a real pull request.</sub>

> [!WARNING]
> This is an alpha. It relies on parts of GitHub's page that can change without notice. If something breaks, the **Reader** button brings back GitHub's own diff, and an issue report helps.

## Install

Download `gh-mdma.zip` from this repository's releases and unzip it, or build it yourself with Node 24 and pnpm 12:

```sh
pnpm install
pnpm build
```

Then open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and select the unzipped folder, or `dist` if you built it. It needs Chrome 130 or later.

## Use

Sign in to GitHub and open the **Files changed** tab of a pull request. New Markdown files and big changes open in the reader. Small changes stay in GitHub's diff, so you don't have to look for one fixed typo in a whole document. The **Reader** button in the file's header switches between the two.

- Hover a row of text and press **+** to comment on its source line. Pointing at the button highlights what the comment will be on. GitHub comments on whole lines, so a paragraph written as one line is commented on as a whole.
- Select text to comment on exactly the lines it covers, with the text quoted in the comment.
- Or press **Suggest** to propose an edit. GitHub's form opens with the Markdown of those lines in a suggestion, ready to change. Suggestions replace whole lines, and removed text can't have one.
- GitHub's comment form opens right there, with everything it normally offers. Threads, including ones you just submitted, appear below the text they are about, even with comments set to collapsed on GitHub.
- The text stays clean, with a thin bar in the margin beside each change: blue for changed text, green for new text, and a red triangle where text was removed. New files have no marks.
- Press a bar to open its change, with the old text above the new and the changed words shaded. The arrows above the outline step through the changes, and the eye opens them all.
- The outline shows which sections have changes and threads.

### Keys

These work while the focus is in the reader. Click its text or press Tab to get there.

| Key | Does |
|---|---|
| `j` / `k` | Go to the next or previous block |
| `Shift` + `j` / `k` | Select more or fewer blocks |
| `n` / `p` | Go to the next or previous change, and open it |
| `o` | Open or close the change |
| `Enter` | Comment on the block, or on the selected text |
| `r` | Quote it in a comment |
| `e` | Suggest an edit to it |
| `Esc` | Clear the selection |

### Dosage

Click the extension's icon in Chrome's toolbar to choose when the reader opens by itself:

| Setting | Opens by itself |
|---|---|
| Always | Every Markdown file |
| For big changes (default) | New files, and files with at least 20% of their lines changed. You can set the percentage. |
| Never | Nothing, until you press **Reader** |

Reload open pull requests after changing it.

## How it works

- `src/markdown.ts` renders the raw file and records the source lines of every paragraph, list item, table row and code line, so nothing is guessed from the rendered text.
- `src/math.ts` finds formulas by GitHub's rules and draws them as MathML.
- `src/diagrams.ts` has GitHub's own viewer draw Mermaid diagrams. Their source is kept below them, for comments and changes.
- `src/changes.ts` compares the blocks of both versions, marks added and edited ones, and puts removed ones back where they were. `src/compare.ts` draws the bars, and shows the old text of a change that is open.
- `src/text.ts` finds the source lines of a selection and turns it into a quote or a suggestion.
- `src/native.ts` drives GitHub's diff table. The table stays in the page, invisible, and the extension selects lines and presses **+** in it as a person would.
- `src/page.css` lifts the comment forms and threads out of that table, and `src/view.ts` places them below the matching text. GitHub's elements are never moved, so its own code keeps working.
- `src/content.ts` finds the files and decides which ones open by themselves. It runs on every GitHub page, so it is small: `src/load.ts` loads the reader (`src/reader.ts`) once a file is opened, and math (`src/temml.ts`) only for files that may have it. `src/popup.ts` is the settings popup.
- `src/github.ts` reads the files through your browser session. It looks up the proxied addresses of images in GitHub's own rendering of a file, but renders the text itself, because GitHub's HTML has no line numbers. There is no token and no other server, and only GitHub's own form posts anything.

Before opening a form, the extension checks that GitHub's line has the text it expects, so a comment can't land on the wrong line of an outdated page.

## Side effects

Known limits:

- GitHub's markup and data routes are undocumented, so a GitHub change can break the extension. The assumptions are in `src/native.ts`, `src/diagrams.ts`, `src/page.css` and `src/github.ts`.
- It needs the current **Files changed** page, not the classic one.
- Images from other sites load through GitHub's image proxy. When GitHub gives no proxy address for one, it appears as a link.
- Diagrams and math that can't be drawn, such as with a misspelled command, appear as source.
- A few formulas that GitHub leaves as text are drawn, mostly those with `*` or `_` that it takes for emphasis.

## Privacy

There is no server, tracking or token. What you take is your business. See the [privacy policy](PRIVACY.md).

## Develop

```sh
pnpm dev        # rebuild on change
pnpm typecheck
pnpm test
pnpm test:e2e   # needs `pnpm exec playwright install chromium` once
pnpm check:live # checks a real pull request, see below
pnpm run package  # builds gh-mdma.zip
pnpm demo       # records the demo video, see demo/record.ts
pnpm icons      # draws the icons from docs/icon.svg
```

The end-to-end tests use a stand-in for GitHub's page, so they can't notice GitHub changing. `pnpm check:live` runs the extension on a real pull request and names the first assumption about GitHub that no longer holds. It needs a browser profile that is signed in to GitHub, in a folder outside the repository:

```sh
export CHECK_PROFILE=~/.cache/gh-mdma-profile
pnpm check:live --sign-in  # once
pnpm check:live
```

It opens a comment form but can't post anything: it blocks every request that could change something. Set `CHECK_PR` to check another pull request. Run it before each release.

To release, set the version in `static/manifest.json` and `package.json`, update `CHANGELOG.md` and push a tag such as `v0.1.0`. The text for the Chrome Web Store is in [docs/store-listing.md](docs/store-listing.md).

## Thanks

[rich-diff-comments](https://github.com/chienyuanchang/rich-diff-comments) and [Mihiraki](https://github.com/KinjiKawaguchi/mihiraki) documented the GitHub data routes used here.

## License

[MIT](LICENSE). The licenses of the bundled packages are in `THIRD_PARTY_LICENSES.txt` in each build. gh-mdma is an independent project, not affiliated with or endorsed by GitHub.
