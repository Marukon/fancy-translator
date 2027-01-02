export function createCachedModuleLoader<T>(loader: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null
  return () => {
    if (!pending) {
      pending = loader().catch((error) => {
        pending = null
        throw error
      })
    }
    return pending
  }
}
