import type { EventContext } from '@cloudflare/workers-types';
import type { Env } from '../../env';
import { resolveSageActor, sageAccessResponse } from '../../_lib/sageAccess';
import { boundedSageJson, validateSageTts, SAGE_TTS_REQUEST_MAX } from '../../_lib/sageVoiceInput';
import { GoogleGenAI, Modality } from '@google/genai';
import { SAGE_TTS_FALLBACK_CHAIN } from '../../../src/lib/knowledgeBaseService';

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

function createWavHeader(dataLength: number, sampleRate = 24000, numChannels = 1, bitsPerSample = 16): Uint8Array {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format = 1
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * (bitsPerSample / 8), true);
  view.setUint16(32, numChannels * (bitsPerSample / 8), true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, dataLength, true);
  return new Uint8Array(header);
}

function base64ToUint8Array(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function onRequestPost(context: EventContext<Env, any, any>): Promise<Response> {
  const { request, env } = context;

  let body:{text:string;voiceName:string};
  try{
    await resolveSageActor(request,env,undefined,false);
    body=validateSageTts(await boundedSageJson(request,SAGE_TTS_REQUEST_MAX));
  }catch(error){return sageAccessResponse(error);}
  try {
    const rawText=body.text;
    const apiKey =
      env?.GEMINI_API_KEY ||
      (typeof process !== 'undefined' ? process.env?.GEMINI_API_KEY : undefined);

    if (!apiKey) {
      return new Response(
        JSON.stringify({ fallback: 'browser', reason: 'missing_api_key' }),
        { status: 200, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
      );
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build-cf',
        },
      },
    });

    const clippedText = rawText.slice(0, 3500);
    const voiceName = body.voiceName || 'Kore';

    let base64Pcm: string | undefined;
    for (const ttsModel of SAGE_TTS_FALLBACK_CHAIN) {
      try {
        const response = await ai.models.generateContent({
          model: ttsModel,
          contents: [{ parts: [{ text: clippedText }] }],
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        });
        const candidateData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (candidateData) {
          base64Pcm = candidateData;
          break;
        }
      } catch (modelErr: any) {
        console.warn(`[Cloudflare Sage TTS] Model ${ttsModel} unavailable, trying next.`);
      }
    }

    if (!base64Pcm) {
      return new Response(
        JSON.stringify({ fallback: 'browser', reason: 'cloud_tts_unavailable' }),
        { status: 200, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
      );
    }

    const audioBytes = base64ToUint8Array(base64Pcm);
    const hasRiffHeader =
      audioBytes.byteLength > 44 &&
      audioBytes[0] === 0x52 && // 'R'
      audioBytes[1] === 0x49 && // 'I'
      audioBytes[2] === 0x46 && // 'F'
      audioBytes[3] === 0x46;   // 'F'

    let wavBytes: Uint8Array;
    if (hasRiffHeader) {
      wavBytes = audioBytes;
    } else {
      const wavHeader = createWavHeader(audioBytes.byteLength, 24000, 1, 16);
      wavBytes = new Uint8Array(wavHeader.byteLength + audioBytes.byteLength);
      wavBytes.set(wavHeader, 0);
      wavBytes.set(audioBytes, wavHeader.byteLength);
    }

    return new Response(wavBytes, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'audio/wav',
        'Cache-Control': 'no-store',
      },
    });
  } catch (err: any) {
    console.warn('[Cloudflare Pages Sage TTS] Delegating to browser speech synthesis:', err?.status || 'fallback');
    return new Response(
      JSON.stringify({ fallback: 'browser', reason: 'cloud_tts_unavailable' }),
      { status: 200, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } }
    );
  }
}

export async function onRequest(context: EventContext<Env, any, any>): Promise<Response> {
  if (context.request.method === 'OPTIONS') {
    return onRequestOptions();
  }
  if (context.request.method === 'POST') {
    return onRequestPost(context);
  }
  return new Response(JSON.stringify({ error: 'Method not allowed' }), {
    status: 405,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}
