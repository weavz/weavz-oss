import { createPiece, PieceAuth, createAction, createTrigger, Property } from '@activepieces/pieces-framework'
import { PieceCategory, TriggerStrategy } from '@activepieces/shared'

// --- RSS/Atom Parser ---

interface FeedItem {
  title: string
  link: string
  description: string
  pubDate: string
}

interface ParsedFeed {
  title: string
  link: string
  description: string
  items: FeedItem[]
}

function parseRssFeed(xml: string): ParsedFeed {
  const items: FeedItem[] = []

  // Channel-level metadata
  const channelTitleMatch = xml.match(/<channel>[\s\S]*?<title><!\[CDATA\[([\s\S]*?)\]\]>/) ||
    xml.match(/<channel>[\s\S]*?<title>([\s\S]*?)<\/title>/)
  const channelTitle = channelTitleMatch?.[1]?.trim() || ''

  const channelLinkMatch = xml.match(/<channel>[\s\S]*?<link>([\s\S]*?)<\/link>/)
  const channelLink = channelLinkMatch?.[1]?.trim() || ''

  const channelDescMatch = xml.match(/<channel>[\s\S]*?<description><!\[CDATA\[([\s\S]*?)\]\]>/) ||
    xml.match(/<channel>[\s\S]*?<description>([\s\S]*?)<\/description>/)
  const channelDesc = channelDescMatch?.[1]?.trim() || ''

  // For Atom: feed-level metadata
  const feedTitleMatch = xml.match(/<feed[\s\S]*?<title[^>]*>([\s\S]*?)<\/title>/)
  const feedTitle = feedTitleMatch?.[1]?.trim() || channelTitle
  const feedLinkMatch = xml.match(/<feed[\s\S]*?<link[^>]*href="([^"]*)"/)
  const feedLink = feedLinkMatch?.[1]?.trim() || channelLink

  // RSS 2.0: <item> tags
  const itemRegex = /<item>([\s\S]*?)<\/item>/g
  let match
  while ((match = itemRegex.exec(xml)) !== null) {
    const item = match[1]
    const title = (item.match(/<title><!\[CDATA\[([\s\S]*?)\]\]>/)?.[1] ||
      item.match(/<title>([\s\S]*?)<\/title>/)?.[1] || '').trim()
    const link = (item.match(/<link>([\s\S]*?)<\/link>/)?.[1] || '').trim()
    const description = (item.match(/<description><!\[CDATA\[([\s\S]*?)\]\]>/)?.[1] ||
      item.match(/<description>([\s\S]*?)<\/description>/)?.[1] || '').trim()
    const pubDate = (item.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || '').trim()
    items.push({ title, link, description, pubDate })
  }

  // Atom: <entry> tags
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/g
  while ((match = entryRegex.exec(xml)) !== null) {
    const entry = match[1]
    const title = (entry.match(/<title[^>]*>([\s\S]*?)<\/title>/)?.[1] || '').trim()
    const link = (entry.match(/<link[^>]*href="([^"]*)"/) ?.[1] || '').trim()
    const description = (entry.match(/<summary[^>]*>([\s\S]*?)<\/summary>/)?.[1] ||
      entry.match(/<content[^>]*>([\s\S]*?)<\/content>/)?.[1] || '').trim()
    const pubDate = (entry.match(/<updated>([\s\S]*?)<\/updated>/)?.[1] ||
      entry.match(/<published>([\s\S]*?)<\/published>/)?.[1] || '').trim()
    items.push({ title, link, description, pubDate })
  }

  return {
    title: feedTitle || channelTitle,
    link: feedLink || channelLink,
    description: channelDesc,
    items,
  }
}

