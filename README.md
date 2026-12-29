# gh-mdma

**M**ark**d**own **m**ade **a**wesome: a Chrome extension for reading and reviewing Markdown in GitHub pull requests.

It shows the rendered document right in the **Files changed** tab, in a centered column, and lets you comment on it with GitHub's own comment box.

![Demo: reading a changed document, quoting a sentence in a comment and jumping through the outline](docs/gh-mdma.gif)

<sub>[Watch in full quality](docs/gh-mdma.mp4). Recorded with the real extension on a stand-in for GitHub's page.</sub>

> [!WARNING]
> This is an alpha. It relies on parts of GitHub's page that can change without notice. If something breaks, the **Reader** button brings back GitHub's own diff, and an issue report helps.

## Install

Download `gh-mdma.zip` from this repository's releases and unzip it, or build it yourself with Node 24 and pnpm 12:

```sh
pnpm install
pnpm build
```

Then open `chrome://extensions`, turn on Developer mode, choose **Load unpacked** and select the unzipped folder, or `dist` if you built it. It needs Chrome 120 or later.

## Use

Sign in to GitHub and open the **Files changed** tab of a pull request. Markdown files open in the reader. The **Reader** button in the file's header switches to GitHub's diff and back.

- Hover a row of text and press **+** to comment on its source line. Pointing at the button highlights what the comment will be on. GitHub comments on whole lines, so a paragraph written as one line is commented on as a whole.
- Select text to comment on exactly the lines it covers, with the text quoted in the comment.
- GitHub's comment form opens right there, with everything it normally offers. Threads, including ones you just submitted, appear below the text they are about, even with comments set to collapsed on GitHub.
- A thin bar marks changed blocks, and changed words are underlined or struck through. New files have no marks.
- The outline shows which sections have changes and threads.

## How it works

- `src/markdown.ts` renders the raw file and records the source lines of every paragraph, list item, table row and code line, so nothing is guessed from the rendered text.
- `src/changes.ts` compares the blocks of both versions and marks added, edited and removed ones.
- `src/text.ts` finds the source lines of a selection and turns it into a quote.
- `src/native.ts` drives GitHub's diff table. The table stays in the page, invisible, and the extension selects lines and presses **+** in it as a person would.
- `src/page.css` lifts the comment forms and threads out of that table, and `src/view.ts` places them below the matching text. GitHub's elements are never moved, so its own code keeps working.
- `src/github.ts` reads the files through your browser session. There is no token and no other server, and only GitHub's own form posts anything.

Before opening a form, the extension checks that GitHub's line has the text it expects, so a comment can't land on the wrong line of an outdated page.

## Limits

- GitHub's markup and data routes are undocumented, so a GitHub change can break the extension. The assumptions are in `src/native.ts`, `src/page.css` and `src/github.ts`.
- It needs the current **Files changed** page, not the classic one.
- Images from other sites appear as links, because GitHub's security policy blocks them.
- Mermaid diagrams and math appear as source.

## Privacy

There is no server, tracking or token. See the [privacy policy](PRIVACY.md).

## Develop

```sh
pnpm dev        # rebuild on change
pnpm typecheck
pnpm test
pnpm test:e2e   # needs `pnpm exec playwright install chromium` once
pnpm run package  # builds gh-mdma.zip
pnpm demo       # records the demo video, needs ffmpeg
```

To release, set the version in `static/manifest.json` and `package.json`, update `CHANGELOG.md` and push a tag such as `v0.1.0`. The text for the Chrome Web Store is in [docs/store-listing.md](docs/store-listing.md).

## Thanks

[rich-diff-comments](https://github.com/chienyuanchang/rich-diff-comments) and [Mihiraki](https://github.com/KinjiKawaguchi/mihiraki) documented the GitHub data routes used here.

## License

[MIT](LICENSE). The licenses of the bundled packages are in `THIRD_PARTY_LICENSES.txt` in each build. gh-mdma is an independent project, not affiliated with or endorsed by GitHub.
