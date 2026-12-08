import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

/** 旧入口兼容：已合并到「未读」 */
export default function ReadingPage() {
  redirect('/inbox');
}
