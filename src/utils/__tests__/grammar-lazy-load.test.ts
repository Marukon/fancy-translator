import { describe, expect, it } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createCachedModuleLoader } from '../module-loader.util'

const projectRoot = resolve(import.meta.dir, '../../..')

describe('Grammar Engine & View Lazy-Loading Regression', () => {
  it('keeps only type-only static imports of grammar.util in src/stores/translator.ts', () => {
    const storeSource = readFileSync(resolve(projectRoot, 'src/stores/translator.ts'), 'utf8')
    const staticGrammarImports = storeSource
      .split('\n')
      .map(line => line.trim())
      .filter(line => line.startsWith('import ') && !line.startsWith('import type ') && line.includes('grammar.util'))
    expect(staticGrammarImports).toHaveLength(0)
    expect(storeSource).toMatch(/import\s*\(\s*['"]@\/utils\/grammar\.util['"]\s*\)/)
  })

  it('loads GrammarResult.vue via defineAsyncComponent in src/pages/index.vue', () => {
    const indexPageSource = readFileSync(resolve(projectRoot, 'src/pages/index.vue'), 'utf8')
    const staticGrammarResultImports = indexPageSource
      .split('\n')
      .map(line => line.trim())
      .filter(line => line.startsWith('import ') && !line.startsWith('import type ') && line.includes('GrammarResult.vue'))
    expect(staticGrammarResultImports).toHaveLength(0)
    expect(indexPageSource).toMatch(/defineAsyncComponent\s*\(\s*\(\)\s*=>\s*import\s*\(\s*['"]@\/components\/GrammarResult\.vue['"]\s*\)\s*\)/)
  })

  it('caches resolved dynamic imports and resets cache on failure so retries succeed', async () => {
    let attempts = 0
    const loader = createCachedModuleLoader(async () => {
      attempts += 1
      if (attempts === 1) {
        throw new Error('simulated chunk load failure')
      }
      return { ok: true, attempt: attempts }
    })

    await expect(loader()).rejects.toThrow('simulated chunk load failure')
    expect(attempts).toBe(1)

    const [firstSuccess, secondSuccess] = await Promise.all([loader(), loader()])
    expect(attempts).toBe(2)
    expect(firstSuccess).toEqual({ ok: true, attempt: 2 })
    expect(secondSuccess).toBe(firstSuccess)

    const thirdSuccess = await loader()
    expect(attempts).toBe(2)
    expect(thirdSuccess).toBe(firstSuccess)
  })
})
