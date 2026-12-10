import { createRequire } from 'node:module'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const EXPECTED_NEXT_VERSION = '15.5.29'
// Upstream regression: https://github.com/vercel/next.js/issues/82417
const ORIGINAL_CATCH = `    } catch (err) {
        if (!abortController.signal.aborted) {
            console.error("Failed to fetch RSC payload for " + url + ". Falling back to browser navigation.", err);
        }
        // If fetch fails handle it like a mpa navigation
        // TODO-APP: Add a test for the case where a CORS request fails, e.g. external url redirect coming from the response.
        // See https://github.com/vercel/next.js/issues/43605#issuecomment-1451617521 for a reproduction.
        return {
            flightData: url.toString(),
            canonicalUrl: undefined,
            couldBeIntercepted: false,
            prerendered: false,
            postponed: false,
            staleTime: -1
        };
    }`
const PATCHED_CATCH = `    } catch (err) {
        if (!abortController.signal.aborted) {
            console.error("Failed to fetch RSC payload for " + url + ". Falling back to browser navigation.", err);
        }
        // If fetch fails handle it like a mpa navigation
        // TODO-APP: Add a test for the case where a CORS request fails, e.g. external url redirect coming from the response.
        // See https://github.com/vercel/next.js/issues/43605#issuecomment-1451617521 for a reproduction.
        return doMpaNavigation(url.toString());
    }`

const patchedFiles = [
  'dist/client/components/router-reducer/fetch-server-response.js',
  'dist/esm/client/components/router-reducer/fetch-server-response.js',
]

function resolveWebsiteNextPackage(projectRoot) {
  const websitePackage = resolve(projectRoot, 'website/package.json')
  if (!existsSync(websitePackage)) {
    throw new Error(`Cannot resolve website Next.js: missing ${websitePackage}`)
  }

  const requireFromWebsite = createRequire(websitePackage)
  let entry
  try {
    entry = requireFromWebsite.resolve('next')
  } catch (error) {
    if (error?.code === 'MODULE_NOT_FOUND') return null
    throw error
  }

  let directory = dirname(entry)
  while (directory !== dirname(directory)) {
    const packageFile = resolve(directory, 'package.json')
    if (existsSync(packageFile)) {
      const metadata = JSON.parse(readFileSync(packageFile, 'utf8'))
      if (metadata.name === 'next') return { directory, version: metadata.version }
    }
    directory = dirname(directory)
  }
  throw new Error(`Could not find the package root for website-resolved Next.js entry: ${entry}`)
}

function classifyTarget(file, source) {
  const originalCount = source.split(ORIGINAL_CATCH).length - 1
  const patchedCount = source.split(PATCHED_CATCH).length - 1
  if (originalCount === 1 && patchedCount === 0) return { file, source, needsPatch: true }
  if (originalCount === 0 && patchedCount === 1) return { file, source, needsPatch: false }
  throw new Error(`Next static-export fallback patch refused unexpected source in ${file}`)
}

/**
 * Repairs Next 15.5.29's static-export RSC failure fallback. In static export,
 * Next appends `.txt` before fetching an RSC payload; on a failed fetch its
 * catch path must run the same URL marker cleanup as other MPA fallbacks.
 *
 * The patch is intentionally pinned to the website-resolved Next version and
 * exact catch block. If Next is absent (for example, an install omitting the
 * website workspace), this is a no-op. A version or source mismatch is fatal
 * so an install cannot silently ship the known broken behavior.
 */
export function patchNextStaticExportFallback(projectRoot) {
  const next = resolveWebsiteNextPackage(projectRoot)
  if (!next) return { skipped: true, reason: 'website-resolved Next.js is not installed' }
  if (next.version !== EXPECTED_NEXT_VERSION) {
    throw new Error(`Next static-export fallback patch supports ${EXPECTED_NEXT_VERSION}; website resolves ${next.version}`)
  }

  const plans = patchedFiles.map((relativePath) => {
    const file = resolve(next.directory, relativePath)
    if (!existsSync(file)) throw new Error(`Next ${next.version} static-export patch target is missing: ${file}`)
    return classifyTarget(file, readFileSync(file, 'utf8'))
  })

  for (const plan of plans) {
    if (plan.needsPatch) writeFileSync(plan.file, plan.source.replace(ORIGINAL_CATCH, PATCHED_CATCH), 'utf8')
  }
  return { skipped: false, version: next.version, patchedFiles: plans.filter((plan) => plan.needsPatch).length }
}
