const PLACEHOLDER = "__ORCA_CSP_NONCE__"

/**
 * The CSP nonce the server put in this page (`<meta name="csp-nonce">`), or undefined when there is none,
 * e.g. under the Vite dev server where the placeholder is never replaced.
 */
export function cspNonce(doc: Document = document): string | undefined {
  const value = doc.querySelector<HTMLMetaElement>('meta[name="csp-nonce"]')?.content
  return value && value !== PLACEHOLDER ? value : undefined
}
