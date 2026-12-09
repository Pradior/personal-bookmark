import type { ReactNode } from 'react';
import { redirect } from 'next/navigation';
import GlobalUxHost from '@/components/GlobalUxHost';
import MobileNav from '@/components/MobileNav';
import Sidebar from '@/components/Sidebar';
import { authenticate } from '@/lib/session';
import { getSidebarData } from '@/lib/queries';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: ReactNode }) {
  const auth = await authenticate();
  if (!auth) redirect('/login');

  // 数据库没起来时返回 null，界面降级但不白屏
  const data = await getSidebarData();

  return (
    <div className="shell">
      <Sidebar appName={env.appName} data={data} />
      {/* 窄屏没有侧边栏，用抽屉装同一份导航（服务端渲染好再传进去） */}
      <MobileNav>
        <Sidebar appName={env.appName} data={data} />
      </MobileNav>
      {children}
      <GlobalUxHost />
    </div>
  );
}
