import { redirect } from 'next/navigation';

export const dynamic = 'force-dynamic';

/** 旧入口兼容：已合并到「全部」 */
export default function ArchivedPage() {
  redirect('/all');
}
