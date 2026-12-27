import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../../env';
import { resolveSageActor, sageAccessResponse } from '../../_lib/sageAccess';
import { boundedSageJson, validateSageTranscription, SAGE_TRANSCRIBE_REQUEST_MAX } from '../../_lib/sageVoiceInput';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { SAGE_AI_MODELS, SAGE_MODEL_FALLBACK_CHAIN } from '../../../src/lib/knowledgeBaseService';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

export async function onRequestOptions(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}

export async function onRequestPost(context: EventContext<Env, any, any>): Promise<Response> {
  const { request, env } = context;

  let audio_base64:string,mime_type:string;
  try{
    await resolveSageActor(request,env,undefined,false);
    ({audio_base64,mime_type}=validateSageTranscription(await boundedSageJson(request,SAGE_TRANSCRIBE_REQUEST_MAX)));
  }catch(error){return sageAccessResponse(error);}
  try {
    const apiKey =
      env?.GEMINI_API_KEY ||
      (env as any)?.GOOGLE_API_KEY ||
      (typeof process !== 'undefined'
        ? process.env?.GEMINI_API_KEY || process.env?.GOOGLE_API_KEY
        : undefined);

    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: 'Sage is not configured yet (missing GEMINI_API_KEY).' }),
        { status: 503, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
      );
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const cleanBase64 = audio_base64.includes('base64,')
      ? audio_base64.split('base64,')[1]
      : audio_base64;

    const cleanMime = mime_type.split(';')[0].trim() || 'audio/webm';

    const candidateModels = Array.from(
      new Set([SAGE_AI_MODELS.TRANSCRIBE, ...SAGE_MODEL_FALLBACK_CHAIN])
    );

    const prompt = `Listen to this voice message from a teacher or student carefully.
Transcribe what the person said verbatim.
- The speaker may be speaking in English, Urdu, or mixed Urdu and English (Urdish / Roman Urdu / Urdu script).
- Output ONLY the transcribed text. Do NOT add any preamble, explanation, notes, or punctuation commentary.
- If the audio is empty, silent, or only background static noise, respond with strictly: [EMPTY]`;

    let rawTranscript = '';
    let lastErr: any = null;
    for (const modelId of candidateModels) {
      try {
        const response = await ai.models.generateContent({
          model: modelId,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  inlineData: {
                    data: cleanBase64,
                    mimeType: cleanMime,
                  },
                },
                {
                  text: prompt,
                },
              ],
            },
          ],
          config: {
            temperature: 0.1,
            ...(modelId.startsWith('gemini-3')
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
          },
        });
        rawTranscript = (response.text || '').trim();
        lastErr = null;
        break;
      } catch (err: any) {
        lastErr = err;
        console.error('[Sage Transcribe] Model attempt failed:', {
          model: modelId,
          httpStatus: err?.status || err?.code || 'unknown',
          errorBody: err?.message || String(err),
        });
      }
    }

    if (lastErr && !rawTranscript) {
      console.error('[Cloudflare Pages Sage Transcribe All Models Failed]:', {
        httpStatus: lastErr?.status || lastErr?.code || 'unknown',
        errorBody: lastErr?.message || String(lastErr),
      });
      return new Response(
        JSON.stringify({ error: 'Voice transcription is busy right now. Please tap Retry or type your question.' }),
        { status: 503, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
      );
    }

    if (!rawTranscript || rawTranscript === '[EMPTY]' || /^(empty|silence|no audio|cannot hear)/i.test(rawTranscript)) {
      return new Response(
        JSON.stringify({
          transcript: '',
          error: "I couldn't hear anything, please try again.",
        }),
        { status: 200, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(
      JSON.stringify({ transcript: rawTranscript }),
      { status: 200, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    console.error('[Cloudflare Pages Sage Transcribe Outer Error]:', err);
    return new Response(
      JSON.stringify({ error: 'Sage is temporarily unavailable. Please try again in a moment.' }),
      { status: 500, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
    );
  }
}
