export interface FxFacet {
  type: 'url' | 'mention' | 'hashtag' | 'cashtag' | 'media' | string;
  indices?: [number, number];
  original?: string;
  replacement?: string;
  display?: string;
  id?: string;
}

export interface FxRawText {
  text: string;
  display_text_range?: [number, number];
  facets?: FxFacet[];
}

export interface FxVerification {
  verified?: boolean;
  verified_at?: string | null;
  type?: 'individual' | 'organization' | 'government' | string | null;
}

export interface FxProfile {
  screen_name: string;
  url?: string;
  id: string;
  followers: number;
  following: number;
  likes: number;
  media_count: number;
  statuses: number;
  name: string;
  description?: string;
  raw_description?: FxRawText;
  location?: string;
  banner_url?: string | null;
  avatar_url?: string | null;
  joined?: string;
  protected?: boolean;
  website?: {
    url?: string;
    display_url?: string;
  } | null;
  verification?: FxVerification;
  type?: string;
}

export interface FxPhoto {
  type?: 'photo' | string;
  id?: string;
  url: string;
  width?: number;
  height?: number;
  altText?: string;
}

export interface FxVideoFormat {
  url: string;
  bitrate?: number;
  container?: string;
  codec?: string;
}

export interface FxVideo {
  type?: 'video' | 'gif' | string;
  id?: string;
  url: string;
  thumbnail_url?: string;
  duration?: number;
  width?: number;
  height?: number;
  format?: string;
  formats?: FxVideoFormat[];
}

export interface FxMedia {
  all?: Array<FxPhoto | FxVideo>;
  photos?: FxPhoto[];
  videos?: FxVideo[];
}

export interface FxReplyingTo {
  screen_name: string;
  status?: string;
  url?: string;
  profile_url?: string;
}

export interface FxRepostedBy {
  id: string;
  name: string;
  screen_name: string;
  avatar_url?: string;
  url?: string;
}

export interface FxCommunityNote {
  text?: string;
}

export interface FxStatus {
  type?: string;
  url: string;
  id: string;
  text: string;
  raw_text?: FxRawText;
  author: FxProfile;
  replies?: number;
  reposts?: number;
  likes?: number;
  bookmarks?: number;
  quotes?: number;
  created_at: string;
  created_timestamp?: number;
  views?: number | null;
  possibly_sensitive?: boolean;
  is_note_tweet?: boolean;
  community_note?: FxCommunityNote | null;
  lang?: string;
  replying_to?: FxReplyingTo | string | null;
  media?: FxMedia;
  quote?: FxStatus | null;
  provider?: string;
  reposted_by?: FxRepostedBy | null;
}

export interface FxMeta {
  source: string;
  endpoint: string;
  httpStatus: number;
  cached: boolean;
  cacheTier?: 'none' | 'memory' | 'disk';
  stale?: boolean;
  fetchedAt: string;
  warning?: string;
}

export interface FxProfileResponse {
  code: number;
  message?: string;
  user?: FxProfile;
  meta?: FxMeta;
}

export interface FxStatusesResponse {
  code: number;
  message?: string;
  results?: FxStatus[];
  cursor?: {
    top?: string | null;
    bottom?: string | null;
  };
  meta?: FxMeta;
}

export type FeedTab = 'all' | 'original' | 'media' | 'replies' | 'search';

export interface FxSearchMeta {
  searchMode: 'native' | 'global-discovery' | 'index';
  source: string;
  endpoint: string;
  scannedCount: number;
  totalMatches: number;
  replyMatchesHidden?: number;
  accountsSearched: string[];
  expandedTerms?: string[];
  discoverySource?: string;
  globalDiscoveredCount?: number;
  elapsedMs: number;
  fetchedAt: string;
  notice?: string;
}

export interface FxSearchResponse {
  code: number;
  message?: string;
  query: string;
  terms: string[];
  count: number;
  results: FxStatus[];
  meta?: FxSearchMeta;
}

export interface FxTrendItem {
  name: string;
  rank?: number | null;
  context?: string | null;
}

export interface FxTrendsResponse {
  code: number;
  trends?: FxTrendItem[];
}

