# Privacy policy

gh-mdma does not collect, store, sell or share any data. It has no server, no analytics and no tracking.

- **What it reads:** on the "Files changed" tab of a GitHub pull request, it reads the list of changed files and the text of the Markdown files among them. For files that may have images from other sites, it also reads the file as GitHub renders it, to find the addresses of those images on GitHub's image proxy. It asks github.com for them with your existing browser session, as the page itself does.
- **Where that goes:** nowhere. The text is rendered in your browser tab and is gone when you leave the page. Images in a document load from GitHub's own servers, as they do on GitHub, so other sites don't see you.
- **Diagrams:** the text of a Mermaid diagram is handed to GitHub's own diagram viewer, in a frame from githubusercontent.com, as GitHub does.
- **What it writes:** when you choose to comment, it opens GitHub's own comment form and may put the text you selected in it as a quote or a suggested edit. Nothing is posted until you submit that form.
- **What it keeps:** your choice of when the reader opens, in Chrome's extension storage. Chrome syncs it between your devices if you have sync on.
- **Permissions:** it runs on github.com only, and uses the `storage` permission for that setting. It never sees or stores your password or an access token.

The use of any information the extension reads complies with the Chrome Web Store User Data Policy, including the Limited Use requirements.

Changes to this policy are recorded in this file's history. Questions are welcome as issues in this repository.
