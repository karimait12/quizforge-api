import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin, supabaseForUser } from '@/lib/supabase-admin';
import { extractDocument, getExtension } from '@/lib/study/extract';
import { analyzeSource } from '@/lib/study/analyze';
import { fetchPublicUrlText } from '@/lib/study/safe-url';
import { extractYouTubeTranscript } from '@/lib/study/youtube';
import { INSUFFICIENT_SOURCE_TEXT_MESSAGE, MIN_SOURCE_TEXT_LENGTH } from '@/lib/study/source-validation';
import { checkRateLimit } from '@/lib/rate-limit';

export const maxDuration = 120;

const ALLOWED_EXTENSIONS = new Set(['pdf', 'docx', 'pptx', 'txt', 'png', 'jpg', 'jpeg', 'webp']);
const MAX_FILES = 10;
const MAX_SOURCE_CHARS = 400_000;

type FileRef = {
  path: string;
  name: string;
  mimeType?: string;
  size?: number;
};

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<\/(p|div|section|article|h[1-6]|li|tr|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function POST(req: NextRequest) {
  try {
    const token = req.headers.get('authorization')?.replace('Bearer ', '');
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const userClient = supabaseForUser(token);
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const userId = userData.user.id;

    if (!(await checkRateLimit(userId, 'process', 20))) {
      return NextResponse.json({ error: 'Too many requests. Please try again later.' }, { status: 429 });
    }

    const body = (await req.json()) as {
      filePaths?: FileRef[];
      text?: string;
      url?: string;
      videoUrl?: string;
      title?: string;
      targetStudySetId?: string;
    };

    const files = Array.isArray(body.filePaths) ? body.filePaths : [];
    if (files.length > MAX_FILES) {
      return NextResponse.json({ error: `You can add up to ${MAX_FILES} files.` }, { status: 400 });
    }

    const sections: string[] = [];
    const storagePaths: string[] = [];
    const fileNames: string[] = [];
    let sourceUrl: string | undefined;
    let sourceKind: 'file' | 'image' | 'text' | 'url' | 'video' = 'text';
    const hasText = typeof body.text === 'string' && body.text.trim().length > 0;
    const hasUrl = typeof body.url === 'string' && body.url.trim().length > 0;
    const hasVideo = typeof body.videoUrl === 'string' && body.videoUrl.trim().length > 0;
    const inputKinds = Number(files.length > 0) + Number(hasText) + Number(hasUrl) + Number(hasVideo);
    if (inputKinds !== 1) {
      return NextResponse.json(
        { error: 'Provide exactly one source: files, text, a web page URL, or a YouTube video URL.' },
        { status: 400 }
      );
    }

    if (files.length) {
      sourceKind = files.every((file) => ['png', 'jpg', 'jpeg', 'webp'].includes(getExtension(file.name)))
        ? 'image'
        : 'file';

      for (const file of files) {
        if (
          !file?.path ||
          typeof file.path !== 'string' ||
          !file.path.startsWith(`${userId}/`) ||
          file.path.split('/').some((part) => part === '.' || part === '..') ||
          typeof file.name !== 'string' ||
          !file.name.trim()
        ) {
          return NextResponse.json({ error: 'Invalid uploaded file reference.' }, { status: 400 });
        }
        if (file.size !== undefined && (!Number.isFinite(file.size) || file.size <= 0 || file.size > 10 * 1024 * 1024)) {
          return NextResponse.json({ error: `${file.name} must be between 1 byte and 10 MB.` }, { status: 413 });
        }
        if (!ALLOWED_EXTENSIONS.has(getExtension(file.name))) {
          return NextResponse.json(
            { error: `Unsupported file type: ${file.name}.` },
            { status: 415 }
          );
        }

        const { data: blob, error: downloadError } = await supabaseAdmin.storage
          .from('lessons')
          .download(file.path);
        if (downloadError || !blob) {
          return NextResponse.json(
            { error: `Could not read ${file.name}. Please upload it again.` },
            { status: 400 }
          );
        }

        const buffer = Buffer.from(await blob.arrayBuffer());
        if (!buffer.length || buffer.length > 10 * 1024 * 1024) {
          return NextResponse.json({ error: `${file.name} is empty or larger than 10 MB.` }, { status: 413 });
        }
        try {
          const extracted = await extractDocument({
            fileName: file.name,
            mimeType: file.mimeType,
            buffer,
          });
          sections.push(`=== ${file.name} ===\n${extracted.text}`);
          storagePaths.push(file.path);
          fileNames.push(file.name);
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Could not read this file.';
          return NextResponse.json({ error: `${file.name}: ${message}` }, { status: 422 });
        }
      }
    } else if (hasVideo && typeof body.videoUrl === 'string') {
      sourceKind = 'video';
      sourceUrl = body.videoUrl.trim();
      const transcript = await extractYouTubeTranscript(sourceUrl);
      sections.push(transcript.text);
      fileNames.push(transcript.title);
    } else if (hasUrl && typeof body.url === 'string') {
      sourceKind = 'url';
      sourceUrl = body.url.trim();
      const parsedUrl = new URL(sourceUrl);
      const html = await fetchPublicUrlText(parsedUrl.toString());
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const title = titleMatch ? stripHtml(titleMatch[1]).slice(0, 120) : parsedUrl.hostname;
      const text = stripHtml(html);
      if (text.length > MAX_SOURCE_CHARS) {
        return NextResponse.json(
          { error: 'This page contains more text than can be processed at once. Paste a smaller section instead.' },
          { status: 413 }
        );
      }
      if (text.length < 80) {
        throw new Error('That page did not contain enough readable text. Try another page.');
      }
      sections.push(text);
      fileNames.push(title);
    } else if (hasText && typeof body.text === 'string') {
      sourceKind = 'text';
      const text = body.text.trim();
      if (text.length < 20) {
        return NextResponse.json(
          { error: 'Please provide at least 20 characters of study material.' },
          { status: 400 }
        );
      }
      if (text.length > MAX_SOURCE_CHARS) {
        return NextResponse.json(
          { error: 'The pasted text is too long to process in one source. Split it into smaller sections.' },
          { status: 413 }
        );
      }
      sections.push(text);
    } else {
      return NextResponse.json(
        { error: 'Add at least one file, a URL, or some text to continue.' },
        { status: 400 }
      );
    }

    const combined = sections.join('\n\n').trim();
    if (combined.length > MAX_SOURCE_CHARS) {
      return NextResponse.json(
        { error: 'The extracted source is too large to process completely. Use fewer or smaller files.' },
        { status: 413 }
      );
    }
    if (combined.length < MIN_SOURCE_TEXT_LENGTH) {
      return NextResponse.json(
        { error: INSUFFICIENT_SOURCE_TEXT_MESSAGE },
        { status: 422 }
      );
    }

    const sourceTitle =
      fileNames[0] ||
      (typeof body.title === 'string' ? body.title.trim() : '') ||
      sourceUrl ||
      (hasText ? 'Pasted notes' : '') ||
      'Study material';
    let source:
      | {
          id: string;
          title: string | null;
          detected_language: string;
          word_count: number;
          analysis: unknown;
          created_at: string;
        }
      | null = null;

    if (body.targetStudySetId) {
      const { data: target, error: targetError } = await supabaseAdmin
        .from('quizzes')
        .select('id, user_id, source_id')
        .eq('id', body.targetStudySetId)
        .maybeSingle();
      if (targetError || !target || target.user_id !== userId) {
        return NextResponse.json({ error: 'Study set not found.' }, { status: 404 });
      }
      if (!target.source_id) {
        return NextResponse.json(
          { error: 'This study set has no source to add material to.' },
          { status: 409 }
        );
      }

      const { data: existingSource, error: existingSourceError } = await supabaseAdmin
        .from('study_set_sources')
        .select('id, user_id, title, source_kind, source_url, file_names, analysis, extracted_text')
        .eq('id', target.source_id)
        .maybeSingle();
      if (existingSourceError || !existingSource || existingSource.user_id !== userId) {
        return NextResponse.json({ error: 'The study set source is unavailable.' }, { status: 404 });
      }

      const incomingText = `\n\n=== Added source: ${sourceTitle} ===\n${combined}`;
      const mergedText = `${existingSource.extracted_text.trim()}${incomingText}`.trim();
      if (mergedText.length > MAX_SOURCE_CHARS) {
        return NextResponse.json(
          { error: 'Adding this source would make the study set too large to process.' },
          { status: 413 }
        );
      }
      const mergedAnalysis = analyzeSource({
        text: mergedText,
        fileName: existingSource.title ?? sourceTitle,
      });
      const oldAnalysis =
        existingSource.analysis && typeof existingSource.analysis === 'object'
          ? (existingSource.analysis as Record<string, unknown>)
          : {};
      const previousImports = Array.isArray(oldAnalysis.additionalSources)
        ? oldAnalysis.additionalSources
        : [];
      const fileNamesBefore = Array.isArray(existingSource.file_names)
        ? existingSource.file_names.filter((name): name is string => typeof name === 'string')
        : [];

      const { data: updatedSource, error: updateError } = await supabaseAdmin
        .from('study_set_sources')
        .update({
          detected_language: mergedAnalysis.language,
          word_count: mergedAnalysis.wordCount,
          analysis: {
            ...mergedAnalysis,
            additionalSources: [
              ...previousImports,
              {
                title: sourceTitle,
                sourceKind,
                sourceUrl: sourceUrl ?? null,
                fileNames,
              },
            ],
          },
          file_names: [...new Set([...fileNamesBefore, ...fileNames, ...(fileNames.length ? [] : [sourceTitle])])],
          extracted_text: mergedText,
        })
        .eq('id', existingSource.id)
        .eq('user_id', userId)
        .select('id, title, detected_language, word_count, analysis, created_at')
        .single();
      if (updateError || !updatedSource) {
        return NextResponse.json(
          { error: updateError?.message ?? 'Could not add this source to the study set.' },
          { status: 500 }
        );
      }
      source = updatedSource;
    } else {
      const analysis = analyzeSource({
        text: combined,
        fileName: fileNames[0] ?? body.title ?? 'Study material',
      });

      const { data: createdSource, error: insertError } = await supabaseAdmin
        .from('study_set_sources')
        .insert({
          user_id: userId,
          title: (typeof body.title === 'string' ? body.title.trim() : '').slice(0, 160) || analysis.title,
          source_kind: sourceKind,
          source_url: sourceUrl ?? null,
          file_names: fileNames,
          storage_paths: storagePaths,
          detected_language: analysis.language,
          word_count: analysis.wordCount,
          analysis,
          extracted_text: combined,
        })
        .select('id, title, detected_language, word_count, analysis, created_at')
        .single();

      if (insertError || !createdSource) {
        return NextResponse.json(
          { error: insertError?.message ?? 'Could not save the processed source.' },
          { status: 500 }
        );
      }
      source = createdSource;
    }

    if (!source) {
      return NextResponse.json({ error: 'Could not save the processed source.' }, { status: 500 });
    }

    // Originals are no longer needed once the text is stored.
    if (storagePaths.length) {
      const { error: cleanupError } = await supabaseAdmin.storage.from('lessons').remove(storagePaths);
      if (cleanupError) {
        console.warn('Processed source upload cleanup failed', {
          userId,
          sourceId: source.id,
          error: cleanupError.message,
        });
      }
    }

    return NextResponse.json({
      sourceId: source.id,
      title: source.title,
      language: source.detected_language,
      wordCount: source.word_count,
      analysis: source.analysis,
      preview: combined.slice(0, 600),
      fileCount: files.length,
      sourceKind,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not process this material.';
    return NextResponse.json({ error: message }, { status: 422 });
  }
}

export function OPTIONS() {
  return new NextResponse(null, { status: 204 });
}
