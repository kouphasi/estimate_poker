// ブラウザ用スクリプトを public/static にバンドルする
import * as esbuild from 'esbuild'

const watch = process.argv.includes('--watch')

const options = {
  entryPoints: { room: 'src/client/room.tsx', app: 'src/client/app.ts', passkey: 'src/client/passkey.ts' },
  outdir: 'public/static',
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: !watch,
  sourcemap: watch ? 'inline' : false,
  jsx: 'automatic',
  jsxImportSource: 'hono/jsx/dom',
  logLevel: 'info',
}

if (watch) {
  const ctx = await esbuild.context(options)
  await ctx.watch()
} else {
  await esbuild.build(options)
}
