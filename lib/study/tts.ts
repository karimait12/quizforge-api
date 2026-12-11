// Optional podcast narration. If the server is configured with an OpenAI key we
// synthesize a real MP3 and store it in the private `podcasts` bucket. When no
// TTS provider is configured the material still ships with its full script and
// the client shows an honest "narration unavailable" state instead of a
// fake audio player.

import OpenAI from 'openai';
import { supabaseAdmin } from '@/lib/supabase-admin';

export type PodcastSegment = { speaker?: string; text: string };

export function buildPodcastScript(segments: PodcastSegment[]): string {
  return segments
    .map((segment) => {
      const speaker = segment.speaker?.trim();
      return speaker ? `${speaker}: ${segment.text}` : segment.text;
    })
    .join('\n\n')
    .slice(0, 12_000);
}

export async function synthesizePodcast(input: {
  userId: string;
  quizId: string;
  segments: PodcastSegment[];
}): Promise<{ path: string } | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey || !input.segments.length) return null;

  try {
    const script = buildPodcastScript(input.segments);
    if (script.trim().length < 20) return null;

    const client = new OpenAI({ apiKey, baseURL: process.env.OPENAI_BASE_URL });
    const response = await client.audio.speech.create({
      model: process.env.TTS_MODEL ?? 'gpt-4o-mini-tts',
      voice: process.env.TTS_VOICE ?? 'alloy',
      input: script,
    });

    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length) return null;

    const path = `${input.userId}/${input.quizId}/podcast.mp3`;
    const { error } = await supabaseAdmin.storage
      .from('podcasts')
      .upload(path, buffer, { contentType: 'audio/mpeg', upsert: true });
    if (error) return null;
    return { path };
  } catch {
    // Narration is best-effort: never fail the whole material because TTS is
    // unavailable or the provider rejected the request.
    return null;
  }
}

export async function createPodcastSignedUrl(path: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin.storage
    .from('podcasts')
    .createSignedUrl(path, 60 * 60);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}
