# Changelog

## Unreleased

- **Suggest**, next to **Quote**, opens GitHub's comment form with the selected lines as a suggested edit.
- The reader can be used from the keyboard: move between blocks and changes, comment, quote and suggest. The README lists the keys.
- Mermaid diagrams are drawn, by GitHub's own viewer. Their source is below them, and open when it has changes or threads.
- Math is drawn. A changed formula is marked as a whole, and quoted by its source.
- Images from other sites are shown, through GitHub's own image proxy.
- GitHub pages without an open reader load much less: the script on every page went from about 630 to 16 kB. This needs Chrome 130.
- Fixed: the buttons for selected text stayed behind when an image above loaded late.
- Fixed: pressing **Reader** right after a page loaded could do nothing.

## 0.2.2 (alpha)

- Fixed: the **Reader** button did nothing while a file showed GitHub's rich diff.

## 0.2.1 (alpha)

- The reader's buttons, outline and settings popup now look like GitHub's own, with its icons and colors.
- The quote button is smaller and appears where the selection ends.
- The outline marks changed sections with the same bar as the text.

## 0.2.0 (alpha)

- Small changes stay in GitHub's diff. The reader opens by itself for new files and when at least 20% of the lines changed.
- A settings popup, behind the extension's icon, changes when the reader opens by itself. It needs the `storage` permission.
- A new icon.

## 0.1.1 (alpha)

- Fixed: outline links could do nothing after commenting.
- Fixed: the note about changed lines that can't be seen appeared when a file's last line had not changed.

## 0.1.0 (alpha)

First public version.

- Markdown files in a pull request's "Files changed" tab are shown as rendered documents, in the page.
- Changed blocks and words are marked.
- Comment on a line with **+**, or select text to quote it, in GitHub's own comment form.
- Threads appear below the text they are about.
- An outline shows which sections have changes and threads.
