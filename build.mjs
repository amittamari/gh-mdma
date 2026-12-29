import { cp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import * as esbuild from "esbuild";

const options = {
  entryPoints: ["src/content.ts", "src/popup.ts"],
  bundle: true,
  minify: true,
  format: "iife",
  target: "chrome120",
  loader: { ".css": "text", ".svg": "text" },
  outdir: "dist",
  logLevel: "info",
  metafile: true,
};

/** The licenses of the bundled packages, which have to be shipped with them. */
async function thirdPartyLicenses(inputs) {
  const folders = new Set(
    Object.keys(inputs).flatMap((path) => /^.*node_modules\/(?:@[^/]+\/)?[^/]+/.exec(path) ?? []),
  );
  const notices = await Promise.all(
    [...folders].map(async (folder) => {
      const { name, version, license } = JSON.parse(await readFile(`${folder}/package.json`, "utf8"));
      const files = (await readdir(folder)).filter((file) => /^(licen[sc]e|notice)/i.test(file));
      if (files.length === 0) throw new Error(`${name} has no license file.`);
      const texts = await Promise.all(files.map((file) => readFile(`${folder}/${file}`, "utf8")));
      return `${name} ${version} (${license})\n\n${texts.join("\n\n").trim()}\n`;
    }),
  );
  return notices.sort().join(`\n${"-".repeat(80)}\n\n`);
}

await rm("dist", { recursive: true, force: true });
await cp("static", "dist", { recursive: true });
if (process.argv.includes("--watch")) {
  const context = await esbuild.context(options);
  await context.watch();
} else {
  const { metafile } = await esbuild.build(options);
  await cp("LICENSE", "dist/LICENSE");
  await writeFile("dist/THIRD_PARTY_LICENSES.txt", await thirdPartyLicenses(metafile.inputs));
}
