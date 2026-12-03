import * as esbuild from "esbuild";

const options = {
  entryPoints: ["src/webview/main.ts"],
  bundle: true,
  format: "iife",
  target: "es2022",
  outfile: "dist/webview.js",
  sourcemap: !process.argv.includes("--watch") ? false : true,
  minify: !process.argv.includes("--watch"),
  logLevel: "info",
};

if (process.argv.includes("--watch")) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
} else {
  await esbuild.build(options);
}
