/**
 * 弹窗：用 portal 挂到 body（否则祖先有 transform/overflow 时 fixed 会失效、位置错乱）
 * + 文案与按钮排版修正
 */
import fs from 'node:fs';

const path = process.argv[2];
let s = fs.readFileSync(path, 'utf8');

/* 1) 引入 createPortal + mounted */
if (!s.includes('createPortal')) {
  s = s.replace(
    "import { useCallback, useEffect, useRef, useState } from 'react';",
    "import { useCallback, useEffect, useRef, useState } from 'react';\nimport { createPortal } from 'react-dom';",
  );
}

/* 2) mounted 状态 */
s = s.replace(
  '  const [busy, setBusy] = useState(false);',
  '  const [busy, setBusy] = useState(false);\n  /** portal 只能在浏览器里渲染，挂载后再开 */\n  const [mounted, setMounted] = useState(false);\n\n  useEffect(() => setMounted(true), []);',
);

/* 3) 用 portal 包住遮罩 */
s = s.replace(
  '      {open ? (\n        <div className="modal-mask" role="presentation">',
  '      {open && mounted\n        ? createPortal(\n            <div className="modal-mask" role="presentation">',
);

/* 4) 关闭标签：找到弹窗结尾的 `      ) : null}` 前补上 portal 的括号 */
const tailMarker = `        </div>
      ) : null}
    </>
  );
}`;

if (s.includes(tailMarker)) {
  s = s.replace(
    tailMarker,
    `            </div>
          </div>,
          document.body,
        )
        : null}
    </>
  );
}`,
  );
}

fs.writeFileSync(path, s, 'utf8');
console.log('portal:', s.includes('createPortal'), '| mounted:', s.includes('setMounted(true)'));
