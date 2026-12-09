import { NextResponse, type NextRequest } from 'next/server';
import { collection, getDb } from '@pb/db';
import { authenticate } from '@/lib/session';
import { ApiError, jsonError } from '@/lib/api';
import { parseImportPayload } from '@/lib/importBookmarks';
import { saveLinkCapture } from '@/lib/captureSave';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_IMPORT_ITEMS = 300;
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

/**
 * 批量导入书签（浏览器 HTML / JSON / 纯文本链接）
 *
 *   POST /api/v1/import
 *   body: { content: string, filename?: string, createCollections?: boolean }
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await authenticate(req);
    if (!auth) throw new ApiError(401, 'UNAUTHORIZED', '未登录');
    if (!auth.scopes.includes('write')) throw new ApiError(403, 'FORBIDDEN', '该令牌无写入权限');

    const rawText = await req.text();
    if (rawText.length > MAX_IMPORT_BYTES) {
      throw new ApiError(413, 'BAD_REQUEST', '导入文件过大（上限 10MB）');
    }

    let content = rawText;
    let filename = req.headers.get('x-pb-filename') ?? '';
    let createCollections = true;

    const ct = req.headers.get('content-type') ?? '';
    if (ct.includes('application/json')) {
      const body = JSON.parse(rawText) as {
        content?: string;
        filename?: string;
        createCollections?: boolean;
      };
      content = typeof body.content === 'string' ? body.content : '';
      filename = typeof body.filename === 'string' ? body.filename : filename;
      createCollections = body.createCollections !== false;
    }

    const parsed = parseImportPayload(content, filename);
    if (parsed.length === 0) {
      throw new ApiError(400, 'BAD_REQUEST', '没有解析到有效的 http(s) 书签链接');
    }

    const sliced = parsed.slice(0, MAX_IMPORT_ITEMS);
    const db = getDb();

    // 现有集合按名称缓存，避免重复建同名集合
    const existingCols = await db
      .select({ id: collection.id, name: collection.name })
      .from(collection);
    const colByName = new Map(existingCols.map((c) => [c.name.toLowerCase(), c.id]));

    let imported = 0;
    let duplicates = 0;
    let failed = 0;
    let collectionsCreated = 0;

    for (const entry of sliced) {
      let collectionId: string | null = null;
      if (createCollections && entry.folder) {
        const key = entry.folder.toLowerCase();
        const hit = colByName.get(key);
        if (hit) {
          collectionId = hit;
        } else {
          const [created] = await db
            .insert(collection)
            .values({ name: entry.folder.slice(0, 120) })
            .returning({ id: collection.id });
          if (created) {
            colByName.set(key, created.id);
            collectionId = created.id;
            collectionsCreated += 1;
          }
        }
      }

      try {
        const saved = await saveLinkCapture({
          raw: entry.url,
          client: 'import',
          collectionId,
          hint: entry.title ? { title: entry.title } : undefined,
        });
        if (saved.duplicate) {
          duplicates += 1;
        } else {
          imported += 1;
        }
      } catch {
        failed += 1;
      }
    }

    return NextResponse.json({
      totalFound: parsed.length,
      processed: sliced.length,
      truncated: parsed.length > MAX_IMPORT_ITEMS,
      imported,
      duplicates,
      failed,
      collectionsCreated,
    });
  } catch (err) {
    return jsonError(err);
  }
}
