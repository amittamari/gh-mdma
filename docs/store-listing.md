# Chrome Web Store listing

Upload `gh-mdma.zip` (`pnpm package`). The images are in `docs/images`, and the icon is `static/icons/128.png`.

| Field | Value |
|---|---|
| Category | Developer Tools |
| Language | English |
| Visibility | Unlisted while in alpha |
| Privacy policy | Link to `PRIVACY.md` on the default branch |

## Description

THIS EXTENSION IS FOR ALPHA TESTING.

Review Markdown the way people will read it.

gh-mdma shows the Markdown files of a GitHub pull request as rendered documents, right in the "Files changed" tab, and lets you comment on them there.

- Changed words and blocks are marked in the rendered text
- Select text to quote it in a comment, or press + on any line
- Suggest an edit to the text you selected
- Comments use GitHub's own form, so drafts and reviews work as usual
- Threads appear below the text they are about
- An outline shows which sections have changes and threads
- Small changes stay in GitHub's diff, and you choose what counts as small

It works in your existing GitHub session: no token, no server, no tracking.

This is an early version. It relies on parts of GitHub's page that can change without notice. If something breaks, the Reader button brings back GitHub's own diff.

gh-mdma is an independent open source project. It is not affiliated with or endorsed by GitHub.

## Privacy fields

- **Single purpose:** Show Markdown files in GitHub pull requests as rendered documents that can be commented on.
- **Host access to github.com:** The extension adds its reader to pull request pages. GitHub moves between pages without reloading, so it has to be present on the whole site to appear when a pull request is opened. It does nothing on other pages.
- **`storage` permission:** Saves when the reader opens by itself, which is chosen in the extension's popup.
- **Remote code:** No. All code is in the package.
- **Data usage:** It handles website content (the text of the Markdown files being reviewed), in the browser tab only. Nothing is collected or sent anywhere other than GitHub.
