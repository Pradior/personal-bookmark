'use client';

import { useState } from 'react';
import { IconGlobe } from './icons';

function hostFromUrl(raw: string): string | null {
  try {
    return new URL(raw).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * 网页没有封面图时的兜底封面：显示来源网站的图标（favicon / apple-touch-icon）与域名。
 * 图标由服务端 /api/v1/favicon 拉取并缓存，国内网络环境也能稳定加载。
 */
export default function SiteFaviconCover({
  url,
  fallbackLabel,
}: {
  url: string;
  fallbackLabel: string;
}) {
  const host = hostFromUrl(url);
  const [broken, setBroken] = useState(false);

  if (!host) {
    return <div className="card-cover-empty">{fallbackLabel}</div>;
  }

  const displayHost = host.replace(/^www\./, '');

  return (
    <div className="card-cover-favicon" title={displayHost}>
      <div className="card-favicon-badge">
        {!broken ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={`/api/v1/favicon?host=${encodeURIComponent(host)}`}
            alt=""
            loading="lazy"
            onError={() => setBroken(true)}
          />
        ) : (
          <IconGlobe width={22} height={22} />
        )}
      </div>
      <span className="card-favicon-host">{displayHost}</span>
    </div>
  );
}
