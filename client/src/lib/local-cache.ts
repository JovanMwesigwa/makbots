import { dehydrate, hydrate, type DehydratedState, type Query, type QueryClient } from "@tanstack/react-query"

/**
 * A copy of recent data on this device (IndexedDB, which WebKit keeps in
 * SQLite): opening the app or a chat shows what was there last time at once,
 * and something stays to look at when the network is down. Never the truth:
 * the server's answer replaces it as soon as it comes, and it's never written
 * back. One snapshot per organisation, of the queries in KEEP only.
 */

const DB = "makbots-local"
const STORE = "snapshots"
/** Bump when what's saved changes shape: older snapshots are dropped. */
const VERSION = 1
/** Older than this, a snapshot isn't shown. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000
/** A snapshot bigger than this keeps fewer chats. */
const MAX_CHARS = 4_000_000

/** The queries kept, by tRPC path, and how many of each (the most recently loaded). */
const KEEP: Record<string, number> = {
  "workspace.get": 1,
  "auth.me": 1,
  "organisations.list": 1,
  "activity.list": 1,
  "integrations.list": 1,
  "teamChat.list": 1,
  "conversations.list": 30,
  "conversations.get": 15,
  "tradingSessions.current": 15,
  "tradingSessions.history": 15,
  "tradingSessions.get": 5,
  "tradingStrategies.list": 15,
  "playbooks.list": 30,
  "schedules.list": 30,
}

interface Snapshot {
  version: number
  savedAt: number
  state: DehydratedState
}

/** "conversations.get" for a tRPC query's key. */
function pathOf(query: Query): string | null {
  const first = query.queryKey[0]
  return Array.isArray(first) && first.every((p) => typeof p === "string") ? first.join(".") : null
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function run<T>(mode: IDBTransactionMode, act: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = act(db.transaction(STORE, mode).objectStore(STORE))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

const available = () => typeof indexedDB !== "undefined"

/**
 * Puts the organisation's saved copy into the cache, under what's there:
 * a query already loaded from the server keeps its own (newer) data.
 * How many queries it filled, 0 when there was nothing to show.
 */
export async function restoreLocal(queryClient: QueryClient, organisationId: string): Promise<number> {
  if (!available()) return 0
  try {
    const saved = await run<Snapshot | undefined>("readonly", (s) => s.get(organisationId))
    if (!saved || saved.version !== VERSION || Date.now() - saved.savedAt > MAX_AGE_MS) return 0
    const empty = saved.state.queries.filter((q) => queryClient.getQueryState(q.queryKey)?.data === undefined).length
    hydrate(queryClient, saved.state)
    return empty
  } catch {
    // Private mode, storage full or blocked: the app works without it.
    return 0
  }
}

/** Saves the organisation's recent data now. */
export async function saveLocal(queryClient: QueryClient, organisationId: string): Promise<void> {
  if (!available()) return
  const state = dehydrate(queryClient, {
    shouldDehydrateQuery: (q) => q.state.status === "success" && q.state.data !== undefined && (pathOf(q) ?? "") in KEEP,
    shouldDehydrateMutation: () => false,
  })
  // The most recently loaded of each kind, as many as KEEP says.
  const newest = [...state.queries].sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)
  const counts = new Map<string, number>()
  let queries = newest.filter((q) => {
    const path = Array.isArray(q.queryKey[0]) ? (q.queryKey[0] as string[]).join(".") : ""
    const n = (counts.get(path) ?? 0) + 1
    counts.set(path, n)
    return n <= (KEEP[path] ?? 0)
  })
  // Too big: fewer chats (the biggest part), down to none.
  const size = (qs: typeof queries) => JSON.stringify(qs).length
  while (size(queries) > MAX_CHARS) {
    const lastChat = queries.findLastIndex((q) => (q.queryKey[0] as string[]).join(".") === "conversations.get")
    if (lastChat < 0) return
    queries = queries.filter((_, i) => i !== lastChat)
  }
  const snapshot: Snapshot = { version: VERSION, savedAt: Date.now(), state: { mutations: [], queries } }
  try {
    await run("readwrite", (s) => s.put(snapshot, organisationId))
  } catch {
    // Not saved this time: the next change tries again.
  }
}

/**
 * Keeps the organisation's copy up to date as data comes in from the server
 * (a few seconds after the last change, and when the window is hidden).
 * Returns the function that stops it.
 */
export function keepLocal(queryClient: QueryClient, organisationId: string): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const save = () => {
    clearTimeout(timer)
    timer = undefined
    void saveLocal(queryClient, organisationId)
  }
  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated" || event.action.type !== "success") return
    if (!((pathOf(event.query) ?? "") in KEEP)) return
    clearTimeout(timer)
    timer = setTimeout(save, 3000)
  })
  const hidden = () => {
    if (document.visibilityState === "hidden" && timer) save()
  }
  document.addEventListener("visibilitychange", hidden)
  return () => {
    unsubscribe()
    document.removeEventListener("visibilitychange", hidden)
    if (timer) save()
  }
}

/** Forgets everything saved on this device (signing out, or someone signing in). */
export async function clearLocal(): Promise<void> {
  if (!available()) return
  try {
    await run("readwrite", (s) => s.clear())
  } catch {
    // Nothing saved, or storage blocked.
  }
}
