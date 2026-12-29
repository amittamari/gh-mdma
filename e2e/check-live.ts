// Checks the assumptions about GitHub (assumptions.ts) on a real pull request.
//
//   CHECK_PROFILE=<folder> pnpm check:live --sign-in   # once, to sign in to GitHub
//   CHECK_PROFILE=<folder> pnpm check:live
//
// The folder is a Chromium profile, which will hold a GitHub session: keep it out of the
// repository. CHECK_PR=<url> uses another pull request, which has to edit a Markdown file.
// Nothing can be posted: every request to GitHub that could change something is blocked.
import { chromium } from "@playwright/test";
import { checkAssumptions } from "./assumptions.ts";

const { CHECK_PROFILE, CHECK_PR = "https://github.com/avelino/awesome-go/pull/6703" } = process.env;
if (!CHECK_PROFILE) throw new Error("Set CHECK_PROFILE to a folder for the browser profile.");
const isSigningIn = process.argv.includes("--sign-in");

const context = await chromium.launchPersistentContext(CHECK_PROFILE, {
  channel: "chromium",
  headless: !isSigningIn,
  viewport: { width: 1500, height: 900 },
  serviceWorkers: isSigningIn ? "allow" : "block",
  args: isSigningIn ? [] : ["--disable-extensions-except=dist", "--load-extension=dist"],
});
try {
  const page = await context.newPage();
  const user = page.locator('meta[name="user-login"]:not([content=""])');
  if (isSigningIn) {
    await page.goto("https://github.com/login");
    console.log("Sign in to GitHub in the window that opened.");
    await user.waitFor({ state: "attached", timeout: 10 * 60_000 });
    console.log("Signed in.");
  } else {
    await context.route("**/*", (route) =>
      ["GET", "HEAD"].includes(route.request().method()) ? route.continue() : route.abort(),
    );
    await page.goto(`${CHECK_PR.replace(/\/$/, "")}/changes`);
    if ((await user.count()) === 0) {
      throw new Error("Not signed in to GitHub. Run pnpm check:live --sign-in first.");
    }
    console.log(`Checking ${CHECK_PR}`);
    await checkAssumptions(page, ({ assumption, skipped }) =>
      console.log(skipped ? `- ${assumption} (not checked: ${skipped})` : `✓ ${assumption}`),
    );
  }
} catch (error) {
  console.error(`✗ ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  await context.close();
}
