import { NextRequest, NextResponse } from 'next/server';
import { Metadata } from '@/services/metadata/types';
import { validateUserAndToken } from '@/utils/access';

export async function POST(request: NextRequest) {
  const { user, token } = await validateUserAndToken(request.headers.get('authorization'));
  if (!user || !token) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 403 });
  }

  try {
    const body = await request.json();
    const text = typeof body?.text === 'string' ? body.text.slice(0, 8000).trim() : '';
    if (text.length < 50) {
      return NextResponse.json({ error: 'Could not extract sufficient text' }, { status: 400 });
    }

    // Server-side only: read env directly. getRuntimeConfig() is client-only and
    // returns undefined on the server, so it must not gate the endpoint here.
    const baseUrl =
      process.env['METADATA_LLM_BASE_URL'] ||
      process.env['READEST_AI_URL'] ||
      'http://127.0.0.1:11434/v1';
    const model = process.env['METADATA_LLM_MODEL'] || 'qwen2.5:7b';
    const apiKey = process.env['READEST_AI_KEY'] || 'ollama';

    const prompt = `You are an expert book metadata extractor. From the following text from the first pages of a book, extract the most likely title, author (last name first if possible), description (2-3 sentences), publisher, published year, language (ISO code), and ISBN-13 if available. Return ONLY valid JSON. If a field is unknown, use null.

{
  "title": "...",
  "author": "...",
  "description": "...",
  "publisher": "...",
  "published": "YYYY",
  "language": "en",
  "isbn": "..."
}

Text:
${text}`;

    const response = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        temperature: 0.0,
        max_tokens: 800,
        response_format: { type: 'json_object' },
      }),
    });

    if (!response.ok) {
      throw new Error(`LLM request failed: ${response.status} ${await response.text()}`);
    }

    const data = await response.json();
    const content = String(data.choices?.[0]?.message?.content ?? '').trim();
    const metadata = JSON.parse(content) as Metadata;

    return NextResponse.json({
      success: true,
      metadata,
      provider: 'llm-first-pages',
      modelUsed: model,
    });
  } catch (error) {
    console.error('LLM metadata extraction failed:', error);
    return NextResponse.json({ error: 'LLM metadata extraction failed' }, { status: 500 });
  }
}
