/**
 * 把 L1 规则分类的结果写进库（worker 侧）
 *
 * 只做三件事：给条目加标签（source='rule'）、可选归入集合、返回命中详情。
 * **不删已有标签**（包括用户手动打的）—— 自动分类只做加法。
 */
import { and, eq, inArray } from 'drizzle-orm';
import { classify, type ClassifyInput, type ClassifyResult } from '@pb/core';
import { collection, getDb, item, itemTag, tag } from '@pb/db';

export type ApplyResult = ClassifyResult & {
  /** 真正新加的标签数（已存在的标签不重复加） */
  added: number;
};

/**
 * 对一条内容跑规则并落库。
 *
 * @param itemId 条目 id
 * @param input  分类输入（标题/正文/来源/URL）
 */
export async function classifyAndTag(itemId: string, input: ClassifyInput): Promise<ApplyResult> {
  const db = getDb();
  const result = classify(input);
  let added = 0;

  for (const name of result.tags) {
    // 标签按名字 upsert，避免大小写/空白差异产生重复标签
    const [tagRow] = await db
      .insert(tag)
      .values({ name })
      .onConflictDoUpdate({ target: tag.name, set: { name } })
      .returning({ id: tag.id });
    if (!tagRow) continue;

    const inserted = await db
      .insert(itemTag)
      .values({ itemId, tagId: tagRow.id, source: 'rule', confidence: 0.9 })
      .onConflictDoNothing({ target: [itemTag.itemId, itemTag.tagId] })
      .returning({ tagId: itemTag.tagId });

    if (inserted.length > 0) added += 1;
  }

  // 集合：只有条目还没有归处、且规则明确指定时才设
  if (result.collection) {
    const [row] = await db
      .select({ collectionId: item.collectionId })
      .from(item)
      .where(eq(item.id, itemId))
      .limit(1);

    if (row && row.collectionId === null) {
      // 集合名不存在就建一个（这一步是显式规则要求才做，默认规则不用）
      const existing = await db
        .select({ id: collection.id })
        .from(collection)
        .where(eq(collection.name, result.collection))
        .limit(1);

      const collectionId =
        existing[0]?.id ??
        (
          await db
            .insert(collection)
            .values({ name: result.collection })
            .returning({ id: collection.id })
        )[0]?.id;

      if (collectionId) {
        await db
          .update(item)
          .set({ collectionId, updatedAt: new Date() })
          .where(eq(item.id, itemId));
      }
    }
  }

  return { ...result, added };
}

/** 某条目已有的标签名（回填时用来跳过已处理的） */
export async function existingRuleTags(itemId: string): Promise<string[]> {
  const db = getDb();
  const rows = await db
    .select({ name: tag.name })
    .from(itemTag)
    .innerJoin(tag, eq(tag.id, itemTag.tagId))
    .where(and(eq(itemTag.itemId, itemId), inArray(itemTag.source, ['rule', 'manual', 'llm'])));
  return rows.map((r) => r.name);
}

/**
 * 是否允许把这条内容送去云端 LLM。
 *
 * 隐私开关在**集合**上（ADR-010）：用户把某个集合设为 aiEnabled=false，
 * 就该整组不发送。条目已归档到不该外发的集合里，就跳过 LLM。
 */
export async function aiAllowedForItem(itemId: string): Promise<boolean> {
  const db = getDb();
  const [row] = await db
    .select({ collectionId: item.collectionId })
    .from(item)
    .where(eq(item.id, itemId))
    .limit(1);

  if (!row) return false;
  if (row.collectionId === null) return true;

  const [col] = await db
    .select({ aiEnabled: collection.aiEnabled })
    .from(collection)
    .where(eq(collection.id, row.collectionId))
    .limit(1);

  return col?.aiEnabled ?? true;
}

/** 挂 LLM 给的标签（source='llm'，置信度低于规则） */
export async function attachLlmTags(itemId: string, names: string[]): Promise<number> {
  const db = getDb();
  let added = 0;

  for (const name of names) {
    const [tagRow] = await db
      .insert(tag)
      .values({ name })
      .onConflictDoUpdate({ target: tag.name, set: { name } })
      .returning({ id: tag.id });
    if (!tagRow) continue;

    const inserted = await db
      .insert(itemTag)
      .values({ itemId, tagId: tagRow.id, source: 'llm', confidence: 0.7 })
      .onConflictDoNothing({ target: [itemTag.itemId, itemTag.tagId] })
      .returning({ tagId: itemTag.tagId });

    if (inserted.length > 0) added += 1;
  }

  return added;
}
