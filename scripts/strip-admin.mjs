// 正式构建产物中不部署文章管理后台，避免内置的一键登录令牌被公开访问。
// 后台只在本地开发模式（pnpm dev）下通过 public/admin/index.html 使用。
import { rmSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const adminDir = join(process.cwd(), 'dist', 'admin');
if (existsSync(adminDir)) {
  rmSync(adminDir, { recursive: true, force: true });
  console.log('[strip-admin] 已从构建产物中移除 dist/admin（后台仅本地可用）');
} else {
  console.log('[strip-admin] dist/admin 不存在，无需处理');
}

// public/_*.html 是本地端到端测试页（.gitignore 已排除）。它们不会被提交，
// 但构建时 public/ 里的文件会被原样复制进 dist，等于把测试页发到线上。
// 这里按同样的规则清掉，避免漏网。
const distRoot = join(process.cwd(), 'dist');
if (existsSync(distRoot)) {
  const stale = readdirSync(distRoot).filter((name) => /^_.*\.html$/.test(name));
  for (const name of stale) {
    rmSync(join(distRoot, name), { force: true });
    console.log(`[strip-admin] 已从构建产物中移除 ${name}（本地测试页）`);
  }
}
