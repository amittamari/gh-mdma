import { cp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import * as esbuild from "esbuild";

const common = {
  bundle: true,
  minify: true,
  target: "chrome130",
  loader: { ".css": "text", ".svg": "text" },
  outdir: "dist",
  logLevel: "info",
  metafile: true,
};
const builds = [
  { ...common, format: "iife", entryPoints: ["src/content.ts", "src/popup.ts"] },
  // Loaded when they are needed, see src/load.ts for why they share no code.
  { ...common, format: "esm", entryPoints: ["src/reader.ts", "src/temml.ts"] },
];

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
  for (const options of builds) await (await esbuild.context(options)).watch();
} else {
  const results = await Promise.all(builds.map((options) => esbuild.build(options)));
  const inputs = Object.assign({}, ...results.map(({ metafile }) => metafile.inputs));
  await cp("LICENSE", "dist/LICENSE");
  await writeFile("dist/THIRD_PARTY_LICENSES.txt", await thirdPartyLicenses(inputs));
}
