// 正式构建产物中不部署文章管理后台，避免内置的一键登录令牌被公开访问。
// 后台只在本地开发模式（pnpm dev）下通过 public/admin/index.html 使用。
import { rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const adminDir = join(process.cwd(), 'dist', 'admin');
if (existsSync(adminDir)) {
  rmSync(adminDir, { recursive: true, force: true });
  console.log('[strip-admin] 已从构建产物中移除 dist/admin（后台仅本地可用）');
} else {
  console.log('[strip-admin] dist/admin 不存在，无需处理');
}
