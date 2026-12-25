#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { USERSCRIPT_HEADER } from '../src/meta.js'

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '..')
const ENTRY = resolve(ROOT, 'src/index.js')
const OUTPUT = resolve(ROOT, 'lycosthenes-helper.user.js')

const checkOnly = process.argv.includes('--check')

const result = await esbuild.build({
  entryPoints: [ENTRY],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['es2020'],
  charset: 'utf8',
  minify: false,
  legalComments: 'inline',
  write: false,
  banner: {
    js: `${USERSCRIPT_HEADER}\n`,
  },
})

const bundled = result.outputFiles[0].text

if (checkOnly) {
  let existing = ''
  try {
    existing = readFileSync(OUTPUT, 'utf8')
  } catch {
    console.error(`[build:check] Missing output file: ${OUTPUT}`)
    process.exit(1)
  }
  if (existing !== bundled) {
    console.error('[build:check] lycosthenes-helper.user.js is out of sync with src/. Run `pnpm build`.')
    process.exit(1)
  }
  console.log('[build:check] OK — lycosthenes-helper.user.js matches src/ exactly.')
  process.exit(0)
}

writeFileSync(OUTPUT, bundled, 'utf8')
const lines = bundled.split('\n').length
console.log(`[build] Wrote ${OUTPUT} (${lines} lines, ${(bundled.length / 1024).toFixed(1)} KB)`)
