'use client';

import { useState } from 'react';

/**
 * 视频播放器
 *
 * 依赖两件事才可用：
 *   1. 服务端资源路由支持 Range（否则拖不动进度条）
 *   2. 封面走 poster，避免首帧黑屏
 *
 * 不自动播放：NAS 上带声音自动播会让人手忙脚乱，也不利于流量。
 */
type Props = {
  assetId: string;
  posterAssetId?: string | null;
  /** 画质/来源说明，显示在下方 */
  note?: string | null;
};

export default function VideoPlayer({ assetId, posterAssetId, note }: Props) {
  const [failed, setFailed] = useState(false);

  return (
    <div className="video-box">
      {failed ? (
        <div className="video-error">
          视频加载失败。
          <br />
          <span className="subtle">可能文件还没写完，或者格式浏览器不支持（试试 mp4/H.264）。</span>
        </div>
      ) : (
        <video
          className="video-el"
          controls
          preload="metadata"
          playsInline
          poster={posterAssetId ? `/api/v1/assets/${posterAssetId}/thumb` : undefined}
          onError={() => setFailed(true)}
        >
          <source src={`/api/v1/assets/${assetId}`} type="video/mp4" />
          <source src={`/api/v1/assets/${assetId}`} />
          你的浏览器不支持 video 标签。
        </video>
      )}
      {note ? <p className="video-note subtle">{note}</p> : null}
    </div>
  );
}
