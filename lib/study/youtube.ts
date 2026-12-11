import { fetchPublicUrlText } from './safe-url.ts';

type PlayerResponse = {
  videoDetails?: { title?: string };
  captions?: {
    playerCaptionsTracklistRenderer?: {
      captionTracks?: { baseUrl?: string; languageCode?: string; kind?: string }[];
    };
  };
};

function extractBalancedObject(text: string, start: number): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === '{') depth += 1;
    else if (char === '}') {
      depth -= 1;
      if (depth === 0) return text.slice(start, index + 1);
    }
  }
  return null;
}

export function parseYouTubePlayerResponse(html: string): PlayerResponse | null {
  const markers = [
    /ytInitialPlayerResponse\s*=\s*/,
    /"ytInitialPlayerResponse"\s*:\s*/,
  ];

  for (const marker of markers) {
    const match = marker.exec(html);
    if (!match) continue;
    const objectStart = html.indexOf('{', match.index + match[0].length);
    if (objectStart < 0) continue;
    const json = extractBalancedObject(html, objectStart);
    if (!json) continue;
    try {
      return JSON.parse(json) as PlayerResponse;
    } catch {
      continue;
    }
  }
  return null;
}

function decodeEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_match, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code: string) => String.fromCodePoint(parseInt(code, 16)));
}

export function parseYouTubeTranscript(raw: string): string {
  try {
    const payload = JSON.parse(raw) as {
      events?: { segs?: { utf8?: string }[] }[];
    };
    const text = (payload.events ?? [])
      .flatMap((event) => event.segs ?? [])
      .map((segment) => segment.utf8 ?? '')
      .join('')
      .replace(/\n+/g, ' ');
    if (text.trim()) return text.replace(/\s+/g, ' ').trim();
  } catch {
    // YouTube may return XML even when JSON captions were requested.
  }

  const text = [...raw.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/gi)]
    .map((match) => decodeEntities(match[1].replace(/<[^>]+>/g, ' ')))
    .join(' ');
  return text.replace(/\s+/g, ' ').trim();
}

function youtubeVideoId(rawUrl: string): string {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('Please enter a valid YouTube video URL.');
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  if (url.protocol !== 'https:' || !['youtube.com', 'm.youtube.com', 'youtu.be'].includes(host)) {
    throw new Error('Only public YouTube video links are supported.');
  }

  const id =
    host === 'youtu.be'
      ? url.pathname.split('/').filter(Boolean)[0]
      : url.searchParams.get('v') ??
        url.pathname.match(/^\/(?:shorts|live|embed)\/([^/?]+)/)?.[1];
  if (!id || !/^[\w-]{11}$/.test(id)) {
    throw new Error('The YouTube URL does not contain a valid video ID.');
  }
  return id;
}

export async function extractYouTubeTranscript(videoUrl: string): Promise<{ title: string; text: string }> {
  const videoId = youtubeVideoId(videoUrl);
  const watchPage = await fetchPublicUrlText(
    `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&hl=en`,
    3_000_000
  );
  const player = parseYouTubePlayerResponse(watchPage);
  const tracks = player?.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? [];
  const track = tracks.find((candidate) => candidate.kind !== 'asr' && candidate.baseUrl) ??
    tracks.find((candidate) => candidate.baseUrl);
  if (!track?.baseUrl) {
    throw new Error('No public captions were found for this YouTube video. Paste its transcript instead.');
  }

  const captionUrl = new URL(track.baseUrl);
  if (
    captionUrl.protocol !== 'https:' ||
    !['youtube.com', 'www.youtube.com'].includes(captionUrl.hostname.toLowerCase())
  ) {
    throw new Error('YouTube returned an unsupported captions URL.');
  }
  captionUrl.searchParams.set('fmt', 'json3');

  const rawTranscript = await fetchPublicUrlText(captionUrl.toString(), 2_000_000);
  const text = parseYouTubeTranscript(rawTranscript).slice(0, 400_000);
  if (text.length < 20) {
    throw new Error('The YouTube transcript is empty or too short to study.');
  }

  return {
    title: player?.videoDetails?.title?.trim() || `YouTube video ${videoId}`,
    text,
  };
}