async function fetchFeed(url: string): Promise<ParsedFeed> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Failed to fetch feed (${response.status}): ${url}`)
  const xml = await response.text()
  return parseRssFeed(xml)
}

// --- Actions ---

const parseFeedAction = createAction({
  name: 'parse_feed',
  displayName: 'Parse Feed',
  description: 'Fetch and parse an RSS/Atom feed',
  requireAuth: false,
  props: {
    url: Property.ShortText({ displayName: 'Feed URL', required: true }),
  },
  async run(context) {
    const { url } = context.propsValue as unknown as { url: string }
    return fetchFeed(url)
  },
})

const getEntriesAction = createAction({
  name: 'get_entries',
  displayName: 'Get Entries',
  description: 'Get recent entries from an RSS/Atom feed',
  requireAuth: false,
  props: {
    url: Property.ShortText({ displayName: 'Feed URL', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { url, limit } = context.propsValue as unknown as { url: string; limit?: number }
    const feed = await fetchFeed(url)
    return { ...feed, items: feed.items.slice(0, limit ?? 10) }
  },
})

const searchEntriesAction = createAction({
  name: 'search_entries',
  displayName: 'Search Entries',
  description: 'Search feed entries by keyword in title or description',
  requireAuth: false,
  props: {
    url: Property.ShortText({ displayName: 'Feed URL', required: true }),
    query: Property.ShortText({ displayName: 'Search Query', required: true }),
    limit: Property.Number({ displayName: 'Limit', required: false, defaultValue: 10 }),
  },
  async run(context) {
    const { url, query, limit } = context.propsValue as unknown as { url: string; query: string; limit?: number }
    const feed = await fetchFeed(url)
    const lowerQuery = query.toLowerCase()
    const filtered = feed.items.filter(item =>
      item.title.toLowerCase().includes(lowerQuery) ||
      item.description.toLowerCase().includes(lowerQuery),
    )
    return { ...feed, items: filtered.slice(0, limit ?? 10) }
  },
})

// --- Triggers ---

const newItemTrigger = createTrigger({
  name: 'new_item',
  displayName: 'New Feed Item',
  description: 'Triggers when a new item appears in an RSS/Atom feed',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    url: Property.ShortText({ displayName: 'Feed URL', required: true }),
  },
  sampleData: {
    title: 'Example Article',
    link: 'https://example.com/article',
    description: 'This is a sample feed item',
    pubDate: 'Mon, 01 Jan 2024 00:00:00 GMT',
  },
  async onEnable(context) {
    const { url } = context.propsValue as unknown as { url: string }
    const feed = await fetchFeed(url)
    const seenLinks = feed.items.map(item => item.link).filter(Boolean)
    await context.store.put('seenLinks', JSON.stringify(seenLinks))
  },
  async onDisable(context) {
    await context.store.delete('seenLinks')
  },
  async run(context) {
    const { url } = context.propsValue as unknown as { url: string }
    const feed = await fetchFeed(url)
    const stored = await context.store.get('seenLinks')
    const seenLinks: string[] = stored ? JSON.parse(stored as string) : []
    const seenSet = new Set(seenLinks)
    const newItems = feed.items.filter(item => item.link && !seenSet.has(item.link))
    if (newItems.length > 0) {
      const allLinks = [...seenLinks, ...newItems.map(i => i.link)]
      // Keep only last 500 links to prevent unbounded growth
      await context.store.put('seenLinks', JSON.stringify(allLinks.slice(-500)))
    }
    return newItems
  },
})

const newItemMatchingTrigger = createTrigger({
  name: 'new_item_matching',
  displayName: 'New Feed Item Matching Keyword',
  description: 'Triggers when a new item matching a keyword appears in an RSS/Atom feed',
  type: TriggerStrategy.POLLING,
  requireAuth: false,
  props: {
    url: Property.ShortText({ displayName: 'Feed URL', required: true }),
    keyword: Property.ShortText({ displayName: 'Keyword', description: 'Keyword to match in title or description', required: true }),
  },
  sampleData: {
    title: 'Example Article with Keyword',
    link: 'https://example.com/article',
    description: 'This article contains the keyword you searched for',
    pubDate: 'Mon, 01 Jan 2024 00:00:00 GMT',
  },
  async onEnable(context) {
    const { url } = context.propsValue as unknown as { url: string }
    const feed = await fetchFeed(url)
    const seenLinks = feed.items.map(item => item.link).filter(Boolean)
    await context.store.put('seenLinks', JSON.stringify(seenLinks))
  },
  async onDisable(context) {
    await context.store.delete('seenLinks')
  },
  async run(context) {
    const { url, keyword } = context.propsValue as unknown as { url: string; keyword: string }
    const feed = await fetchFeed(url)
    const stored = await context.store.get('seenLinks')
    const seenLinks: string[] = stored ? JSON.parse(stored as string) : []
    const seenSet = new Set(seenLinks)
    const lowerKeyword = keyword.toLowerCase()
    const newItems = feed.items.filter(item =>
      item.link && !seenSet.has(item.link) &&
      (item.title.toLowerCase().includes(lowerKeyword) || item.description.toLowerCase().includes(lowerKeyword)),
    )
    if (newItems.length > 0) {
      const allLinks = [...seenLinks, ...newItems.map(i => i.link)]
      await context.store.put('seenLinks', JSON.stringify(allLinks.slice(-500)))
    }
    return newItems
  },
})

// --- Piece ---

export const rss = createPiece({
  displayName: 'RSS Feed',
  description: 'Read and monitor RSS and Atom feeds',
  logoUrl: 'https://weavz.io/integrations/rss.svg',
  authors: [],
  categories: [PieceCategory.CONTENT_AND_FILES],
  auth: PieceAuth.None(),
  actions: [
    parseFeedAction,
    getEntriesAction,
    searchEntriesAction,
  ],
  triggers: [
    newItemTrigger,
    newItemMatchingTrigger,
  ],
})
